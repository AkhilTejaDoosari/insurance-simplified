#!/usr/bin/env bash
# The AWS steps of .github/workflows/infra.yml. Runs in GitHub Actions only.
#   infra.sh plan apply|destroy   plan the main stack, save the plan in the state bucket
#   infra.sh apply                apply exactly that plan (key and SHA-256 from the plan job)
#   infra.sh stop | resume        stop the server and block waking | allow waking again
#
# The logs are public. Terraform's own output (values, addresses, ids) goes to a file on the
# runner; only resource names, actions and error titles are printed, account numbers and
# email addresses removed.
# Env: STATE_BUCKET; for apply also PLAN_KEY and PLAN_SHA256; GITHUB_OUTPUT, GITHUB_RUN_ID.
set -euo pipefail

log=$(mktemp)
plan_file="${RUNNER_TEMP:-/tmp}/main.tfplan"
trap 'rm -f "$log" "$plan_file"' EXIT

hide() { sed -E 's/[0-9]{12}/<account>/g; s/[[:alnum:]._%+-]+@[[:alnum:].-]+/<email>/g'; }
fail() {
  echo "::error title=Infra::$1"
  grep -E '^(│ )?Error: ' "$log" | hide >&2 || true
  exit 1
}
# The Vercel and Supabase parts are switched off here, but their providers still ask for a token
# of the right shape before they do nothing. These are placeholders, not credentials.
tf() { VERCEL_API_TOKEN=switchedoffswitchedoff00 SUPABASE_ACCESS_TOKEN=switched-off terraform -chdir=infra/terraform "$@"; }
init() {
  tf init -input=false -no-color -backend-config="bucket=${STATE_BUCKET:?}" >"$log" 2>&1 || fail "terraform init failed"
}

case "${1:-}" in
  plan)
    args=(-input=false -no-color -lock=false -detailed-exitcode "-out=$plan_file")
    case "${2:-}" in
      apply) ;;
      destroy) args+=(-destroy) ;;
      *) echo "usage: infra.sh plan apply|destroy" >&2; exit 2 ;;
    esac
    init
    code=0
    tf plan "${args[@]}" >"$log" 2>&1 || code=$?
    if [ "$code" -eq 0 ]; then
      echo "No changes: nothing to approve."
      echo "changes=false" >>"$GITHUB_OUTPUT"
      exit 0
    fi
    [ "$code" -eq 2 ] || fail "terraform plan failed"
    summary=$(tf show -json "$plan_file" 2>"$log" |
      jq -r '.resource_changes[] | select(.change.actions != ["no-op"] and .change.actions != ["read"]) | "\(.change.actions | join("+"))  \(.address)"' |
      hide) || fail "could not read the plan"
    # Only what the contract allows may even be offered for approval (002 T008).
    allowed=$(grep -E '^aws_[a-z0-9_]+$' infra/terraform/allowed-resources.txt) || fail "no list of allowed resources"
    types=$(tf show -json "$plan_file" 2>"$log" | jq -r '.resource_changes[] | select(.mode != "data") | .type' | sort -u) || fail "could not read the plan"
    extra=$(grep -vxF "$allowed" <<<"$types" || true)
    if [ -n "$extra" ]; then
      echo "Not in infra/terraform/allowed-resources.txt: ${extra//$'\n'/, }" >&2
      fail "the plan holds a resource type that is not allowed"
    fi
    printf 'Planned changes (%s):\n%s\n' "$2" "$summary"
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
      # shellcheck disable=SC2016 # the backticks are Markdown
      printf '### Planned changes (%s)\n```\n%s\n```\n' "$2" "$summary" >>"$GITHUB_STEP_SUMMARY"
    fi
    key="plans/${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:-1}.tfplan"
    aws s3 cp --only-show-errors "$plan_file" "s3://$STATE_BUCKET/$key" >"$log" 2>&1 || fail "could not save the plan"
    {
      echo "changes=true"
      echo "key=$key"
      echo "sha256=$(shasum -a 256 "$plan_file" | cut -d' ' -f1)"
    } >>"$GITHUB_OUTPUT"
    ;;
  apply)
    [[ "${PLAN_KEY:-}" =~ ^plans/[0-9]+-[0-9]+\.tfplan$ ]] || fail "no approved plan"
    [[ "${PLAN_SHA256:-}" =~ ^[0-9a-f]{64}$ ]] || fail "no approved plan"
    init
    aws s3 cp --only-show-errors "s3://$STATE_BUCKET/$PLAN_KEY" "$plan_file" >"$log" 2>&1 || fail "could not fetch the plan"
    [ "$(shasum -a 256 "$plan_file" | cut -d' ' -f1)" = "$PLAN_SHA256" ] || fail "the saved plan is not the one that was approved"
    code=0
    tf apply -input=false -no-color "$plan_file" >"$log" 2>&1 || code=$?
    { grep -oE '^[^ ]+: (Creation|Modifications|Destruction) complete' "$log" || true; } | hide
    [ "$code" -eq 0 ] || fail "terraform apply failed; what is listed above was done"
    { grep -E '^Apply complete!' "$log" || true; } | hide
    ;;
  stop | resume)
    # The same "no wake" policy the $14 stop uses, on the web app's role.
    account=$(aws sts get-caller-identity --query Account --output text 2>"$log") || fail "no AWS access"
    policy="arn:aws:iam::$account:policy/insurance-boot-no-wake"
    if [ "$1" = resume ]; then
      aws iam detach-role-policy --role-name insurance-app-web --policy-arn "$policy" >"$log" 2>&1 || fail "could not allow waking"
      echo "Waking is allowed again."
      exit 0
    fi
    aws iam attach-role-policy --role-name insurance-app-web --policy-arn "$policy" >"$log" 2>&1 || fail "could not block waking"
    echo "Waking is blocked."
    ids=$(aws ec2 describe-instances --filters Name=tag:Name,Values=insurance-app-engine \
      Name=instance-state-name,Values=pending,running --query 'Reservations[].Instances[].InstanceId' --output text 2>"$log") ||
      fail "could not look for the server"
    if [ -z "$ids" ]; then
      echo "The server was already stopped."
      exit 0
    fi
    read -ra id_list <<<"$ids"
    aws ec2 stop-instances --instance-ids "${id_list[@]}" >"$log" 2>&1 || fail "could not stop the server"
    echo "The server is stopping."
    ;;
  *)
    echo "usage: infra.sh plan apply|destroy, apply, stop or resume" >&2
    exit 2
    ;;
esac
