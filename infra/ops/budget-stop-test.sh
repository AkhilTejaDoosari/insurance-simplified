#!/usr/bin/env bash
# Tests the $14 stop on purpose (T043). The owner runs it as admin; `status` also works with `aws-view`.
#   AWS_PROFILE=... budget-stop-test.sh status | rights | block | stop | unblock | rearm
# rights: asks AWS whether the stop's role may do its three steps; changes nothing
# The others work only once AWS has started an action: it refuses them in STANDBY (seen 2026-12-29).
# block: no more waking · stop: stop the server · unblock: allow waking again
# rearm: watch the spending again. Needed: AWS ignores an undone action for the rest of the month.
# Prints states only, never the account number or an address.
set -uo pipefail
hide() { sed -E 's/[0-9]{12}/ACCOUNT/g'; }
account=$(aws sts get-caller-identity --query Account --output text 2>/dev/null) || { echo "no AWS access: sign in first"; exit 1; }

show() {
  aws budgets describe-budget-actions-for-account --account-id "$account" --region us-east-1 \
    --query 'Actions[].[ActionType,Status]' --output text 2>&1 | hide |
    sed -e 's/APPLY_IAM_POLICY/block waking:/' -e 's/RUN_SSM_DOCUMENTS/stop the server:/'
}
# act <action type> <execution type>
act() {
  local id name
  IFS=$'\t' read -r id name < <(aws budgets describe-budget-actions-for-account --account-id "$account" --region us-east-1 \
    --query "Actions[?ActionType=='$1'].[ActionId,BudgetName]" --output text)
  [ -n "${id:-}" ] && [ -n "${name:-}" ] || { echo "FAIL  the action was not found"; return 1; }
  if out=$(aws budgets execute-budget-action --account-id "$account" --region us-east-1 --budget-name "$name" \
    --action-id "$id" --execution-type "$2" --query ExecutionType --output text 2>&1); then
    echo "SENT  $2"
  else
    echo "REFUSED  $(printf '%s' "$out" | tr '\n' ' ' | hide)"
    return 1
  fi
}

# may <words> <action> <resource> <context key> <context value>
may() {
  local answer
  answer=$(aws iam simulate-principal-policy --policy-source-arn "arn:aws:iam::${account}:role/insurance-boot-budget-stop" \
    --action-names "$2" --resource-arns "$3" \
    --context-entries "ContextKeyName=$4,ContextKeyValues=$5,ContextKeyType=string" \
    --query 'EvaluationResults[0].EvalDecision' --output text 2>/dev/null) || answer="AWS did not answer"
  if [ "$answer" = allowed ]; then echo "PASS  $1: allowed"; else echo "FAIL  $1: $answer"; return 1; fi
}

bad=0
case "${1:-}" in
  status) show; exit 0 ;;
  rights)
    server=$(aws ec2 describe-instances --region us-east-2 --filters Name=tag:Name,Values=insurance-app-engine \
      Name=instance-state-name,Values=pending,running,stopping,stopped --query 'Reservations[].Instances[].InstanceId' --output text)
    may "block waking" iam:AttachRolePolicy "arn:aws:iam::${account}:role/insurance-app-web" \
      iam:PolicyARN "arn:aws:iam::${account}:policy/insurance-boot-no-wake" || bad=1
    may "start the stop" ssm:StartAutomationExecution '*' aws:RequestedRegion us-east-2 || bad=1
    may "stop the server" ec2:StopInstances "arn:aws:ec2:us-east-2:${account}:instance/$server" \
      aws:ResourceTag/Name insurance-app-engine || bad=1
    exit "$bad"
    ;;
  block) act APPLY_IAM_POLICY APPROVE_BUDGET_ACTION || bad=1 ;;
  stop) act RUN_SSM_DOCUMENTS APPROVE_BUDGET_ACTION || bad=1 ;;
  unblock) act APPLY_IAM_POLICY REVERSE_BUDGET_ACTION || bad=1 ;;
  rearm)
    act APPLY_IAM_POLICY RESET_BUDGET_ACTION || bad=1
    act RUN_SSM_DOCUMENTS RESET_BUDGET_ACTION || bad=1
    ;;
  *) echo "usage: budget-stop-test.sh status | rights | block | stop | unblock | rearm"; exit 2 ;;
esac
sleep "${WAIT:-10}"
show
exit "$bad"
