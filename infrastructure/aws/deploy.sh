#!/bin/sh
# Deploy and operate the planner on one host. Every mode resolves the same settings, SSM
# passwords and image tags, so follow-up commands see what the deployment used.
#   ./deploy.sh                       build images from this checkout, tagged with the short
#                                     commit that git rev-parse --short prints
#   ./deploy.sh --pull                pull PLANNER_IMAGE and INGEST_IMAGE named in the settings
#   ./deploy.sh --revision SHORT_SHA  redeploy images built earlier on this host (rollback);
#                                     .deployed names the images deployed last
#   ./deploy.sh compose ARGS          run docker compose with the deployed settings and images:
#                                     ./deploy.sh compose logs app proxy
#                                     ./deploy.sh compose --profile tools run --rm ingest grades
# The first three check that containers cannot reach the instance metadata service, run the
# one-shot migration as the schema owner (unless the image predates it), start the app with
# only the read-only role's credentials, and wait for HTTPS health. compose refuses the
# commands that creates_migrate matches while the planner image predates the migrate command.
# PLANNER_ENV_FILE selects another settings file. Every mode stops if the environment sets one
# of the file's settings to another value.
set -eu
cd "$(dirname "$0")"
env_file=${PLANNER_ENV_FILE:-.env}
state=${PLANNER_STATE_FILE:-.deployed}

fail() { echo "deploy: $*" >&2; exit 1; }
# Reads KEY=value like Compose: optional "export ", surrounding quotes removed, last wins.
setting() {
  sed -n "s/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}$1=//p" "$env_file" | tail -n 1 |
    sed -e "s/^\"\(.*\)\"$/\1/" -e "s/^'\(.*\)'$/\1/"
}

[ -f "$env_file" ] || fail "missing $env_file; copy .env.example and fill it in"
case $(ls -ld "$env_file") in
-???------*) ;;
*) fail "$env_file must not be accessible to group or others; run chmod 600 $env_file" ;;
esac
# The settings file is the only source of the settings it names, and of those that the steps
# below read and Compose fills in with the same defaults. Compose prefers exported variables,
# even empty ones, to the file, while those steps read only the file, so an exported value
# that differs would run containers that neither the file nor the steps describe. Passwords,
# images and profiles are exempt because this script resolves them itself: a non-empty
# exported password replaces the file's value or SSM parameter, an exported COMPOSE_PROFILES
# applies as in Compose, and exported images win in compose mode, while the other modes take
# them from the file or the revision.
keys=$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}\([A-Za-z_][A-Za-z0-9_]*\)=.*/\2/p' "$env_file")
for name in $keys PLANNER_DOMAIN HTTPS_PORT PGSSLMODE DB_CA_FILE; do
  case $name in
  MIGRATION_DB_PASSWORD | APP_DB_PASSWORD | INGEST_DB_PASSWORD | PLANNER_IMAGE | INGEST_IMAGE | COMPOSE_PROFILES)
    continue ;;
  esac
  eval "isset=\${$name+1} exported=\${$name-}"
  [ -z "$isset" ] || [ "${exported-}" = "$(setting "$name")" ] ||
    fail "the environment sets $name, but $env_file gives it another value or none; unset $name or change $env_file"
