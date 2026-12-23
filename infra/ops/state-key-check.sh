#!/usr/bin/env bash
# Shows that no real key is in the bootstrap state (002 T005). The OWNER runs it in their own
# Terminal, signed in for bootstrap, AFTER pasting the keys and `terraform apply -refresh-only`:
# a refresh is the moment Terraform could copy a pasted key into the state.
#   bash infra/ops/state-key-check.sh        (from the repository root)
# Prints parameter names only. Values stay in memory: never in a file, an argument or the output.
set -euo pipefail
set +x

state=$(terraform -chdir=infra/terraform/bootstrap state pull) || { echo "state-key-check: cannot read the state" >&2; exit 2; }
bad=0
for key in ENGINE_SERVICE_TOKEN ENGINE_ANTHROPIC_API_KEY ENGINE_GEMINI_PAID_API_KEY; do
  name="/insurance-app/$key"
  # The state must be the one that manages this key, or "not found" would prove nothing.
  if ! jq -e --arg n "$name" 'any(.resources[]?.instances[]?.attributes.name?; . == $n)' <<<"$state" >/dev/null 2>&1; then
    echo "WRONG STATE     $name is not managed by this state"
    bad=1
    continue
  fi
  value=$(aws ssm get-parameter --region us-east-2 --with-decryption --name "$name" --query Parameter.Value --output text 2>/dev/null) || value=""
  if [ -z "$value" ] || [ "$value" = PLACEHOLDER ]; then
    echo "NOT PASTED YET  $name"
    bad=1
  elif found=$(jq --rawfile v <(printf '%s' "$value") '[.. | strings | select(contains($v))] | length' <<<"$state" 2>/dev/null) && [ "$found" = 0 ]; then
    echo "not in state    $name"
  elif [ -n "${found:-}" ]; then
    echo "FOUND IN STATE  $name: replace this key at its provider"
    bad=1
  else
    echo "UNCLEAR         $name could not be checked"
    bad=1
  fi
  unset value found
done
[ "$bad" -eq 0 ] && echo "state-key-check: no key is in the state"
exit "$bad"
