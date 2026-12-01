#!/usr/bin/env bash
# Shared by the scheduled ops jobs: one authenticated PostgREST GET against the Supabase
# project, the key passed to curl on stdin (never on a command line, never printed).
#
#   supabase_get <path-and-query>      -> body on stdout; non-zero on a non-2xx answer
#
# Needs SUPABASE_URL (https) and SUPABASE_OPS_KEY in the environment; callers check them.
supabase_get() {
  local base="${SUPABASE_URL%/}"
  case "$base" in
    https://*) ;;
    *) echo "::error title=Supabase::SUPABASE_URL must start with https://" >&2; return 1 ;;
  esac
  printf 'apikey: %s\nAuthorization: Bearer %s\n' "$SUPABASE_OPS_KEY" "$SUPABASE_OPS_KEY" | curl \
    --silent --show-error --fail \
    --proto '=https' --connect-timeout 10 --max-time 30 \
    --header @- \
    "$base/rest/v1/$1"
}
