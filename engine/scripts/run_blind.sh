#!/usr/bin/env bash
# P10 (WP14): run ONE sealed blind batch once, score it, print the V2.0 gates.
#
#   OWNER_UNSEAL="unseal blind-a at <12-char code sha>" \
#   BLIND_CORPUS=~/Repositories/insurance-simplified/.local/corpus-pdfs/corpus-v2/blind-a \
#   BLIND_KEYS_SBC=... BLIND_KEYS_BROCHURES=... BLIND_OUT=~/Repositories/insurance-simplified/.local/eval-out/blind-a \
#   ENGINE_SPEND_CAP_USD=<owner's cap per day> ENGINE_MONTHLY_SPEND_CAP_USD=<per month, not below it> \
#   bash engine/scripts/run_blind.sh blind-a
#
# HARD STOP (owner): only the owner opens or runs a sealed batch. Every check below runs
# BEFORE the batch folder is touched; a refused run reads nothing from it. Gate policy
# (docs/v2/scope.md): a batch runs once per release candidate; on failure it is reported,
# moved to validation, and the next batch is used. The keys for the batch are written by
# lane C after the owner unseals it and before this script runs (keys never see engine
# output). Prints counts only, never document text; per-fact outcomes go to BLIND_OUT
# (outside git).
set -euo pipefail

die() { printf 'REFUSED: %s\n' "$*" >&2; exit 2; }

BATCH="${1:-}"
case "$BATCH" in
  blind-a | blind-b) ;;
  *) die "usage: run_blind.sh blind-a|blind-b" ;;
esac

REPO="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)" || die "not inside the repository"
SHA="$(git -C "$REPO" rev-parse --short=12 HEAD)"

# 1. The owner's explicit unseal phrase names this batch and this exact code.
[ "${OWNER_UNSEAL:-}" = "unseal $BATCH at $SHA" ] ||
  die "set OWNER_UNSEAL=\"unseal $BATCH at $SHA\" (owner only; hard stop 2)"

# 2. Frozen, published code: clean tree, HEAD on origin/main.
[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ] || die "working tree has changes"
git -C "$REPO" merge-base --is-ancestor HEAD origin/main || die "HEAD is not on origin/main"

# 3. Inputs named, keys present, spend cap set, output folder outside git and unused.
for v in BLIND_CORPUS BLIND_KEYS_SBC BLIND_KEYS_BROCHURES BLIND_OUT ENGINE_SPEND_CAP_USD ENGINE_MONTHLY_SPEND_CAP_USD; do
  [ -n "${!v:-}" ] || die "$v is not set"
done
[ -f "$BLIND_KEYS_SBC" ] && [ -f "$BLIND_KEYS_BROCHURES" ] || die "keys for $BATCH are missing (lane C writes them first)"
case "$(cd "$(dirname "$BLIND_OUT")" 2>/dev/null && pwd)/" in
  "$REPO"/*) die "BLIND_OUT must be outside the repository" ;;
esac
[ ! -e "$BLIND_OUT/RUN" ] || die "$BATCH already ran ($(cat "$BLIND_OUT/RUN")); it runs once per release candidate"

# --- From here on the batch is open. ---
mkdir -p "$BLIND_OUT"
printf '%s code %s started %s\n' "$BATCH" "$SHA" "$(date -u +%FT%TZ)" >"$BLIND_OUT/RUN"
cd "$REPO/engine"

# 4. Every PDF matches the sealed manifest (hashes only).
uv run python - "$BATCH" "$BLIND_CORPUS" <<'PY'
import hashlib, json, sys
from pathlib import Path
from evaluation.corpus import PUBLIC_MANIFEST
batch, folder = sys.argv[1], Path(sys.argv[2])
want = {d["sha256"] for d in json.loads(PUBLIC_MANIFEST.read_text())["documents"] if d["split"] == batch}
have = {hashlib.sha256(p.read_bytes()).hexdigest() for p in folder.glob("*.pdf")}
if want != have:
    print(f"REFUSED: {batch} folder does not match the manifest ({len(want)} sealed, {len(have)} found)")
    sys.exit(2)
print(f"{batch}: {len(want)} documents match the manifest")
PY

# 5. Engine runs (live readers; model providers only as the owner configured them, under
#    ENGINE_SPEND_CAP_USD), then the frozen scorers on the saved replies.
uv run python -m evaluation.brochure_run "$BLIND_CORPUS" --keys "$BLIND_KEYS_BROCHURES" \
  --out "$BLIND_OUT/brochures" >"$BLIND_OUT/brochure_run.log" 2>&1 || true
uv run python -m evaluation.score_brochures "$BLIND_CORPUS" --keys "$BLIND_KEYS_BROCHURES" \
  --saved "$BLIND_OUT/brochures" --out "$BLIND_OUT/brochure-lines.json" >"$BLIND_OUT/brochures.json" || true
uv run python -m evaluation.recovery_eval --keys "$BLIND_KEYS_SBC" --pdfs "$BLIND_CORPUS" --live \
  --out "$BLIND_OUT/sbc.json" >"$BLIND_OUT/sbc.log" 2>&1 || true
uv run python -m evaluation.score_mentions "$BLIND_CORPUS" --keys "$BLIND_KEYS_SBC" --sbc \
  >"$BLIND_OUT/mentions-sbc.json" || true

# 6. Gates (unmeasured gates fail; chat and ops measures are added by the owner's run sheet).
uv run python -m evaluation.gates collect --set "$BATCH" --code "$SHA" \
  --brochures "$BLIND_OUT/brochures.json" --sbc "$BLIND_OUT/sbc.json" \
  --mentions-sbc "$BLIND_OUT/mentions-sbc.json" --out "$BLIND_OUT/measures.json"
uv run python -m evaluation.gates gates "$BLIND_OUT/measures.json" --out "$BLIND_OUT/gates.md"