done
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is required"
# Docker 27 enables ip6tables and allocates IPv6 subnets for the Compose network by default.
engine=$(docker version --format '{{.Server.Version}}' 2>/dev/null) || fail "cannot reach the Docker daemon"
[ "${engine%%.*}" -ge 27 ] 2>/dev/null || fail "Docker Engine 27 or later is required, found $engine"
compose() { docker compose --env-file "$env_file" "$@"; }
# Images built before the migrate command lack this label. They ignore the argument and start
# the web server, so a migrate container would serve with the owner's password and never exit.
has_migrate_command() {
  label=$(docker image inspect --format '{{index .Config.Labels "dev.untplanner.migrate-command"}}' "$1" 2>/dev/null) ||
    fail "$1 is not on this host; pull it first"
  [ "$label" = 1 ]
}
# Whether compose arguments would create a migrate container: run, up, create, scale or watch
# with migrate or migrate=N after the command, or up, create or watch while the tools profile
# (or *) is enabled. As in Compose, --profile replaces COMPOSE_PROFILES, which replaces the
# settings file's value.
creates_migrate() {
  subcommand='' pending='' named='' flagged='' tools=''
  for arg in "$@"; do
    if [ -n "$subcommand" ]; then
      case $arg in migrate | migrate=*) named=1 ;; esac
    elif [ -n "$pending" ]; then
      if [ "$pending" = --profile ]; then
        flagged=1
        case $arg in tools | \*) tools=1 ;; esac
      fi
      pending=
    else
      case $arg in
      --profile=tools | --profile=\*) flagged=1 tools=1 ;;
      --profile=*) flagged=1 ;;
      --ansi | --env-file | -f | --file | --parallel | --profile | --progress | --project-directory | -p | --project-name)
        pending=$arg ;;
      -*) ;;
      *) subcommand=$arg ;;
      esac
    fi
  done
  if [ -z "$flagged" ]; then
    case ,$(printf %s "${COMPOSE_PROFILES-$(setting COMPOSE_PROFILES)}" | tr -d '[:space:]'), in
    *,tools,* | *,\*,*) tools=1 ;;
    esac
  fi
  case $subcommand in
  run | scale) [ -n "$named" ] ;;
  up | create | watch) [ -n "$named$tools" ] ;;
  *) false ;;
  esac
}

# Passwords left blank in the settings file come from SSM Parameter Store. Only those are
# exported; literal values stay in the file for Compose to parse.
for name in MIGRATION_DB_PASSWORD APP_DB_PASSWORD INGEST_DB_PASSWORD; do
  eval "preset=\${$name:-}"
  [ -z "$preset" ] || continue
  [ -z "$(setting "$name")" ] || continue
  parameter=$(setting "${name}_PARAMETER")
  [ -n "$parameter" ] || fail "set $name or ${name}_PARAMETER in $env_file"
  command -v aws >/dev/null 2>&1 || fail "AWS CLI is required to read $parameter"
  value=$(aws ssm get-parameter --with-decryption --name "$parameter" \
    --query Parameter.Value --output text) || fail "cannot read $parameter"
  export "$name=$value"
done

# Images recorded by the last deployment, unless the caller names others.
if [ -f "$state" ]; then
  [ -n "${PLANNER_IMAGE:-}" ] || PLANNER_IMAGE=$(sed -n 's/^PLANNER_IMAGE=//p' "$state")
  [ -n "${INGEST_IMAGE:-}" ] || INGEST_IMAGE=$(sed -n 's/^INGEST_IMAGE=//p' "$state")
fi
[ -n "${PLANNER_IMAGE:-}" ] || PLANNER_IMAGE=$(setting PLANNER_IMAGE)
[ -n "${INGEST_IMAGE:-}" ] || INGEST_IMAGE=$(setting INGEST_IMAGE)

if [ "${1:-}" = compose ]; then
  shift
  [ -z "$PLANNER_IMAGE" ] || export PLANNER_IMAGE
  [ -z "$INGEST_IMAGE" ] || export INGEST_IMAGE
  if creates_migrate "$@"; then
    image=${PLANNER_IMAGE:-unt-planner-app:local}
    has_migrate_command "$image" ||
      fail "$image predates the migrate command; name a later image with PLANNER_IMAGE"
  fi
  compose "$@"
  exit
fi

ca=certs/$(setting DB_CA_FILE)
[ "$ca" != certs/ ] || ca=certs/rds-global-bundle.pem
if [ "$(setting PGSSLMODE)" != disable ] && [ ! -s "$ca" ]; then
  mkdir -p certs
  curl -fsSL --retry 3 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o "$ca.tmp"
  grep -q 'BEGIN CERTIFICATE' "$ca.tmp" || fail "unexpected RDS CA bundle contents"
  mv "$ca.tmp" "$ca"
fi

