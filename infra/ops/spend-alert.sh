#!/usr/bin/env bash
# Daily and monthly spend alert (P8, 002 T045): reads today's and this month's (UTC) paid-call
# reservations from the web app's durable counters (ops_counters keys spend:day:<YYYY-MM-DD> and
# spend:month:<YYYY-MM>, micro-USD, migration 0009) and FAILS the run when either reaches
# SPEND_ALERT_PERCENT (default 80) of its cap. A failed scheduled run is GitHub's e-mail to the
# owner: no new service. Prints percentages only.
#
# Env (GitHub Actions): SUPABASE_URL (variable), SUPABASE_OPS_KEY (secret),
# OPS_DAILY_SPEND_CAP_USD and OPS_MONTHLY_SPEND_CAP_USD (variables, the same values as the web
# app's). Any missing -> "skipped" notice and success; one cap missing skips only its own check.
# SPEND_ALERT_DAY (YYYY-MM-DD) overrides today (tests).
set -euo pipefail
# shellcheck source=infra/ops/supabase-request.sh
. "$(dirname "${BASH_SOURCE[0]}")/supabase-request.sh"

if [ -z "${SUPABASE_URL:-}" ] || [ -z "${SUPABASE_OPS_KEY:-}" ]; then
  echo "::notice title=Spend alert skipped::SUPABASE_OPS_KEY secret or SUPABASE_URL variable is not configured."
  exit 0
fi
percent="${SPEND_ALERT_PERCENT:-80}"
if ! [[ "$percent" =~ ^[0-9]+$ ]] || [ "$percent" -lt 1 ] || [ "$percent" -gt 100 ]; then
  echo "::error title=Spend alert::SPEND_ALERT_PERCENT must be 1-100"
  exit 1
fi
day="${SPEND_ALERT_DAY:-$(date -u +%Y-%m-%d)}"
[[ "$day" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { echo "::error title=Spend alert::bad day"; exit 1; }

# check <Daily|Monthly> <cap variable name> <counter key> <when the budget opens again>
check() {
  local name="$1" var="$2" key="$3" again="$4" cap body micro used
  cap="${!var:-}"
  if [ -z "$cap" ]; then
    echo "::notice title=$name spend alert skipped::$var variable is not configured."
    return 0
  fi
  if ! [[ "$cap" =~ ^[0-9]+([.][0-9]+)?$ ]] || ! awk -v c="$cap" 'BEGIN { exit !(c > 0) }'; then
    echo "::error title=Spend alert::$var must be a positive number"
    return 1
  fi
  if ! body="$(supabase_get "ops_counters?key=eq.$key&select=value,expires_at")"; then
    echo "::error title=Spend alert::could not read the spend counter (project paused, key revoked or migration 0009 missing)"
    return 1
  fi
  # [] (nothing reserved yet) or [{"value":<micro-USD>,"expires_at":"..."}]
  micro="$(printf '%s' "$body" | jq -er 'if length == 0 then 0 else (.[0].value | tonumber) end' 2>/dev/null)" ||
    { echo "::error title=Spend alert::unexpected answer from the counter store"; return 1; }

  used="$(awk -v m="$micro" -v c="$cap" 'BEGIN { printf "%d", (m / 1000000) / c * 100 }')"
  if awk -v m="$micro" -v c="$cap" -v p="$percent" 'BEGIN { exit !(m >= c * 1000000 * p / 100) }'; then
    echo "::error title=$name spend at ${used}% of the cap::paid model calls reserved (UTC ${key##*:}) reached ${used}% of $var (alert at ${percent}%). At 100% the app answers \"busy, try again later\" until $again. Check the providers' own dashboards (docs/operations.md, Budget alerts)."
    return 1
  fi
  echo "$name spend (UTC ${key##*:}): ${used}% of the cap (alert at ${percent}%)"
}

# both are always checked, so one alert never hides the other
failed=0
check Daily OPS_DAILY_SPEND_CAP_USD "spend:day:$day" "00:00 UTC" || failed=1
check Monthly OPS_MONTHLY_SPEND_CAP_USD "spend:month:${day:0:7}" "the 1st, 00:00 UTC" || failed=1
exit "$failed"
