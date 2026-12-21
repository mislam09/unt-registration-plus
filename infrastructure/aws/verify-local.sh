#!/bin/sh
# Rehearse a deployment on one machine. A PostgreSQL container that rejects non-TLS
# connections stands in for RDS, and a stub aws command stands in for SSM Parameter Store.
# The script checks that deploy.sh refuses a group-readable settings file or one whose setting
# the environment overrides, and that Compose gives every service a verify-full connection. It
# applies roles.sql as a non-superuser administrator, runs deploy.sh behind Caddy's local CA
# and imports the demo as the ingest role through deploy.sh compose. It checks that deploy.sh
# refuses to deploy while a stand-in instance metadata service is reachable or the check
# cannot run, redeploys an image without the migrate command, checks that deploy.sh compose
# refuses to run that image as the migrate service but runs other commands, and that it
# refuses an image missing from the host, redeploys the revision it built, rotates the app
# role's password and redeploys again. It then checks HTTPS reads, schedule generation,
# credentials, database privileges, that no password reaches the database server, rate
# limiting through the proxy, that slowly sent request bodies leave the planner answering and
# are dropped after 30 s, and browser headers on error responses.
# Needs Docker Engine 27 or later and python3.
# The disposable Compose project and its volumes are removed on exit. VERIFY_PROJECT,
# VERIFY_HTTP_PORT and VERIFY_HTTPS_PORT choose the project prefix and host ports.
set -eu
cd "$(dirname "$0")"
here=$(pwd)
# Colima shares only the home directory by default, not the system temp directory.
work=$(mktemp -d "$here/.verify.XXXXXX")
suffix=$(printf '%s' "${work##*.}" | tr '[:upper:]' '[:lower:]')
export COMPOSE_PROJECT_NAME="${VERIFY_PROJECT:-planner-deploy-verify}-$suffix"
revision=verify-$suffix
export PLANNER_BUILD_REVISION=$revision PROXY_BIND=127.0.0.1
# Compose prefers exported variables to the settings file, so a shell that exported the root
# .env for local development would replace its DB_PORT. Clear every setting the file below
# defines, the others that deploy.sh or Compose read, and those that change which files
# Compose reads, so the rehearsal always tests its own settings.
unset PLANNER_DOMAIN HTTP_PORT HTTPS_PORT DB_HOST DB_PORT DB_NAME PGSSLMODE DB_CA_FILE \
  MIGRATION_DB_USER APP_DB_USER INGEST_DB_USER MIGRATION_DB_PASSWORD APP_DB_PASSWORD \
  INGEST_DB_PASSWORD MIGRATION_DB_PASSWORD_PARAMETER APP_DB_PASSWORD_PARAMETER \
  INGEST_DB_PASSWORD_PARAMETER PLANNER_IMAGE INGEST_IMAGE PLANNER_METADATA_URL COMPOSE_PROFILES \
  COMPOSE_ENV_FILES COMPOSE_DISABLE_ENV_FILE COMPOSE_PATH_SEPARATOR
export COMPOSE_FILE="$here/compose.yaml:$work/db.yaml"
export PLANNER_ENV_FILE="$work/verify.env" PLANNER_STATE_FILE="$work/deployed"
https_port=${VERIFY_HTTPS_PORT:-18443}
ca_name=$revision-ca.pem
unlabelled=$COMPOSE_PROJECT_NAME-unlabelled nocurl=$COMPOSE_PROJECT_NAME-nocurl

