#!/bin/sh
# Publish the six custom metrics that host.yaml has alarms on. A timer runs this every five
# minutes. The planner and backup alarms also fire when no metrics arrive.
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
port=$(setting HEALTH_PORT)
down=0
curl -fsS -m 5 -o /dev/null "http://127.0.0.1:${port:-8081}/api/v1/health" || down=1
aws cloudwatch put-metric-data --namespace UNTRegistrationPlus --metric-data \
  "MetricName=MemoryUsedPercent,Unit=Percent,Value=$memory" \
  "MetricName=DiskUsedPercent,Unit=Percent,Value=$disk" \
  "MetricName=BackupAgeHours,Unit=None,Value=$(((now - backup) / 3600))" \
  "MetricName=RestoreCheckFailing,Unit=None,Value=$failing" \
  "MetricName=PlannerDown,Unit=None,Value=$down"

# CloudFront reports its requests, plain HTTP ones included, only in us-east-1, where an alarm
# cannot reach the topic. Each minute's count arrives some minutes late, so this takes the hour
# that ended ten minutes ago. CloudFront has no count for a minute without requests, so an hour
# without any count is published as 0. Without the edge stack there is no parameter, and a call that
# fails only leaves this metric out.
end=$((now / 60 * 60 - 600))
if distribution=$(aws ssm get-parameter --name /unt-registration-plus/distribution-id \
  --query Parameter.Value --output text) &&
  requests=$(timeout 60 aws cloudwatch get-metric-statistics --region us-east-1 \
    --namespace AWS/CloudFront --metric-name Requests \
    --dimensions "Name=DistributionId,Value=$distribution" Name=Region,Value=Global \
    --start-time $((end - 3600)) --end-time "$end" --period 3600 --statistics Sum \
    --query 'sum(Datapoints[].Sum)' --output text); then
  aws cloudwatch put-metric-data --namespace UNTRegistrationPlus --metric-data \
    "MetricName=RequestsLastHour,Unit=Count,Value=$requests"
else
  echo "metrics: CloudFront's requests are not counted, which is normal before ./provision.sh edge" >&2
fi