if [ "${1:-}" = --pull ]; then
  PLANNER_IMAGE=$(setting PLANNER_IMAGE) INGEST_IMAGE=$(setting INGEST_IMAGE)
  [ -n "$PLANNER_IMAGE" ] && [ -n "$INGEST_IMAGE" ] || fail "--pull needs PLANNER_IMAGE and INGEST_IMAGE"
  export PLANNER_IMAGE INGEST_IMAGE
  registry=${PLANNER_IMAGE%%/*}
  case $registry in
  *.dkr.ecr.*.amazonaws.com)
    aws ecr get-login-password --region "$(echo "$registry" | cut -d. -f4)" |
      docker login --username AWS --password-stdin "$registry" >/dev/null ||
      fail "cannot log in to $registry"
    ;;
  esac
  compose --profile tools pull app ingest proxy
elif [ "${1:-}" = --revision ]; then
  [ -n "${2:-}" ] || fail "--revision needs the short commit of an earlier build"
  export PLANNER_IMAGE="unt-planner-app:$2" INGEST_IMAGE="unt-planner-ingest:$2"
  docker image inspect "$PLANNER_IMAGE" "$INGEST_IMAGE" >/dev/null 2>&1 ||
    fail "no images for revision $2 on this host; docker image ls unt-planner-app lists the revisions built here"
elif [ -z "${1:-}" ]; then
  revision=${PLANNER_BUILD_REVISION:-$(git rev-parse --short HEAD 2>/dev/null || echo local)}
  export PLANNER_IMAGE="unt-planner-app:$revision" INGEST_IMAGE="unt-planner-ingest:$revision"
  compose --profile tools build app ingest
  compose pull proxy
else
  fail "unknown argument $1"
fi
# The instance role can read the database passwords in SSM, the owner's included, so
# containers must not reach the instance metadata service for its credentials. With IMDSv2
# required and a hop limit of 1, token responses expire before they reach a container and
# requests without a token are refused. Off EC2 nothing answers. Only a failed connection
# (curl exit 7), an HTTP error (22) or no answer within 5 s (28) counts as unreachable; the
# probe exits 3 without curl and 4 after any other curl failure.
# PLANNER_METADATA_URL replaces the address for the local rehearsal.
metadata=http://169.254.169.254
if [ -n "${PLANNER_METADATA_URL:-}" ]; then
  metadata=$PLANNER_METADATA_URL
  echo "deploy: warning: checking PLANNER_METADATA_URL=$metadata instead of the instance metadata service; set it only for rehearsals" >&2
fi
probe='command -v curl >/dev/null || exit 3
try() {
  status=0
  curl -fs -m 5 -o /dev/null "$@" || status=$?
  case $status in
  0) echo reachable && exit 0 ;;
  7 | 22 | 28) ;;
  *) echo "curl exited with $status for $1" >&2 && exit 4 ;;
  esac
}
try "$1/latest/api/token" -X PUT -H "X-aws-ec2-metadata-token-ttl-seconds: 60"
try "$1/latest/meta-data/"
echo unreachable'
status=0
reach=$(compose run --rm --no-deps -T --entrypoint sh app -c "$probe" sh "$metadata" </dev/null) || status=$?
case $status in
0) ;;
3) fail "cannot run the instance metadata check: $PLANNER_IMAGE has no curl" ;;
*) fail "cannot run the instance metadata check" ;;
esac
[ "$reach" = unreachable ] ||
  fail "containers can reach the instance metadata service at $metadata; require IMDSv2 with a hop limit of 1 (docs/deployment.md)"
# Images that predate the migrate command can only be rollback targets, whose migrations the
# later image already applied.
if has_migrate_command "$PLANNER_IMAGE"; then
  compose --profile tools run --rm migrate
else
  echo "deploy: $PLANNER_IMAGE predates the migrate command; skipping the migration step"
fi
compose up -d --wait --remove-orphans app proxy
printf 'PLANNER_IMAGE=%s\nINGEST_IMAGE=%s\n' "$PLANNER_IMAGE" "$INGEST_IMAGE" >"$state"

domain=$(setting PLANNER_DOMAIN)
port=$(setting HTTPS_PORT)
port=${port:-443}
cacert=
if [ "$domain" = localhost ]; then
  # Caddy signs localhost with its own CA. Trust only that root for this check.
  cacert=$(mktemp)
  trap 'rm -f "$cacert"' EXIT
  compose exec -T proxy cat /data/caddy/pki/authorities/local/root.crt >"$cacert"
fi
url="https://$domain:$port/api/v1/health"
curl -fsS --retry 15 --retry-delay 2 --retry-all-errors --resolve "$domain:$port:127.0.0.1" \
  ${cacert:+--cacert "$cacert"} "$url" >/dev/null || fail "health check failed at $url"
echo "deploy: $PLANNER_IMAGE healthy at https://$domain$([ "$port" = 443 ] || echo ":$port")"
