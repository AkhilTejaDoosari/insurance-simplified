"""The configuration an evaluation run used, recorded in its report (D-090 item 4).

Every run report gets a ``config`` block: the commit (and whether tracked files were
changed), every model prompt's version with a hash of its text and response schema, the
engine settings that change a reading (an allowlist: never a key, token, URL or path), the
reader and OCR package versions, the frozen scorers' hashes, the corpus read, and the
models each stage actually called. ``evaluation/keep_or_rollback.py`` (D-090 item 3) will
compare only runs whose configs differ in the change under test.

``PROMPT_LOCK`` (``prompt_versions.json``) pins each prompt's version to the hash of its
text: a prompt edited without a new version fails ``tests/test_run_config.py``. Saved model
replies are keyed by the prompt version (``app.recovery.cache``), so an edit that kept the
version would silently replay replies to the old text.
"""

import hashlib
import json
import os
import subprocess
from collections.abc import Iterable, Mapping, Sequence
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from typing import Any

from app.providers import anthropic, gemini_paid, google, groq, nvidia
from app.providers import openai as openai_provider
from app.recovery import instructions, plain, proposals, semantic

EVALUATION = Path(__file__).resolve().parent
ENGINE = EVALUATION.parent
PROMPT_LOCK = EVALUATION / "prompt_versions.json"

# the system prompt and the response schema each model stage is sent, by its version
PROMPTS: dict[str, tuple[str, str, Any]] = {
    "text": (proposals.TEXT_PROMPT_VERSION, proposals.TEXT_SYSTEM, proposals.TEXT_SCHEMA),
    "visual": (proposals.PROMPT_VERSION, proposals.VISUAL_SYSTEM, proposals.SCHEMA),
    "judge": (semantic.JUDGE_PROMPT_VERSION, semantic.JUDGE_SYSTEM, semantic.JUDGE_SCHEMA),
    "judge_not_covered": (
        semantic.JUDGE_NOT_COVERED_PROMPT_VERSION,
        semantic.JUDGE_NOT_COVERED_SYSTEM,
        semantic.JUDGE_SCHEMA,
    ),
    "plain": (plain.PLAIN_PROMPT_VERSION, plain.PLAIN_SYSTEM, plain.PLAIN_SCHEMA),
    "instructions": (instructions.PROMPT_VERSION, instructions.SYSTEM, instructions.SCHEMA),
}

# engine settings that change what a run reads or calls. Names only from this list are
# recorded: never a key, token, secret, URL, ledger or credentials path.
SETTINGS = (
    "ENGINE_LIGHT_MODE",
    "ENGINE_LOCAL_OCR",
    "ENGINE_TEXT_PAGE_IMAGES",
    "ENGINE_MODEL_CONCURRENCY",
    "ENGINE_CLOUD_OCR",
    "ENGINE_CLOUD_PROVIDERS",
    "ENGINE_ANTHROPIC_MODEL",
    "ENGINE_ANTHROPIC_EFFORT",
    "ENGINE_GEMINI_PAID_MODEL",
    "ENGINE_GEMINI_PAID_THINKING",
    "ENGINE_GOOGLE_MODEL",
    "ENGINE_GOOGLE_STRUCTURED",
    "ENGINE_GROQ_MODEL",
    "ENGINE_OPENAI_MODEL",
    "ENGINE_OPENAI_REASONING_EFFORT",
    "LLM_MODEL",
    "ENGINE_SPEND_CAP_USD",
    "ENGINE_MONTHLY_SPEND_CAP_USD",
    "ENGINE_DOCUMENT_COST_CAP_USD",
)
PRICED = ("ANTHROPIC", "GEMINI_PAID", "GOOGLE", "GROQ", "NVIDIA", "OPENAI")
PACKAGES = ("opendataloader-pdf", "pdfplumber", "pypdfium2", "rapidocr", "onnxruntime")
MODEL_STAGES = frozenset({"instructions", "text", "visual", "judge", "plain"})


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def prompt_fingerprints() -> dict[str, dict[str, str]]:
    """Each prompt's version and the hash of its text and response schema."""
    return {
        name: {
            "version": ver,
            "sha256": _sha(json.dumps([text, schema], sort_keys=True).encode()),
        }
        for name, (ver, text, schema) in PROMPTS.items()
    }


