#!/usr/bin/env bash
# Deploy the engine on the VPS from one git commit; the owner runs it by hand.
#
#   infra/engine-vps/deploy.sh <git-sha>
#
# 1. checks .env (present, not readable by others, no forbidden name with a value, no
#    KodeKey base URL while user documents are approved for the cloud: owner #44);
# 2. fetches origin (DEPLOY_SKIP_FETCH=1 skips it) and resolves <git-sha> to a commit;
# 3. builds insurance-engine:<sha12> from that commit's engine/ (git archive: no checkout,
#    no untracked file in the build context) unless the image already exists;
# 4. docker compose up -d with ENGINE_IMAGE set to it (plus existing-caddy.yml when .env
#    names ENGINE_CADDY_NETWORK, the existing proxy's Docker network);
# 5. waits until the engine answers /health inside its container and the worker is running
#    (DEPLOY_HEALTH_TIMEOUT seconds, default 120);
# 6. on failure brings the previous image back (.deployed-image) and exits 1.
# Prints names and image tags only, never a value from .env.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(git -C "$HERE" rev-parse --show-toplevel)"
STATE_FILE="$HERE/.deployed-image"
TIMEOUT="${DEPLOY_HEALTH_TIMEOUT:-120}"
FORBIDDEN='GEMINI_API_KEY|GROQ_API_KEY|LLM_BASE_URL|LLM_API_KEY|LLM_MODEL|ENGINE_CACHE_DIR'

die() { echo "deploy: $*" >&2; exit 1; }
log() { echo "deploy: $*"; }

[ $# -eq 1 ] || die "usage: deploy.sh <git-sha>"
case "$1" in
  *[!0-9a-f]* | "") die "the commit must be a hex git sha" ;;
esac
[ "${#1}" -ge 7 ] && [ "${#1}" -le 40 ] || die "the commit must be 7 to 40 hex characters"
[[ "$TIMEOUT" =~ ^[0-9]+$ ]] || die "DEPLOY_HEALTH_TIMEOUT must be a whole number of seconds"

cd "$HERE"
[ -f .env ] || die ".env is missing: copy .env.example to .env and fill it in (chmod 600)"
if [ -n "$(find .env -perm -o+r)" ] || [ -n "$(find .env -perm -g+r)" ]; then
  die ".env is readable by other users: chmod 600 .env"
fi
bad="$(grep -E "^[[:space:]]*(export[[:space:]]+)?($FORBIDDEN)[[:space:]]*=[[:space:]]*[^[:space:]#]" .env | sed -E 's/^[[:space:]]*(export[[:space:]]+)?([A-Z_]+).*/\2/' | sort -u | tr '\n' ' ' || true)"
[ -z "$bad" ] || die "remove these names from .env (never on this host): $bad"

# Owner #44 (2026-12-02): KodeKey is for evaluation only. A KodeKey/KodeKloud base URL is
# refused while user documents are approved for the cloud (providers/*.env.example).
env_value() {
  sed -nE "s/^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*=[[:space:]]*//p" .env | tail -n1 |
    sed -E "s/[[:space:]]+#.*\$//; s/^[\"']//; s/[\"']\$//"
}
if [ -n "$(env_value ENGINE_CLOUD_CUSTOMER_DOCUMENTS)" ]; then
  gateway=""
  for name in ENGINE_ANTHROPIC_BASE_URL ENGINE_OPENAI_BASE_URL; do
    if env_value "$name" | grep -qiE 'kodekey|kodekloud'; then gateway="$gateway$name "; fi
  done
  [ -z "$gateway" ] || die "KodeKey is for evaluation only (owner #44): user uploads need direct provider accounts (providers/direct.env.example), or leave ENGINE_CLOUD_CUSTOMER_DOCUMENTS empty; check: $gateway"
fi

if [ "${DEPLOY_SKIP_FETCH:-}" != "1" ]; then
  git -C "$REPO" fetch --quiet origin
fi
sha="$(git -C "$REPO" rev-parse --verify --quiet "$1^{commit}")" || die "unknown commit $1"
image="insurance-engine:${sha:0:12}"

previous=""
if [ -f "$STATE_FILE" ]; then
  previous="$(head -n1 "$STATE_FILE")"
fi

if docker image inspect "$image" >/dev/null 2>&1; then
  log "image $image already built"
else
  log "building $image from ${sha:0:12}:engine"
  git -C "$REPO" archive --format=tar "$sha:engine" |
    docker build --quiet --label "org.opencontainers.image.revision=$sha" -t "$image" - >/dev/null
fi

# Owner 2026-12-04: on a host whose own reverse proxy owns 80/443, .env names that proxy's
# Docker network and existing-caddy.yml puts the engine API on it (no published port).
files=(-f "$HERE/docker-compose.yml")
if [ -n "$(env_value ENGINE_CADDY_NETWORK)" ]; then
  [ -f "$HERE/existing-caddy.yml" ] || die "ENGINE_CADDY_NETWORK is set but existing-caddy.yml is missing"
  files+=(-f "$HERE/existing-caddy.yml")
  log "engine API joins the proxy network named by ENGINE_CADDY_NETWORK"
fi
compose() { ENGINE_IMAGE="$1" docker compose --project-directory "$HERE" "${files[@]}" "${@:2}"; }

healthy() {
  local deadline=$((SECONDS + TIMEOUT)) engine_id worker_id state
  while [ "$SECONDS" -lt "$deadline" ]; do
    engine_id="$(compose "$1" ps -q engine || true)"
    worker_id="$(compose "$1" ps -q worker || true)"
    if [ -n "$engine_id" ] && [ -n "$worker_id" ] &&
      compose "$1" exec -T engine python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status==200 else 1)" >/dev/null 2>&1; then
      state="$(docker inspect -f '{{.State.Running}} {{.State.Restarting}}' "$worker_id" 2>/dev/null || true)"
      if [ "$state" = "true false" ]; then
        return 0
      fi
    fi
    sleep 2
  done
  return 1
}

log "starting $image"
if compose "$image" up -d --remove-orphans && healthy "$image"; then
  if [ "$previous" != "$image" ]; then
    printf '%s\n%s\n' "$image" "$previous" >"$STATE_FILE"
  fi
  log "healthy: $image (previous: ${previous:-none})"
  exit 0
fi

log "$image did not become healthy within ${TIMEOUT}s"
if [ -n "$previous" ] && [ "$previous" != "$image" ]; then
  log "rolling back to $previous"
  if compose "$previous" up -d --remove-orphans && healthy "$previous"; then
    log "rolled back: $previous is healthy"
  else
    log "ROLLBACK FAILED: $previous is not healthy either; check 'docker compose logs'"
  fi
else
  log "no previous image to roll back to"
fi
exit 1
