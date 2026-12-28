#!/usr/bin/env bash
# Stop the server when nobody uses it (specs/002-aws-launch/research.md §10, FR-026). A
# systemd timer runs this every minute as root. AWS treats the shutdown as "stop".
#
# It stops when no read is running and
#   - for 20 minutes there was no read and no engine request except health checks, or
#   - the server used up the hours of this UTC day (DAY_LIMIT in lib.sh) (also right after a later wake).
#
# Signs, written by the engine on its volume (engine/app/core/activity.py):
#   last-request, last-job  touched on every use; only "has it changed?" counts, so a clock
#                           that jumps changes nothing
#   job.lock                held by the worker during a read; the kernel frees it on a crash
# Time comes from the uptime, which never jumps. Whatever is missing or damaged counts
# towards stopping. No "set -e": one failed step must not end the look.
set -uo pipefail
# shellcheck source=lib.sh disable=SC1091
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh" || exit 1

IDLE_LIMIT=1200     # 20 minutes without use
STUCK_LIMIT=3600    # a read that gave no sign for an hour hangs; a whole read takes 15 minutes at most
UPTIME_LIMIT=93600  # 26 hours (14 again with 6 hours a day): more than two full days' limits around midnight plus a read
STATE="$RUN_DIR/idle" # "<uptime> <idle> <quiet read> <last-request> <last-job>"

mtime() { # when the file last changed, or 0
  local t
  t="$(stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null)" || t=0
  [[ "$t" =~ ^[0-9]{1,12}$ ]] || t=0
  echo "$t"
}

add_on_time() { # <seconds>; sets used
  local day kept
  used="$(used_today)"
  [[ "$used" =~ ^[0-9]+$ ]] || used="$DAY_LIMIT"
  day="$(date -u +%F)" || return
  if [ "$used" -lt "$DAY_LIMIT" ]; then used=$((used + $1)); fi
  # the last days stay, so a clock that jumps for a while does not lose today's count
  kept="$(grep -aE '^20[0-9]{2}-[0-9]{2}-[0-9]{2} [0-9]{1,6}$' "$ON_TIME_FILE" 2>/dev/null | grep -v "^$day " | sort | tail -n 6)"
  if ! printf '%s%s %d\n' "${kept:+$kept
}" "$day" "$used" >"$ON_TIME_FILE.new" || ! mv -f "$ON_TIME_FILE.new" "$ON_TIME_FILE"; then
    log "the on-time counter cannot be saved: today counts as used up"
    used="$DAY_LIMIT"
  fi
}

mkdir -p "$RUN_DIR"
chmod 700 "$RUN_DIR"

now="$(uptime_s)" || now="$UPTIME_LIMIT"
signs="$(signs_dir)" || signs=/nowhere
request="$(mtime "$signs/last-request")"
job="$(mtime "$signs/last-job")"

line=""
[ ! -f "$STATE" ] || read -r line <"$STATE"
if [[ "$line" =~ ^[0-9]{1,9}( [0-9]{1,12}){4}$ ]]; then
  read -r last idle quiet old_request old_job <<<"$line"
else
  last=-1
fi
if [ "$last" -ge 0 ] && [ "$last" -le "$now" ]; then
  elapsed=$((now - last)) idle=$((idle + now - last)) quiet=$((quiet + now - last))
  if [ "$job" != "$old_job" ]; then quiet=0 idle=0; fi
  if [ "$request" != "$old_request" ]; then idle=0; fi
else
  # the first look after a boot, or a damaged record: idle since the boot
  elapsed="$now" idle="$now" quiet="$now"
fi
if ! echo "$now $idle $quiet $request $job" >"$STATE"; then log "the idle record cannot be saved"; fi

add_on_time "$elapsed"
minutes=$((used / 60))
# the "on too long" alarm and the owner see the day's count without a login
if [ $((used / 600)) -ne $(((used - elapsed) / 600)) ]; then
  host_log on-time counting "$minutes"
  log_ai_month
fi

reason=""
if [ "$idle" -ge "$IDLE_LIMIT" ]; then reason=idle; fi
if [ "$used" -ge "$DAY_LIMIT" ]; then reason=daily-limit; fi
if [ "$now" -ge "$UPTIME_LIMIT" ]; then reason=on-too-long; fi
[ -n "$reason" ] || exit 0

# A boot or deploy at work holds this off, but not for ever.
if ! take_work_lock 0; then
  since="$(cat "$RUN_DIR/work.since" 2>/dev/null)"
  if [[ ! "$since" =~ ^[0-9]{1,9}$ ]]; then # it may be writing the file right now
    sleep 2
    since="$(cat "$RUN_DIR/work.since" 2>/dev/null)"
  fi
  if [[ "$since" =~ ^[0-9]{1,9}$ ]] && [ $((now - 10#$since)) -lt "$WORK_MAX" ]; then
    log "waiting for a boot or deploy to end"
    exit 0
  fi
  log "a boot or deploy has held the lock too long: stopping anyway"
fi

# 70 seconds: asking the web app for a job holds the lock too, for up to 60. Once it is ours,
# the worker cannot take a new job while the server goes down.
if ! take_job_lock 70; then
  if [ "$reason" != on-too-long ] && [ "$quiet" -lt "$STUCK_LIMIT" ]; then
    log "a read is running: the server stops after it ($reason)"
    exit 0
  fi
  log "a read hangs: stopping anyway"
elif [ "$reason" = idle ] && [ "$(mtime "$signs/last-request") $(mtime "$signs/last-job")" != "$request $job" ]; then
  log "used again just now"
  exit 0 # the next look sees the change and starts the 20 minutes again
fi

host_log stop "$reason" "$minutes"
log_ai_month
remove_containers || log "containers are left; the shutdown and the next boot try again"
rm -f "$KEYS_FILE"
systemctl poweroff || log "the shutdown was refused; trying again in a minute"
