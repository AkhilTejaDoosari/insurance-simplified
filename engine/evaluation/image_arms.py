"""Text-only vs text + page images (owner 2026-12-07): the upload reader on public documents.

    uv run python -m evaluation.image_arms PDF_DIR OUT_DIR --sha PREFIX [--sha ...]
        [--sbc-keys sbc_cells.tsv] [--saved FROM_OUT_DIR] [--no-calls]

Each document goes through the real ``/v1/extract`` path (``extract_pdf``: OpenDataLoader +
pdfplumber, the reader on the pages they leave open) with the Claude configuration from
``evaluation.eval_env`` (e.g. Claude Haiku 5.5 through the gateway, ENGINE_ANTHROPIC_EFFORT)
as the reader and Groq (GROQ_API_KEY, free tier, public documents only - D-045) as the
judge. ENGINE_TEXT_PAGE_IMAGES picks the arm. Every Claude call is reserved against the
engine's spend cap first (ENGINE_SPEND_CAP_USD > 0 with ENGINE_MONTHLY_SPEND_CAP_USD
and ENGINE_SPEND_LEDGER), and each
document against its $1 cap.

``--saved`` copies an earlier run's model cache in first: replies to identical requests
(the judge's, and text batches with no table page) are reused, never asked twice; their
first cost is carried over from that run's ledger (matched by document, stage and pages,
so ``--saved`` must be a text-only run or the same arm) and the per-document cost is what
one fresh read would cost. ``--no-calls`` replays the saved replies only (nothing is sent).

Writes OUT_DIR/run.json: per document the type, pages, wall seconds, states, and every
model call (stage, provider, pages, status, tokens, cost, seconds) - never document text.
With ``--sbc-keys``, also the frozen SBC scorers on the SBC documents
(``recovery_eval.score``, ``score_basis.score_basis``). Brochures are scored afterwards
from OUT_DIR's model cache by ``evaluation.score_brochures`` (frozen, replay only).
Model replies stay in OUT_DIR/model-cache: derived document data, keep it out of git.
``--save-extractions`` also writes each document's ``Extraction`` (what ``/v1/extract``
returns) to OUT_DIR/extractions/<sha256>.json, for the scorers that read extractions
(``score_grouping --extractions``, ``faithful_rewrites``) - derived data, outside git.
``--save-diagnostics`` writes OUT_DIR/diagnostics/<sha256>.json: what the pipeline did with
every proposal (each candidate's verdict and reasons, each checked fact's code and judge
reasons and column binding, the open items) - for ``evaluation.missing_reasons`` (owner
2026-12-09, procedure 0.4). Derived data, outside git.
"""

import argparse
import dataclasses
import json
import os
import shutil
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any

from app.api.extract import claude_text_model, extract_pdf, spend_ledger
from app.core.config import text_page_images
from app.parsing.base import sha256
from app.providers.anthropic import DEFAULT_MODEL as CLAUDE_MODEL
from app.providers.anthropic import AnthropicClient, AnthropicConfig
from app.providers.gemini_paid import DEFAULT_MODEL as GEMINI_PAID_MODEL
from app.providers.gemini_paid import GeminiPaidClient, GeminiPaidConfig
from app.providers.groq import DEFAULT_MODEL as GROQ_MODEL
from app.providers.groq import GroqClient, GroqConfig
from app.recovery.budget import Ledger
from app.recovery.cache import Cache
from app.recovery.engines import TextModel
from app.recovery.pipeline import RecoveryResult
from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass
from app.recovery.semantic import JudgeItem, judge_request, judged_as_not_covered
from evaluation.brochure_run import STOPPING, SavedReplies
from evaluation.run_config import models_used, run_config

MODEL_STAGES = ("instructions", "text", "visual", "judge", "plain")


def _calls(ledger: Ledger) -> list[dict[str, Any]]:
    return [
        {
            "stage": e.stage,
            "provider": e.engine,
            "model": e.version,
            "pages": list(e.pages),
            "status": e.status,
            "detail": e.detail,
            "in": e.input_tokens,
            "out": e.output_tokens,
            "usd": e.cost_usd,
            "seconds": round(e.seconds, 2),
            "bytes": e.bytes_disclosed,
        }
        for e in ledger.entries
        if e.stage in MODEL_STAGES
    ]


