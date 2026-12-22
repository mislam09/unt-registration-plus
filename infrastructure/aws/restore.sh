#!/bin/sh
# Replace the planner database with a backup, then deploy the current revision again, which
# applies any migrations that the backup predates.
#   ./restore.sh latest              the newest backup that holds imported data
#   ./restore.sh NAME.tar            a backup that "aws s3 ls s3://BUCKET/backups/" lists
#   ./restore.sh NAME.tar SHORT_SHA  deploy this revision instead, to go back to an older one
#                                    that cannot read the current schema, from this host or,
#                                    when it lacks the images, from the bucket
# The backup is restored beside the running database and compared with its manifest first, so
# one that does not restore changes nothing, and neither does a revision without images. A
# database that holds data is backed up before it is replaced.
set -eu
cd "$(dirname "$0")"
. ./lib.sh
[ "$#" -eq 1 ] || [ "$#" -eq 2 ] || fail "expected latest or the name of a backup, and at most a revision"
revision=${2:-$(cat "$state/deployed" 2>/dev/null || true)}
[ -n "$revision" ] || fail "deploy a revision first"
lock
key=$1
if [ "$key" = latest ]; then
  key=$(backups | grep -v -e '-empty\.tar$' | tail -n 1)
  [ -n "$key" ] || fail "the bucket holds no backup with imported data"
fi
work=$(mktemp -d "$state/restore.XXXXXX")
trap 'rm -rf "$work"' EXIT
aws s3 cp --only-show-errors "s3://$bucket/backups/$key" "$work/backup.tar"
fetch_images "$revision" "$work"
restore_copy "$work/backup.tar" planner_restored "$work"
manifest planner >"$work/current"
[ "$(imported_rows "$work/current")" -eq 0 ] || ./backup.sh before-restore
./deploy.sh compose stop app
in_db dropdb --if-exists --force planner_replaced
# One transaction, so there is always a database named planner.
sql -d postgres --single-transaction -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'planner'" \
  -c 'ALTER DATABASE planner RENAME TO planner_replaced' \
  -c 'ALTER DATABASE planner_restored RENAME TO planner' >/dev/null
./deploy.sh --revision "$revision" ||
  fail "revision $revision does not work with $key; restore another backup, such as the newest one named before-restore"
in_db dropdb --force planner_replaced
echo "restore: planner now holds $key: $(head -n 1 "$work/manifest"), $(imported_rows "$work/manifest") imported rows"
