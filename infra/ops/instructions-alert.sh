#!/usr/bin/env bash
# Hidden-instruction check alert (D-090, owner 2026-12-08: "alert, not silence"): reads how
# many consented reads today (UTC) the check could not run on - no checker, a cap, an
# error - from the web app's durable counter (ops_counters key
# alert:instructions_unrun:day:<YYYY-MM-DD>, written by app/lib/ops/instructions-alert.ts)
# and FAILS the run when it is above 0. No model read those documents (fail-closed); the
# alert says the safety check is not working. Prints a count only.
#
# Env (GitHub Actions): SUPABASE_URL (variable), SUPABASE_OPS_KEY (secret). Missing ->
# "skipped" notice and success. INSTRUCTIONS_ALERT_DAY (YYYY-MM-DD) overrides today (tests).
set -euo pipefail
# shellcheck source=infra/ops/supabase-request.sh
. "$(dirname "${BASH_SOURCE[0]}")/supabase-request.sh"

if [ -z "${SUPABASE_URL:-}" ] || [ -z "${SUPABASE_OPS_KEY:-}" ]; then
  echo "::notice title=Instructions alert skipped::SUPABASE_OPS_KEY secret or SUPABASE_URL variable is not configured."
  exit 0
fi
day="${INSTRUCTIONS_ALERT_DAY:-$(date -u +%Y-%m-%d)}"
[[ "$day" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { echo "::error title=Instructions alert::bad day"; exit 1; }
if ! body="$(supabase_get "ops_counters?key=eq.alert:instructions_unrun:day:$day&select=value,expires_at")"; then
  echo "::error title=Instructions alert::could not read the counter (project paused, key revoked or migration 0009 missing)"
  exit 1
fi
count="$(printf '%s' "$body" | jq -er 'if length == 0 then 0 else (.[0].value | tonumber | floor) end' 2>/dev/null)" ||
  { echo "::error title=Instructions alert::unexpected answer from the counter store"; exit 1; }
if [ "$count" -gt 0 ]; then
  echo "::error title=Hidden-instruction check did not run ${count} time(s) today::on ${count} consented read(s) today (UTC $day) the check could not run (no Gemini or GPT checker, a spend cap, or an error), so no AI read those documents. Check the engine's checker keys, ENGINE_SPEND_CAP_USD and the engine logs (alert instructions_check_unrun; docs/operations.md, Instructions alert)."
  exit 1
fi
echo "Hidden-instruction check: ran on every consented read today (UTC $day)"
