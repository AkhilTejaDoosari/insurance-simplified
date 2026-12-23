#!/usr/bin/env bash
# Deploy one approved release on the AWS server. The release workflow runs it as root through
# SSM, after it has set the repository to that commit:
#
#   git -C /opt/insurance-app/repo fetch origin main
#   git -C /opt/insurance-app/repo checkout --detach <commit>
#   ENGINE_PUBLIC_HOST=... ENGINE_WEB_URL=... infra/engine-vps/deploy.sh <commit> <sha256:digest>
#
# 1. checks both values, the settings (no forbidden name, no key, no KodeKey while user
#    documents are approved for the cloud: owner #44) and that the files are of that commit;
# 2. reads the keys from Parameter Store into memory and pulls the image by its digest, all
#    before the running version is touched;
# 3. waits a while for a running read, then replaces the containers;
# 4. waits until /health answers inside the engine and the worker keeps running
#    (DEPLOY_HEALTH_TIMEOUT seconds, default 120), then records commit and digest;
# 5. on any failure sets the repository, the units and the containers back to the version
#    before, and exits 1.
# Prints names, commits and digests only, never a value of a key.
set -euo pipefail
# shellcheck source=lib.sh disable=SC1091
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
release_commit="" release_digest="" # set by read_release

touched="" # the running containers were replaced
finished=""

# shellcheck disable=SC2329 # called by the trap
go_back() {
  local code=$?
  trap - EXIT
  trap '' TERM INT HUP
  [ -z "$finished" ] || exit 0
  rm -f "$STATE_DIR/host.env.next" "$KEYS_FILE.new"
  rm -rf "$RUN_DIR/docker"
  drop_job_lock
  [ "$code" -ne 0 ] || code=1
  if ! read_release; then
    [ -z "$touched" ] || remove_containers || true
    log "no previous image to roll back to"
    exit "$code"
  fi
  # scripts, settings and units must be those of the version that runs
  if ! use_commit "$release_commit"; then
    log "ROLLBACK FAILED: the repository is not at ${release_commit:0:12}"
    exit "$code"
  fi
  if [ -n "$touched" ]; then
    log "rolling back to $(image_of "$release_commit")"
    if INSURANCE_DEPLOYING=1 "$HERE/boot.sh" start && "$HERE/boot.sh" healthy; then
      log "rolled back: $(image_of "$release_commit") is healthy"
    else
      log "ROLLBACK FAILED: $(image_of "$release_commit") is not healthy either; see the log group /insurance-app/engine"
    fi
  else
    log "nothing was changed: ${release_commit:0:12} still runs"
  fi
  exit "$code"
}

remove_old_images() { # the disk is small: keep this version and the one before
  local tag id
  for tag in $(docker image ls "$IMAGE_NAME" --format '{{.Tag}}' 2>/dev/null); do
    case "$tag" in
      "${1:0:12}" | "${2:0:12}") ;;
      *)
        id="$(docker image inspect -f '{{.Id}}' "$IMAGE_NAME:$tag" 2>/dev/null)" || continue
        docker image rm -f "$id" >/dev/null 2>&1 || true
        ;;
    esac
  done
}

# In one function: bash has read all of it before a rollback replaces this file.
main() {
  local commit digest image previous="" previous_digest="" label
  label='[a-z0-9]([a-z0-9-]*[a-z0-9])?'
  [ $# -eq 2 ] || die "usage: deploy.sh <commit> <sha256:digest>"
  commit="$1" digest="$2"
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || die "the commit must be all 40 hex characters"
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || die "the digest must be sha256: and 64 hex characters"
  [[ "${ENGINE_PUBLIC_HOST:-}" =~ ^($label\.)+[a-z]{2,}$ ]] || die "ENGINE_PUBLIC_HOST must be a host name"
  [[ "${ENGINE_WEB_URL:-}" =~ ^https://($label\.)+[a-z]{2,}$ ]] || die "ENGINE_WEB_URL must be https:// and a host name, nothing after it"
  [[ "${DEPLOY_HEALTH_TIMEOUT:-120}" =~ ^[0-9]{1,4}$ ]] || die "DEPLOY_HEALTH_TIMEOUT must be a whole number of seconds"

  mkdir -p "$RUN_DIR"
  chmod 700 "$RUN_DIR"
  take_work_lock 600 || die "another boot or deploy is still running"
  trap go_back EXIT
  trap 'exit 1' TERM INT HUP

  [ ! -e "$HERE/.env" ] || die "remove infra/engine-vps/.env: keys never stay on this disk"
  [ "$(git -C "$REPO" rev-parse HEAD)" = "$commit" ] || die "the repository is not at ${commit:0:12}: check it out first"
  if read_release; then previous="$release_commit" previous_digest="$release_digest"; fi

  "$HERE/install.sh"
  HOST_ENV="$STATE_DIR/host.env.next"
  printf 'ENGINE_PUBLIC_HOST=%s\nENGINE_WEB_URL=%s\n' "$ENGINE_PUBLIC_HOST" "$ENGINE_WEB_URL" >"$HOST_ENV"
  check_settings "$SETTINGS" "$HOST_ENV"
  fetch_keys
  ensure_image "$commit" "$digest"
  image="$(image_of "$commit")"

  # a visitor's read may end first; if it does not, the job is read again later
  take_job_lock 300 || log "a read is still running; it starts again after the deploy"
  log "starting $image"
  touched=1
  remove_containers || die "the old containers could not be removed"
  drop_job_lock
  if ! compose "$image" up -d --remove-orphans || ! healthy "$image"; then
    host_log deploy failed 0
    die "$image did not become healthy within ${DEPLOY_HEALTH_TIMEOUT:-120}s"
  fi

  mv -f "$HOST_ENV" "$STATE_DIR/host.env"
  if [ "$previous" = "$commit" ]; then
    previous="$(sed -n '2s/ .*//p' "$RELEASE_FILE")" previous_digest="$(sed -n '2s/.* //p' "$RELEASE_FILE")"
  fi
  printf '%s %s\n%s %s\n' "$commit" "$digest" "$previous" "$previous_digest" >"$RELEASE_FILE.new"
  mv -f "$RELEASE_FILE.new" "$RELEASE_FILE"
  finished=1
  remove_old_images "$commit" "$previous"
  host_log deploy healthy 0
  log "healthy: $image $digest (previous: ${previous:0:12})"
}

main "$@"
exit 0