def diagnostics(r: RecoveryResult) -> dict[str, Any]:
    """What the pipeline did with every proposal of one document (no model call)."""

    def item(i: Any) -> dict[str, Any]:
        return {
            "page": i.page,
            "state": str(i.state),
            "line": getattr(i, "line", "") or getattr(i, "label", ""),
            "reasons": list(i.reasons),
        }

    def asked(label: str, header: str, value: str, f: Any) -> dict[str, Any]:
        """The judge's view of the fact: its printed text, governing lines and readings
        (the row checks' heading lines and the shown label aside)."""
        governing = (*f.restrictions, *f.footnotes, *f.context)
        it = JudgeItem(label, header, value, governing, tuple(f.readings),
                       tuple(f.possible_exclusions))  # fmt: skip
        out: dict[str, Any] = json.loads(judge_request([it]))["facts"][0]
        out["prompt"] = "not_covered" if judged_as_not_covered(it) else "covered"
        return out

    verdicts = r.reconciled.verdicts if r.reconciled is not None else []
    return {
        "candidates": [
            {
                "reader": v.candidate.reader,
                "page": v.candidate.page,
                "label": v.candidate.label,
                "groups": list(v.candidate.group_labels),
                "header": list(v.candidate.header_path),
                "value": v.candidate.value,
                "status": str(v.status),
                "reasons": list(v.reasons),
            }
            for v in verdicts
        ],
        "facts": [
            {
                "page": vf.fact.page,
                "label": vf.fact.label,
                "groups": list(vf.fact.group_labels),
                "header": vf.fact.header,
                "value": vf.fact.value,
                "proposed_by": sorted(vf.fact.proposed_by),
                "semantic_confirmed": vf.semantic_confirmed,
                "semantic_reasons": list(vf.semantic_reasons),
                "judge": None
                if vf.judge is None
                else {"confirmed": vf.judge.confirmed, "reasons": list(vf.judge.reasons)},
                "presentable": vf.presentable_as_verified,
                "found_not_confirmed": vf.found_not_confirmed,
                "value_box": list(vf.fact.value_box),
                "proposed_limitation": vf.proposed_limitation,
                "found_reason": vf.found_reason,
                "governing_empty": vf.governing_empty,
                "outside_reference": None
                if vf.outside_reference is None
                else {"page": vf.outside_reference[0], "words": list(vf.outside_reference[1])},
                "open_conditions": list(vf.open_conditions),
                "binding_proven": vf.binding.proven,
                "binding_reason": vf.binding.reason,
                "judge_model": None if vf.judge is None else vf.judge.model,
                "asked": asked(
                    " ".join((*vf.fact.group_labels, vf.fact.label)),
                    vf.fact.header,
                    vf.fact.value,
                    vf,
                ),
            }
            for vf in r.facts
        ],
        "clauses": [
            {
                "page": c.evidence.pages[0],
                "label": c.evidence.anchor,
                "groups": [],
                "header": c.evidence.column,
                "value": c.evidence.text,
                "proposed_by": sorted(c.proposed_by),
                "semantic_confirmed": c.semantic_confirmed,
                "semantic_reasons": list(c.semantic_reasons),
                "judge": None
                if c.judge is None
                else {"confirmed": c.judge.confirmed, "reasons": list(c.judge.reasons)},
                "presentable": c.presentable_as_verified,
                "open_conditions": list(c.open_conditions),
                "judge_model": None if c.judge is None else c.judge.model,
                "asked": asked(c.evidence.label, c.evidence.column, c.evidence.text, c),
                "binding_proven": True,
                "binding_reason": "",
            }
            for c in r.clauses
        ],
        "unresolved": [item(u) for u in r.unresolved],
        "unconfirmed": [item(u) for u in r.unconfirmed],
        "superseded": [item(u) for u in r.superseded],
        "coverage": [item(u) for u in (r.coverage.items if r.coverage else [])],
        "review": [
            {"page": i.page, "label": i.label, "value": i.value, "reasons": list(i.reasons)}
            for i in r.review
        ],
    }


def _first_costs(saved: Path | None) -> dict[tuple[str, str, str, tuple[int, ...]], dict[str, Any]]:
    """(doc, stage, provider, pages) -> the call that first answered it in ``saved``."""
    if saved is None or not (saved / "run.json").is_file():
        return {}
    out: dict[tuple[str, str, str, tuple[int, ...]], dict[str, Any]] = {}
    for doc in json.loads((saved / "run.json").read_text())["documents"]:
        for c in doc["calls"]:
            if c["status"] in ("ok", "invalid_output"):
                out.setdefault((doc["sha"], c["stage"], c["provider"], tuple(c["pages"])), c)
    return out


