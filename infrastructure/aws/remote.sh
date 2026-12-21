#!/bin/sh
# Run a command on the instance through Systems Manager and print its output. It runs as root
# in the directory of the deployed release.
#   ./remote.sh ./deploy.sh import grades --release all
#   ./remote.sh ./deploy.sh compose logs --tail 50 app
# Run Command keeps the command and the first 24,000 characters of its output for 30 days, so
# never put a secret in either. "-" reads a script from standard input instead.
set -eu
AWS_REGION=${PLANNER_REGION:-us-east-2} AWS_PAGER=
export AWS_REGION AWS_PAGER
fail() { echo "remote: $*" >&2; exit 1; }
[ "$#" -gt 0 ] || fail "expected a command"
command -v python3 >/dev/null || fail "python3 is required"
instance=$(aws cloudformation describe-stacks --stack-name unt-registration-plus-host \
  --query "Stacks[0].Outputs[?OutputKey=='InstanceId'].OutputValue" --output text)
[ -n "$instance" ] || fail "the host stack names no instance"
if [ "$1" = - ]; then
  script=$(cat)
else
  # Quoted again, because the instance's shell splits the command a second time.
  script="cd /opt/unt-registration-plus && $(python3 -c 'import shlex, sys; print(shlex.join(sys.argv[1:]))' "$@")"
fi
id=$(printf %s "$script" |
  python3 -c 'import json, sys; print(json.dumps({"commands": [sys.stdin.read()], "executionTimeout": ["3600"]}))' |
  aws ssm send-command --document-name AWS-RunShellScript --instance-ids "$instance" \
    --timeout-seconds 600 --parameters file:///dev/stdin --query Command.CommandId --output text)
# The invocation appears a moment after the command, so the first answers can be errors.
errors=0
while :; do
  sleep "${PLANNER_POLL_SECONDS:-3}"
  if status=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" \
    --query Status --output text 2>/dev/null); then
    errors=0
  else
    errors=$((errors + 1)) status=Pending
    [ "$errors" -lt 20 ] || fail "cannot read the result of command $id, which may still be running"
  fi
  case $status in Pending | InProgress | Delayed) ;; *) break ;; esac
done
invocation() {
  aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" --query "$1" --output text
}
invocation StandardOutputContent
invocation StandardErrorContent >&2
[ "$status" = Success ] || fail "the command ended as $status with exit code $(invocation ResponseCode)"
