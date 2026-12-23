#!/usr/bin/env bash
# Run the whole app on this Mac: the engine (127.0.0.1:8000) AND the web app
# (http://127.0.0.1:3333). The web app alone can take an upload but not read it
# ("We couldn't read your documents"), so this starts both and stops both (Ctrl-C).
#
#   scripts/run-local.sh          our own readers only: no paid AI, $0. Values show as
#                                 "Couldn't confirm"; the sample plans still show checked values.
#   scripts/run-local.sh --ai     uploads may be read by AI, only when you tick the consent box:
#                                 Claude reads, the paid Gemini account checks. Uses the keys in
#                                 the main checkout's .env.local. Hard stop: $1.00 a day in
#                                 total and $0.20 a document (LOCAL_DAILY_CAP_USD changes the first).
#                                 Needs LOCAL_MONTHLY_CAP_USD, the most a UTC month may cost:
#                                 LOCAL_MONTHLY_CAP_USD=5 scripts/run-local.sh --ai
#
# Storage and database: the local Supabase stack when it is running
# (scripts/e2e-local-supabase.sh), else whatever web/.env.local names.
# Ports: WEB_PORT and ENGINE_PORT. Key values are never printed.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
MAIN=$(dirname "$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir)")
WEB_PORT=${WEB_PORT:-3333} ENGINE_PORT=${ENGINE_PORT:-8000}
AI=0
case "${1:-}" in "") ;; --ai) AI=1 ;; *) echo "usage: scripts/run-local.sh [--ai]" >&2; exit 2 ;; esac

for port in "$WEB_PORT" "$ENGINE_PORT"; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Port $port is already in use. Stop that program first, or set WEB_PORT / ENGINE_PORT." >&2
    exit 1
  fi
done
[ -d "$ROOT/web/node_modules" ] || { echo "First run: (cd web && npm install)" >&2; exit 1; }

# one value from the main checkout's .env.local, never printed
key() {
  sed -n "s/^\(export \)\{0,1\}$1=//p" "$MAIN/.env.local" 2>/dev/null | tail -n1 | sed "s/^[\"']//; s/[\"']\$//"
}

ENGINE_SERVICE_TOKEN=$(openssl rand -hex 24)
export ENGINE_SERVICE_TOKEN
engine_env=(ENGINE_ENV=development ENGINE_LIGHT_MODE=1 ENGINE_SPEND_CAP_USD=0)
if [ "$AI" = 1 ]; then
  : "${LOCAL_MONTHLY_CAP_USD:?--ai needs the USD cap per UTC month, not below the daily one (e.g. 5)}"
  ENGINE_ANTHROPIC_API_KEY=$(key ENGINE_ANTHROPIC_API_KEY)
  ENGINE_GEMINI_PAID_API_KEY=$(key ENGINE_GEMINI_PAID_API_KEY)
  if [ -z "$ENGINE_ANTHROPIC_API_KEY" ] || [ -z "$ENGINE_GEMINI_PAID_API_KEY" ]; then
    echo "--ai needs ENGINE_ANTHROPIC_API_KEY and ENGINE_GEMINI_PAID_API_KEY in $MAIN/.env.local" >&2
    exit 1
  fi
  export ENGINE_ANTHROPIC_API_KEY ENGINE_GEMINI_PAID_API_KEY
  mkdir -p "$MAIN/.local/data"
  # the models, thinking and prices of the measured runs (D-085, docs/quality.md)
  engine_env=(
    ENGINE_ENV=development ENGINE_LIGHT_MODE=1
    ENGINE_ANTHROPIC_MODEL=claude-haiku-5-5 ENGINE_ANTHROPIC_EFFORT=low
    ENGINE_GEMINI_PAID_MODEL=gemini-3.8-flash ENGINE_GEMINI_PAID_THINKING=low
    ENGINE_PRICE_ANTHROPIC_IN=0.10 ENGINE_PRICE_ANTHROPIC_OUT=0.50
    ENGINE_PRICE_GEMINI_PAID_IN=0.75 ENGINE_PRICE_GEMINI_PAID_OUT=3.75
    "ENGINE_CLOUD_PROVIDERS=anthropic,gemini_paid"
    "ENGINE_CLOUD_RETENTION_REVIEWED=anthropic,gemini_paid"
    ENGINE_CLOUD_CUSTOMER_DOCUMENTS=approved
    ENGINE_SPEND_CAP_USD="${LOCAL_DAILY_CAP_USD:-1.00}" ENGINE_MONTHLY_SPEND_CAP_USD="$LOCAL_MONTHLY_CAP_USD" ENGINE_DOCUMENT_COST_CAP_USD=0.20
    ENGINE_SPEND_LEDGER="$MAIN/.local/data/local-app-spend.ledger"
  )
fi

web_env=(ENGINE_URL="http://127.0.0.1:$ENGINE_PORT")
# the web app's own daily and monthly caps for the same calls (web/app/lib/ops/spend-cap.ts)
[ "$AI" = 0 ] || web_env+=(OPS_COUNTER_STORE=postgrest OPS_DAILY_SPEND_CAP_USD="${LOCAL_DAILY_CAP_USD:-1.00}" OPS_MONTHLY_SPEND_CAP_USD="$LOCAL_MONTHLY_CAP_USD" OPS_COST_ENGINE_DOCUMENT_USD=0.20 OPS_AI_DOCUMENTS_PER_VISITOR_PER_DAY=50)
STORAGE=$(docker ps --format '{{.Names}}' 2>/dev/null | grep '^supabase_storage_insurance-e2e$' || true)
if [ -n "$STORAGE" ]; then
  SUPABASE_SECRET_KEY=$(docker exec "$STORAGE" printenv SERVICE_KEY)
  export SUPABASE_SECRET_KEY
  web_env+=(SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_STORAGE_BUCKET=e2e-documents)
  echo "Storage: the local Supabase stack"
else
  [ -e "$ROOT/web/.env.local" ] || ln -s "$MAIN/web/.env.local" "$ROOT/web/.env.local"
  echo "Storage: the project named in web/.env.local"
fi

pids=()
# shellcheck disable=SC2329 # called by the trap
stop() { trap - EXIT INT TERM; kill "${pids[@]}" 2>/dev/null || true; wait 2>/dev/null || true; }
trap stop EXIT INT TERM

(cd "$ROOT/engine" && exec env "${engine_env[@]}" uv run uvicorn app.main:app --host 127.0.0.1 --port "$ENGINE_PORT") &
pids+=($!)
for _ in $(seq 60); do
  curl -fs "http://127.0.0.1:$ENGINE_PORT/health" >/dev/null 2>&1 && break
  kill -0 "${pids[0]}" 2>/dev/null || { echo "The engine did not start (see above)." >&2; exit 1; }
  sleep 1
done
curl -fs "http://127.0.0.1:$ENGINE_PORT/health" >/dev/null || { echo "The engine did not answer within 60 s." >&2; exit 1; }

(cd "$ROOT/web" && unset ENGINE_ANTHROPIC_API_KEY ENGINE_GEMINI_PAID_API_KEY && exec env "${web_env[@]}" ./node_modules/.bin/next dev -H 127.0.0.1 -p "$WEB_PORT") &
pids+=($!)
echo "Open http://127.0.0.1:$WEB_PORT  (AI for uploads: $([ "$AI" = 1 ] && echo "on, with consent" || echo off)). Ctrl-C stops both."
while kill -0 "${pids[0]}" 2>/dev/null && kill -0 "${pids[1]}" 2>/dev/null; do sleep 2; done
echo "One of the two stopped; stopping the other." >&2
exit 1