def git_state(root: Path = ENGINE) -> dict[str, Any]:
    """The commit and whether tracked files differ from it (untracked files are ignored:
    local data lives in git-ignored ``.local/``). Unknown when git is unavailable."""

    def git(*args: str) -> str:
        return subprocess.run(  # noqa: S603 - fixed arguments, no shell
            ["git", *args],  # noqa: S607 - git from PATH, as every developer runs it
            cwd=root,
            capture_output=True,
            text=True,
            check=True,
            timeout=10,
        ).stdout.strip()

    try:
        return {
            "commit": git("rev-parse", "HEAD"),
            "dirty": bool(git("status", "--porcelain", "--untracked-files=no")),
        }
    except (OSError, subprocess.SubprocessError):
        return {"commit": "unknown", "dirty": None}


def settings(env: Mapping[str, str] | None = None) -> dict[str, str | None]:
    env = os.environ if env is None else env
    names = [*SETTINGS, *(f"ENGINE_PRICE_{p}_{d}" for p in PRICED for d in ("IN", "OUT"))]
    return {name: env.get(name) for name in names}


def provider_defaults() -> dict[str, str]:
    """The model each provider uses when its model setting is unset."""
    return {
        "anthropic": anthropic.DEFAULT_MODEL,
        "gemini_paid": gemini_paid.DEFAULT_MODEL,
        "google": google.DEFAULT_MODEL,
        "groq": groq.DEFAULT_MODEL,
        "nvidia": nvidia.DEFAULT_MODEL,
        "openai": openai_provider.DEFAULT_MODEL,
    }


def packages() -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    for name in PACKAGES:
        try:
            out[name] = version(name)
        except PackageNotFoundError:
            out[name] = None
    return out


def scorer_hashes() -> dict[str, str]:
    """The frozen scorers and gates, by file hash."""
    files = sorted([*EVALUATION.glob("score_*.py"), EVALUATION / "gates.py"])
    return {f.name: _sha(f.read_bytes()) for f in files}


def corpus(pdfs: Sequence[Path], keys: Path | None = None) -> dict[str, Any]:
    """The documents read, by file name (validation PDFs are named by their SHA-256), and
    the answer keys' hash. Never a path or a document's text."""
    names = sorted(p.name for p in pdfs)
    return {
        "documents": len(names),
        "names_sha256": _sha("\n".join(names).encode()),
        "keys_sha256": _sha(keys.read_bytes()) if keys is not None and keys.is_file() else None,
    }


def models_used(entries: Iterable[Any]) -> list[dict[str, Any]]:
    """What each model stage called: (stage, provider, model) with sent and cached counts,
    from run ledger entries (``app.recovery.budget.LedgerEntry``)."""
    rows: dict[tuple[str, str, str], dict[str, Any]] = {}
    for e in entries:
        if e.stage not in MODEL_STAGES:
            continue
        row = rows.setdefault(
            (e.stage, e.engine, e.version),
            {"stage": e.stage, "provider": e.engine, "model": e.version, "sent": 0, "cached": 0},
        )
        row["cached" if e.status == "cached" else "sent"] += 1
    return [rows[k] for k in sorted(rows)]


def merge_models(groups: Iterable[Sequence[Mapping[str, Any]]]) -> list[dict[str, Any]]:
    rows: dict[tuple[str, str, str], dict[str, Any]] = {}
    for group in groups:
        for r in group:
            row = rows.setdefault(
                (r["stage"], r["provider"], r["model"]),
                {**r, "sent": 0, "cached": 0},
            )
            row["sent"] += r["sent"]
            row["cached"] += r["cached"]
    return [rows[k] for k in sorted(rows)]


def run_config(
    *,
    script: str,
    argv: Sequence[str],
    pdfs: Sequence[Path] = (),
    keys: Path | None = None,
    models: Sequence[Mapping[str, Any]] = (),
) -> dict[str, Any]:
    """The ``config`` block of a run report."""
    return {
        "script": script,
        "argv": list(argv),
        "git": git_state(),
        "prompts": prompt_fingerprints(),
        "settings": settings(),
        "provider_defaults": provider_defaults(),
        "packages": packages(),
        "scorers": scorer_hashes(),
        "corpus": corpus(pdfs, keys),
        "models_used": [dict(m) for m in models],
    }


__all__ = [
    "PROMPTS",
    "PROMPT_LOCK",
    "corpus",
    "git_state",
    "merge_models",
    "models_used",
    "prompt_fingerprints",
    "run_config",
    "settings",
]
