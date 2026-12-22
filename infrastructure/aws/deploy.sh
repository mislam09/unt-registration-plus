#!/bin/sh
# Deploy and operate the planner on the instance, as root. release.sh runs this through
# Systems Manager; it also works in a Session Manager shell.
#   ./deploy.sh --revision SHORT_SHA  deploy the images release.sh built for this commit, from
#                                     this host or, when it lacks them, from the bucket
#   ./deploy.sh --rollback            deploy the revision that ran before: the last healthy one
#                                     after a failed deployment, else the one before the current
#   ./deploy.sh import ARGS           run the importer, then back up the result:
#                                     ./deploy.sh import grades --release all
#                                     ./deploy.sh import catalog NAME, a file under imports/ in
#                                     the bucket
#   ./deploy.sh compose ARGS          run docker compose with the deployed settings:
#                                     ./deploy.sh compose logs app proxy
#                                     "compose config" shows "hidden" in place of the secrets
# A deployment checks that containers cannot reach the instance metadata service, starts
# PostgreSQL, sets the roles' passwords, backs up the database, runs the one-shot migration as
# the schema owner, starts the app with only the read-only role's credentials and waits for
# its health. The running app stays up until the migration has succeeded.
# Every mode stops if the environment sets one of the settings in .env to another value.
set -eu
cd "$(dirname "$0")"
. ./lib.sh

# The settings file is the only source of the settings it names, and of those that Compose
# fills in with defaults. Compose prefers exported variables, even empty ones, to the file,
# while this script reads only the file, so an exported value that differs would run
# containers that neither the file nor this script describes.
keys=$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}\([A-Za-z_][A-Za-z0-9_]*\)=.*/\2/p' "$env_file")
for name in $keys HTTP_PORT HEALTH_PORT; do
  eval "isset=\${$name+1} exported=\${$name-}"
  [ -z "$isset" ] || [ "${exported-}" = "$(setting "$name")" ] ||
    fail "the environment sets $name, but $env_file gives it another value or none; unset $name or change $env_file"
done
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is required"
compose() { docker compose --env-file "$env_file" "$@"; }

# "compose config" prints every value it is given, and Systems Manager keeps what a command
# prints, so that one gets no secret.
hidden=
if [ "${1:-}" = compose ]; then
  for argument in "$@"; do
    case $argument in config | convert) hidden=hidden ;; esac
  done
fi
# Secrets are exported for Compose and never written to disk or to a command line.
for name in MIGRATION_DB_PASSWORD APP_DB_PASSWORD INGEST_DB_PASSWORD ORIGIN_SECRET; do
  parameter=$(setting "${name}_PARAMETER")
  [ -n "$parameter" ] || fail "set ${name}_PARAMETER in $env_file"
  value=$hidden
  [ -n "$value" ] || value=$(aws ssm get-parameter --with-decryption --name "$parameter" \
    --query Parameter.Value --output text) || fail "cannot read $parameter"
  [ -n "$value" ] || fail "$parameter is empty"
  export "$name=$value"
done
deployed=$(cat "$state/deployed" 2>/dev/null || true)
backup=before-migration

case ${1:-} in
compose)
  shift
  REVISION=${REVISION:-$deployed}
  export REVISION
  compose "$@"
  exit
  ;;
