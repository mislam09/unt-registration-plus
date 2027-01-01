#!/bin/sh
# Rehearse the deployment on one machine, without AWS. A container with systemd, 2 GB of memory
# and 1 GB of swap stands in for the instance, and the scripts prepare it, install Docker in it
# and deploy to it as they would on AWS. rehearsal/aws answers the AWS CLI's calls, a second
# proxy stands in for CloudFront, and containers with public addresses are the viewers.
# docs/deployment.md lists what the rehearsal covers and what it cannot.
# Needs Docker Engine 27 or later with about 4 GB of memory, git, python3, openssl and curl, and
# downloads Ubuntu packages and two container images each time. Everything it creates is
# removed on exit, or kept for inspection after a failure when VERIFY_KEEP=1 is set.
# VERIFY_HTTPS_PORT chooses the stand-in distribution's port on 127.0.0.1.
set -eu
cd "$(dirname "$0")"
here=$(pwd)
# Colima shares only the home directory by default, not the system temp directory.
work=$(mktemp -d "$here/.verify.XXXXXX")
suffix=$(printf '%s' "${work##*.}" | tr '[:upper:]' '[:lower:]')
name=planner-verify-$suffix
port=${VERIFY_HTTPS_PORT:-18443}
first=verify-$suffix-1 second=verify-$suffix-2 broken=verify-$suffix-broken crashing=verify-$suffix-crashing
nocurl=verify-$suffix-nocurl torn=verify-$suffix-torn newer=verify-$suffix-newer
later=verify-$suffix-later
# Public ranges reserved for tests, so that nothing treats a viewer as a private proxy.
octet=$(($(od -An -N1 -tu1 /dev/urandom)))
internet=198.18.$octet vpc=198.19.$octet internet6=2001:db8:$(printf %x "$octet")
unset PLANNER_METADATA_URL PLANNER_LOCKED

