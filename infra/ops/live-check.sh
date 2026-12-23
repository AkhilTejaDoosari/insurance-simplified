#!/usr/bin/env bash
# The (auto) lines of the live-site checklist (specs/002-aws-launch/quickstart.md, lines 0 to 5).
# Run it from a computer outside AWS. It wakes the engine once and makes no paid call.
#   SITE_URL=https://... ENGINE_URL=https://... [S3_BUCKET=...] [OPS_CHECK_TOKEN=...] live-check.sh
# Prints names, statuses and seconds; never the bucket or the token. One failed or skipped line = exit 1.
set -uo pipefail

site="${SITE_URL:?set SITE_URL to the site https origin}"
engine="${ENGINE_URL:?set ENGINE_URL to the engine https origin}"
site="${site%/}"
engine="${engine%/}"
wake_limit="${LIVE_CHECK_WAKE_LIMIT:-180}"
pause="${LIVE_CHECK_PAUSE:-5}"
bad=0

pass() { echo "PASS     $1"; }
wrong() { echo "FAIL     $1"; bad=1; }
skip() { echo "SKIPPED  $1"; bad=1; }

headers=()
[ -z "${OPS_CHECK_TOKEN:-}" ] || headers=(-H "x-ops-check: $OPS_CHECK_TOKEN")
status() { curl -sS -o /dev/null --max-time 15 -w '%{http_code}' "$@" 2>/dev/null || true; }
on_site() { status ${headers[@]+"${headers[@]}"} "$@"; }

# 0: the wake, timed until the engine itself says it is ready
started=$SECONDS
asked=$(on_site -X POST "$site/api/engine/wake")
ready=""
while [ $((SECONDS - started)) -le "$wake_limit" ]; do
  if [ "$(status "$engine/ready")" = 200 ]; then ready=1; break; fi
  sleep "$pause"
done
took=$((SECONDS - started))
if [ "$asked" != 200 ]; then
  wrong "0 wake: the site answered $asked"
elif [ -n "$ready" ] && [ "$took" -lt "$wake_limit" ]; then
  pass "0 wake: ready after ${took}s"
else
  wrong "0 wake: not ready within ${wake_limit}s"
fi

# 1
for route in /api/health /api/ready; do
  code=$(on_site "$site$route")
  if [ "$code" = 200 ]; then pass "1 site $route: 200"; else wrong "1 site $route: $code"; fi
done
code=$(status "$engine/health")
if [ "$code" = 200 ]; then pass "1 engine /health: 200"; else wrong "1 engine /health: $code"; fi

# 2: curl refuses a certificate that is not valid, so an answer over https is the proof
host="${engine#https://}"
plain="${LIVE_CHECK_PLAIN_URL:-http://$host}"
redirect=$(curl -sS -o /dev/null --max-time 15 -w '%{http_code} %{redirect_url}' "$plain/health" 2>/dev/null || true)
case "$redirect" in
  30[1278]" https://$host"*) pass "2 http redirects to https" ;;
  *) wrong "2 http does not redirect to https (${redirect%% *})" ;;
esac
case "$engine" in
  https://*) if [ "$code" = 200 ]; then pass "2 certificate is valid"; else wrong "2 certificate not proven: no answer over https"; fi ;;
  *) wrong "2 the engine address is not https" ;;
esac

# 3: every TCP port, from outside
if command -v nmap >/dev/null 2>&1; then
  open=$(nmap -Pn -p- -T4 --open -oG - "$host" 2>/dev/null | grep -oE '[0-9]+/open/tcp' | cut -d/ -f1 | sort -n | paste -sd' ' -)
  if [ "$open" = "80 443" ]; then pass "3 ports: only 80 and 443"; else wrong "3 open ports: ${open:-none seen}"; fi
else
  skip "3 port scan: install nmap (brew install nmap)"
fi

# 4: the body is empty on purpose; the token is checked first
code=$(status -X POST -H 'content-type: application/json' -d '{}' "$engine/v1/compare")
case "$code" in 401 | 403) pass "4 engine without its token: $code" ;; *) wrong "4 engine without its token: $code" ;; esac

# 5
if [ -n "${S3_BUCKET:-}" ]; then
  store="${LIVE_CHECK_STORE_URL:-https://$S3_BUCKET.s3.us-east-2.amazonaws.com}"
  code=$(status "$store/samples/v1/template.json")
  if [ "$code" = 403 ]; then pass "5 stored file without permission: 403"; else wrong "5 stored file without permission: $code"; fi
else
  skip "5 stored file: set S3_BUCKET"
fi

[ "$bad" -eq 0 ] && echo "live-check: every automatic line passes"
exit "$bad"