def _summary(doc: dict[str, Any], first: dict[Any, dict[str, Any]]) -> dict[str, Any]:
    """Reader (Claude) calls, tokens and cost for one fresh read: live calls plus, for a
    reply reused from ``--saved``, the cost it had there. ``plain_usd``: Claude's
    plain-words lines (same model, after the reading)."""
    calls = tokens_in = tokens_out = 0
    usd = seconds = plain = 0.0
    for c in doc["calls"]:
        if c["provider"] == "anthropic" and c["stage"] == "plain":
            plain += c["usd"] or 0.0
        if c["provider"] != "anthropic" or c["stage"] != "text":
            continue
        src = c
        if c["status"] == "cached":
            src = first.get((doc["sha"], c["stage"], c["provider"], tuple(c["pages"])), c)
        if src["status"] not in ("ok", "invalid_output", "failed"):
            continue
        calls += 1
        tokens_in += src["in"]
        tokens_out += src["out"]
        usd += src["usd"] or 0.0
        seconds += src["seconds"]
    judge = Counter(f"{c['provider']}:{c['status']}" for c in doc["calls"] if c["stage"] == "judge")
    return {
        "reader_calls": calls,
        "reader_in": tokens_in,
        "reader_out": tokens_out,
        "reader_usd": round(usd, 5),
        "reader_seconds": round(seconds, 1),
        "plain_usd": round(plain, 5),
        "judge_calls": dict(judge),
    }


def _setup(
    no_calls: bool, judge_name: str = "groq"
) -> tuple[TextModel, tuple[TextModel, str], str]:
    claude = os.environ.get("ENGINE_ANTHROPIC_MODEL") or CLAUDE_MODEL
    groq = os.environ.get("ENGINE_GROQ_MODEL") or GROQ_MODEL
    if no_calls:  # the saved replies of the judge the run names
        if judge_name == "gemini_paid":
            saved = os.environ.get("ENGINE_GEMINI_PAID_MODEL") or GEMINI_PAID_MODEL
            return SavedReplies(claude), (SavedReplies(saved, "gemini_paid"), "gemini_paid"), ""
        return SavedReplies(claude), (SavedReplies(groq, "groq"), "groq"), ""
    reader = claude_text_model()
    if judge_name == "gemini_paid":
        gemini = _gemini_judge()
        if reader is None or gemini is None:
            return SavedReplies(claude), (SavedReplies(groq, "groq"), "groq"), "missing"
        return reader, (gemini, "gemini_paid"), ""
    judge = GroqConfig.from_env()
    if reader is None or judge is None:
        return SavedReplies(claude), (SavedReplies(groq, "groq"), "groq"), "missing"
    return reader, (GroqClient(judge), "groq"), ""


def _table_reader(no_calls: bool) -> TextModel | None:
    """The table pages' reader (owner 2026-12-09, open the tap): ENGINE_ANTHROPIC_TABLE_MODEL
    (e.g. claude-sonnet-5-5) at ENGINE_ANTHROPIC_TABLE_EFFORT (default: the reader's);
    unset, every page goes to the reader. Its price is the model's own
    (ENGINE_PRICE_ANTHROPIC_<MODEL>_IN/_OUT, app.recovery.budget.price_from_env)."""
    model = os.environ.get("ENGINE_ANTHROPIC_TABLE_MODEL", "").strip()
    if not model:
        return None
    if no_calls:
        return SavedReplies(model)
    config = AnthropicConfig.from_env()
    if config is None:
        return None
    effort = (os.environ.get("ENGINE_ANTHROPIC_TABLE_EFFORT") or config.effort).strip().lower()
    return AnthropicClient(
        AnthropicConfig(**{**config.__dict__, "model": model, "effort": effort, "max_attempts": 2})
    )


def _gemini_judge() -> TextModel | None:
    """The paid Gemini judge (the uploads' judge, #44). ``EVAL_GEMINI_PAID_BASE_URL``
    (evaluation only, public documents) routes it through the evaluation gateway."""
    config = GeminiPaidConfig.from_env()
    if config is None:
        return None
    base = os.environ.get("EVAL_GEMINI_PAID_BASE_URL", "").strip()
    if base:
        config = dataclasses.replace(config, base_url=base)
    return GeminiPaidClient(config)


