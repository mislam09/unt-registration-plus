#!/bin/sh
# Create or update the AWS resources from a workstation, in this order:
#   ./provision.sh guardrails EMAIL         the monthly budget and the topic for alarms
#   ./provision.sh host                     the generated secrets, bucket, instance and alarms
#   ./provision.sh edge                     the CloudFront distribution, which prints the address
#   ./release.sh                            (the first release, which needs to know the address)
# Each step can be repeated and changes only what differs. The others are for later:
#   ./provision.sh host --replace-instance  a new instance from the newest Ubuntu image, even
#                                           if the old one has the same. This deletes the old
#                                           one with its database.
#   ./provision.sh edge off                 stop answering on the public address, which stays
#                                           reserved; ./provision.sh edge turns it on again
#   ./provision.sh domain NAME CERTIFICATE  give the website a domain of its own, with the ARN of
#                                           its certificate; docs/deployment.md has the steps
#   ./provision.sh rotate NAME              a new value for owner-password, app-password,
#                                           ingest-password or origin-secret
#   ./provision.sh show NAME                url, site, bucket, instance or distribution
# Needs the AWS CLI v2 signed in to the account as an administrator.
set -eu
cd "$(dirname "$0")"
. ./stacks.sh
prefix=unt-registration-plus

output() {
  value=$(stack_value "$1" Outputs "$2")
  [ -n "$value" ] || fail "the $1 stack has no output $2; run ./provision.sh $1 first"
  printf %s "$value"
}
# Parameters arrive as KEY=value lines on standard input and reach the CLI through a file only
# this user can read, because one of them is a secret. Unnamed ones keep their values.
deploy_stack() {
  name=$1
  parameters=$(mktemp)
  trap 'rm -f "$parameters"' EXIT
  python3 -c 'import json, sys; print(json.dumps([line.rstrip("\n") for line in sys.stdin]))' >"$parameters"
  if [ "$(cat "$parameters")" = '[]' ]; then
    aws cloudformation deploy --stack-name "$prefix-$name" --template-file "$name.yaml" \
      --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset --tags Project=$prefix
  else
    aws cloudformation deploy --stack-name "$prefix-$name" --template-file "$name.yaml" \
      --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset --tags Project=$prefix \
      --parameter-overrides "file://$parameters"
  fi
  rm -f "$parameters"
  aws cloudformation update-termination-protection --stack-name "$prefix-$name" \
    --enable-termination-protection >/dev/null
}
# Lets updates change everything except by deleting or replacing the given resource.
protect() {
  aws cloudformation set-stack-policy --stack-name "$prefix-$1" --stack-policy-body "{\"Statement\": [
    {\"Effect\": \"Allow\", \"Principal\": \"*\", \"Action\": \"Update:*\", \"Resource\": \"*\"},
    {\"Effect\": \"Deny\", \"Principal\": \"*\", \"Action\": [\"Update:Replace\", \"Update:Delete\"],
     \"Resource\": \"LogicalResourceId/$2\"}]}"
}
unprotect() {
  aws cloudformation set-stack-policy --stack-name "$prefix-$1" --stack-policy-body \
    '{"Statement": [{"Effect": "Allow", "Principal": "*", "Action": "Update:*", "Resource": "*"}]}'
}
# The value goes from the generator to Parameter Store through a pipe, never a command line.
generate() {
  name=$1
  shift
  openssl rand -hex 24 | tr -d '\n' |
    aws ssm put-parameter --type SecureString --name "$name" --value file:///dev/stdin "$@" >/dev/null
}

case ${1:-} in
guardrails)
  email=${2:-}
  [ -n "$email" ] || fail "guardrails needs the address that receives alerts"
  create=true
  if ! aws cloudformation describe-stack-resource --stack-name $prefix-guardrails \
    --logical-resource-id Budget >/dev/null 2>&1; then
    account=$(aws sts get-caller-identity --query Account --output text)
    if aws budgets describe-budget --account-id "$account" --budget-name $prefix-monthly >/dev/null 2>&1; then
      create=false
      echo "provision: keeping the budget $prefix-monthly that exists outside CloudFormation"
    fi
  fi
  printf 'AlertEmail=%s\nCreateBudget=%s\n' "$email" "$create" | deploy_stack guardrails
  echo "provision: confirm the subscription in the message AWS sent to receive alarms"
  ;;
host)
  replace=
  case ${2:-} in
  '') ;;
  --replace-instance) replace=1 ;;
  *) fail "host takes no argument but --replace-instance" ;;
  esac
  topic=$(output guardrails AlertTopicArn)
  for name in db/owner-password db/app-password db/ingest-password origin-secret; do
    aws ssm get-parameter --name "/$prefix/$name" --query Parameter.Name --output text >/dev/null 2>&1 ||
      generate "/$prefix/$name"
  done
  # Kept across updates, because a change to any of these replaces the instance. A new
  # Generation does so even when the image and subnet are still the newest.
  settings=
  replaced=$(stack_value host Outputs InstanceId)
  if [ -z "$(stack_value host Parameters ImageId)" ] || [ -n "$replace" ]; then
    vpc=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
    [ "$vpc" != None ] || fail "$AWS_REGION has no default VPC; create one with: aws ec2 create-default-vpc"
    zone=$(aws ec2 describe-instance-type-offerings --location-type availability-zone \
      --filters Name=instance-type,Values=t4g.small --query 'sort(InstanceTypeOfferings[].Location)[0]' --output text)
    subnet=$(aws ec2 describe-subnets --query 'Subnets[0].SubnetId' --output text \
      --filters "Name=vpc-id,Values=$vpc" "Name=availability-zone,Values=$zone" Name=default-for-az,Values=true)
    image=$(aws ssm get-parameter --query Parameter.Value --output text \
      --name /aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id)
    settings=$(printf 'VpcId=%s\nSubnetId=%s\nImageId=%s\nGeneration=%s' \
      "$vpc" "$subnet" "$image" "$(date -u +%Y%m%dT%H%M%SZ)")
    [ -z "$replace" ] || unprotect host
  fi
  printf 'AlertTopicArn=%s\n%s' "$topic" "${settings:+$settings
}" | deploy_stack host
  protect host Instance
  instance=$(output host InstanceId)
  [ -z "$replace" ] || [ "$instance" != "$replaced" ] || fail "the stack still has the old instance $instance"
  echo "provision: waiting for instance $instance to reach Systems Manager"
  tries=0
  until [ "$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$instance" \
    --query 'InstanceInformationList[0].PingStatus' --output text)" = Online ]; do
    tries=$((tries + 1))
    [ "$tries" -lt 60 ] || fail "the instance did not appear in Systems Manager within 10 minutes"
    sleep "${PLANNER_POLL_SECONDS:-10}"
  done
  if [ -n "$(stack_value edge Outputs Url)" ]; then
    echo "provision: the instance is ready; deploy with ./release.sh"
  else
    echo "provision: the instance is ready; create the public address with ./provision.sh edge"
  fi
  ;;
