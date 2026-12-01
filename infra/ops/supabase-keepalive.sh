#!/usr/bin/env bash
# Supabase free-tier keep-alive (P8): one cheap authenticated read so the project is not
# paused after a week without activity. Reads at most one opaque counter key from
# ops_counters (migration 0009) and prints nothing from it.
#
# Env (GitHub Actions): SUPABASE_URL (variable), SUPABASE_OPS_KEY (secret). Either one
# missing -> a "skipped" notice and success (nothing is deployed yet).
set -euo pipefail
# shellcheck source=infra/ops/supabase-request.sh
. "$(dirname "${BASH_SOURCE[0]}")/supabase-request.sh"

if [ -z "${SUPABASE_URL:-}" ] || [ -z "${SUPABASE_OPS_KEY:-}" ]; then
  echo "::notice title=Supabase keep-alive skipped::SUPABASE_OPS_KEY secret or SUPABASE_URL variable is not configured."
  exit 0
fi
if ! supabase_get "ops_counters?select=key&limit=1" >/dev/null; then
  echo "::error title=Supabase keep-alive::the read failed (project paused, key revoked or migration 0009 missing)"
  exit 1
fi
echo "Supabase keep-alive: read ok"