def _brochure_scores(
    extractions: dict[str, Any], types: dict[str, str], keys_path: Path, out: Path
) -> dict[str, Any]:
    """The frozen brochure scorer (``score_brochures``) on this run's own readings, in
    process: per document, per type and all, as its command line prints them. Per-line
    and per-fact outcomes go to OUT/brochure-lines.json (derived data, outside git)."""
    from evaluation import score_brochures as sb  # noqa: PLC0415 - frozen scorer

    keys = sb.load_keys(keys_path)
    scores = []
    for sha, x in sorted(extractions.items()):
        doc_type = next((v for k, v in types.items() if sha.startswith(k)), "")
        doc_keys = [k for k in keys if sha.startswith(k.doc)]
        if doc_type in ("student", "travel") and doc_keys:
            scores.append(sb.score_document(sha[:6], doc_type, doc_keys, sb.shown_facts(x)))
    if not scores:
        return {}
    rows = {
        "facts": [r for s in scores for r in s.facts],
        "lines": [r for s in scores for r in s.lines],
    }
    (out / "brochure-lines.json").write_text(json.dumps(rows, indent=1, ensure_ascii=False))
    return {
        s.doc: {
            **dict(sorted(s.counts.items())),
            "core_recall": s.core_recall,
            "core_old": [s.core_hit, s.core_total],
            "core_owner": [s.owner_hit, s.owner_total],
            "documents": _documents(s.doc, scores),
        }
        for s in sb.scorecard(scores)
    }


def _documents(row: str, scores: list[Any]) -> int:
    """How many documents a scorecard row adds up: "all" every one, "all <type>" that
    type's, any other row its one document."""
    if row == "all":
        return len(scores)
    if row.startswith("all "):
        return sum(1 for d in scores if d.type == row.removeprefix("all "))
    return 1


def _sbc_scores(results: dict[str, RecoveryResult], keys_path: Path) -> dict[str, Any]:
    from evaluation.recovery_eval import score  # noqa: PLC0415 - frozen scorer
    from evaluation.score_basis import score_basis  # noqa: PLC0415 - frozen scorer
    from evaluation.score_keys import load_keys  # noqa: PLC0415

    keys = [k for k in load_keys(keys_path) if any(s.startswith(k.doc) for s in results)]
    if not keys:
        return {}
    return {"recovery": score(results, keys), "basis": score_basis(results, keys, keys_path)}


