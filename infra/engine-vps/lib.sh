# shellcheck shell=bash disable=SC2034 # the scripts that read this file use these names
# Shared by boot.sh, deploy.sh and idle-stop.sh on the AWS server (Amazon Linux 2023, root).
# Prints names, commits and numbers only, never a value of a key. The paths can be changed
# for the tests only (web/tests/ops/engine-vps.test.ts, engine-sleep.test.ts).
set +x # a trace would print keys
export LC_ALL=C HOME="${HOME:-/root}" AWS_DEFAULT_REGION=us-east-2 AWS_PAGER=""
export AWS_CLI_AUTO_PROMPT=off
umask 077

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
PROJECT="${INSURANCE_PROJECT:-insurance-engine}"
STATE_DIR="${INSURANCE_STATE_DIR:-/var/lib/insurance-app}" # disk: stays when the server sleeps
RUN_DIR="${INSURANCE_RUN_DIR:-/run/insurance-app}"         # memory: gone at every stop
UPTIME_FILE="${INSURANCE_UPTIME_FILE:-/proc/uptime}"
SETTINGS="$HERE/live.settings"
HOST_ENV="$STATE_DIR/host.env"
RELEASE_FILE="$STATE_DIR/release" # line 1: "<commit> <digest>" that runs; line 2: the one before
ON_TIME_FILE="$STATE_DIR/on-time" # "<UTC day> <seconds>" per day
KEYS_FILE="$RUN_DIR/keys.env"
IMAGE_NAME=insurance-app-engine
KEY_NAMES="ENGINE_SERVICE_TOKEN ENGINE_ANTHROPIC_API_KEY ENGINE_GEMINI_PAID_API_KEY"
FORBIDDEN='GEMINI_API_KEY|GROQ_API_KEY|LLM_BASE_URL|LLM_API_KEY|LLM_MODEL|ENGINE_CACHE_DIR'
# Seconds per UTC day. 12 hours while testing (D-158); MUST be 21600 (6 hours) again before the public release.
DAY_LIMIT=43200

me="$(basename "$0" .sh)"
log() { echo "$me: $*"; }
die() { echo "$me: $*" >&2; exit 1; }

uptime_s() { # whole seconds since boot: never jumps, unlike the wall clock
  local up rest
  read -r up rest <"$UPTIME_FILE" || return 1
  : "$rest"
  up="${up%%.*}"
  [[ "$up" =~ ^[0-9]{1,9}$ ]] || return 1
  echo $((10#$up))
}

# ------------------------------------------------------------------ settings and keys

env_value() { # <name> <file>
  sed -nE "s/^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*=[[:space:]]*//p" "$2" | tail -n1 |
    sed -E "s/[[:space:]]+#.*\$//; s/^[\"']//; s/[\"']\$//"
}

check_settings() { # <file>...: refuses what must never run here
  local file bad name gateway="" approved=""
  for file in "$@"; do
    [ -f "$file" ] || die "$(basename "$file") is missing"
    bad="$(grep -E "^[[:space:]]*(export[[:space:]]+)?($FORBIDDEN)[[:space:]]*=[[:space:]]*[^[:space:]#]" "$file" | sed -E 's/^[[:space:]]*(export[[:space:]]+)?([A-Z_]+).*/\2/' | sort -u | tr '\n' ' ' || true)"
    [ -z "$bad" ] || die "remove these names from $(basename "$file") (never on this host): $bad"
    bad="$(grep -E "^[[:space:]]*(export[[:space:]]+)?[A-Z_]*(_KEY|_TOKEN|_SECRET|_PASSWORD)[[:space:]]*=[[:space:]]*[^[:space:]#]" "$file" | sed -E 's/^[[:space:]]*(export[[:space:]]+)?([A-Z_]+).*/\2/' | sort -u | tr '\n' ' ' || true)"
    [ -z "$bad" ] || die "a key belongs in Parameter Store, not in $(basename "$file"): $bad"
    [ -z "$(env_value ENGINE_CLOUD_CUSTOMER_DOCUMENTS "$file")" ] || approved=1
    for name in ENGINE_ANTHROPIC_BASE_URL ENGINE_OPENAI_BASE_URL; do
      if env_value "$name" "$file" | grep -qiE 'kodekey|kodekloud'; then gateway="$gateway$name "; fi
    done
  done
  # owner #44 (2026-12-02): KodeKey never sees a user's upload
  if [ -n "$approved" ] && [ -n "$gateway" ]; then
    die "KodeKey is for evaluation only (owner #44): user uploads need direct provider accounts (providers/direct.env.example), or leave ENGINE_CLOUD_CUSTOMER_DOCUMENTS empty; check: $gateway"
  fi
}

fetch_keys() { # Parameter Store -> a file in memory, only when all three are usable
  local name value try tmp="$KEYS_FILE.new" bad=""
  : >"$tmp" || die "cannot write to $RUN_DIR"
  chmod 600 "$tmp"
  for name in $KEY_NAMES; do
    value=""
    for try in 1 2 3 4 5 6; do # the network may still be starting after a wake
      if value="$(aws ssm get-parameter --name "/insurance-app/$name" --with-decryption \
        --query Parameter.Value --output text 2>/dev/null)"; then break; fi
      value=""
      [ "$try" = 6 ] || sleep 5
    done
    case "$value" in
      "" | None) bad="$bad$name (missing) " ;;
      PLACEHOLDER) bad="$bad$name (still the placeholder) " ;;
      *[!\!-~]* | *"'"* | *\\*) bad="$bad$name (has a space, a line break or a quote) " ;;
      # single quotes: Compose takes the value as it is, also with a dollar sign in it
      *) printf "%s='%s'\n" "$name" "$value" >>"$tmp" || bad="$bad$name (not saved) " ;;
    esac
  done
  value=""
  if [ -n "$bad" ]; then
    rm -f "$tmp"
    die "refusing to start, paste these keys first (runbook step 1a): $bad"
  fi
  mv -f "$tmp" "$KEYS_FILE"
}

