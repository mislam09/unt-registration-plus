# Shared by the scripts that run on a workstation, which source it.
# shellcheck shell=sh
AWS_REGION=${PLANNER_REGION:-us-east-2} AWS_PAGER=
export AWS_REGION AWS_PAGER
program=$(basename "$0" .sh)
fail() {
  echo "$program: $*" >&2
  exit 1
}
aws sts get-caller-identity >/dev/null || fail "sign in to AWS first"

# Prints nothing for a missing stack or key. The CLI prints None for a stack without any
# outputs, such as one whose creation failed.
stack_value() { # STACK Outputs|Parameters KEY
  field=Output
  [ "$2" = Outputs ] || field=Parameter
  aws cloudformation describe-stacks --stack-name "unt-registration-plus-$1" \
    --query "Stacks[0].$2[?${field}Key=='$3'].${field}Value" --output text 2>/dev/null | grep -vx None || true
}
