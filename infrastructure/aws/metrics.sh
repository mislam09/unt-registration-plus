#!/bin/sh
# Publish the four custom metrics that host.yaml has alarms on. A timer runs this every five
# minutes. The backup alarm also fires when no metrics arrive.
set -eu
cd "$(dirname "$0")"
. ./lib.sh
now=$(date +%s)
memory=$(awk '$1 == "MemTotal:" { total = $2 } $1 == "MemAvailable:" { free = $2 }
  END { printf "%.1f", 100 * (total - free) / total }' /proc/meminfo)
disk=$(df --output=pcent / | tail -n 1 | tr -dc 0-9)
# Until the first backup and check, their age counts from when the instance was prepared.
installed=$(cat "$state/installed")
backup=$(cat "$state/last-backup" 2>/dev/null || echo "$installed")
read -r result checked 2>/dev/null <"$state/restore-check" || result=passed checked=$installed
failing=0
[ "$result" = passed ] && [ $((now - checked)) -lt $((8 * 86400)) ] || failing=1
aws cloudwatch put-metric-data --namespace UNTRegistrationPlus --metric-data \
  "MetricName=MemoryUsedPercent,Unit=Percent,Value=$memory" \
  "MetricName=DiskUsedPercent,Unit=Percent,Value=$disk" \
  "MetricName=BackupAgeHours,Unit=None,Value=$(((now - backup) / 3600))" \
  "MetricName=RestoreCheckFailing,Unit=None,Value=$failing"
