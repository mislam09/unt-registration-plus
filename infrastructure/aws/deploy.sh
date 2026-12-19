#!/bin/sh
# Build (or pull) the planner, start it behind Caddy, and wait until HTTPS health passes.
#   ./deploy.sh           build images from this checkout, tagged with the commit
#   ./deploy.sh --pull    run PLANNER_IMAGE and INGEST_IMAGE from a registry
# PLANNER_ENV_FILE selects another settings file. Flyway migrates the schema at startup.
set -eu
cd "$(dirname "$0")"
env_file=${PLANNER_ENV_FILE:-.env}
mode=${1:-build}

fail() { echo "deploy: $*" >&2; exit 1; }
setting() { sed -n "s/^$1=//p" "$env_file" | tail -n 1; }

[ -f "$env_file" ] || fail "missing $env_file; copy .env.example and fill it in"
[ -z "$(find "$env_file" -perm -004)" ] || fail "$env_file is world-readable; run chmod 600 $env_file"
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is required"
compose() { docker compose --env-file "$env_file" "$@"; }

# Passwords left blank in the settings file are read from SSM Parameter Store.
for name in MIGRATION_DB_PASSWORD APP_DB_PASSWORD INGEST_DB_PASSWORD; do
  eval "current=\${$name:-}"
  [ -n "$current" ] || current=$(setting "$name")
  parameter=$(setting "${name}_PARAMETER")
  if [ -z "$current" ] && [ -n "$parameter" ]; then
    command -v aws >/dev/null 2>&1 || fail "AWS CLI is required to read $parameter"
    current=$(aws ssm get-parameter --with-decryption --name "$parameter" \
      --query Parameter.Value --output text) || fail "cannot read $parameter"
  fi
  [ -n "$current" ] || [ "$name" = INGEST_DB_PASSWORD ] || fail "$name is not set"
  export "$name=$current"
done

ca=certs/$(setting DB_CA_FILE)
[ "$ca" != certs/ ] || ca=certs/rds-global-bundle.pem
sslmode=$(setting PGSSLMODE)
if [ "$sslmode" != disable ] && [ ! -s "$ca" ]; then
  mkdir -p certs
  curl -fsSL --retry 3 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o "$ca.tmp"
  grep -q 'BEGIN CERTIFICATE' "$ca.tmp" || fail "unexpected RDS CA bundle contents"
  mv "$ca.tmp" "$ca"
fi

if [ "$mode" = --pull ]; then
  [ -n "$(setting PLANNER_IMAGE)" ] || fail "--pull needs PLANNER_IMAGE"
  compose pull app proxy
else
  revision=$(git rev-parse --short HEAD 2>/dev/null || echo local)
  export PLANNER_IMAGE="${PLANNER_IMAGE:-unt-planner-app:$revision}"
  export INGEST_IMAGE="${INGEST_IMAGE:-unt-planner-ingest:$revision}"
  compose --profile tools build app ingest
  compose pull proxy
fi
compose up -d --wait --remove-orphans app proxy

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
echo "deploy: healthy at https://$domain$( [ "$port" = 443 ] || echo ":$port" )"
