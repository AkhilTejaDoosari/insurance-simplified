#!/usr/bin/env bash
# Daily spend alert (P8): reads today's (UTC) paid-call reservations from the web app's
# durable counter (ops_counters key spend:day:<YYYY-MM-DD>, micro-USD, migration 0009) and
# FAILS the run when they reach SPEND_ALERT_PERCENT (default 80) of the daily cap. A failed
# scheduled run is GitHub's e-mail to the owner: no new service. Prints a percentage only.
#
# Env (GitHub Actions): SUPABASE_URL (variable), SUPABASE_OPS_KEY (secret),
# OPS_DAILY_SPEND_CAP_USD (variable, the same value as the web app's). Any missing ->
# "skipped" notice and success. SPEND_ALERT_DAY (YYYY-MM-DD) overrides today (tests).
set -euo pipefail
# shellcheck source=infra/ops/supabase-request.sh
. "$(dirname "${BASH_SOURCE[0]}")/supabase-request.sh"

if [ -z "${SUPABASE_URL:-}" ] || [ -z "${SUPABASE_OPS_KEY:-}" ] || [ -z "${OPS_DAILY_SPEND_CAP_USD:-}" ]; then
  echo "::notice title=Spend alert skipped::SUPABASE_OPS_KEY secret, SUPABASE_URL or OPS_DAILY_SPEND_CAP_USD variable is not configured."
  exit 0
fi
cap="$OPS_DAILY_SPEND_CAP_USD"
percent="${SPEND_ALERT_PERCENT:-80}"
if ! [[ "$cap" =~ ^[0-9]+([.][0-9]+)?$ ]] || ! awk -v c="$cap" 'BEGIN { exit !(c > 0) }'; then
  echo "::error title=Spend alert::OPS_DAILY_SPEND_CAP_USD must be a positive number"
  exit 1
fi
if ! [[ "$percent" =~ ^[0-9]+$ ]] || [ "$percent" -lt 1 ] || [ "$percent" -gt 100 ]; then
  echo "::error title=Spend alert::SPEND_ALERT_PERCENT must be 1-100"
  exit 1
fi

day="${SPEND_ALERT_DAY:-$(date -u +%Y-%m-%d)}"
[[ "$day" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { echo "::error title=Spend alert::bad day"; exit 1; }
if ! body="$(supabase_get "ops_counters?key=eq.spend:day:$day&select=value,expires_at")"; then
  echo "::error title=Spend alert::could not read the spend counter (project paused, key revoked or migration 0009 missing)"
  exit 1
fi
# [] (nothing reserved today) or [{"value":<micro-USD>,"expires_at":"..."}]
micro="$(printf '%s' "$body" | jq -er 'if length == 0 then 0 else (.[0].value | tonumber) end' 2>/dev/null)" ||
  { echo "::error title=Spend alert::unexpected answer from the counter store"; exit 1; }

used="$(awk -v m="$micro" -v c="$cap" 'BEGIN { printf "%d", (m / 1000000) / c * 100 }')"
if awk -v m="$micro" -v c="$cap" -v p="$percent" 'BEGIN { exit !(m >= c * 1000000 * p / 100) }'; then
  echo "::error title=Daily spend at ${used}% of the cap::paid model calls reserved today (UTC $day) reached ${used}% of OPS_DAILY_SPEND_CAP_USD (alert at ${percent}%). At 100% the app answers \"busy, try again later\" until 00:00 UTC. Check the KodeKey dashboard (docs/operations.md, Budget alerts)."
  exit 1
fi
echo "Spend today (UTC $day): ${used}% of the daily cap (alert at ${percent}%)"