passed=0
check() { printf '  %-76s' "$1"; }
ok() {
  passed=$((passed + 1))
  echo ok
}
failed() {
  echo "failed: $*" >&2
  exit 1
}
cleanup() {
  status=$?
  trap - EXIT
  if [ "$status" -ne 0 ]; then
    tail -n 30 "$work/output.log" >&2 2>/dev/null || true
    if [ "${VERIFY_KEEP:-}" = 1 ]; then
      echo "kept $work and the containers named $name-*" >&2
      exit "$status"
    fi
  fi
  docker rm -f "$name-i-1" "$name-i-2" "$name-edge" "$name-slow" "$name-viewer1" "$name-viewer2" "$name-viewer3" >/dev/null 2>&1 || true
  docker volume rm "$name-docker" "$name-containerd" >/dev/null 2>&1 || true
  docker network rm "$name-internet" "$name-vpc" >/dev/null 2>&1 || true
  docker image rm "$name-host" >/dev/null 2>&1 || true
  for revision in "$first" "$second" "$broken" "$crashing" "$nocurl" "$newer" "$later"; do
    docker image rm "unt-planner-app:$revision" "unt-planner-ingest:$revision" >/dev/null 2>&1 || true
  done
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
command -v python3 >/dev/null || failed "python3 is required"
# The catalog that the public deployment shows: the latest term of the repository. Its searches ask
# for the first course of the example schedule and expect one of its classes.
catalog=$(python3 - ../../ingestion/catalogs/*.json <<'PYTHON'
import json, sys
from urllib.parse import quote
catalog = max((json.load(open(path)) for path in sys.argv[1:]), key=lambda c: c["starts"])
codes = catalog["example"]["courses"]
course = next(c for c in catalog["courses"] if c["code"] == codes[0])
print(catalog["term"], quote(codes[0]), course["sections"][0]["class_number"], json.dumps(codes), sep="\n")
PYTHON
) || failed "no catalog with an example in ingestion/catalogs"
{ read -r term && read -r course && read -r class && read -r codes; } <<CATALOG
$catalog
CATALOG
search="term=$term&q=$course"

mkdir -p "$work/bin" "$work/aws/ssm/aws/service" "$work/aws/distribution"
: >"$work/output.log"
cp rehearsal/aws "$work/bin/aws"
PATH="$work/bin:$PATH"
export AWS_STUB_STATE="$work/aws" AWS_STUB_NAME="$name" \
  AWS_STUB_URL="https://localhost:$port" CURL_CA_BUNDLE="$work/ca.crt"
PLANNER_PLATFORM=linux/$(docker version --format '{{.Server.Arch}}')
export PLANNER_PLATFORM PLANNER_POLL_SECONDS=0
caddy=$(sed -n 's/^ *image: \(caddy:[^ ]*\)$/\1/p' compose.yaml)

# Runs a workstation command and keeps its output for the search for secrets at the end.
run() {
  if "$@" >"$work/last.log" 2>&1; then status=0; else status=$?; fi
  cat "$work/last.log" >>"$work/output.log"
  return "$status"
}
succeeds() { run "$@" || failed "$* exited with $status: $(tail -n 5 "$work/last.log")"; }
# Fails unless the command fails with the message.
refuses() {
  message=$1
  shift
  if run "$@"; then failed "$* succeeded"; fi
  grep -q "$message" "$work/last.log" || failed "unexpected output from $*: $(tail -n 5 "$work/last.log")"
}
on_host() { docker exec -i "$instance" "$@"; }
# The revision in one of the instance's state files. remote.sh ends its error output with a line
# break even when there is none.
recorded() { ./remote.sh cat "/var/lib/unt-registration-plus/$1" 2>>"$work/output.log"; }
# A command in the directory of the release, with the short environment of a systemd unit.
in_release() {
  on_host env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    sh -c 'cd /opt/unt-registration-plus && exec "$@"' sh "$@"
}
container() { on_host docker ps -q --filter "label=com.docker.compose.service=$1"; }
unit() { on_host systemctl start "unt-registration-plus-$1.service"; }
# Runs the metrics unit as its timer does. metrics.log then holds what it published.
publish_metrics() {
  : >"$work/aws/metrics.log"
  unit metrics || failed "the metrics unit failed"
}
secret() { cat "$work/aws/ssm/unt-registration-plus/$1"; }
# A new Ubuntu machine with the size of a t4g.small, for the instance ID it is given. The CLI is
# there already, because snaps do not run in a container.
start_instance() {
  instance=$name-$1
  docker volume create "$name-docker" >/dev/null
  docker volume create "$name-containerd" >/dev/null
  docker run -d --name "$instance" --hostname "$1" --privileged --cgroupns private \
    --memory 2g --memory-swap 3g --cpus 2 --tmpfs /run --tmpfs /run/lock --tmpfs /tmp \
    --network "$name-vpc" --network-alias instance --network-alias "$1.internal" -v "$name-docker:/var/lib/docker" \
    -v "$name-containerd:/var/lib/containerd" -v "$work/aws:/rehearsal" "$name-host" >/dev/null
  printf '#!/bin/sh\nAWS_STUB_STATE=/rehearsal AWS_STUB_ROLE=instance exec /usr/local/lib/aws-stub "$@"\n' |
    on_host sh -c 'cat >/usr/local/bin/aws && chmod 755 /usr/local/bin/aws'
  on_host sh -c 'cat >/usr/local/lib/aws-stub && chmod 755 /usr/local/lib/aws-stub' <rehearsal/aws
  tries=0
  until on_host systemctl is-system-running 2>/dev/null | grep -qx running; do
    tries=$((tries + 1))
    [ "$tries" -lt 60 ] || failed "the stand-in instance did not start"
    sleep 1
  done
}

echo "Creating the stand-ins for the instance, CloudFront and three viewers"
docker build -q -t "$name-host" rehearsal >/dev/null
docker network create --subnet "$vpc.0/24" "$name-vpc" >/dev/null
docker network create --subnet "$internet.0/24" --ipv6 --subnet "$internet6::/48" "$name-internet" >/dev/null
start_instance i-1

echo "Provisioning with the stand-in for AWS"
touch "$work/aws/budget"
check "provision.sh keeps a budget that exists outside CloudFormation"
succeeds ./provision.sh guardrails alerts@example.com
grep -q '"CreateBudget": "false"' "$work/aws/stacks/unt-registration-plus-guardrails.json" || failed "would duplicate it"
ok
check "provision.sh creates the budget in an empty account"
rm "$work/aws/budget" "$work/aws/stacks/unt-registration-plus-guardrails.json"
succeeds ./provision.sh guardrails alerts@example.com
grep -q '"CreateBudget": "true"' "$work/aws/stacks/unt-registration-plus-guardrails.json" || failed "no budget"
ok
check "provision.sh host generates four different secrets"
succeeds ./provision.sh host
owner_password=$(secret db/owner-password) app_password=$(secret db/app-password)
ingest_password=$(secret db/ingest-password) origin_secret=$(secret origin-secret)
[ "$(printf '%s\n' "$owner_password" "$app_password" "$ingest_password" "$origin_secret" |
  grep -cxE '[0-9a-f]{48}')" = 4 ] || failed "unexpected secrets"
[ "$(printf '%s\n' "$owner_password" "$app_password" "$ingest_password" "$origin_secret" | sort -u | wc -l)" -eq 4 ] ||
  failed "repeated secrets"
ok
check "provision.sh host again keeps the secrets and the instance"
# The newest Ubuntu image changes every few weeks, and passing it on would replace the instance.
: >"$work/aws/calls.log"
succeeds ./provision.sh host
[ "$(secret db/app-password)" = "$app_password" ] || failed "the secret changed"
if grep -q -e canonical -e put-parameter "$work/aws/calls.log"; then failed "looked up an image or stored a secret"; fi
[ "$(./provision.sh show instance)" = i-1 ] || failed "replaced the instance"
refuses 'host takes no argument but --replace-instance' ./provision.sh host --replace
ok

docker run -d --name "$name-edge" --network "$name-internet" -p "127.0.0.1:$port:443" \
  -v "$here/rehearsal/cloudfront.caddy:/etc/caddy/Caddyfile:ro" -v "$work/aws/distribution:/distribution:ro" \
  "$caddy" >/dev/null
docker network connect "$name-vpc" "$name-edge"
tries=0
until docker exec "$name-edge" cat /data/caddy/pki/authorities/local/root.crt >"$work/ca.crt" 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 30 ] || failed "the stand-in for CloudFront did not start"
  sleep 1
done
edge4=$(docker inspect --format "{{(index .NetworkSettings.Networks \"$name-internet\").IPAddress}}" "$name-edge")
edge6=$(docker inspect --format "{{(index .NetworkSettings.Networks \"$name-internet\").GlobalIPv6Address}}" "$name-edge")

check "release.sh asks for the public address first, which the website needs"
refuses 'the edge stack has no public address; run ./provision.sh edge first' env PLANNER_REVISION="$first" ./release.sh
ok
check "provision.sh edge creates it before a release and admits CloudFront's group"
succeeds ./provision.sh edge
grep -q "the public address is https://localhost:$port; deploy with ./release.sh" "$work/last.log" || failed "$(tail -n 1 "$work/last.log")"
grep -q '"CloudFrontSecurityGroupId": "sg-cloudfront"' "$work/aws/stacks/unt-registration-plus-edge.json" ||
  failed "no inbound rule"
ok

echo "Releasing revision $first to the empty instance"
# Prints which of the given ports of the instance answer from outside.
open_ports() {
  docker run --rm --network "$name-vpc" "$name-host" python3 -c '
import socket, sys
found = []
for port in map(int, sys.argv[1:]):
    with socket.socket() as probe:
        probe.settimeout(1)
        if probe.connect_ex(("instance", port)) == 0:
            found.append(port)
print(found)' "$@"
}
[ "$(open_ports 22 80)" = '[22]' ] || failed "the stand-in has no SSH server, unlike Ubuntu's images"
# Ubuntu's daily update. It lets go of the package lists some seconds after the release has
# asked for them.
docker exec -d "$instance" python3 -c '
import fcntl, glob, time
lock = open("/var/lib/apt/lists/lock", "w")
fcntl.lockf(lock, fcntl.LOCK_EX)
def asked():
    for path in glob.glob("/proc/[0-9]*/cmdline"):
        try:
            command = open(path, "rb").read().split(b"\0")
        except OSError:
            continue
        if command[0].endswith(b"apt-get") and b"update" in command:
            return True
while not asked():
    time.sleep(0.02)
time.sleep(5)'
started=$(date +%s)
succeeds env PLANNER_REVISION="$first" ./release.sh
echo "  took $(($(date +%s) - started)) s"

echo "Host"
check "the first release waits while Ubuntu's daily update holds the package lists"
grep -q 'Could not get lock /var/lib/apt/lists/lock' "$work/last.log" || failed "it did not have to wait"
ok
check "a second release of the same revision reuses the upload"
restarts=$(on_host systemctl show docker --property ExecMainStartTimestamp)
succeeds env PLANNER_REVISION="$first" ./release.sh
grep -q "images of revision $first are already uploaded" "$work/last.log" || failed "built again"
ok
# Expects a command to fail while a stack looks as a creation that failed leaves it.
without_outputs() {
  stack=$work/aws/stacks/unt-registration-plus-$1.json
  shift
  mv "$stack" "$work/stack.json"
  echo '{"Parameters": {}}' >"$stack"
  refuses "$@"
  mv "$work/stack.json" "$stack"
}
check "a stack without outputs counts as missing"
without_outputs edge 'the edge stack has no public address' env PLANNER_REVISION="$first" ./release.sh
without_outputs host 'the host stack names no bucket' env PLANNER_REVISION="$first" ./release.sh
without_outputs host 'the host stack names no instance' ./remote.sh true
ok
check "bootstrap-ubuntu.sh changes nothing the second time"
[ "$(on_host systemctl show docker --property ExecMainStartTimestamp)" = "$restarts" ] || failed "restarted Docker"
ok
check "timers for backups, restore checks and metrics are active"
for unit in backup restore-check metrics; do
  on_host systemctl is-active --quiet "unt-registration-plus-$unit.timer" || failed "$unit is not active"
done
on_host sh -c 'systemd-analyze verify /etc/systemd/system/unt-registration-plus-*' 2>&1 | grep unt-registration-plus &&
  failed "systemd reports problems"
ok
check "security updates install and reboot at 10:00 UTC, logs are bounded"
config=$(on_host apt-config dump)
for line in 'APT::Periodic::Unattended-Upgrade "1";' 'Unattended-Upgrade::Automatic-Reboot "true";' \
  'Unattended-Upgrade::Automatic-Reboot-Time "10:00";'; do
  printf '%s\n' "$config" | grep -qxF "$line" || failed "missing $line"
done
on_host systemd-analyze cat-config systemd/journald.conf | grep -qx SystemMaxUse=200M || failed "journal unbounded"
[ "$(on_host sh -c 'docker inspect --format "{{index .HostConfig.LogConfig.Config \"max-size\"}}" $(docker ps -q)' |
  sort -u)" = 10m ] || failed "container logs unbounded"
ok
check "every container has a memory limit, and all fit 2 GB plus 1 GB of swap"
in_release ./deploy.sh compose --profile tools config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
memory = {name: int(service["mem_limit"]) >> 20 for name, service in services.items()}
total = {name: int(service.get("memswap_limit", service["mem_limit"])) >> 20 for name, service in services.items()}
# 450 MB is an estimate for Ubuntu, Docker and Systems Manager. Of the one-shot services only
# one runs at a time.
always = sum(total[name] for name in ("db", "app", "proxy"))
worst = always + max(total["migrate"], total["ingest"], total["metadata-check"]) + 450
if set(services) != {"db", "app", "proxy", "migrate", "ingest", "metadata-check"} or worst > 2800:
    sys.exit(f"{worst} MB: {memory}")
' || failed "the limits do not fit"
[ "$(on_host sh -c 'docker inspect --format "{{.HostConfig.Memory}}" $(docker ps -q)' | grep -cx 0)" = 0 ] ||
  failed "a container runs without a limit"
ok

echo "Importing the catalog $term"
succeeds ./remote.sh ./deploy.sh import catalog "$term"
check "an import ends with a backup"
grep -qE 'stored backups/[0-9TZ]+-schema-[0-9]+-after-import.tar, [0-9]+ bytes, [1-9][0-9]* imported rows' "$work/last.log" ||
  failed "no backup: $(cat "$work/last.log")"
ok
check "a catalog file imports from the bucket"
docker run --rm "unt-planner-ingest:$first" example >"$work/term.json"
aws s3 cp "$work/term.json" s3://rehearsal-bucket/imports/term.json
succeeds ./remote.sh ./deploy.sh import catalog term.json
grep -q '"term": "demo"' "$work/last.log" || failed "$(tail -n 3 "$work/last.log")"
refuses 'needs a published catalog' ./remote.sh ./deploy.sh import catalog ../releases/term.json
refuses "a published catalog (.*$term" ./remote.sh ./deploy.sh import catalog term
ok
check "a term is removed with its classes, once"
succeeds ./remote.sh ./deploy.sh import remove demo
refuses "no term demo in the database, which has $term" ./remote.sh ./deploy.sh import remove demo
ok
check "provision.sh edge again gets an answer from the planner"
succeeds ./provision.sh edge
grep -q "the planner answers at https://localhost:$port" "$work/last.log" || failed "$(tail -n 1 "$work/last.log")"
ok

# From here the limits are deterministic: after a burst of 30, every further scheduling
# request, or catalog read, from the same client must get 429. A planner that answers but is not
# healthy is given up on after a minute instead of six.
on_host sh -c 'cat >/opt/unt-registration-plus/compose.override.yaml' <<'YAML'
services:
  app:
    environment:
      PLANNER_SCHEDULE_CLIENT_INTERVAL: 1h
      PLANNER_SCHEDULE_CLIENT_BURST: 30
      PLANNER_CATALOG_CLIENT_INTERVAL: 1h
      PLANNER_CATALOG_CLIENT_BURST: 30
    healthcheck:
      interval: 2s
      start_period: 50s
YAML
# Records every statement, for the search for passwords at the end.
on_host sh -c 'docker exec -u postgres $(docker ps -q --filter label=com.docker.compose.service=db) \
  psql -q -c "ALTER SYSTEM SET log_statement = '\''all'\''" -c "SELECT pg_reload_conf()"' >/dev/null
echo "Releasing revision $second"
succeeds env PLANNER_REVISION="$second" ./release.sh
check "a release backs up the database before it migrates"
grep -qE 'stored backups/[0-9TZ]+-schema-[0-9]+-before-migration.tar' "$work/last.log" || failed "no backup"
ok
check "its log names no setting as missing"
grep -q 'Started PlannerApplication' "$work/last.log" || failed "the log lacks the migration"
if grep 'is not set' "$work/last.log" >&2; then failed "a container lacks a setting"; fi
ok

echo "Exposure"
check "only port 80 of the instance answers from outside"
open=$(open_ports 22 53 80 443 2375 2376 3000 5432 5437 8080 8081 9090)
[ "$open" = '[80]' ] || failed "open ports: $open"
ok
check "containers reach no other service of the instance either, such as SSH"
listening=$(on_host ss -Hltn | awk '$4 !~ /^(127\.|\[::1\])/ { print $4 }' | sort | tr '\n' ' ')
[ "$listening" = '0.0.0.0:80 [::]:80 ' ] || failed "listening: $listening"
gateway=$(on_host docker network inspect --format '{{(index .IPAM.Config 0).Gateway}}' unt-registration-plus_edge)
from_app() { on_host docker exec "$(container app)" timeout 5 bash -c "exec 3<>/dev/tcp/$gateway/$1" 2>/dev/null; }
# Shows that the containers can reach the instance at all.
docker exec -d "$instance" timeout 20 python3 -m http.server 2222
sleep 2
from_app 2222 || failed "cannot reach the instance"
if from_app 22; then failed "SSH answered"; fi
ok
check "PostgreSQL publishes no port and Caddy cannot reach it"
db=$(container db) proxy=$(container proxy) app=$(container app)
[ -z "$(on_host docker port "$db")" ] || failed "published"
address=$(on_host docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$db")
if on_host docker exec "$proxy" nc -z -w 3 db 5432 2>/dev/null || on_host docker exec "$proxy" nc -z -w 3 "$address" 5432; then
  failed "the proxy reached PostgreSQL"
fi
on_host docker exec "$app" bash -c 'exec 3<>/dev/tcp/db/5432' || failed "the app cannot reach it either"
ok
check "the planner and PostgreSQL have no route to the internet"
for id in "$db" "$app"; do
  if on_host docker exec "$id" sh -c 'cat /proc/net/route' | awk '$2 == "00000000" { found = 1 } END { exit !found }'; then
    failed "found a default route"
  fi
done
ok
check "containers run read-only, not as root, and only Caddy keeps a capability"
[ "$(on_host sh -c 'docker inspect --format "{{index .Config.Labels \"com.docker.compose.service\"}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} {{.HostConfig.CapAdd}}" $(docker ps -q)' |
  sort | tr '\n' ';')" = 'app true [ALL] [];db true [ALL] [];proxy true [ALL] [CAP_NET_BIND_SERVICE];' ] ||
  failed "unexpected hardening"
for id in "$db" "$app" "$proxy"; do
  [ "$(on_host docker exec "$id" id -u)" != 0 ] || failed "$(on_host docker inspect --format '{{.Name}}' "$id") runs as root"
done
ok
# Prints the status of a request to the instance that did not come through the distribution.
direct() { docker run --rm --network "$name-vpc" --entrypoint curl "unt-planner-app:$first" -sS -o /dev/null -w '%{http_code}' "$@"; }
check "requests that bypass the distribution are refused"
[ "$(direct http://instance/api/v1/health)" = 403 ] || failed "answered without the secret"
[ "$(direct -H 'X-Forwarded-For: 203.0.113.9' http://instance/)" = 403 ] || failed "accepted a forwarded address"
[ "$(direct -H 'X-Origin-Secret: guess' -H 'X-Forwarded-For: 203.0.113.9' http://instance/)" = 403 ] ||
  failed "accepted a wrong secret"
[ "$(direct -H "X-Origin-Secret: $origin_secret" http://instance/)" = 403 ] || failed "accepted no viewer"
ok
check "a health check on the instance needs neither header"
on_host curl -fsS http://127.0.0.1:8081/api/v1/health | grep -q '"up"' || failed "no answer"
[ "$(on_host curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8081/api/v1/courses?$search")" = 404 ] ||
  failed "more than the health check answers"
ok

echo "Viewers"
base="https://localhost:$port/api/v1"
https() { curl -fsS --cacert "$work/ca.crt" "$@"; }
check "visitors of another name are forwarded to the website's, and the API answers there"
other() { curl -sS --cacert "$work/ca.crt" --resolve "old.localhost:$port:127.0.0.1" -o /dev/null -w '%{http_code} %{redirect_url}' "$@"; }
for path in / '/planner?from=old'; do
  [ "$(other "https://old.localhost:$port$path")" = "301 https://localhost:$port$path" ] || failed "$path is not forwarded"
done
[ "$(other "https://old.localhost:$port/api/v1/health")" = '200 ' ] || failed "the API does not answer"
[ "$(other "https://localhost:$port/")" = '200 ' ] || failed "the website does not answer under its own name"
ok
finds_courses() { https "$base/courses?$search" | grep "\"classNumber\":\"$class\"" >/dev/null; }
printf '%s' '{"groups":[{"slots":[{"id":1,"open":true,"preferred":false,"timing":"scheduled",
  "times":[{"day":3,"start":640,"end":810,"zone":2}]}],"options":[[1]]}],"limit":1,
  "preferences":{"travelMinutes":20,"earliest":540,"latest":1020,"openOnly":true,
  "minimizeGaps":true,"fewerDays":false,"fewerTransfers":false,"shorterDays":false,
  "preferredInstructors":[],"pinned":[],"excluded":[],"blocked":[]}}' >"$work/preview.json"
chmod 644 "$work/preview.json" "$work/ca.crt"
# Viewers 1 and 2 share an IPv6 /64 network, and viewer 3 is in another one.
number=0
for address6 in 1::11 1::12 2::13; do
  number=$((number + 1))
  docker run -d --name "$name-viewer$number" --network "$name-internet" --ip "$internet.1$number" \
    --ip6 "$internet6:$address6" -v "$work/ca.crt:/ca.crt:ro" -v "$work/preview.json:/preview.json:ro" \
    --entrypoint sleep "unt-planner-app:$first" infinity >/dev/null
done
# Prints one status per request: viewer, IP version, preview or search, count, and up to two
# headers, in which @ stands for the number of the request.
requests() {
  target=$edge4
  [ "$2" = 4 ] || target="[$edge6]"
  # shellcheck disable=SC2016 # the viewer's shell expands these
  docker exec -e "SEARCH=$search" "$name-viewer$1" sh -c '
    for i in $(seq 1 "$3"); do
      set -- "$1" "$2" "$3" "$4" "$5" -sS -o /dev/null -w "%{http_code}\n" --cacert /ca.crt \
        --connect-to "localhost:443:$1:443" -H "$(echo "$4" | sed "s/@/$i/")" -H "$(echo "$5" | sed "s/@/$i/")"
      if [ "$2" = preview ]; then
        (shift 5 && curl "$@" -H "Content-Type: application/json" --data-binary @/preview.json \
          https://localhost/api/v1/schedules/preview)
      else
        (shift 5 && curl "$@" "https://localhost/api/v1/courses?$SEARCH")
      fi
    done' sh "$target" "$3" "$4" "${5:-}" "${6:-}"
}
# Fails unless a series of requests was admitted at most 30 times and refused at the end.
exhausts() {
  answers=$("$@")
  [ "$(printf '%s\n' "$answers" | grep -cx 200)" -le 30 ] && [ "$(printf '%s\n' "$answers" | tail -n 1)" = 429 ] ||
    failed "$(printf '%s\n' "$answers" | sort | uniq -c | tr '\n' ' ')"
}
check "HTTPS course search returns the catalog's classes, the only ones there are"
finds_courses || failed "no class of the catalog"
[ "$(https "$base/terms" | grep -o '"id":"[^"]*"')" = "\"id\":\"$term\"" ] || failed "$(https "$base/terms")"
ok
check "HTTPS schedule generation returns plans"
https -H 'Content-Type: application/json' "$base/schedules/generate" -d "{\"term\":\"$term\",\"courses\":$codes,"'
  "limit":3,"preferences":{"travelMinutes":20,"earliest":480,
  "latest":1200,"openOnly":false,"minimizeGaps":true,"fewerDays":false,"fewerTransfers":true,
  "shorterDays":true,"preferredInstructors":[],"pinned":[],"excluded":[],"blocked":[]}}' |
  grep -q '"plans":\[{' || failed "no plans"
ok
check "a viewer who rotates X-Forwarded-For still gets 429 after the burst"
exhausts requests 1 4 preview 40 'X-Forwarded-For: 198.51.100.@'
ok
check "spoofed public, private and repeated headers do not reset the limit"
[ "$(requests 1 4 preview 1 'X-Forwarded-For: 203.0.113.9')" = 429 ] &&
  [ "$(requests 1 4 preview 1 'X-Forwarded-For: 10.1.2.3, 172.18.0.1')" = 429 ] &&
  [ "$(requests 1 4 preview 1 'X-Forwarded-For: 203.0.113.9' 'X-Forwarded-For: 203.0.113.10')" = 429 ] &&
  [ "$(requests 1 4 preview 1 'X-Real-IP: 203.0.113.9' 'Forwarded: for=203.0.113.9')" = 429 ] ||
  failed "a spoofed viewer was admitted"
ok
check "naming another viewer does not use up that viewer's limit"
requests 1 4 preview 35 "X-Forwarded-For: $internet.12" >/dev/null
[ "$(requests 2 4 preview 1)" = 200 ] || failed "viewer 2 was refused"
ok
check "the instance itself takes only the last forwarded address"
# As if CloudFront passed a viewer's repeated headers on instead of joining them.
[ "$(direct -H "X-Origin-Secret: $origin_secret" -H "X-Forwarded-For: $internet.12" \
  -H "X-Forwarded-For: 203.0.113.9, $internet.11" -H 'Content-Type: application/json' -d '{}' \
  http://instance/api/v1/schedules/preview)" = 429 ] || failed "took another entry"
ok
check "IPv6 viewers in one /64 share a limit, and another /64 has its own"
exhausts requests 1 6 preview 40
[ "$(requests 2 6 preview 1)" = 429 ] || failed "the same /64 has another limit"
[ "$(requests 3 6 preview 1)" = 200 ] || failed "another /64 shares the limit"
ok
check "catalog reads have their own limit, which spoofing does not reset either"
[ "$(requests 1 4 search 1)" = 200 ] || failed "read refused after the scheduling limit"
exhausts requests 1 4 search 40 'X-Forwarded-For: 198.51.100.@'
[ "$(requests 1 4 search 1 'X-Forwarded-For: 203.0.113.9')" = 429 ] || failed "a spoofed viewer was admitted"
[ "$(requests 2 4 search 1)" = 200 ] || failed "viewer 2 was refused"
ok

echo "Responses"
# Requests with the given curl arguments and checks the status and every browser header.
headers() {
  expected=$1
  shift
  response=$(curl -sS -o "$work/body" -D - --cacert "$work/ca.crt" "$@" | tr -d '\r')
  printf '%s\n' "$response" | head -n 1 | grep -q "^HTTP/[0-9.]* $expected" ||
    failed "expected $expected, got $(printf '%s\n' "$response" | head -n 1)"
  for header in strict-transport-security content-security-policy x-content-type-options \
    cross-origin-opener-policy cross-origin-resource-policy permissions-policy referrer-policy; do
    [ "$(printf '%s\n' "$response" | grep -ci "^$header:")" = 1 ] || failed "$expected response lacks one $header"
  done
}
extension=chrome-extension://abcdefghijklmnopabcdefghijklmnop
# Fails unless the last response admits the extension that asked, once, as Chrome demands.
readable() {
  [ "$(printf '%s\n' "$response" | grep -i '^access-control-allow-origin:' | cut -d ' ' -f 2-)" = "$extension" ] ||
    failed "$expected response does not admit the extension: $response"
  for line in 'access-control-expose-headers: retry-after' 'cache-control: no-store'; do
    [ "$(printf '%s\n' "$response" | grep -cix "$line")" = 1 ] || failed "$expected response lacks one $line"
  done
  printf '%s\n' "$response" | grep -qix 'vary: origin' || failed "$expected response does not vary by origin"
}
check "browser headers on success and error responses"
headers 200 "$base/health"
headers 404 "$base/missing"
# Tomcat rejects an encoded slash before any servlet runs, and the planner words the answer.
headers 400 "$base/courses%2Fx"
printf '%s\n' "$response" | grep -qi '^content-type: application/problem+json' || failed "$(cat "$work/body")"
ok
check "the proxy refuses a body over 255 KiB in the planner's words"
head -c 261120 /dev/zero | tr '\0' ' ' >"$work/large.json"
# The planner itself finds no JSON in the largest body that passes.
headers 400 -H 'Content-Type: application/json' --data-binary "@$work/large.json" "$base/schedules/preview"
printf ' ' >>"$work/large.json"
headers 413 -H 'Content-Type: application/json' --data-binary "@$work/large.json" "$base/schedules/preview"
printf '%s\n' "$response" | grep -qi "^content-security-policy: default-src 'none'" || failed "413 did not come from Caddy"
grep -q '"detail":"Request exceeds 255 KiB' "$work/body" || failed "$(cat "$work/body")"
if printf '%s\n' "$response" | grep -qi '^access-control-'; then failed "grants access without an origin"; fi
ok
check "the extension can read the planner's answers and the proxy's 413"
headers 400 -H "Origin: $extension" -H 'Content-Type: application/json' -d '{' "$base/schedules/preview"
readable
headers 413 -H "Origin: $extension" -H 'Content-Type: application/json' --data-binary "@$work/large.json" \
  "$base/schedules/preview"
readable
grep -q '"detail":"Request exceeds 255 KiB' "$work/body" || failed "$(cat "$work/body")"
ok
check "the website keeps the application's policy and links to the public address"
headers 200 "https://localhost:$port/"
printf '%s\n' "$response" | grep -qi "^content-security-policy: default-src 'self'; object-src 'none'" ||
  failed "policy replaced"
grep -qF "<link rel=\"canonical\" href=\"https://localhost:$port/\" />" "$work/body" || failed "$(grep canonical "$work/body")"
ok
check "slowly sent request bodies leave the planner answering"
# Six hundred connections, more than the planner's 64 request threads, each send most of the
# largest scheduling request and then one byte every two seconds until it is answered or closed.
# They go to the instance directly, as if CloudFront passed every byte on at once.
docker run -d --name "$name-slow" --network "$name-vpc" -e "ORIGIN_SECRET=$origin_secret" "$name-host" python3 -uc '
import os, select, socket, time
request = ("POST /api/v1/schedules/preview HTTP/1.1\r\nHost: localhost\r\nX-Forwarded-For: 203.0.113.9\r\n"
           "X-Origin-Secret: " + os.environ["ORIGIN_SECRET"] + "\r\n"
           "Content-Type: application/json\r\nContent-Length: 261120\r\n\r\n{").encode() + b" " * 261000
connections = []
for _ in range(600):
    connection = socket.create_connection(("instance", 80))
    connection.sendall(request)
    connections.append(connection)
started = time.monotonic()
print("ready")
while connections and time.monotonic() - started < 60:
    time.sleep(2)
    # Readable means answered or closed.
    for connection in select.select(connections, [], [], 0)[0]:
        connections.remove(connection)
    for connection in list(connections):
        try:
            connection.sendall(b" ")
        except OSError:
            connections.remove(connection)
print(len(connections), round(time.monotonic() - started))' >/dev/null
tries=0
until docker logs "$name-slow" 2>&1 | grep -qx ready; do
  tries=$((tries + 1))
  [ "$tries" -lt 30 ] || failed "could not open the slow connections: $(docker logs "$name-slow" 2>&1)"
  sleep 1
done
https --max-time 5 "$base/health" >/dev/null || failed "no health check answer within 5 s"
ok
check "the proxy holds 600 unfinished bodies and drops them after 10 s"
docker wait "$name-slow" >/dev/null
read -r open seconds <<LAST
$(docker logs "$name-slow" 2>&1 | tail -n 1)
LAST
[ "$open" = 0 ] && [ "$seconds" -ge 5 ] && [ "$seconds" -le 20 ] || failed "$open of 600 still open after $seconds s"
[ "$(on_host sh -c 'docker inspect --format "{{.RestartCount}}" $(docker ps -aq)' | sort -u)" = 0 ] ||
  failed "the uploads used up a container's memory"
ok

echo "Database"
# Runs psql as a planner role over the data network, with its password in the environment.
psql_as() (
  user=$1 PGPASSWORD=$2
  export PGPASSWORD
  shift 2
  docker exec -i -e PGPASSWORD "$instance" docker exec -i -e PGPASSWORD "$(container db)" \
    psql -X -q -v ON_ERROR_STOP=1 "host=db dbname=planner user=$user" "$@"
)
superuser() { on_host docker exec -i -u postgres "$(container db)" psql -X -q -At -v ON_ERROR_STOP=1 -d planner "$@"; }
check "the superuser and wrong passwords are refused over the network"
if psql_as postgres "$owner_password" -c 'select 1' >/dev/null 2>"$work/refused"; then failed "the superuser connected"; fi
grep -q 'no pg_hba.conf entry' "$work/refused" || failed "$(cat "$work/refused")"
if psql_as planner_app "$ingest_password" -c 'select 1' >/dev/null 2>&1; then failed "accepted a wrong password"; fi
ok
check "the app container holds only planner_app credentials"
app_config=$(on_host docker inspect "$(container app)")
printf '%s' "$app_config" | grep -q '"DB_USER=planner_app"' || failed "app does not run as planner_app"
printf '%s' "$app_config" | grep -q '"PLANNER_FLYWAY_MODE=validate"' || failed "app may migrate"
if printf '%s' "$app_config" | grep -q -e "$owner_password" -e "$ingest_password" -e "$origin_secret" -e planner_owner; then
  failed "the app container holds another credential"
fi
ok
check "migrations ran as planner_owner"
[ "$(psql_as planner_app "$app_password" -At -c "select count(*) > 0 and
  count(*) filter (where installed_by <> 'planner_owner') = 0 from flyway_schema_history")" = t ] ||
  failed "schema history lists another installer"
ok
check "table privileges: app reads, ingest writes rows only"
privileges="
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not (
    has_table_privilege('planner_app', c.oid, 'SELECT')
    and not has_table_privilege('planner_app', c.oid,
      'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
    and has_table_privilege('planner_ingest', c.oid, 'SELECT')
    and not has_table_privilege('planner_ingest', c.oid, 'TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
    and case when c.relname = 'flyway_schema_history'
      then not has_table_privilege('planner_ingest', c.oid, 'INSERT, UPDATE, DELETE')
      else has_table_privilege('planner_ingest', c.oid, 'INSERT')
        and has_table_privilege('planner_ingest', c.oid, 'UPDATE')
        and has_table_privilege('planner_ingest', c.oid, 'DELETE') end)"
[ "$(psql_as planner_app "$app_password" -At -c "$privileges")" = 0 ] || failed "unexpected table privileges"
ok
# Tables are not the only place: PostgreSQL also lets every role create large objects.
app_cannot_write() {
  for statement in "insert into source values ('probe', 'probe', 'synthetic', null)" 'create temp table probe (id int)' \
    'select lo_create(0)' 'select lo_creat(-1)' "select lo_from_bytea(0, 'probe')" 'set temp_file_limit = -1'; do
    if psql_as planner_app "$app_password" -c "$statement" >/dev/null 2>"$work/refused"; then failed "allowed: $statement"; fi
    grep -q 'permission denied' "$work/refused" || failed "$(cat "$work/refused")"
  done
}
check "planner_app cannot write or fill the disk with a sort"
app_cannot_write
if psql_as planner_app "$app_password" -c 'set statement_timeout = 0' \
  -c 'select count(*) from (select md5(n::text) from generate_series(1, 5000000) n order by 1) sorted' >/dev/null 2>"$work/refused"; then
  failed "a sort wrote more than its limit"
fi
grep -q 'temporary file size exceeds temp_file_limit' "$work/refused" || failed "$(cat "$work/refused")"
ok
check "only the owner can run functions it creates"
# shellcheck disable=SC2016 # SQL dollar quotes
[ "$(psql_as planner_owner "$owner_password" -At -c begin \
  -c 'create function probe() returns text language sql security definer as $$ select current_user::text $$' \
  -c "select has_function_privilege('planner_app', 'probe()', 'EXECUTE')
    or has_function_privilege('planner_ingest', 'probe()', 'EXECUTE')" -c rollback)" = f ] ||
  failed "another role can run a new function"
ok
check "planner_ingest cannot change the schema or its history"
if psql_as planner_ingest "$ingest_password" -c "create table probe (id int)" 2>/dev/null; then
  failed "create table succeeded"
fi
if psql_as planner_ingest "$ingest_password" -c \
  "update flyway_schema_history set success = success" 2>/dev/null; then
  failed "schema history update succeeded"
fi
ok

echo "Memory"
check "an importer that needs too much memory is killed and nothing else"
# Twice its limit. The planner's containers must keep their processes.
before=$(on_host sh -c 'docker inspect --format "{{.State.StartedAt}}" $(docker ps -q)')
refuses . ./remote.sh ./deploy.sh compose --profile tools run --rm -T --entrypoint python ingest \
  -c "x = bytearray(1300 * 2**20); x[::4096] = b'x' * len(x[::4096])"
https "$base/health" >/dev/null || failed "the planner stopped answering"
[ "$(on_host sh -c 'docker inspect --format "{{.State.StartedAt}}" $(docker ps -q)')" = "$before" ] ||
  failed "another container restarted"
ok

echo "Deployment guards"
check "deploy.sh compose config shows no secret"
succeeds ./remote.sh ./deploy.sh compose --profile '*' config
[ "$(sed -n 's/.*POSTGRES_PASSWORD: //p' "$work/last.log" | tr '\n' ' ')" = 'hidden hidden hidden ' ] ||
  failed "$(grep PASSWORD "$work/last.log")"
for value in "$owner_password" "$app_password" "$ingest_password" "$origin_secret"; do
  if grep -qF "$value" "$work/last.log"; then failed "printed one"; fi
done
ok
check "deploy.sh refuses a group-readable settings file"
on_host chmod 640 /opt/unt-registration-plus/.env
refuses 'must not be accessible to group or others' ./remote.sh ./deploy.sh compose config --quiet
on_host chmod 600 /opt/unt-registration-plus/.env
ok
check "deploy.sh refuses an address that the planner would not start with"
settings=/opt/unt-registration-plus/.env
on_host cp -p "$settings" "$settings.right"
for value in '' "http://localhost:$port" "https://localhost:$port/"; do
  on_host sed -i "s|^PLANNER_SITE_URL=.*|PLANNER_SITE_URL=$value|" "$settings"
  refuses 'set PLANNER_SITE_URL in .env to the public HTTPS origin' ./remote.sh ./deploy.sh --revision "$second"
done
on_host mv "$settings.right" "$settings"
https "$base/health" >/dev/null || failed "the planner stopped answering"
ok
check "deploy.sh refuses a setting the environment overrides"
refuses 'the environment sets HTTP_PORT, but .* gives it another value or none' \
  ./remote.sh env HTTP_PORT=8080 ./deploy.sh compose config --quiet
for value in elsewhere ''; do
  refuses 'the environment sets BUCKET, but .* gives it another value' \
    ./remote.sh env "BUCKET=$value" ./deploy.sh compose config --quiet
done
ok
# Stands in for an instance metadata service that containers can reach: /imdsv1 answers
# without a token, /imdsv2 hands out tokens, /slow hands them out after about 3 s, /broken
# closes connections without answering, and everything else is refused.
on_host sh -c 'cat >/root/metadata.caddy' <<'CADDY'
:80 {
	respond /imdsv1/latest/meta-data/ "ami-id" 200
	@token {
		method PUT
		path /imdsv2/latest/api/token
	}
	respond @token "token" 200
	# Retrying a closed port for 3 s delays the error that handle_errors answers with a token.
	handle /slow/latest/api/token {
		reverse_proxy 127.0.0.1:9 {
			lb_try_duration 3s
		}
	}
	abort /broken/*
	respond 401
	handle_errors {
		respond /slow/latest/api/token "token" 200
	}
}
CADDY
on_host docker run -d --name metadata --network unt-registration-plus_public \
  -v /root/metadata.caddy:/etc/caddy/Caddyfile:ro "$caddy" >/dev/null
deploy_with_metadata() { ./remote.sh env "PLANNER_METADATA_URL=http://metadata/$1" ./deploy.sh --revision "$2"; }
check "deploy.sh stops while containers reach instance metadata"
for endpoint in imdsv1 imdsv2 slow; do
  refuses 'containers can reach the instance metadata service' deploy_with_metadata "$endpoint" "$second"
done
ok
check "deploy.sh stops when it cannot run the metadata check"
refuses 'curl exited with 52 for http://metadata/broken/latest/api/token' deploy_with_metadata broken "$second"
grep -q 'cannot run the instance metadata check' "$work/last.log" || failed "$(cat "$work/last.log")"
# Uploads an image made from a Dockerfile on standard input as a release of its own.
craft() {
  docker build -q -t "unt-planner-app:$1" - >/dev/null
  docker tag "unt-planner-ingest:$second" "unt-planner-ingest:$1"
  mkdir -p "$work/aws/s3/rehearsal-bucket/releases/$1"
  docker save "unt-planner-app:$1" "unt-planner-ingest:$1" |
    gzip >"$work/aws/s3/rehearsal-bucket/releases/$1/images.tar.gz"
}
printf 'FROM unt-planner-app:%s\nUSER 0\nRUN rm /usr/bin/curl\nUSER 10001:10001\n' "$second" | craft "$nocurl"
refuses "cannot run the instance metadata check: unt-planner-app:$nocurl has no curl" \
  ./remote.sh ./deploy.sh --revision "$nocurl"
ok
on_host docker rm -f metadata >/dev/null
check "deploy.sh refuses a revision that was never released"
refuses 'no images for revision 0000000 on this host or in the bucket' ./remote.sh ./deploy.sh --revision 0000000
ok

echo "Rollback"
running() { on_host docker inspect --format '{{.Config.Image}}' "$(container app)"; }
check "a failed migration leaves the running planner alone"
printf 'FROM unt-planner-app:%s\nENTRYPOINT ["sh", "-c", "exit 1"]\n' "$second" | craft "$broken"
refuses . ./remote.sh ./deploy.sh --revision "$broken"
[ "$(running)" = "unt-planner-app:$second" ] || failed "$(running) is running"
https "$base/health" >/dev/null || failed "the planner stopped answering"
ok
check "a planner that does not start fails the deployment"
# Migrates like the real image but exits instead of serving.
# shellcheck disable=SC2016 # the container's shell expands $1
printf 'FROM unt-planner-app:%s\nENTRYPOINT ["sh", "-c", "[ \\"$1\\" = migrate ] && exec java -jar /app/planner.jar migrate; echo cannot serve; exit 1", "sh"]\n' \
  "$second" | craft "$crashing"
refuses 'the planner is down; ./release.sh --rollback returns' ./remote.sh ./deploy.sh --revision "$crashing"
grep -qx 'cannot serve' "$work/last.log" || failed "does not show the planner's log"
ok
check "release.sh --rollback returns to the last healthy revision"
succeeds ./release.sh --rollback
[ "$(running)" = "unt-planner-app:$second" ] || failed "$(running) is running"
https "$base/health" >/dev/null || failed "no answer"
ok
check "a rollback after a release that stopped early keeps the running revision"
mkdir "$work/aws/s3/rehearsal-bucket/releases/$torn"
echo damaged >"$work/aws/s3/rehearsal-bucket/releases/$torn/host.tar.gz"
head -c 1000000 "$work/aws/s3/rehearsal-bucket/releases/$second/images.tar.gz" \
  >"$work/aws/s3/rehearsal-bucket/releases/$torn/images.tar.gz"
# The first stops before deploy.sh starts, the second when it loads the images.
refuses 'not in gzip format' env PLANNER_REVISION="$torn" ./release.sh
succeeds ./release.sh --rollback
[ "$(running)" = "unt-planner-app:$second" ] || failed "$(running) is running after the first"
refuses 'unexpected EOF' ./remote.sh ./deploy.sh --revision "$torn"
succeeds ./release.sh --rollback
[ "$(running)" = "unt-planner-app:$second" ] || failed "$(running) is running after the second"
ok
check "after a healthy deployment it returns to the one recorded before it"
[ "$(recorded previous)" = "$first" ] || failed "names another revision"
succeeds ./release.sh --rollback
[ "$(running)" = "unt-planner-app:$first" ] || failed "$(running) is running"
finds_courses || failed "no courses"
ok
# Runs a command that has to wait for the lock, and changes a state file before the lock is free,
# as a deployment that it waits for would.
after_waiting() {
  # shellcheck disable=SC2016 # the instance's shell expands these
  in_release sh -c '
    state=/var/lib/unt-registration-plus file=$1
    shift
    exec 9>"$state/lock"
    flock 9
    "$@" 9>&- &
    tries=0
    until grep -qx flock /proc/[0-9]*/comm 2>/dev/null || [ "$tries" = 300 ]; do
      tries=$((tries + 1))
      sleep 0.1
    done
    echo 0000000 >"$state/$file"
    exec 9>&-
    wait $!' sh "$@"
}
check "what waits for a deployment goes by the revisions that it leaves"
refuses 'no images for revision 0000000' after_waiting deployed ./restore.sh latest
on_host sh -c 'echo "$1" >/var/lib/unt-registration-plus/deployed' sh "$first"
refuses 'no images for revision 0000000' after_waiting previous ./deploy.sh --rollback
[ "$(running)" = "unt-planner-app:$first" ] || failed "$(running) is running"
succeeds after_waiting deployed ./deploy.sh --revision "$second"
[ "$(running)" = "unt-planner-app:$second" ] || failed "$(running) is running"
[ "$(on_host cat /var/lib/unt-registration-plus/previous)" = 0000000 ] || failed "recorded another earlier revision"
ok
bucket=$work/aws/s3/rehearsal-bucket/backups
schema=$(superuser -c 'select version from flyway_schema_history order by installed_rank desc limit 1')
check "a rollback to a planner that cannot read the newer schema fails"
# The same planner with a migration that renames a column and with the new name in its queries.
craft "$newer" <<DOCKERFILE
FROM unt-planner-app:$second AS planner
FROM unt-planner-ingest:$second AS jar
USER 0
COPY --from=planner /app/planner.jar /old.jar
RUN python <<'PYTHON'
import zipfile
with zipfile.ZipFile("/old.jar") as old, zipfile.ZipFile("/new.jar", "w") as new:
    for entry in old.infolist():
        data = old.read(entry)
        if entry.filename.endswith(("/Catalog.class", "/HealthController.class")):
            data = data.replace(b"timing", b"timely")
        new.writestr(entry, data)
    new.writestr("BOOT-INF/classes/db/migration/V9999__rename.sql", "alter table section rename column timing to timely;")
PYTHON
FROM planner
COPY --from=jar /new.jar /app/planner.jar
DOCKERFILE
succeeds ./remote.sh ./deploy.sh --revision "$newer"
finds_courses || failed "the newer planner finds no courses"
refuses "revision $second does not become healthy, so the planner is down" ./release.sh --rollback
grep -q 'The database check failed: .*column "timing" does not exist' "$work/last.log" || failed "$(cat "$work/last.log")"
# What the guide tells readers to look for, and the backup it tells them to restore.
grep -q "has a version (9999) that is newer than the latest available migration ($schema)" "$work/last.log" ||
  failed "the rollback does not mention the newer schema"
grep -q 'stored backups/.*-schema-9999-before-rollback.tar' "$work/last.log" || failed "no backup"
if https "$base/courses?$search" >/dev/null 2>&1; then failed "the migration was not incompatible"; fi
ok
newest_backup() { basename "$(find "$bucket" -name "*-schema-$1" | sort | tail -n 1)"; }
check "a second release after the migration removes the older images"
printf 'FROM unt-planner-app:%s\n' "$newer" | craft "$later"
succeeds ./remote.sh ./deploy.sh --revision "$later"
for image in "unt-planner-app:$second" "unt-planner-ingest:$second"; do
  if on_host docker image inspect "$image" >/dev/null 2>&1; then failed "the instance still has $image"; fi
done
ok
check "a restore with a revision that was never released changes nothing"
refuses 'no images for revision 0000000 on this host or in the bucket' ./remote.sh ./restore.sh latest 0000000
[ "$(running)" = "unt-planner-app:$later" ] || failed "$(running) is running"
finds_courses || failed "no courses"
ok
check "a backup of the older schema, restored with that revision, brings it back"
succeeds ./remote.sh ./restore.sh "$(newest_backup "$schema-*")" "$second"
[ "$(running)" = "unt-planner-app:$second" ] || failed "$(running) is running"
finds_courses || failed "no courses"
ok
check "a restore of a schema that the planner cannot read fails and can be undone"
refuses "revision $second does not work with .*-schema-9999-before-rollback.tar" \
  ./remote.sh ./restore.sh "$(newest_backup 9999-before-rollback.tar)"
succeeds ./remote.sh ./restore.sh "$(newest_backup "$schema-before-restore.tar")"
finds_courses || failed "no courses"
ok
check "the instance keeps the images of two revisions"
[ "$(on_host docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -c '^unt-planner-')" = 4 ] ||
  failed "$(on_host docker image ls)"
ok

echo "Backups"
check "the nightly unit stores a backup with its record of rows"
unit backup || failed "the unit failed"
newest=$(find "$bucket" -name '*-nightly.tar' | sort | tail -n 1)
sections=$(superuser -c 'select count(*) from section')
tar -xOf "$newest" manifest >"$work/manifest"
if [ "$sections" = 0 ] || ! grep -qx "schema $schema" "$work/manifest" ||
  ! grep -qx "rows section $sections" "$work/manifest"; then
  failed "$(cat "$work/manifest")"
fi
ok
check "metrics report memory, disk, the backup, a passing check and the planner"
publish_metrics
grep -qE 'MemoryUsedPercent,Unit=Percent,Value=[0-9.]+ .*DiskUsedPercent,Unit=Percent,Value=[0-9]+ .*BackupAgeHours,Unit=None,Value=0 .*RestoreCheckFailing,Unit=None,Value=0 .*PlannerDown,Unit=None,Value=0$' \
  "$work/aws/metrics.log" || failed "$(cat "$work/aws/metrics.log")"
ok
check "metrics count CloudFront's requests"
# Set on the instance, because Docker on a Mac shows it a change made outside only a second later.
on_host sh -c 'echo 123456.0 >/rehearsal/requests'
publish_metrics
grep -qx 'MetricName=RequestsLastHour,Unit=Count,Value=123456.0' "$work/aws/metrics.log" ||
  failed "$(on_host journalctl -u unt-registration-plus-metrics --no-pager | tail -n 5)"
ok
check "without an edge stack, or when CloudWatch fails, only that count is missing"
# Expects the five other metrics and the reason in the journal.
no_count() {
  publish_metrics
  grep -q BackupAgeHours "$work/aws/metrics.log" || failed "no metrics"
  if grep -q RequestsLastHour "$work/aws/metrics.log"; then failed "$(cat "$work/aws/metrics.log")"; fi
  succeeds ./remote.sh journalctl -u unt-registration-plus-metrics -n 50 --no-pager
  grep -q "$1" "$work/last.log" || failed "no $1 in the journal"
}
on_host rm /rehearsal/requests
no_count InternalServiceFault
on_host mv /rehearsal/ssm/unt-registration-plus/distribution-id /rehearsal/distribution-id
no_count ParameterNotFound
on_host mv /rehearsal/distribution-id /rehearsal/ssm/unt-registration-plus/distribution-id
ok
check "the restore check passes and removes its scratch database"
unit restore-check || failed "$(on_host journalctl -u unt-registration-plus-restore-check --no-pager | tail -n 5)"
[ "$(superuser -c "select count(*) from pg_database where datname not in ('planner', 'postgres', 'template0', 'template1')")" = 0 ] ||
  failed "left a database behind"
ok
check "a backup that lost rows fails the check and raises the alarm metric"
mkdir "$work/damaged"
tar -C "$work/damaged" -xf "$newest"
sed -i.orig -e 's/^rows section .*/rows section 999999/' "$work/damaged/manifest"
# Names have whole seconds, and this one must not replace the real backup.
sleep 1
damaged=$bucket/$(on_host date -u +%Y%m%dT%H%M%SZ)-schema-$schema-nightly.tar
tar -C "$work/damaged" -cf "$damaged" manifest planner.dump
: >"$work/aws/metrics.log"
if unit restore-check 2>/dev/null; then failed "the check passed"; fi
grep -q 'RestoreCheckFailing,Unit=None,Value=1' "$work/aws/metrics.log" || failed "no metric"
head -c 20000 "$newest" >"$damaged"
if unit restore-check 2>/dev/null; then failed "accepted a truncated backup"; fi
rm "$damaged"
unit restore-check || failed "the check does not recover"
ok
check "files that someone added under a later name do not count as the newest"
# They stay for the rebuild below, which restores the latest backup.
future=99991231T235959Z
echo planted >"$bucket/$future-schema-$schema-nightly.tar"
echo planted >"$bucket/zz.tar"
unit restore-check || failed "the check took one"
ok
check "a backup can be downloaded, and uploaded again when the bucket has lost it"
copy=$(basename "$newest")
mkdir "$work/home"
succeeds aws s3 cp "s3://$(./provision.sh show bucket)/backups/$copy" "$work/home/" --region us-east-2
rm "$newest"
succeeds aws s3 cp "$work/home/$copy" "s3://$(./provision.sh show bucket)/backups/" --region us-east-2
succeeds aws s3 ls "s3://$(./provision.sh show bucket)/backups/" --region us-east-2
grep -q " $copy\$" "$work/last.log" || failed "the bucket does not list it"
# On macOS the instance cannot open a file for up to a second after the shared directory got it in
# place of a deleted one, though it already sees the name. S3 has no such delay.
tries=0
until on_host cat "/rehearsal/s3/rehearsal-bucket/backups/$copy" >/dev/null 2>&1; do
  tries=$((tries + 1))
  [ "$tries" -lt 10 ] || failed "the instance cannot read it"
  sleep 1
done
ok
# From the uploaded copy.
check "a restore brings deleted rows back, with roles and privileges"
superuser -c 'set client_min_messages = warning' -c 'truncate section cascade'
[ "$(superuser -c 'select count(*) from section')" = 0 ] || failed "could not delete rows"
succeeds ./remote.sh ./restore.sh "$(basename "$newest")"
[ "$(superuser -c 'select count(*) from section')" = "$sections" ] || failed "rows are missing"
[ "$(psql_as planner_app "$app_password" -At -c "$privileges")" = 0 ] || failed "unexpected table privileges"
app_cannot_write
finds_courses || failed "no courses"
ok

echo "Rotation"
check "a rotated password takes effect when the running revision is deployed again"
deployed=$(recorded deployed)
[ "$deployed" = "$second" ] || failed "names $deployed as the running revision"
succeeds ./provision.sh rotate app-password
previous_app_password=$app_password app_password=$(secret db/app-password)
succeeds ./remote.sh ./deploy.sh --revision "$deployed"
if psql_as planner_app "$previous_app_password" -c 'select 1' >/dev/null 2>&1; then failed "the old password works"; fi
psql_as planner_app "$app_password" -c 'select 1' >/dev/null || failed "the new password does not work"
ok
check "a rotated origin secret takes effect with a release and provision.sh edge"
succeeds ./provision.sh rotate origin-secret
previous_origin_secret=$origin_secret origin_secret=$(secret origin-secret)
refuses 'the instance is healthy, but .* does not answer' env PLANNER_REVISION="$second" ./release.sh
[ "$(direct -H "X-Origin-Secret: $previous_origin_secret" -H 'X-Forwarded-For: 203.0.113.9' http://instance/)" = 403 ] ||
  failed "the old secret works"
succeeds ./provision.sh edge
https "$base/health" >/dev/null || failed "no answer"
ok

echo "Restart"
check "with 2 GB the instance ran out of memory for nothing but that importer"
# The first file counts only the instance's own limit, the second every container's too.
memory=$(on_host sh -c 'cd /sys/fs/cgroup && cat memory.max &&
  awk "\$1 == \"oom\" { print \$2 }" memory.events.local && awk "\$1 == \"oom_kill\" { print \$2 }" memory.events' | tr '\n' ' ')
[ "$memory" = "2147483648 0 1 " ] || failed "limit, times out of memory and kills: $memory"
ok
check "provision.sh edge off stops the public address, and edge returns it"
succeeds ./provision.sh edge off
if https "$base/health" >/dev/null 2>&1; then failed "still answers"; fi
on_host sh -c 'echo 0 >/rehearsal/requests'
publish_metrics
grep -q 'RequestsLastHour,Unit=Count,Value=0$' "$work/aws/metrics.log" || failed "no longer counts requests"
succeeds env PLANNER_REVISION="$second" ./release.sh
grep -q 'is switched off until ./provision.sh edge' "$work/last.log" || failed "$(tail -n 1 "$work/last.log")"
succeeds ./provision.sh edge
https "$base/health" >/dev/null || failed "no answer"
ok
check "everything returns by itself after the instance restarts"
# As if the instance had been off when both timers were due.
on_host touch -d '8 days ago' /var/lib/systemd/timers/stamp-unt-registration-plus-backup.timer \
  /var/lib/systemd/timers/stamp-unt-registration-plus-restore-check.timer
backups=$(find "$bucket" -name '*-nightly.tar' | wc -l) stopped=$(on_host date +%s)
docker restart -t 60 "$instance" >/dev/null
https --retry 60 --retry-delay 2 --retry-all-errors "$base/health" >/dev/null 2>&1 || failed "no answer"
on_host systemctl is-active --quiet unt-registration-plus-backup.timer || failed "the timers did not start"
[ "$(superuser -c 'select count(*) from section')" = "$sections" ] || failed "rows are missing"
ok
check "the backup and restore check it missed run once PostgreSQL is healthy"
tries=0
until [ "$(find "$bucket" -name '*-nightly.tar' | wc -l)" -gt "$backups" ] &&
  [ "$(on_host cut -d ' ' -f 2 /var/lib/unt-registration-plus/restore-check)" -gt "$stopped" ]; do
  tries=$((tries + 1))
  [ "$tries" -lt 60 ] || failed "$(on_host journalctl -b -u 'unt-registration-plus-*' --no-pager | tail -n 10)"
  sleep 2
done
on_host grep -q '^passed ' /var/lib/unt-registration-plus/restore-check || failed "the restore check failed"
ok

echo "Without the planner"
app=$(container app) proxy=$(container proxy)
on_host docker stop -t 30 "$app" >/dev/null
check "the extension can read the proxy's 502, and other sites cannot"
headers 502 -H "Origin: $extension" "$base/courses?$search"
readable
headers 502 -H 'Origin: https://example.com' "$base/courses?$search"
if printf '%s\n' "$response" | grep -qi '^access-control-'; then failed "admits another site"; fi
ok
check "the proxy answers the extension's preflight, so Chrome sends the request"
preflight() {
  headers "$1" -X OPTIONS -H "Origin: $2" -H 'Access-Control-Request-Method: POST' \
    -H 'Access-Control-Request-Headers: content-type' "$base/schedules/preview"
}
preflight 204 "$extension"
readable
for line in 'access-control-allow-methods: GET, POST' 'access-control-allow-headers: Content-Type'; do
  printf '%s\n' "$response" | grep -qix "$line" || failed "lacks $line: $response"
done
preflight 502 https://example.com
if printf '%s\n' "$response" | grep -qi '^access-control-'; then failed "admits another site"; fi
ok
check "a visitor of the website gets a page that says to reload"
headers 502 "https://localhost:$port/planner"
printf '%s\n' "$response" | grep -qix 'content-type: text/html; charset=utf-8' || failed "no page: $response"
grep -q 'Back in a minute' "$work/body" || failed "$(cat "$work/body")"
ok
check "metrics report that the planner is down"
publish_metrics
grep -q 'PlannerDown,Unit=None,Value=1$' "$work/aws/metrics.log" || failed "$(cat "$work/aws/metrics.log")"
ok

echo "Privacy and secrets"
check "a failing request leaves no viewer address in any log"
[ "$(requests 2 4 search 1)" = 502 ] || failed "expected 502"
# Cuts every response off, which Caddy logs with the request unless its filter works.
on_host docker run -d --name cut-off --network unt-registration-plus_edge --network-alias app \
  --entrypoint python "unt-planner-ingest:$second" -c '
import socket
server = socket.create_server(("", 8080))
while True:
    connection = server.accept()[0]
    connection.recv(65536)
    connection.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\npart")
    connection.close()' >/dev/null
sleep 2
requests 2 4 search 1 >/dev/null 2>&1 || true
on_host docker rm -f cut-off >/dev/null
{
  on_host sh -c 'for id in $(docker ps -aq); do docker logs "$id"; done' 2>&1
  on_host journalctl --no-pager
} >"$work/host.log"
grep -q 'aborting with incomplete response' "$work/host.log" || failed "Caddy did not log the error"
if grep -qF -e "$internet." -e "$internet6:" "$work/host.log"; then failed "$(grep -F "$internet." "$work/host.log" | head -n 1)"; fi
ok
check "answers that break off leave nothing of the request in the logs either"
# PostgreSQL's log is left out, because this rehearsal makes it record every statement.
on_host sh -c 'docker logs "$1" && docker logs "$2" && journalctl --no-pager' sh "$proxy" "$app" >"$work/request.log" 2>&1
grep -q 'aborting with incomplete response' "$work/request.log" || failed "searched the wrong logs"
for part in "$course" "term=$term" api/v1/courses api/v1/schedules "$extension" curl/ X-Forwarded-For; do
  if grep -qiF "$part" "$work/request.log"; then failed "$part: $(grep -iF "$part" "$work/request.log" | head -n 1)"; fi
done
ok
check "no password reaches PostgreSQL's log"
grep -q 'statement: ALTER ROLE planner_app PASSWORD' "$work/host.log" || failed "roles.sql was not logged"
for value in "$owner_password" "$previous_app_password" "$app_password" "$ingest_password"; do
  if grep -qF "$value" "$work/host.log"; then failed "found a password"; fi
done
ok
check "no secret appears in output, AWS CLI arguments or files on the instance"
for value in "$owner_password" "$previous_app_password" "$app_password" "$ingest_password" \
  "$previous_origin_secret" "$origin_secret"; do
  if grep -qF "$value" "$work/output.log" "$work/aws/calls.log" "$work/host.log"; then failed "printed or passed as an argument"; fi
  if on_host grep -rqF "$value" /opt /etc /root /home /tmp /var/lib/unt-registration-plus /var/log; then failed "stored"; fi
done
ok

echo "Rebuild from nothing"
started=$(date +%s)
check "host --replace-instance replaces the instance though the image is the same"
succeeds ./provision.sh host --replace-instance
[ "$(./provision.sh show instance)" = i-2 ] || failed "kept the instance"
[ "$(secret db/app-password)" = "$app_password" ] || failed "the secrets changed"
docker rm -f "$instance" >/dev/null
docker volume rm "$name-docker" "$name-containerd" >/dev/null
start_instance i-2
ok
check "a release to it succeeds while the address still leads to the old one"
succeeds env PLANNER_REVISION="$second" ./release.sh
grep -q 'still leads to the old one' "$work/last.log" || failed "$(tail -n 1 "$work/last.log")"
if https "$base/health" >/dev/null 2>&1; then failed "the address answers before provision.sh edge"; fi
ok
check "the latest backup brings the catalog back"
succeeds ./remote.sh ./restore.sh latest
[ "$(superuser -c 'select count(*) from section')" = "$sections" ] || failed "rows are missing"
ok
check "provision.sh edge moves the same address to the new instance"
succeeds ./provision.sh edge
grep -q '"OriginSlot": "B"' "$work/aws/stacks/unt-registration-plus-edge.json" || failed "kept the VPC origin"
finds_courses || failed "no courses"
ok
check "provision.sh domain names the website, and a release waits for its DNS records"
refuses 'a certificate in us-east-1' ./provision.sh domain planner.invalid arn:aws:acm:us-east-2:1:certificate/1
succeeds ./provision.sh domain planner.invalid arn:aws:acm:us-east-1:1:certificate/1
[ "$(./provision.sh show site)" = https://planner.invalid ] || failed "$(./provision.sh show site)"
[ "$(./provision.sh show url)" = "https://localhost:$port" ] || failed "the extension's address changed"
refuses 'planner.invalid does not lead to the planner yet' env PLANNER_REVISION="$second" ./release.sh
ok
echo "  took $(($(date +%s) - started)) s"
echo "Deployment rehearsal passed: $passed checks"