# Through deploy.sh, so every Compose call resolves the SSM passwords the way operators do.
compose() { "$here/deploy.sh" compose "$@"; }
cleanup() {
  status=$?
  [ "$status" -eq 0 ] || compose logs --tail 30 app proxy >&2 2>/dev/null || true
  compose --profile tools down -v --remove-orphans >/dev/null 2>&1 || true
  docker image rm "unt-planner-app:$unlabelled" "unt-planner-ingest:$unlabelled" \
    "unt-planner-app:$nocurl" "unt-planner-ingest:$nocurl" \
    "unt-planner-app:$revision" "unt-planner-ingest:$revision" >/dev/null 2>&1 || true
  rm -rf "$work" "certs/$ca_name"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
secret() { od -An -N18 -tx1 /dev/urandom | tr -d ' \n'; }
check() { printf '  %-58s' "$1"; }
failed() {
  echo "failed: $*" >&2
  exit 1
}
# Runs a command with its output in a file, stops it after the limit and returns its status.
limited() {
  limit=$1 log=$2
  shift 2
  "$@" >"$log" 2>&1 &
  pid=$!
  (
    n=0
    while [ "$n" -lt "$limit" ]; do sleep 1 && n=$((n + 1)); done
    kill "$pid"
  ) 2>/dev/null &
  watchdog=$!
  status=0
  wait "$pid" || status=$?
  kill "$watchdog" 2>/dev/null || true
  # Reaping the watchdog keeps some shells from reporting its termination.
  wait "$watchdog" 2>/dev/null || true
  return "$status"
}
# Fails unless the command succeeds within the limit.
within() {
  limited "$@" && return
  shift 2
  failed "$* did not succeed within $limit s: $(tail -n 5 "$log")"
}
command -v python3 >/dev/null || failed "python3 is required"

admin_password=$(secret) owner_password=$(secret) app_password=$(secret) ingest_password=$(secret)
# Passwords stay blank in the settings file, so deploy.sh must read them through "aws ssm".
mkdir -p "$work/bin" "$work/ssm"
printf %s "$owner_password" >"$work/ssm/owner-password"
printf %s "$app_password" >"$work/ssm/app-password"
printf %s "$ingest_password" >"$work/ssm/ingest-password"
cat >"$work/bin/aws" <<STUB
#!/bin/sh
while [ \$# -gt 0 ] && [ "\$1" != --name ]; do shift; done
cat "$work/ssm/\$(basename "\$2")"
STUB
chmod 700 "$work/bin/aws"
PATH="$work/bin:$PATH"
# Quoted values check that deploy.sh reads the settings file the way Compose does.
cat >"$work/verify.env" <<SETTINGS
PLANNER_DOMAIN="localhost"
HTTP_PORT=${VERIFY_HTTP_PORT:-18480}
HTTPS_PORT='$https_port'
DB_HOST=db
DB_PORT=5432
DB_NAME=planner
PGSSLMODE=verify-full
DB_CA_FILE=$ca_name
MIGRATION_DB_USER=planner_owner
APP_DB_USER=planner_app
INGEST_DB_USER=planner_ingest
MIGRATION_DB_PASSWORD=
APP_DB_PASSWORD=
INGEST_DB_PASSWORD=
MIGRATION_DB_PASSWORD_PARAMETER=/verify/owner-password
APP_DB_PASSWORD_PARAMETER=/verify/app-password
INGEST_DB_PASSWORD_PARAMETER=/verify/ingest-password
SETTINGS
chmod 640 "$work/verify.env"
check "deploy.sh refuses a group-readable settings file"
"$here/deploy.sh" compose config --quiet 2>&1 | grep -q 'must not be accessible to group or others' ||
  failed "accepted mode 640"
echo ok
chmod 600 "$work/verify.env"
check "deploy.sh refuses a setting the environment overrides"
for port in 5437 ''; do
  DB_PORT=$port "$here/deploy.sh" compose config --quiet 2>&1 |
    grep -q 'the environment sets DB_PORT, but .* gives it another value' ||
    failed "accepted an exported DB_PORT of '$port'"
done
echo ok

echo "Creating a private CA and a server certificate for host db"
mkdir -p "$work/tls" certs
(
  cd "$work/tls"
  openssl req -x509 -new -nodes -newkey rsa:2048 -days 2 -subj /CN=planner-verify-ca \
    -keyout ca.key -out ca.pem 2>/dev/null
  openssl req -new -nodes -newkey rsa:2048 -subj /CN=db -keyout server.key -out server.csr 2>/dev/null
  printf 'subjectAltName=DNS:db,DNS:localhost\nextendedKeyUsage=serverAuth\n' >ext
  openssl x509 -req -days 2 -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial \
    -extfile ext -out server.crt 2>/dev/null
  printf 'local all all trust\nhostssl all all all scram-sha-256\nhostnossl all all all reject\n' >hba.conf
  printf "CREATE ROLE rds_admin LOGIN CREATEROLE CREATEDB PASSWORD '%s';\nCREATE DATABASE planner OWNER rds_admin;\n" \
    "$admin_password" >admin.sql
  chmod 644 ./*
)
cp "$work/tls/ca.pem" "certs/$ca_name"

# Stands in for an instance metadata service that containers can reach: /imdsv1 answers
# without a token, /imdsv2 hands out tokens, /slow hands them out after about 3 s, /broken
# closes connections without answering, and everything else is refused.
cat >"$work/metadata.caddy" <<'CADDY'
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
chmod 644 "$work/metadata.caddy"
proxy_image=$(sed -n 's/^ *image: \(caddy:[^ ]*\)$/\1/p' compose.yaml)

# The one-hour refill makes the per-client limit checks deterministic: after a burst of 30,
# every further scheduling request, or catalog read, from the same client must get 429.
cat >"$work/db.yaml" <<EOF
services:
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_PASSWORD: $(secret)
    volumes:
      - $work/tls:/tls:ro
      - $work/tls/admin.sql:/docker-entrypoint-initdb.d/admin.sql:ro
    entrypoint:
      - /bin/sh
      - -c
      - >-
        install -d -o postgres -m 700 /ssl &&
        install -o postgres -m 600 /tls/server.key /ssl/server.key &&
        install -o postgres -m 644 /tls/server.crt /tls/hba.conf /ssl/ &&
        exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/ssl/server.crt
        -c ssl_key_file=/ssl/server.key -c hba_file=/ssl/hba.conf
        -c shared_preload_libraries=pg_stat_statements -c log_statement=all
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 2s
      retries: 30
  app:
    depends_on:
      db:
        condition: service_healthy
    environment:
      PLANNER_SCHEDULE_CLIENT_INTERVAL: 1h
      PLANNER_SCHEDULE_CLIENT_BURST: 30
      PLANNER_CATALOG_CLIENT_INTERVAL: 1h
      PLANNER_CATALOG_CLIENT_BURST: 30
  metadata:
    image: $proxy_image
    volumes:
      - $work/metadata.caddy:/etc/caddy/Caddyfile:ro
EOF

check "Compose gives every service a verify-full connection"
# Rendered through deploy.sh, as every Compose call is, so the values are the ones it passes on.
"$here/deploy.sh" compose --profile tools config --format json | python3 -c '
import json, sys
services, ca = json.load(sys.stdin)["services"], "/certs/" + sys.argv[1]
url = "jdbc:postgresql://db:5432/planner?sslmode=verify-full&sslrootcert=" + ca
expected = {"DB_HOST": "db", "DB_PORT": "5432", "DB_NAME": "planner", "PGSSLMODE": "verify-full",
            "PGSSLROOTCERT": ca}
wrong = [name for name in ("migrate", "app") if services[name]["environment"]["JDBC_URL"] != url]
wrong += ["ingest " + key for key, value in expected.items()
          if services["ingest"]["environment"][key] != value]
if wrong:
    sys.exit("unexpected " + ", ".join(wrong))
' "$ca_name" || failed "the rendered connections differ from the settings file"
echo ok

echo "Starting PostgreSQL with TLS required"
compose up -d --wait db >/dev/null
# Passwords reach psql through the environment, never through command-line arguments.
psql_as() (
  user=$1 PGPASSWORD=$2
  export PGPASSWORD
  shift 2
  compose exec -T -e PGPASSWORD db psql -X -q -v ON_ERROR_STOP=1 \
    "host=db dbname=planner user=$user sslmode=verify-full sslrootcert=/tls/ca.pem" "$@"
)
# The database server logs every statement and records them in pg_stat_statements, so the
# checks below can show that roles.sql sends it no password.
verifier() { printf %s "$1" | python3 scram-verifier.py; }
roles() (
  export PGPASSWORD="$admin_password" PLANNER_OWNER_VERIFIER="$1" PLANNER_APP_VERIFIER="$2" \
    PLANNER_INGEST_VERIFIER="$3"
  compose exec -T -e PGPASSWORD -e PLANNER_OWNER_VERIFIER -e PLANNER_APP_VERIFIER \
    -e PLANNER_INGEST_VERIFIER db psql -X -q \
    "host=db dbname=planner user=rds_admin sslmode=verify-full sslrootcert=/tls/ca.pem" -f - <roles.sql
)
# Changes one role's password with rotate-role.sql, as an operator would.
rotate() (
  export PGPASSWORD="$admin_password" PLANNER_ROLE="$1" PLANNER_VERIFIER="$2"
  compose exec -T -e PGPASSWORD -e PLANNER_ROLE -e PLANNER_VERIFIER db psql -X -q \
    "host=db dbname=planner user=rds_admin sslmode=verify-full sslrootcert=/tls/ca.pem" -f - <rotate-role.sql
)
# Runs roles or rotate with the given arguments and fails unless it exits with the message.
refuses() {
  message=$1
  shift
  if "$@" >"$work/sql.log" 2>&1; then failed "$1 succeeded"; fi
  grep -q "$message" "$work/sql.log" || failed "unexpected $1 output: $(cat "$work/sql.log")"
}
owner_verifier=$(verifier "$owner_password") app_verifier=$(verifier "$app_password")
ingest_verifier=$(verifier "$ingest_password")
check "roles.sql refuses a blank verifier or a password"
refuses 'to the output of scram-verifier.py' roles "$owner_verifier" "" "$ingest_verifier"
refuses 'to the output of scram-verifier.py' roles "$owner_verifier" "$app_password" "$ingest_verifier"
[ "$(psql_as rds_admin "$admin_password" -At -c \
  "select count(*) from pg_roles where rolname like 'planner%'")" = 0 ] || failed "roles created"
echo ok
roles "$owner_verifier" "$app_verifier" "$ingest_verifier"
check "roles.sql refuses to run again and keeps the passwords"
refuses 'the planner roles already exist' roles "$(verifier "$(secret)")" "$(verifier "$(secret)")" \
  "$(verifier "$(secret)")"
psql_as planner_app "$app_password" -c 'select 1' >/dev/null
echo ok

echo "Running deploy.sh"
./deploy.sh

echo "Importing the demo catalog as planner_ingest through deploy.sh compose"
./deploy.sh compose --profile tools run --rm ingest demo

check "deploy.sh stops while containers reach instance metadata"
compose up -d metadata >/dev/null 2>&1
for endpoint in imdsv1 imdsv2 slow; do
  if PLANNER_METADATA_URL=http://metadata/$endpoint ./deploy.sh --revision "$revision" \
    >"$work/metadata.log" 2>&1; then
    failed "deployed while $endpoint metadata was reachable"
  fi
  grep -q 'containers can reach the instance metadata service' "$work/metadata.log" ||
    failed "unexpected deploy.sh output: $(tail -n 3 "$work/metadata.log")"
done
PLANNER_METADATA_URL=http://metadata/required ./deploy.sh --revision "$revision" \
  >"$work/metadata.log" 2>"$work/metadata.err" ||
  failed "refused a service that requires tokens: $(tail -n 3 "$work/metadata.err")"
grep -q '^deploy: warning: checking PLANNER_METADATA_URL=http://metadata/required instead' \
  "$work/metadata.err" || failed "no warning about PLANNER_METADATA_URL on standard error"
echo ok
check "deploy.sh stops when it cannot run the metadata check"
printf 'FROM unt-planner-app:%s\nUSER 0\nRUN rm /usr/bin/curl\nUSER 10001:10001\n' "$revision" |
  docker build -q -t "unt-planner-app:$nocurl" - >/dev/null
docker tag "unt-planner-ingest:$revision" "unt-planner-ingest:$nocurl"
if ./deploy.sh --revision "$nocurl" >"$work/metadata.log" 2>&1; then
  failed "deployed an image without curl"
fi
grep -q "cannot run the instance metadata check: unt-planner-app:$nocurl has no curl" "$work/metadata.log" ||
  failed "unexpected deploy.sh output: $(tail -n 3 "$work/metadata.log")"
if PLANNER_METADATA_URL=http://metadata/broken ./deploy.sh --revision "$revision" \
  >"$work/metadata.log" 2>&1; then
  failed "deployed although curl failed"
fi
grep -q 'curl exited with 52 for http://metadata/broken/latest/api/token' "$work/metadata.log" &&
  grep -q 'cannot run the instance metadata check' "$work/metadata.log" ||
  failed "unexpected deploy.sh output: $(tail -n 3 "$work/metadata.log")"
[ "$(docker inspect --format '{{.Config.Image}}' "$(compose ps -q app)")" = "unt-planner-app:$revision" ] ||
  failed "the deployed app changed"
echo ok

# Images built before the migrate command ignore their arguments, start the web server and
# migrate at startup as the app role whatever PLANNER_FLYWAY_MODE says. A copy of this
# revision that drops its arguments, selects migrate mode on its command line, which takes
# precedence over the environment, and lacks the label stands in for one.
echo "Redeploying an image that predates the migrate command"
container=$(docker create "unt-planner-app:$revision")
docker commit --change 'LABEL dev.untplanner.migrate-command=""' \
  --change 'ENTRYPOINT ["sh", "-c", "exec java -XX:MaxRAMPercentage=70 -jar /app/planner.jar --planner.flyway.mode=migrate"]' \
  "$container" "unt-planner-app:$unlabelled" >/dev/null
docker rm "$container" >/dev/null
docker tag "unt-planner-ingest:$revision" "unt-planner-ingest:$unlabelled"
within 300 "$work/unlabelled.log" ./deploy.sh --revision "$unlabelled"
grep -q 'predates the migrate command; skipping the migration step' "$work/unlabelled.log" ||
  failed "deploy.sh did not skip the migration step"
check "the older image migrated at startup as planner_app"
compose logs --no-log-prefix app 2>&1 | grep -q 'is up to date. No migration necessary' ||
  failed "the app did not run Flyway migrate"
echo ok
# Fails unless the command fails within a minute with the message.
fails_with() {
  message=$1
  shift
  if limited 60 "$work/migrate.log" "$@"; then failed "$* succeeded"; fi
  grep -q "$message" "$work/migrate.log" || failed "unexpected output from $*: $(tail -n 3 "$work/migrate.log")"
}
refused="unt-planner-app:$unlabelled predates the migrate command"
{ cat "$PLANNER_ENV_FILE" && echo 'COMPOSE_PROFILES="tools"'; } >"$work/profiles.env"
chmod 600 "$work/profiles.env"
check "deploy.sh compose refuses it as the migrate service"
fails_with "$refused" ./deploy.sh compose --profile tools run --rm migrate
# Dry runs, so that a command the check misses changes nothing.
fails_with "$refused" ./deploy.sh compose -p "$COMPOSE_PROJECT_NAME" --profile tools --dry-run up -d
fails_with "$refused" ./deploy.sh compose '--profile=*' --dry-run create
fails_with "$refused" ./deploy.sh compose --dry-run scale migrate=1
fails_with "$refused" env COMPOSE_PROFILES='other, tools' ./deploy.sh compose --dry-run watch
fails_with "$refused" env PLANNER_ENV_FILE="$work/profiles.env" ./deploy.sh compose --dry-run up -d
echo ok
check "deploy.sh compose runs other commands with it"
within 60 "$work/migrate.log" ./deploy.sh compose --profile tools pull --policy missing migrate
within 60 "$work/migrate.log" env PLANNER_ENV_FILE="$work/profiles.env" \
  ./deploy.sh compose --profile tools run --rm ingest --help
within 60 "$work/migrate.log" env PLANNER_ENV_FILE="$work/profiles.env" \
  ./deploy.sh compose --profile other --dry-run up -d --no-deps app
echo ok
check "deploy.sh compose refuses an image missing from the host"
fails_with "unt-planner-app:$unlabelled-absent is not on this host; pull it first" \
  env PLANNER_IMAGE="unt-planner-app:$unlabelled-absent" ./deploy.sh compose --profile tools run --rm migrate
echo ok
check "the migrate service runs the image named by PLANNER_IMAGE"
within 120 "$work/migrate.log" env PLANNER_IMAGE="unt-planner-app:$revision" \
  ./deploy.sh compose --profile tools run --rm migrate
grep -q 'is up to date. No migration necessary' "$work/migrate.log" || failed "no migration run"
echo ok

echo "Redeploying revision $revision without building"
./deploy.sh --revision "$revision"

check "rotate-role.sql refuses a password or another role"
refuses 'to the output of scram-verifier.py' rotate planner_app "$app_password"
refuses 'to the output of scram-verifier.py' rotate rds_admin "$(verifier "$(secret)")"
echo ok
check "rotate-role.sql replaces the app role's password"
previous_app_password=$app_password app_password=$(secret)
printf %s "$app_password" >"$work/ssm/app-password"
rotate planner_app "$(verifier "$app_password")"
if psql_as planner_app "$previous_app_password" -c 'select 1' >/dev/null 2>&1; then
  failed "the previous password still works"
fi
psql_as planner_app "$app_password" -c 'select 1' >/dev/null
echo ok

echo "Redeploying revision $revision with the new app password"
./deploy.sh --revision "$revision"
check "the redeployed app received the new password"
docker inspect "$(compose ps -q app)" | grep -qF "\"POSTGRES_PASSWORD=$app_password\"" ||
  failed "the app kept the previous password"
echo ok

cacert="$work/caddy-root.crt"
compose exec -T proxy cat /data/caddy/pki/authorities/local/root.crt >"$cacert"
https() {
  curl -fsS --resolve "localhost:$https_port:127.0.0.1" --cacert "$cacert" "$@"
}
base="https://localhost:$https_port/api/v1"
printf '%s' '{"groups":[{"slots":[{"id":1,"open":true,"preferred":false,"timing":"scheduled",
  "times":[{"day":3,"start":640,"end":810,"zone":2}]}],"options":[[1]]}],"limit":1,
  "preferences":{"travelMinutes":20,"earliest":540,"latest":1020,"openOnly":true,
  "minimizeGaps":true,"fewerDays":false,"fewerTransfers":false,"shorterDays":false,
  "preferredInstructors":[],"pinned":[],"excluded":[],"blocked":[]}}' >"$work/preview.json"
# Prints the status code of a preview request sent with the given X-Forwarded-For value.
preview() {
  curl -sS -o /dev/null -w '%{http_code}' --resolve "localhost:$https_port:127.0.0.1" \
    --cacert "$cacert" -H 'Content-Type: application/json' -H "X-Forwarded-For: $1" \
    --data-binary "@$work/preview.json" "$base/schedules/preview"
}
# Prints the status code of a course search sent with the given X-Forwarded-For value.
search() {
  curl -sS -o /dev/null -w '%{http_code}' --resolve "localhost:$https_port:127.0.0.1" \
    --cacert "$cacert" -H "X-Forwarded-For: $1" "$base/courses?term=demo-2027&q=CSCE"
}
# Requests with the given curl arguments and checks the status and every browser header.
headers() {
  status=$1
  shift
  response=$(curl -sS -o /dev/null -D - --resolve "localhost:$https_port:127.0.0.1" \
    --cacert "$cacert" "$@" | tr -d '\r')
  printf '%s\n' "$response" | head -n 1 | grep -q "^HTTP/[0-9.]* $status" ||
    failed "expected $status, got $(printf '%s\n' "$response" | head -n 1)"
  for name in strict-transport-security content-security-policy x-content-type-options \
    cross-origin-opener-policy cross-origin-resource-policy permissions-policy referrer-policy; do
    [ "$(printf '%s\n' "$response" | grep -ci "^$name:")" = 1 ] || failed "$status response lacks one $name"
  done
}

echo "Checks"
check "deploy.sh compose uses the deployed images"
./deploy.sh compose --profile tools config --images | grep -qx "unt-planner-ingest:$revision" ||
  failed "ingest image is not unt-planner-ingest:$revision"
echo ok
check "HTTPS course search returns demo sections"
https "$base/courses?term=demo-2027&q=CSCE%201030" | grep -q '"classNumber":"11001"' ||
  failed "no demo section"
echo ok
check "HTTPS schedule generation returns plans"
https -H 'Content-Type: application/json' "$base/schedules/generate" -d '{"term":"demo-2027",
  "courses":["CSCE 1030","MATH 1710"],"limit":3,"preferences":{"travelMinutes":20,"earliest":480,
  "latest":1200,"openOnly":false,"minimizeGaps":true,"fewerDays":false,"fewerTransfers":true,
  "shorterDays":true,"preferredInstructors":[],"pinned":[],"excluded":[],"blocked":[]}}' |
  grep -q '"plans":\[{' || failed "no plans"
echo ok
check "the app container holds only planner_app credentials"
app_config=$(docker inspect "$(compose ps -q app)")
printf '%s' "$app_config" | grep -q '"DB_USER=planner_app"' || failed "app does not run as planner_app"
printf '%s' "$app_config" | grep -q '"PLANNER_FLYWAY_MODE=validate"' || failed "app may migrate"
if printf '%s' "$app_config" | grep -q -e "$owner_password" -e planner_owner -e '"FLYWAY_'; then
  failed "app container configuration names the owner"
fi
echo ok
check "migrations ran as planner_owner"
[ "$(psql_as planner_app "$app_password" -At -c "select count(*) > 0 and
  count(*) filter (where installed_by <> 'planner_owner') = 0 from flyway_schema_history")" = t ] ||
  failed "schema history lists another installer"
echo ok
check "planner_app reads dates, credit ranges and grade coverage"
psql_as planner_app "$app_password" -At -c "select count(starts), count(ends) from meeting" \
  -c "select count(credits_max) from offering" \
  -c "select count(students) from grade_coverage" >/dev/null
echo ok
check "planner_app sessions use TLS"
[ "$(psql_as planner_app "$app_password" -At -c \
  "select count(*) from pg_stat_ssl s join pg_stat_activity a using (pid)
   where a.usename = 'planner_app' and not s.ssl")" = 0 ] || failed "plaintext session"
echo ok
check "table privileges: app reads, ingest writes rows only"
[ "$(psql_as planner_app "$app_password" -At -c "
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
        and has_table_privilege('planner_ingest', c.oid, 'DELETE') end)")" = 0 ] ||
  failed "unexpected table privileges"
echo ok
check "planner_app cannot write"
if psql_as planner_app "$app_password" -c \
  "insert into source values ('probe', 'probe', 'synthetic', null)" 2>/dev/null; then
  failed "insert succeeded"
fi
echo ok
check "only the owner can run functions it creates"
[ "$(psql_as planner_owner "$owner_password" -At -c begin \
  -c 'create function probe() returns text language sql security definer as $$ select current_user::text $$' \
  -c "select has_function_privilege('planner_app', 'probe()', 'EXECUTE')
    or has_function_privilege('planner_ingest', 'probe()', 'EXECUTE')" -c rollback)" = f ] ||
  failed "another role can run a new function"
echo ok
check "planner_ingest cannot change the schema or its history"
if psql_as planner_ingest "$ingest_password" -c "create table probe (id int)" 2>/dev/null; then
  failed "create table succeeded"
fi
if psql_as planner_ingest "$ingest_password" -c \
  "update flyway_schema_history set success = success" 2>/dev/null; then
  failed "schema history update succeeded"
fi
echo ok
check "no password reaches the database server"
statements=$(compose exec -T db psql -X -q -At -U postgres -d postgres \
  -c 'create extension if not exists pg_stat_statements' -c 'select query from pg_stat_statements')
printf '%s\n' "$statements" | grep -q '^CREATE ROLE planner_app LOGIN PASSWORD' ||
  failed "pg_stat_statements did not record roles.sql"
server_log=$(compose logs --no-log-prefix db 2>&1)
# grep reads all of its input here, so printf never writes to a closed pipe.
printf '%s\n' "$server_log" | grep 'statement: CREATE ROLE planner_app' >/dev/null || failed "roles.sql was not logged"
printf '%s\n' "$server_log" | grep 'statement: ALTER ROLE "planner_app" PASSWORD' >/dev/null ||
  failed "rotate-role.sql was not logged"
for password in "$owner_password" "$previous_app_password" "$app_password" "$ingest_password"; do
  if printf '%s\n%s\n' "$statements" "$server_log" | grep -qF -e "$password"; then
    failed "a password appears in pg_stat_statements or the server log"
  fi
done
echo ok
check "non-TLS connections are rejected"
if PGPASSWORD=$app_password compose exec -T -e PGPASSWORD db psql -X \
  "host=db dbname=planner user=planner_app sslmode=disable" -c 'select 1' >/dev/null 2>&1; then
  failed "plaintext connection accepted"
fi
echo ok
check "the Compose network has IPv6 enabled"
[ "$(docker network inspect "${COMPOSE_PROJECT_NAME}_default" --format '{{.EnableIPv6}}')" = true ] ||
  failed "IPv6 disabled"
echo ok
check "the app publishes no port"
[ -z "$(docker port "$(compose ps -q app)")" ] || failed "app port published"
echo ok
check "rotating X-Forwarded-For still gets 429 after the burst"
admitted=0 code=
for i in $(seq 1 40); do
  code=$(preview "198.51.100.$i")
  [ "$code" != 200 ] || admitted=$((admitted + 1))
done
[ "$code" = 429 ] && [ "$admitted" -le 30 ] || failed "$admitted admitted, last status $code"
echo ok
check "a spoofed X-Forwarded-For does not reset the limit"
[ "$(preview 203.0.113.9)" = 429 ] && [ "$(preview 10.1.2.3)" = 429 ] || failed "spoofed client admitted"
echo ok
check "another client reaching Caddy has its own limit"
# Over IPv6 this container and connections forwarded from the host can share the network's
# one /64, which the planner counts as one client.
code=$(docker run --rm --network "${COMPOSE_PROJECT_NAME}_default" -v "$cacert:/ca.crt:ro" \
  -v "$work/preview.json:/preview.json:ro" --entrypoint curl "unt-planner-app:$revision" -4 -sS \
  -o /dev/null -w '%{http_code}' --connect-to localhost:443:proxy:443 --cacert /ca.crt \
  -H 'Content-Type: application/json' --data-binary @/preview.json \
  https://localhost/api/v1/schedules/preview)
[ "$code" = 200 ] || failed "got $code"
echo ok
check "browser headers on success and error responses"
headers 200 "$base/health"
headers 404 "$base/missing"
# Tomcat rejects an encoded slash before any servlet runs.
headers 400 "$base/courses%2Fx"
printf '%s\n' "$response" | grep -qi '^content-type: text/html' || failed "400 did not come from Tomcat"
headers 429 -H 'Content-Type: application/json' --data-binary "@$work/preview.json" \
  "$base/schedules/preview"
# Caddy rejects a body over 512 KB itself, so its fallback policy applies.
head -c 600000 /dev/zero | tr '\0' ' ' >"$work/large.json"
headers 413 -H 'Content-Type: application/json' --data-binary "@$work/large.json" \
  "$base/schedules/preview"
printf '%s\n' "$response" | grep -qi "^content-security-policy: default-src 'none'" ||
  failed "413 did not come from Caddy"
echo ok
check "catalog reads have their own limit"
# This client has used up its scheduling burst but only two catalog reads, the search and the 404.
[ "$(search 198.51.100.1)" = 200 ] || failed "catalog read refused"
echo ok
check "rotating X-Forwarded-For still gets 429 for reads"
# Counting the three reads above, the client may have 30 admitted in all.
admitted=3 code=
for i in $(seq 2 40); do
  code=$(search "198.51.100.$i")
  [ "$code" != 200 ] || admitted=$((admitted + 1))
done
[ "$code" = 429 ] && [ "$admitted" -le 30 ] || failed "$admitted admitted, last status $code"
echo ok
check "a spoofed X-Forwarded-For does not reset the read limit"
[ "$(search 203.0.113.9)" = 429 ] && [ "$(search 10.1.2.3)" = 429 ] || failed "spoofed client admitted"
echo ok
check "health checks are not limited"
https "$base/health" >/dev/null
echo ok
check "slowly sent request bodies leave the planner answering"
# A hundred connections, more than the planner's 64 request threads, each send a scheduling
# request's headers and then one byte of its body every two seconds until the proxy answers
# or closes the connection. The script then writes how many are still open and when.
python3 - "$https_port" "$cacert" "$work/slow" <<'SLOW' &
import select, socket, ssl, sys, time
port, cafile, prefix = int(sys.argv[1]), sys.argv[2], sys.argv[3]
context = ssl.create_default_context(cafile=cafile)
def ended(connection):
    # TLS 1.3 session tickets also make a connection readable, without a response or an end.
    connection.setblocking(False)
    try:
        connection.recv(1024)
        return True
    except ssl.SSLWantReadError:
        return False
    except OSError:
        return True
    finally:
        connection.setblocking(True)
connections = []
for _ in range(100):
    connection = context.wrap_socket(socket.create_connection(("127.0.0.1", port)), server_hostname="localhost")
    connection.sendall(b"POST /api/v1/schedules/preview HTTP/1.1\r\nHost: localhost\r\n"
                       b"Content-Type: application/json\r\nContent-Length: 200000\r\n\r\n{")
    connections.append(connection)
started = time.monotonic()
open(prefix + ".ready", "w").close()
while connections and time.monotonic() - started < 60:
    time.sleep(2)
    for connection in select.select(connections, [], [], 0)[0]:
        if ended(connection):
            connections.remove(connection)
    for connection in list(connections):
        try:
            connection.sendall(b" ")
        except OSError:
            connections.remove(connection)
with open(prefix + ".closed", "w") as closed:
    closed.write(f"{len(connections)} {time.monotonic() - started:.0f}\n")
SLOW
slow=$!
n=0
while [ ! -e "$work/slow.ready" ] && [ "$n" -lt 30 ] && kill -0 "$slow" 2>/dev/null; do
  sleep 1 && n=$((n + 1))
done
[ -e "$work/slow.ready" ] || failed "could not open the slow connections"
sleep 3
https --max-time 5 "$base/health" >/dev/null || {
  kill "$slow"
  failed "no health check answer within 5 s"
}
echo ok
check "the proxy drops request bodies unfinished after 30 s"
wait "$slow" || failed "the slow connections failed"
read -r open seconds <"$work/slow.closed"
[ "$open" = 0 ] && [ "$seconds" -ge 20 ] && [ "$seconds" -le 40 ] ||
  failed "$open of 100 still open after $seconds s"
echo ok
check "browser headers on a refused read"
headers 429 "$base/courses?term=demo-2027&q=CSCE"
echo ok
check "the planner page keeps the application's policy"
https -o /dev/null -D - "https://localhost:$https_port/" |
  grep -qi "^content-security-policy: default-src 'self'; object-src 'none'" || failed "policy replaced"
echo ok
echo "Deployment rehearsal passed"