def main(argv: list[str]) -> int:  # noqa: PLR0912, PLR0915 - a linear script
    ap = argparse.ArgumentParser()
    ap.add_argument("pdfs", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--sha", action="append", required=True)
    ap.add_argument("--type", action="append", default=[], help="PREFIX=sbc|student|travel")
    ap.add_argument("--sbc-keys", type=Path)
    ap.add_argument("--saved", type=Path)
    ap.add_argument("--no-calls", action="store_true")
    ap.add_argument("--judge", choices=("groq", "gemini_paid"), default="groq")
    ap.add_argument("--brochure-keys", type=Path, help="score student/travel docs in process")
    ap.add_argument("--save-extractions", action="store_true")
    ap.add_argument("--save-diagnostics", action="store_true")
    args = ap.parse_args(argv)
    granted_by = os.environ.get("ENGINE_EVAL_GRANTED_BY", "")
    if not granted_by:
        print("missing ENGINE_EVAL_GRANTED_BY")
        return 2
    spend, refusal = spend_ledger()
    if refusal:
        print(f"model allowance: {refusal}")
        return 2
    reader, judge, missing = _setup(args.no_calls, args.judge)
    table = _table_reader(args.no_calls)
    if missing:
        print("missing the Claude configuration (evaluation.eval_env) or GROQ_API_KEY")
        return 2
    os.environ.setdefault("ENGINE_PRICE_GROQ_IN", "0")
    os.environ.setdefault("ENGINE_PRICE_GROQ_OUT", "0")
    if args.no_calls:  # nothing can be sent: replays cost nothing
        for p in ("ANTHROPIC", "GROQ", "GEMINI_PAID"):
            os.environ[f"ENGINE_PRICE_{p}_IN"] = os.environ[f"ENGINE_PRICE_{p}_OUT"] = "0"
    retention = frozenset(
        p.strip()
        for p in os.environ.get("ENGINE_CLOUD_RETENTION_REVIEWED", "").split(",")
        if p.strip()
    )
    providers = frozenset({"anthropic", args.judge})
    if not args.no_calls and not providers | {"kodekey"} <= retention:
        print(f"the retention record must name anthropic, {args.judge} and kodekey")
        return 2
    policy = CloudPolicy(enabled_providers=providers, retention_reviewed=retention | providers)
    types = dict(t.split("=", 1) for t in args.type)
    pdfs = sorted(p for p in args.pdfs.glob("*.pdf") if any(p.stem.startswith(s) for s in args.sha))
    args.out.mkdir(parents=True, exist_ok=True)
    if args.saved:
        shutil.copytree(args.saved / "model-cache", args.out / "model-cache", dirs_exist_ok=True)
    first = _first_costs(args.saved)
    cache = Cache(args.out / "model-cache")
    docs: list[dict[str, Any]] = []
    results: dict[str, RecoveryResult] = {}
    extractions: dict[str, Any] = {}
    stopped = False
    for path in pdfs:
        pdf = path.read_bytes()
        sha = sha256(pdf)
        if sha != path.stem:
            print(f"hash mismatch {path.stem[:12]}: stopping")
            return 2
        auth = CloudAuthorization(sha, DocumentClass.PUBLIC_CORPUS, providers, granted_by)
        ledgers: list[Ledger] = []
        found: list[RecoveryResult] = []
        t = time.monotonic()
        x = extract_pdf(
            pdf,
            "eval",
            auth,
            text_model=reader,
            policy=policy,
            cache=cache,
            spend=spend,
            on_ledger=ledgers.append,
            text_provider="anthropic",
            judge=judge,
            on_result=found.append,
            table_text=table,
        )
        results[sha] = found[0]
        extractions[sha] = x
        if args.save_extractions:
            (args.out / "extractions").mkdir(exist_ok=True)
            (args.out / "extractions" / f"{sha}.json").write_text(x.model_dump_json())
        if args.save_diagnostics:
            (args.out / "diagnostics").mkdir(exist_ok=True)
            (args.out / "diagnostics" / f"{sha}.json").write_text(
                json.dumps(diagnostics(found[0]), indent=1, ensure_ascii=False)
            )
        doc_type = next((v for k, v in types.items() if sha.startswith(k)), "")
        calls = _calls(ledgers[0])
        doc: dict[str, Any] = {
            "sha": sha[:12],
            "type": doc_type,
            "pages": x.pages,
            "wall_seconds": round(time.monotonic() - t, 1),
            "states": dict(Counter(str(f.state) for f in x.facts)),
            "model_cost_usd": x.model_cost_usd,
            "calls": calls,
        }
        doc["summary"] = _summary(doc, first)
        docs.append(doc)
        print(
            f"{doc_type:7} {doc['sha']} p={x.pages:3} {doc['states']} {doc['summary']} "
            f"wall={doc['wall_seconds']}s",
            flush=True,
        )
        if any(c["status"] == "failed" and c["detail"] in STOPPING for c in calls):
            stopped = True
            print("stopped: a provider hit its daily cap or stayed unavailable; rerun later")
            break
    report: dict[str, Any] = {
        "arm": "text+images" if text_page_images() else "text-only",
        "reader_model": reader.model,
        "table_reader_model": table.model if table is not None else None,
        "documents": docs,
        "spend_committed_usd": None if spend is None else spend.committed_usd(),
    }
    sbc = {s: r for s, r in results.items() if types.get(s[:8]) == "sbc"}
    if args.sbc_keys and sbc:
        report["sbc_scores"] = _sbc_scores(sbc, args.sbc_keys)
    if args.brochure_keys:
        report["brochure_scores"] = _brochure_scores(
            extractions, types, args.brochure_keys, args.out
        )
    report["config"] = run_config(  # D-090 item 4
        script="image_arms",
        argv=argv,
        pdfs=pdfs,
        keys=args.sbc_keys,
        models=models_used(e for r in results.values() for e in r.ledger.entries),
    )
    (args.out / "run.json").write_text(json.dumps(report, indent=1))
    print(json.dumps({k: v for k, v in report.items() if k != "documents"}, indent=1))
    return 3 if stopped else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
