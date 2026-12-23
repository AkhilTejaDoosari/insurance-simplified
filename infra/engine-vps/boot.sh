#!/usr/bin/env bash
# Start and remove the engine's containers. systemd runs it (systemd/), deploy.sh too.
#
#   boot.sh start    after every wake: leftovers away, keys from Parameter Store into memory,
#                    then Compose with the deployed image
#   boot.sh down     before every stop: containers away (Docker keeps their keys on disk),
#                    volumes stay
#   boot.sh healthy  does the deployed image answer? (deploy.sh, after a rollback)
set -euo pipefail
# shellcheck source=lib.sh disable=SC1091
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
release_commit="" release_digest="" # set by read_release

start() {
  mkdir -p "$RUN_DIR"
  chmod 700 "$RUN_DIR"
  if [ -z "${INSURANCE_DEPLOYING:-}" ]; then
    take_work_lock 1800 || die "a deploy is still running"
  fi
  # after a crash Docker may have started the old containers by itself, with old keys
  remove_containers || die "old containers could not be removed"
  rm -f "$KEYS_FILE"
  if [ -z "${INSURANCE_DEPLOYING:-}" ] && [ "$(used_today)" -ge "$DAY_LIMIT" ]; then
    log "today's 360 minutes are used up; idle-stop.sh stops the server"
    return 0
  fi
  if [ ! -e "$RELEASE_FILE" ]; then
    log "nothing is deployed yet"
    return 0
  fi
  read_release || die "the release file is damaged: deploy again"
  # a deploy that was cut off can leave another version's files here
  if [ "$(git -C "$REPO" rev-parse HEAD)" != "$release_commit" ]; then
    [ -z "${INSURANCE_REPAIRED:-}" ] || die "the repository cannot be set to the deployed commit"
    log "setting the repository back to ${release_commit:0:12}"
    use_commit "$release_commit" || die "the repository cannot be set to the deployed commit"
    INSURANCE_DEPLOYING=1 INSURANCE_REPAIRED=1 exec "$HERE/boot.sh" start
  fi
  check_settings "$SETTINGS" "$HOST_ENV"
  fetch_keys
  ensure_image "$release_commit" "$release_digest"
  compose "$(image_of "$release_commit")" up -d --remove-orphans || die "Compose could not start the engine"
  log "started $(image_of "$release_commit")"
}

case "${1:-}" in
  start) start ;;
  down)
    remove_containers || die "containers are left; the next start removes them"
    rm -f "$KEYS_FILE"
    log "containers removed"
    ;;
  healthy)
    read_release || die "nothing is deployed"
    healthy "$(image_of "$release_commit")"
    ;;
  *) die "usage: boot.sh start|down|healthy" ;;
esac
