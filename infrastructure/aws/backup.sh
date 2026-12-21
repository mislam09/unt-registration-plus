#!/bin/sh
# Dump the planner database and upload it to the backup bucket, which the instance can add to
# but not delete from. A timer runs this nightly, and deploy.sh before each migration and
# after each import. The object's name holds the time, the schema version, which tells the
# releases that can use the backup, and the argument, "nightly" by default.
# Each backup is a tar archive of planner.dump, for pg_restore, and manifest, which records
# the schema version and every table's row count for restore-check.sh.
set -eu
cd "$(dirname "$0")"
. ./lib.sh
reason=${1:-nightly}
case $reason in *[!a-z-]*) fail "a reason has only lowercase letters and hyphens" ;; esac
wait_for_db
lock
work=$(mktemp -d "$state/backup.XXXXXX")
trap 'rm -rf "$work"' EXIT
# The lock keeps imports and migrations, the only writers, away between the two steps.
manifest planner >"$work/manifest"
in_db pg_dump -Fc -d planner >"$work/planner.dump"
tar -C "$work" -cf "$work/backup.tar" manifest planner.dump
# Restoring the latest backup skips empty ones, such as the first night's on a new instance.
[ "$(imported_rows "$work/manifest")" -gt 0 ] || reason=$reason-empty
schema=$(sed -n 's/^schema //p' "$work/manifest")
key=backups/$(date -u +%Y%m%dT%H%M%SZ)-schema-$schema-$reason.tar
aws s3 cp --only-show-errors "$work/backup.tar" "s3://$bucket/$key"
date +%s >"$state/last-backup"
echo "backup: stored $key, $(wc -c <"$work/backup.tar" | tr -d ' ') bytes, $(imported_rows "$work/manifest") imported rows"