edge)
  enabled=true
  case ${2:-} in
  '') ;;
  off) enabled=false ;;
  *) fail "edge takes no argument but off" ;;
  esac
  instance=$(output host InstanceId)
  dns=$(output host InstanceDnsName)
  own_group=$(output host SecurityGroupId)
  vpc=$(output host VpcId)
  secret=$(aws ssm get-parameter --with-decryption --name /$prefix/origin-secret \
    --query Parameter.Value --output text)
  # CloudFront refuses to change a VPC origin that is in use, so a new instance gets a new one.
  slot=$(stack_value edge Parameters OriginSlot)
  known=$(stack_value edge Parameters InstanceId)
  retired=
  existing=$(stack_value edge Outputs Url)
  if [ -n "$known" ] && [ "$known" != "$instance" ]; then
    retired=$(output edge OriginId)
    if [ "$slot" = A ]; then slot=B; else slot=A; fi
  fi
  edge_parameters() {
    printf '%s=%s\n' InstanceId "$instance" InstanceDnsName "$dns" SecurityGroupId "$own_group" \
      OriginSlot "${slot:-A}" OriginSecret "$secret" Enabled "$enabled"
  }
  echo "provision: a new VPC origin and distribution take about 15 minutes"
  edge_parameters | deploy_stack edge
  protect edge Distribution
  # CloudFront created this group with the VPC origin. Admitting it opens port 80 to VPC
  # origins of this account only.
  group=$(aws ec2 describe-security-groups --query 'SecurityGroups[0].GroupId' --output text \
    --filters "Name=vpc-id,Values=$vpc" Name=group-name,Values=CloudFront-VPCOrigins-Service-SG)
  [ "$group" != None ] || fail "CloudFront has not created the group CloudFront-VPCOrigins-Service-SG"
  { edge_parameters && printf 'CloudFrontSecurityGroupId=%s\n' "$group"; } | deploy_stack edge
  if [ -n "$retired" ]; then
    etag=$(aws cloudfront get-vpc-origin --id "$retired" --query ETag --output text)
    aws cloudfront delete-vpc-origin --id "$retired" --if-match "$etag" >/dev/null ||
      echo "provision: delete the unused VPC origin $retired by hand" >&2
  fi
  url=$(output edge Url)
  if [ "$enabled" = false ]; then
    echo "provision: $url is switched off; ./provision.sh edge switches it on again"
    exit
  fi
  if [ -z "$existing" ]; then
    echo "provision: the public address is $url; deploy with ./release.sh"
    exit
  fi
  curl -fsS --retry 10 --retry-delay 6 --retry-all-errors "$url/api/v1/health" >/dev/null ||
    fail "$url/api/v1/health does not answer; release first with ./release.sh"
  echo "provision: the planner answers at $url"
  ;;
domain)
  domain=${2:-} certificate=${3:-}
  printf %s "$domain" | grep -Eqx '([a-z0-9-]+\.)+[a-z]{2,}' || fail "domain needs a name such as example.com"
  case $certificate in
  arn:aws*:acm:us-east-1:*) ;;
  *) fail "domain needs the ARN of a certificate in us-east-1, the only region CloudFront takes one from" ;;
  esac
  output edge Url >/dev/null
  printf '%s=%s\n' DomainName "$domain" CertificateArn "$certificate" | deploy_stack edge
  echo "provision: point $domain and www.$domain to $(output edge Url | sed 's|https://||'), then run ./release.sh"
  ;;
rotate)
  case ${2:-} in
  owner-password | app-password | ingest-password) generate "/$prefix/db/$2" --overwrite ;;
  origin-secret) generate "/$prefix/origin-secret" --overwrite ;;
  *) fail "rotate needs owner-password, app-password, ingest-password or origin-secret" ;;
  esac
  echo "provision: stored a new $2; it takes effect with the next deployment$([ "$2" != origin-secret ] || echo ' followed by ./provision.sh edge')"
  ;;
show)
  case ${2:-} in
  url) output edge Url ;;
  site) output edge SiteUrl ;;
  distribution) output edge DistributionId ;;
  bucket) output host BucketName ;;
  instance) output host InstanceId ;;
  *) fail "show needs url, site, bucket, instance or distribution" ;;
  esac
  echo
  ;;
*)
  fail "expected guardrails EMAIL, host, edge, domain NAME CERTIFICATE, rotate NAME or show NAME; see the top of this script"
  ;;
esac
