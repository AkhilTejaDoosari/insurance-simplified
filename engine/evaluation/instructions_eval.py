"""The hidden-instruction check (D-090 item 1) on public documents: how many it flags.

Runs the product's upload path (``extract_pdf``) with the paid Gemini as the checker and a
reader that holds no saved replies, so the check is the only model call that is sent. A
flag on an ordinary public plan document is a false flag. Evaluation only (public corpus,
the evaluation gateway via ``EVAL_GEMINI_PAID_BASE_URL``); needs ENGINE_SPEND_CAP_USD,
ENGINE_MONTHLY_SPEND_CAP_USD, ENGINE_SPEND_LEDGER, ENGINE_EVAL_GRANTED_BY and a
retention record naming gemini_paid and kodekey.

    uv run python -m evaluation.instructions_eval PDF_DIR OUT_DIR
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any

from app.api.extract import extract_pdf, spend_ledger
from app.parsing.base import sha256
from app.providers.anthropic import DEFAULT_MODEL as CLAUDE_MODEL
from app.recovery.budget import Ledger
from app.recovery.cache import Cache
from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass
from evaluation.brochure_run import SavedReplies
from evaluation.image_arms import _gemini_judge
from evaluation.run_config import models_used, run_config

PROVIDERS = frozenset({"anthropic", "gemini_paid"})


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("pdfs", type=Path)
    ap.add_argument("out", type=Path)
    args = ap.parse_args(argv)
    granted_by = os.environ.get("ENGINE_EVAL_GRANTED_BY", "")
    retention = frozenset(
        p.strip()
        for p in os.environ.get("ENGINE_CLOUD_RETENTION_REVIEWED", "").split(",")
        if p.strip()
    )
    checker = _gemini_judge()
    spend, refusal = spend_ledger()
    if not granted_by or checker is None or refusal or not {"gemini_paid", "kodekey"} <= retention:
        print("needs ENGINE_EVAL_GRANTED_BY, the paid Gemini, a spend cap and a retention record")
        return 2
    os.environ.setdefault("ENGINE_PRICE_ANTHROPIC_IN", "0")  # the reader sends nothing
    os.environ.setdefault("ENGINE_PRICE_ANTHROPIC_OUT", "0")
    policy = CloudPolicy(enabled_providers=PROVIDERS, retention_reviewed=retention | PROVIDERS)
    args.out.mkdir(parents=True, exist_ok=True)
    cache = Cache(args.out / "model-cache")
    rows: list[dict[str, Any]] = []
    ledgers: list[Ledger] = []
    for path in sorted(args.pdfs.glob("*.pdf")):
        pdf = path.read_bytes()
        sha = sha256(pdf)
        if sha != path.stem:
            print(f"hash mismatch {path.stem[:12]}: stopping")
            return 2
        mine: list[Ledger] = []
        t = time.monotonic()
        x = extract_pdf(
            pdf,
            "eval",
            CloudAuthorization(sha, DocumentClass.PUBLIC_CORPUS, PROVIDERS, granted_by),
            text_model=SavedReplies(CLAUDE_MODEL),
            text_provider="anthropic",
            policy=policy,
            cache=cache,
            spend=spend,
            on_ledger=mine.append,
            instructions=(checker, "gemini_paid"),
            instructions_required=True,
        )
        ledgers += mine
        check = x.instructions_check
        row = {
            "sha": sha[:12],
            "pages": x.pages,
            "status": None if check is None else str(check.status),
            "reason": None if check is None else check.reason,
            "hidden_pages": [] if check is None else check.hidden_pages,
            "cost_usd": x.model_cost_usd,
            "seconds": round(time.monotonic() - t, 1),
        }
        rows.append(row)
        print(f"{row['sha']} p={row['pages']:3} {row['status']} {row['reason']!r}", flush=True)
    report = {
        "documents": rows,
        "counts": dict(Counter(str(r["status"]) for r in rows)),
        "spend_committed_usd": None if spend is None else spend.committed_usd(),
        "config": run_config(
            script="instructions_eval",
            argv=argv,
            pdfs=sorted(args.pdfs.glob("*.pdf")),
            models=models_used(e for led in ledgers for e in led.entries),
        ),
    }
    (args.out / "instructions.json").write_text(json.dumps(report, indent=1))
    print(report["counts"], f"spend ${report['spend_committed_usd']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