import)
  shift
  [ -n "$deployed" ] || fail "deploy a revision first"
  export REVISION="$deployed"
  lock
  if [ "${1:-}" = catalog ]; then
    file=${2:-}
    case $file in '' | */*) fail "import catalog needs the name of a file under imports/ in the bucket" ;; esac
    data=$(mktemp -d "$state/import.XXXXXX")
    trap 'rm -rf "$data"' EXIT
    chmod 755 "$data"
    aws s3 cp --only-show-errors "s3://$bucket/imports/$file" "$data/$file"
    chmod 644 "$data/$file"
    compose --profile tools run --rm -T -v "$data:/data:ro" ingest catalog "/data/$file" </dev/null
  else
    compose --profile tools run --rm -T ingest "$@" </dev/null
  fi
  ./backup.sh after-import
  exit
  ;;
--revision)
  REVISION=${2:-}
  ;;
--rollback)
  REVISION=$deployed
  [ -e "$state/deploying" ] || REVISION=$(cat "$state/previous" 2>/dev/null || true)
  [ -n "$REVISION" ] || fail "no earlier revision was deployed on this host"
  backup=before-rollback
  ;;
*)
  fail "expected --revision SHORT_SHA, --rollback, import or compose; see the top of this script"
  ;;
esac
case $REVISION in
'' | *[!A-Za-z0-9._-]*) fail "--revision needs the short commit of a release" ;;
esac
export REVISION
# The planner starts with nothing else, so this stops before the running one is replaced.
setting PLANNER_SITE_URL | grep -Eqx 'https://[A-Za-z0-9.-]+(:[0-9]+)?' ||
  fail "set PLANNER_SITE_URL in $env_file to the public HTTPS origin, such as https://NAME.cloudfront.net"
lock
# Left behind by a deployment that fails from here on, for --rollback.
printf '%s\n' "$REVISION" >"$state/deploying"

app_image=unt-planner-app:$REVISION ingest_image=unt-planner-ingest:$REVISION
if ! docker image inspect "$app_image" "$ingest_image" >/dev/null 2>&1; then
  archive=$(mktemp "$state/images.XXXXXX")
  trap 'rm -f "$archive"' EXIT
  aws s3 cp --only-show-errors "s3://$bucket/releases/$REVISION/images.tar.gz" "$archive" ||
    fail "no images for revision $REVISION on this host or in the bucket"
  docker load --quiet --input "$archive"
  rm -f "$archive"
  docker image inspect "$app_image" "$ingest_image" >/dev/null 2>&1 ||
    fail "the release does not contain $app_image and $ingest_image"
fi
# An image without the command would ignore it and start a web server with the owner's password.
[ "$(docker image inspect --format '{{index .Config.Labels "dev.untplanner.migrate-command"}}' "$app_image")" = 1 ] ||
  fail "$app_image has no migrate command"
compose pull --quiet --policy missing db proxy

# The instance role can read the database passwords in SSM, the owner's included, so
# containers must not reach the instance metadata service for its credentials. With IMDSv2
# required and a hop limit of 1, token responses expire before they reach a container and
# requests without a token are refused. Only a failed connection (curl exit 7), an HTTP error
# (22) or no answer within 5 s (28) counts as unreachable; the probe exits 3 without curl and
# 4 after any other curl failure.
# PLANNER_METADATA_URL replaces the address for the local rehearsal.
metadata=http://169.254.169.254
if [ -n "${PLANNER_METADATA_URL:-}" ]; then
  metadata=$PLANNER_METADATA_URL
  echo "deploy: warning: checking PLANNER_METADATA_URL=$metadata instead of the instance metadata service; set it only for rehearsals" >&2
fi
# shellcheck disable=SC2016 # the container's shell expands these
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
reach=$(compose --profile tools run --rm -T metadata-check "$probe" sh "$metadata" </dev/null) || status=$?
case $status in
0) ;;
3) fail "cannot run the instance metadata check: $app_image has no curl" ;;
*) fail "cannot run the instance metadata check" ;;
esac
[ "$reach" = unreachable ] ||
  fail "containers can reach the instance metadata service at $metadata; require IMDSv2 with a hop limit of 1 (docs/deployment.md)"

docker volume create unt-registration-plus-db >/dev/null
compose up -d --wait db
# Creates the roles on the first deployment and applies rotated passwords on later ones. Only
# SCRAM verifiers reach PostgreSQL.
verifier() { printf %s "$1" | python3 scram-verifier.py; }
PLANNER_OWNER_VERIFIER=$(verifier "$MIGRATION_DB_PASSWORD")
PLANNER_APP_VERIFIER=$(verifier "$APP_DB_PASSWORD")
PLANNER_INGEST_VERIFIER=$(verifier "$INGEST_DB_PASSWORD")
export PLANNER_OWNER_VERIFIER PLANNER_APP_VERIFIER PLANNER_INGEST_VERIFIER
docker exec -i -u postgres -e PLANNER_OWNER_VERIFIER -e PLANNER_APP_VERIFIER -e PLANNER_INGEST_VERIFIER \
  "$(db_container)" psql -X -q -d planner -f - <roles.sql
if [ "$(sql -d planner -c "SELECT to_regclass('public.flyway_schema_history') IS NOT NULL")" = t ]; then
  ./backup.sh "$backup"
fi
compose --profile tools run --rm -T migrate </dev/null
if ! compose up -d --wait app; then
  # Before the log, because Systems Manager keeps only the start of the error output.
  echo "deploy: revision $REVISION does not become healthy, so the planner is down; ./release.sh --rollback returns to the last healthy revision. The end of its log:" >&2
  compose logs --no-log-prefix --tail 30 app >&2
  exit 1
fi
# Compose does not notice a changed Caddyfile, so the proxy always starts anew.
compose up -d --wait --force-recreate --remove-orphans proxy

port=$(setting HEALTH_PORT)
url=http://127.0.0.1:${port:-8081}/api/v1/health
curl -fsS --retry 15 --retry-delay 2 --retry-all-errors "$url" >/dev/null || fail "health check failed at $url"
if [ "$REVISION" != "$deployed" ]; then
  [ -z "$deployed" ] || printf '%s\n' "$deployed" >"$state/previous"
  printf '%s\n' "$REVISION" >"$state/deployed"
fi
rm -f "$state/deploying"
# Keep the images of this revision and the previous one. The bucket holds others for 30 days.
previous=$(cat "$state/previous" 2>/dev/null || true)
docker image ls --format '{{.Repository}}:{{.Tag}}' | while read -r image; do
  case $image in
  "unt-planner-app:$REVISION" | "unt-planner-ingest:$REVISION" | "unt-planner-app:$previous" | "unt-planner-ingest:$previous") ;;
  unt-planner-app:* | unt-planner-ingest:*) docker image rm "$image" >/dev/null || true ;;
  esac
done
docker image prune -f >/dev/null
echo "deploy: revision $REVISION is healthy"
