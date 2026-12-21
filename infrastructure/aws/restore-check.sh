#!/bin/sh
# Prove that the newest backup restores: download it, restore it into a scratch database, and
# compare the copy's schema version and row counts with those recorded when it was made. A
# timer runs this weekly. metrics.sh reports a failure, or no success for eight days, to the
# RestoreCheckFailing alarm.
set -eu
cd "$(dirname "$0")"
. ./lib.sh
lock
work=$(mktemp -d "$state/check.XXXXXX")
result=failed
finish() {
  in_db dropdb --if-exists --force restore_check || true
  rm -rf "$work"
  printf '%s %s\n' "$result" "$(date +%s)" >"$state/restore-check"
  ./metrics.sh || true
}
trap finish EXIT
key=$(aws s3 ls "s3://$bucket/backups/" | awk '{ print $4 }' | sort | tail -n 1)
[ -n "$key" ] || fail "the bucket holds no backup"
aws s3 cp --only-show-errors "s3://$bucket/backups/$key" "$work/backup.tar"
restore_copy "$work/backup.tar" restore_check "$work"
result=passed
echo "restore-check: $key restores to $(head -n 1 "$work/manifest") with $(imported_rows "$work/manifest") imported rows"
