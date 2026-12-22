# Shared by the scripts that run on the instance, which source it from this directory.
# shellcheck shell=sh
# State that outlives releases: the deployed revisions, the lock and the times of the last
# backup and restore check.
state=/var/lib/unt-registration-plus
env_file=.env
program=$(basename "$0" .sh)
fail() {
  echo "$program: $*" >&2
  exit 1
}
[ "$(id -u)" -eq 0 ] || fail "run as root"
# systemd and Run Command leave these out; the AWS CLI is a snap.
PATH=$PATH:/snap/bin HOME=${HOME:-/root}
export PATH HOME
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
AWS_REGION=$(setting AWS_REGION) bucket=$(setting BUCKET)
[ -n "$AWS_REGION" ] && [ -n "$bucket" ] || fail "set AWS_REGION and BUCKET in $env_file"
export AWS_REGION
[ -d "$state" ] || fail "missing $state; run bootstrap-ubuntu.sh first"

# Deployments, imports, backups and restores take turns: together they could exhaust the
# instance's memory, and a backup must not run while rows change. Scripts that call one
# another share the lock.
lock() {
  [ -z "${PLANNER_LOCKED:-}" ] || return 0
  exec 9>"$state/lock"
  flock -w 1800 9 || fail "another deployment, import, backup or restore is still running"
  export PLANNER_LOCKED=1
}
# The last healthy revision, if any. Read it after taking the lock, which may wait for a
# deployment that changes it.
deployed_revision() { cat "$state/deployed" 2>/dev/null || true; }
# Loads both images of a revision from the bucket, which keeps those of the last 30 days, unless
# this host still has them. The download goes to the directory given. Call it with the lock held,
# because a deployment removes the images of all revisions but two.
fetch_images() {
  if docker image inspect "unt-planner-app:$1" "unt-planner-ingest:$1" >/dev/null 2>&1; then return; fi
  aws s3 cp --only-show-errors "s3://$bucket/releases/$1/images.tar.gz" "$2/images.tar.gz" ||
    fail "no images for revision $1 on this host or in the bucket"
  docker load --quiet --input "$2/images.tar.gz"
  rm "$2/images.tar.gz"
  docker image inspect "unt-planner-app:$1" "unt-planner-ingest:$1" >/dev/null 2>&1 ||
    fail "the release does not contain unt-planner-app:$1 and unt-planner-ingest:$1"
}
# The database's container, found by its labels because Compose would ask for every secret.
db_container() {
  docker ps -q --filter label=com.docker.compose.project=unt-registration-plus \
    --filter label=com.docker.compose.service=db --filter health=healthy | grep . ||
    fail "PostgreSQL is not running"
}
# Timers catch up on a missed run as soon as the instance starts, before PostgreSQL is healthy.
wait_for_db() {
  tries=0
  until (db_container) >/dev/null 2>&1; do
    tries=$((tries + 1))
    [ "$tries" -lt 60 ] || fail "PostgreSQL did not become healthy within 5 minutes"
    sleep 5
  done
}
# Runs a command in the database container as the superuser, who needs no password there.
in_db() { docker exec -i -u postgres "$(db_container)" "$@"; }
sql() { in_db psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }
# Prints the schema version and the row count of every table of a database, to compare a
# restored copy with the original. Fails without Flyway's history table.
manifest() {
  sql -d "$1" <<'SQL'
SELECT 'schema ' || version FROM flyway_schema_history WHERE success ORDER BY installed_rank DESC LIMIT 1;
SELECT format('SELECT %L || count(*) FROM public.%I', 'rows ' || tablename || ' ', tablename)
  FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename \gexec
SQL
}
# Rows of imported data listed in a manifest.
imported_rows() { awk '$1 == "rows" && $2 != "flyway_schema_history" { n += $3 } END { print n + 0 }' "$1"; }
# Names of the backups in the bucket that backup.sh made, the oldest first. The instance can add
# a file of any name, and one with a date in the future would win over every real backup.
backups() {
  aws s3 ls "s3://$bucket/backups/" | awk '{ print $4 }' |
    grep -E '^[0-9]{8}T[0-9]{6}Z-schema-[0-9.]+-[a-z-]+\.tar$' |
    awk -v now="$(date -u +%Y%m%dT%H%M%SZ)" 'substr($0, 1, 16) <= now' | sort
}
# Restores a backup archive into a new database and compares the copy with the manifest that
# the backup recorded. Leaves the manifests in the directory it is given.
restore_copy() {
  archive=$1 database=$2 directory=$3
  tar -C "$directory" -xf "$archive" manifest planner.dump || fail "$archive is not a planner backup"
  in_db dropdb --if-exists --force "$database"
  in_db createdb -T template0 "$database"
  in_db pg_restore --exit-on-error --single-transaction -d "$database" <"$directory/planner.dump" ||
    fail "pg_restore failed"
  manifest "$database" >"$directory/restored"
  diff "$directory/manifest" "$directory/restored" >&2 ||
    fail "the restored database differs from the backup's record of its schema version and row counts"
}