# ------------------------------------------------------------------ containers

compose() { # <image> <compose arguments>; the settings come from the files, not from the shell
  local image="$1" name files
  shift
  # Owner 2026-12-04: on a host whose own proxy has 80/443, the settings name its network.
  files=(-f "$HERE/docker-compose.yml")
  if [ -n "$(env_value ENGINE_CADDY_NETWORK "$SETTINGS")" ]; then
    files+=(-f "$HERE/existing-caddy.yml")
  fi
  (
    for name in $(compgen -e); do
      case "$name" in ENGINE_* | WORKER_* | COMPOSE_*) unset "$name" ;; esac
    done
    ENGINE_IMAGE="$image" docker compose -p "$PROJECT" --project-directory "$HERE" \
      --env-file "$SETTINGS" --env-file "$HOST_ENV" --env-file "$KEYS_FILE" "${files[@]}" "$@"
  )
}

project_containers() {
  timeout 30 docker ps -aq --filter "label=com.docker.compose.project=$PROJECT"
}

# Docker writes a container's environment, keys included, to its disk. So no container may
# stay when the server stops. Volumes stay: no -v here, ever.
remove_containers() {
  local id left
  ENGINE_IMAGE=none ENGINE_SERVICE_TOKEN=none COMPOSE_PROFILES=tls \
    timeout 90 docker compose -p "$PROJECT" --project-directory "$HERE" \
    -f "$HERE/docker-compose.yml" down --remove-orphans --timeout 20 >/dev/null 2>&1 || true
  left="$(project_containers)" || return 1
  for id in $left; do timeout 30 docker rm -f "$id" >/dev/null 2>&1 || true; done
  left="$(project_containers)" || return 1
  [ -z "$left" ]
}

image_of() { echo "$IMAGE_NAME:${1:0:12}"; } # <commit>: images are named by commit

has_image() { # <commit> <digest>: the local image of that name is really that digest
  docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "$(image_of "$1")" 2>/dev/null |
    grep -q "@$2\$"
}

ensure_image() { # <commit> <digest>: pull by digest, so nobody can swap it under a tag
  local account registry revision
  if has_image "$1" "$2"; then return 0; fi
  account="$(aws sts get-caller-identity --query Account --output text 2>/dev/null)" || account=""
  [[ "$account" =~ ^[0-9]{12}$ ]] || die "cannot read the AWS account of this server"
  registry="$account.dkr.ecr.us-east-2.amazonaws.com"
  # the login stays in memory; it is for the pull only, Compose does not need it
  aws ecr get-login-password 2>/dev/null |
    DOCKER_CONFIG="$RUN_DIR/docker" docker login --username AWS --password-stdin "$registry" >/dev/null 2>&1 ||
    die "the registry refused the login"
  DOCKER_CONFIG="$RUN_DIR/docker" docker pull --quiet "$registry/$IMAGE_NAME@$2" >/dev/null ||
    die "cannot pull the image of ${1:0:12}"
  rm -rf "$RUN_DIR/docker"
  revision="$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$registry/$IMAGE_NAME@$2" 2>/dev/null || true)"
  case "$revision" in
    "$1") ;;
    "" | "<no value>") log "the image names no commit; trusting the digest" ;;
    *) die "this digest was built from another commit than ${1:0:12}" ;;
  esac
  docker tag "$registry/$IMAGE_NAME@$2" "$(image_of "$1")" || die "cannot name the image"
}

