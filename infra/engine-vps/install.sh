#!/usr/bin/env bash
# Put this version's systemd units in place (root). Runs at the first boot (user_data), in
# every deploy and after a rollback; running it again changes nothing.
set -euo pipefail
# shellcheck source=lib.sh disable=SC1091
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
UNIT_DIR="${INSURANCE_UNIT_DIR:-/etc/systemd/system}"

if [ ! -d "$STATE_DIR" ]; then
  mkdir -p "$STATE_DIR"
  # only here: a counter that goes missing later counts as a used-up day (lib.sh)
  : >"$ON_TIME_FILE"
fi
mkdir -p "$RUN_DIR"
chmod 700 "$STATE_DIR" "$RUN_DIR"

# units of another version that this one does not have
for unit in "$UNIT_DIR"/insurance-*; do
  [ -f "$unit" ] || continue
  if [ ! -f "$HERE/systemd/$(basename "$unit")" ]; then
    systemctl disable --now "$(basename "$unit")" >/dev/null 2>&1 || true
    rm -f "$unit"
  fi
done
for unit in "$HERE"/systemd/insurance-*; do
  install -m 0644 "$unit" "$UNIT_DIR/$(basename "$unit")"
done
systemctl daemon-reload
systemctl enable docker.service insurance-engine.service insurance-engine-cleanup.service insurance-idle-stop.timer >/dev/null 2>&1 ||
  die "systemd could not enable the units"
# not the engine itself: a deploy starts it, and after that every boot
systemctl start docker.service insurance-engine-cleanup.service insurance-idle-stop.timer
log "units installed"
