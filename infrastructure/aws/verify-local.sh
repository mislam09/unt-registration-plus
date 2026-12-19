#!/bin/sh
# Rehearse a deployment on one machine. A PostgreSQL container that rejects non-TLS
# connections stands in for RDS, and a stub aws command stands in for SSM Parameter Store.
# The script applies roles.sql as a non-superuser administrator, runs deploy.sh behind
# Caddy's local CA, imports the demo as the ingest role through deploy.sh compose, redeploys
# by revision, and checks HTTPS reads, schedule generation and database privileges.
# The disposable Compose project and its volumes are removed on exit.
set -eu
cd "$(dirname "$0")"
here=$(pwd)
# Docker Desktop and Colima share the home directory, not the system temp directory.
work=$(mktemp -d "$here/.verify.XXXXXX")
export COMPOSE_PROJECT_NAME=planner-deploy-verify
export COMPOSE_FILE="$here/compose.yaml:$work/db.yaml"
export PLANNER_ENV_FILE="$work/verify.env" PLANNER_STATE_FILE="$work/deployed"
https_port=${VERIFY_HTTPS_PORT:-18443}
ca_name=verify-ca.pem

# Through deploy.sh, so every Compose call resolves the SSM passwords the way operators do.
compose() { "$here/deploy.sh" compose "$@"; }
cleanup() {
  status=$?
  [ "$status" -eq 0 ] || compose logs --tail 30 >&2 2>/dev/null || true
  compose --profile tools down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$work" "certs/$ca_name"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
secret() { od -An -N18 -tx1 /dev/urandom | tr -d ' \n'; }
check() { printf '  %-52s' "$1"; }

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
chmod 600 "$work/verify.env"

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
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 2s
      retries: 30
  app:
    depends_on:
      db:
        condition: service_healthy
EOF

echo "Starting PostgreSQL with TLS required"
compose up -d --wait db >/dev/null
psql_as() {
  user=$1 password=$2
  shift 2
  compose exec -T -e PGPASSWORD="$password" db psql -X -q -v ON_ERROR_STOP=1 \
    "host=db dbname=planner user=$user sslmode=verify-full sslrootcert=/tls/ca.pem" "$@"
}
psql_as rds_admin "$admin_password" -v owner_password="$owner_password" \
  -v app_password="$app_password" -v ingest_password="$ingest_password" -f - <roles.sql

revision=$(git rev-parse --short HEAD 2>/dev/null || echo local)
echo "Running deploy.sh"
./deploy.sh

echo "Importing the demo catalog as planner_ingest through deploy.sh compose"
./deploy.sh compose --profile tools run --rm ingest demo

echo "Redeploying revision $revision without building"
./deploy.sh --revision "$revision"

cacert="$work/caddy-root.crt"
compose exec -T proxy cat /data/caddy/pki/authorities/local/root.crt >"$cacert"
https() {
  curl -fsS --resolve "localhost:$https_port:127.0.0.1" --cacert "$cacert" "$@"
}
base="https://localhost:$https_port/api/v1"

echo "Checks"
check "deploy.sh compose uses the deployed images"
./deploy.sh compose --profile tools config --images | grep -qx "unt-planner-ingest:$revision" && echo ok
check "HTTPS course search returns demo sections"
https "$base/courses?term=demo-2027&q=CSCE%201030" | grep -q '"classNumber":"11001"' && echo ok
check "HTTPS schedule generation returns plans"
https -H 'Content-Type: application/json' "$base/schedules/generate" -d '{"term":"demo-2027",
  "courses":["CSCE 1030","MATH 1710"],"limit":3,"preferences":{"travelMinutes":20,"earliest":480,
  "latest":1200,"openOnly":false,"minimizeGaps":true,"fewerDays":false,"fewerTransfers":true,
  "shorterDays":true,"preferredInstructors":[],"pinned":[],"excluded":[],"blocked":[]}}' |
  grep -q '"plans":\[{' && echo ok
check "HSTS header is present"
https -o /dev/null -D - "$base/health" | grep -qi '^strict-transport-security:' && echo ok
check "planner_app sessions use TLS"
[ "$(psql_as planner_app "$app_password" -At -c \
  "select count(*) from pg_stat_ssl s join pg_stat_activity a using (pid)
   where a.usename = 'planner_app' and not s.ssl")" = 0 ] && echo ok
check "planner_app cannot write"
if psql_as planner_app "$app_password" -c \
  "insert into source values ('probe', 'probe', 'synthetic', null)" 2>/dev/null; then
  echo "failed: insert succeeded" >&2
  exit 1
fi
echo ok
check "planner_ingest cannot change the schema"
if psql_as planner_ingest "$ingest_password" -c "create table probe (id int)" 2>/dev/null; then
  echo "failed: create table succeeded" >&2
  exit 1
fi
echo ok
check "non-TLS connections are rejected"
if compose exec -T -e PGPASSWORD="$app_password" db psql -X \
  "host=db dbname=planner user=planner_app sslmode=disable" -c 'select 1' >/dev/null 2>&1; then
  echo "failed: plaintext connection accepted" >&2
  exit 1
fi
echo ok
echo "Deployment rehearsal passed"