healthy() { # <image>: /health answers inside the engine and the worker keeps running
  local deadline=$((SECONDS + ${DEPLOY_HEALTH_TIMEOUT:-120})) engine_id worker_id state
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

# ------------------------------------------------------------------ what is deployed

read_release() { # sets release_commit and release_digest; fails when nothing is deployed
  release_commit="" release_digest=""
  [ -f "$RELEASE_FILE" ] || return 1
  local commit digest rest
  read -r commit digest rest <"$RELEASE_FILE" || return 1
  [[ "$commit" =~ ^[0-9a-f]{40}$ && "$digest" =~ ^sha256:[0-9a-f]{64}$ && -z "$rest" ]] || return 1
  release_commit="$commit" release_digest="$digest"
}

use_commit() { # <commit>: scripts, settings, compose file and units of exactly that version
  if [ "$(git -C "$REPO" rev-parse HEAD)" != "$1" ]; then
    git -C "$REPO" checkout --quiet --force --detach "$1" || return 1
  fi
  "$HERE/install.sh"
}

# ------------------------------------------------------------------ locks and time

# One boot or deploy at a time; idle-stop.sh waits for it, but for WORK_MAX at most. The
# kernel drops the lock when its holder dies, so it can never stay behind.
WORK_MAX=2700
take_work_lock() { # <seconds to wait>
  exec 9>>"$RUN_DIR/work.lock" || return 1
  flock -w "$1" 9 || return 1
  uptime_s >"$RUN_DIR/work.since"
}

# The worker holds this lock from before it asks for a job until the job has ended
# (engine/app/core/activity.py). Who has it here knows that no read is running and that none
# can start. A worker that crashed holds nothing.
signs_dir() { timeout 20 docker volume inspect -f '{{.Mountpoint}}' "${PROJECT}_engine-state" 2>/dev/null; }
take_job_lock() { # <seconds to wait>; no lock file = no worker ever ran
  local file
  file="$(signs_dir)/job.lock"
  if [ ! -f "$file" ] || [ -L "$file" ]; then return 0; fi
  exec 8<"$file" || return 0
  flock -w "$1" 8
}
drop_job_lock() { exec 8<&-; }

# Seconds the server was on today. A missing or damaged file counts as a used-up day: a
# broken counter may stop the server, never keep it on.
used_today() {
  local day line d s used=0
  day="$(date -u +%F)" || { echo "$DAY_LIMIT"; return; }
  if [[ ! "$day" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}$ ]] || [ ! -r "$ON_TIME_FILE" ] || [ ! -f "$ON_TIME_FILE" ]; then
    echo "$DAY_LIMIT"
    return
  fi
  while read -r line || [ -n "$line" ]; do
    if [[ ! "$line" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}\ [0-9]{1,6}$ ]]; then
      echo "$DAY_LIMIT"
      return
    fi
    d="${line% *}" s=$((10#${line#* }))
    if [ "$d" = "$day" ] && [ "$s" -gt "$used" ]; then used="$s"; fi
  done < <(tr '\0' '?' <"$ON_TIME_FILE")
  echo "$used"
}

# One JSON line for the log group /insurance-app/host: words and numbers of ours only. It may
# fail; the journal has the same line.
host_log() { # <event> <reason> <minutes>
  host_line "$(printf '{"event":"%s","reason":"%s","minutes":%d}' "$1" "$2" "$3")"
}
host_line() { # <JSON>
  local line="$1" stream
  log "$line"
  stream="$(date -u +%F)"
  timeout 20 aws logs create-log-stream --log-group-name /insurance-app/host \
    --log-stream-name "$stream" >/dev/null 2>&1 || true
  timeout 20 aws logs put-log-events --log-group-name /insurance-app/host --log-stream-name "$stream" \
    --log-events "[{\"timestamp\":$(date +%s)000,\"message\":\"${line//\"/\\\"}\"}]" >/dev/null 2>&1 || true
}

# This month's AI spend for the dashboard (modules/monitoring, "ai_month"), counted by the engine
# from the ledger its caps use. No engine or no plain number: no line.
log_ai_month() {
  local id usd
  id="$(timeout 20 docker ps -q --filter "label=com.docker.compose.project=$PROJECT" \
    --filter label=com.docker.compose.service=engine 2>/dev/null | head -n 1)"
  [ -n "$id" ] || return 0
  usd="$(timeout 30 docker exec "$id" python -m app.recovery.month_spend 2>/dev/null)" || return 0
  [[ "$usd" =~ ^[0-9]{1,6}\.[0-9]{6}$ ]] || return 0
  host_line "{\"metric\":\"ai_month\",\"usd\":$usd}"
}
