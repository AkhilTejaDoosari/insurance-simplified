"""Claude text recovery on the public validation brochures (student + travel), through
the real ``/v1/extract`` code path (``extract_pdf``).

    uv run python -m evaluation.brochure_run CORPUS_DIR OUT_DIR [--only N] [--jobs 4] [--gpt]
                                             [--review FILE]
    # free test providers, public documents only (D-045):
    uv run python -m evaluation.brochure_run CORPUS_DIR OUT_DIR --reader gemini --judge groq \
                                             [--backup-judge nemotron] [--saved FROM_OUT_DIR]
    uv run python -m evaluation.brochure_run CORPUS_DIR OUT_DIR --reader saved-claude \
                                             --judge groq --saved FROM_OUT_DIR
    uv run python -m evaluation.brochure_run CORPUS_DIR OUT_DIR --reader saved-claude+gemini \
                                             --judge groq --saved FROM_OUT_DIR --sha PREFIX
    # paid Claude only for the batches no saved reply covers (owner 2026-12-01):
    uv run python -m evaluation.brochure_run CORPUS_DIR OUT_DIR --reader saved+claude \
                                             --judge groq --saved FROM_OUT_DIR --sha PREFIX

``--reader gemini``: Gemini (GEMINI_API_KEY, Google's OpenAI-compatible endpoint) reads the
unsettled pages instead of Claude. ``--reader saved-claude``: Claude's saved replies only
(copied from ``--saved``'s model cache) - nothing is sent to Anthropic; a reply that was
never saved is a miss, not a call. ``--reader saved-claude+gemini``: the same, and Gemini
reads only the text batches no saved Claude reply answers (owner 2026-11-29, #22; public
validation documents only, D-045). ``--reader saved+claude``: Claude's saved replies, then
Gemini's saved replies (nothing is sent to Google), then live Claude for the text batches
neither covers - page reads only (plain lines come from saved replies), every call
reserved against ENGINE_CLAUDE_TOKEN_CAP and the spend cap (owner 2026-12-01).
``--judge groq``: openai/gpt-oss-120b on Groq
(GROQ_API_KEY) judges every fact - local readers', Gemini's and Claude's (another family
than each). ``--backup-judge nemotron`` (NVIDIA_API_KEY) takes the batches Groq could not
answer. These free tiers are priced 0 unless ENGINE_PRICE_<PROVIDER>_* say otherwise;
the documents run one at a time; a daily cap, an endpoint still overloaded after its
retries, or a call that gets no response within its bounds (``ENGINE_PROVIDER_TIMEOUT_S``,
``ENGINE_PROVIDER_MAX_ATTEMPTS``, ``ENGINE_PROVIDER_DEADLINE_S``; app.providers.http)
stops the run cleanly (exit 3), and the same command resumes later from the saved
replies (OUT_DIR/model-cache) without re-asking.

**The spend cap must be set** (owner, 2026-11-29; the engine refuses every model call
without it, before any provider is contacted): ``ENGINE_SPEND_CAP_USD=0`` for the free
test providers and saved replies (``--reader gemini|saved-claude --judge groq``,
``--no-calls``: only providers priced 0 may run); a positive cap with
``ENGINE_MONTHLY_SPEND_CAP_USD`` (not below it) and
``ENGINE_SPEND_LEDGER=<file>`` for Claude or GPT (every call reserved against it first).

Needs the Claude configuration from ``evaluation.eval_env`` in the environment. Only the
pinned public validation documents of type student/travel are read (corpus-v2 manifest);
blind batches are never touched. The policy enables Anthropic only - plus OpenAI with
``--gpt`` (GPT judges the lines Claude proposed: key 2, D-034). Each document is capped at
$1 by the engine itself; Claude tokens count against ENGINE_CLAUDE_TOKEN_CAP when set.
``--review FILE`` writes every VERIFIED fact (label, quote, value, plain line) for a human
check: derived document data - keep it outside git.

Writes aggregates only (counts, categories, cost, tokens) to OUT_DIR/brochures.json and
prints a table: never document text. Model replies are cached in OUT_DIR/model-cache
(derived document data: keep OUT_DIR out of git), so a rerun pays only for what changed.

Checks, per returned quote (``printed``): its words are printed on its evidence page -
the quote's comparison form occurs in the page's reading-order text, or equals the words
inside its evidence box. Any quote that fails is counted as ``quote_not_on_page``.
"""

import argparse
import json
import os
import re
import shutil
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.api.extract import (
    claude_text_model,
    claude_token_ledger,
    extract_pdf,
    gpt_judge_model,
    spend_ledger,
)
from app.parsing.base import sha256
from app.providers.anthropic import DEFAULT_MODEL as CLAUDE_MODEL
from app.providers.base import ModelReply
from app.providers.google import DEFAULT_MODEL as GEMINI_MODEL
from app.providers.google import GoogleClient, GoogleConfig
from app.providers.groq import GroqClient, GroqConfig
from app.providers.http import STOPPING_RUN, ProviderError
from app.providers.nvidia import DEFAULT_MODEL as NEMOTRON_MODEL
from app.providers.nvidia import NvidiaClient, NvidiaConfig
from app.reconcile.layout import norm, read_layouts
from app.recovery.budget import Ledger, SpendLedger
from app.recovery.cache import Cache
from app.recovery.engines import TextModel
from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass
from app.recovery.present import box_text, page_text
from evaluation.corpus import PUBLIC_MANIFEST
from evaluation.run_config import merge_models, models_used, run_config

CATEGORIES: list[tuple[str, re.Pattern[str]]] = [
    ("out_of_pocket", re.compile(r"out[- ]?of[- ]?pocket|\boop\b", re.I)),
    ("deductible", re.compile(r"deductible|excess", re.I)),
    ("maximum_limit", re.compile(r"maximum|\bmax\b|limit|sum insured", re.I)),
    ("coinsurance", re.compile(r"co-?insurance|co-?pay(ment)? percentage", re.I)),
    (
        "emergency_room",
        re.compile(r"emergency room|\ber\b|emergency (?:medical|treatment|care|services)", re.I),
    ),
    ("hospital", re.compile(r"hospital|inpatient|room and board", re.I)),
    ("prescription", re.compile(r"prescription|\brx\b|drug|pharmac", re.I)),
    ("pre_existing", re.compile(r"pre-?\s?existing", re.I)),
]


# a free provider that hit its daily cap, stayed overloaded or gave no response within its
# bounds (app.providers.http: per-attempt timeout, attempts, whole-call deadline) stops the
# run cleanly - exit 3, resume later from the saved replies; never a wait
STOPPING = STOPPING_RUN


def stopping_providers(entries: Any) -> list[str]:
    """The providers whose failures stop the run (STOPPING), from a document's ledger."""
    return sorted(
        {
            e.engine
            for e in entries
            if e.stage in ("text", "visual", "judge", "plain")
            and e.status == "failed"
            and e.detail in STOPPING
        }
    )


class SavedReplies:
    """A model's saved replies and nothing else: same model name, so the cache keys
    match; a reply that was never saved raises instead of calling anyone."""

    def __init__(self, model: str, provider: str = "anthropic") -> None:
        self.model, self.provider = model, provider

    def complete_json(self, *_: Any) -> ModelReply:
        raise ProviderError(self.provider, 404, "not_in_saved_replies")

    def complete_json_with_images(self, *_: Any) -> ModelReply:
        """Saved replies to requests that carried page images (ENGINE_TEXT_PAGE_IMAGES):
        the same cache keys as the live reader's, so a replay finds them."""
        raise ProviderError(self.provider, 404, "not_in_saved_replies")


def replay_only(setup: "Setup") -> "Setup":
    """``--no-calls``: every model of the setup answers from the saved replies only."""

    def saved(pair: tuple[TextModel, str] | None) -> tuple[TextModel, str] | None:
        return None if pair is None else (SavedReplies(pair[0].model, pair[1]), pair[1])

    text = setup.text_model
    return Setup(
        None if text is None else SavedReplies(text.model, setup.text_provider),
        setup.text_provider,
        None if setup.gpt_model is None else SavedReplies(setup.gpt_model.model, "openai"),
        saved(setup.judge),
        saved(setup.backup_judge),
        setup.providers,
        setup.free,
        saved(setup.fallback),
        None,  # the live reader of last resort: nothing can be sent
    )


@dataclass
class Setup:
    """Which model reads, which judges, and the providers the documents are authorized for."""

    text_model: TextModel | None
    text_provider: str = "anthropic"
    gpt_model: TextModel | None = None
    judge: tuple[TextModel, str] | None = None
    backup_judge: tuple[TextModel, str] | None = None
    providers: frozenset[str] = frozenset({"anthropic"})
    free: bool = False  # free tiers: one document at a time, stop at a daily cap
    # reads the text batches text_model did not answer (--reader saved-claude+gemini)
    fallback: tuple[TextModel, str] | None = None
    # reads the batches neither answered (--reader saved+claude: live Claude)
    last: tuple[TextModel, str] | None = None


def free_setup(reader: str, judge: str, backup: str) -> tuple[Setup | None, str]:
    """(setup, "") or (None, what is missing - names only)."""
    text: TextModel | None
    fallback: tuple[TextModel, str] | None = None
    live: TextModel | None = None
    if reader == "saved+claude":
        live = claude_text_model() if os.environ.get("ENGINE_ANTHROPIC_API_KEY") else None
        if live is None:
            return None, "Claude configuration (run evaluation.eval_env first)"
        claude = os.environ.get("ENGINE_ANTHROPIC_MODEL") or CLAUDE_MODEL
        gemini = os.environ.get("ENGINE_GOOGLE_MODEL") or GEMINI_MODEL
        text, text_provider = SavedReplies(claude), "anthropic"
        fallback = (SavedReplies(gemini, "google"), "google")
    elif reader == "gemini":
        g = GoogleConfig.from_env()
        if g is None:
            return None, "GEMINI_API_KEY"
        text, text_provider = GoogleClient(g), "google"
    else:  # saved-claude, saved-claude+gemini
        text = SavedReplies(os.environ.get("ENGINE_ANTHROPIC_MODEL") or CLAUDE_MODEL)
        text_provider = "anthropic"
        if reader == "saved-claude+gemini":
            # Gemini reads only the batches no saved Claude reply answers (owner #22)
            g = GoogleConfig.from_env()
            if g is None:
                return None, "GEMINI_API_KEY"
            fallback = (GoogleClient(g), "google")
    j: tuple[TextModel, str] | None = None
    if judge == "groq":
        q = GroqConfig.from_env()
        if q is None:
            return None, "GROQ_API_KEY"
        j = (GroqClient(q), "groq")
    b: tuple[TextModel, str] | None = None
    if backup == "nemotron":
        key = os.environ.get("NVIDIA_API_KEY")
        if not key:
            return None, "NVIDIA_API_KEY"
        base = (os.environ.get("NVIDIA_BASE_URL") or "https://integrate.api.nvidia.com/v1").rstrip(
            "/"
        )
        # the free trial has timed out for minutes: one attempt, then the line stays open
        nv = NvidiaConfig(base, key, NEMOTRON_MODEL, timeout_s=180.0, max_attempts=1)
        b = (NvidiaClient(nv), "nvidia")
    providers = {text_provider} | {p for _, p in (x for x in (j, b, fallback) if x)}
    setup = Setup(text, text_provider, None, j, b, frozenset(providers), free=True)
    setup.fallback = fallback
    if live is not None:  # --reader saved+claude
        setup.last = (live, "anthropic")
    return setup, ""


def choose_setup(reader: str, judge: str, backup: str, gpt: bool) -> tuple[Setup | None, str]:
    """(setup, "") or (None, what is wrong - names only). Free tiers are priced 0 unless
    ENGINE_PRICE_<PROVIDER>_* say otherwise; Claude's saved replies cost nothing."""
    if reader == "claude":
        if not os.environ.get("ENGINE_ANTHROPIC_API_KEY"):
            return None, "missing Claude configuration: run evaluation.eval_env first"
        return Setup(
            claude_text_model(),
            gpt_model=gpt_judge_model() if gpt else None,
            providers=frozenset({"anthropic", "openai"} if gpt else {"anthropic"}),
        ), ""
    if judge == "default":
        return None, f"--reader {reader} needs --judge groq"
    setup, missing = free_setup(reader, judge, backup)
    if setup is None:
        return None, f"missing {missing}"
    for provider in setup.providers - {"anthropic"}:
        os.environ.setdefault(f"ENGINE_PRICE_{provider.upper()}_IN", "0")
        os.environ.setdefault(f"ENGINE_PRICE_{provider.upper()}_OUT", "0")
    if reader.startswith("saved-claude"):  # nothing can be sent to Anthropic
        os.environ["ENGINE_PRICE_ANTHROPIC_IN"] = "0"
        os.environ["ENGINE_PRICE_ANTHROPIC_OUT"] = "0"
    if reader == "saved+claude" and not (
        os.environ.get("ENGINE_PRICE_ANTHROPIC_IN") and os.environ.get("ENGINE_PRICE_ANTHROPIC_OUT")
    ):  # live Claude is paid: it must be priced so the spend cap can hold it
        return None, "ENGINE_PRICE_ANTHROPIC_IN / _OUT (run evaluation.eval_env first)"
    return setup, ""


def category(label: str) -> str | None:
    """First matching category of a printed label (out-of-pocket before maximum)."""
    return next((name for name, pattern in CATEGORIES if pattern.search(label)), None)


def run_one(  # noqa: PLR0917
    pdf: bytes,
    granted_by: str,
    policy: CloudPolicy,
    cache: Cache,
    setup: Setup,
    tokens: SpendLedger | None = None,
    review: list[dict[str, Any]] | None = None,
    spend: SpendLedger | None = None,
) -> dict[str, Any]:
    sha = sha256(pdf)
    auth = CloudAuthorization(sha, DocumentClass.PUBLIC_CORPUS, setup.providers, granted_by)
    ledgers: list[Ledger] = []
    x = extract_pdf(
        pdf,
        "eval",
        auth,
        text_model=setup.text_model,
        gpt_model=setup.gpt_model,
        policy=policy,
        cache=cache,
        tokens=tokens,
        spend=spend,
        on_ledger=ledgers.append,
        text_provider=setup.text_provider,
        judge=setup.judge,
        backup_judge=setup.backup_judge,
        fallback_text=setup.fallback,
        last_text=setup.last,
    )
    layouts = {lay.number: lay for lay in read_layouts(pdf)}
    texts = {n: norm(page_text(lay)) for n, lay in layouts.items()}
    facts = {f.id: f for f in x.facts}
    cats: Counter[str] = Counter()
    verified_cats: Counter[str] = Counter()
    off_page = 0
    for fid, printed in x.printed.items():
        f = facts[fid]
        ev = f.evidence[0]
        in_text = norm(printed.text) in texts[ev.page]
        box = (ev.bbox.x0, ev.bbox.y0, ev.bbox.x1, ev.bbox.y1) if ev.bbox else None
        in_box = box is not None and norm(box_text(layouts[ev.page], box)) == norm(printed.text)
        if not (in_text or in_box):
            off_page += 1
        if (c := category(f.benefit_label)) is not None:
            cats[c] += 1
            if f.state == "verified":
                verified_cats[c] += 1
        if f.state == "verified" and review is not None:
            review.append(
                {
                    "sha": sha[:12],
                    "page": ev.page,
                    "label": f.benefit_label,
                    "category": f.category_key,
                    "quote": printed.text,
                    "value": f.value.model_dump(mode="json") if f.value else None,
                    "plain": x.plain.get(fid, ""),
                    "proposed_by": f.provenance.extractor_model or "local readers",
                    "judge": f.provenance.judge_check.model_family
                    if f.provenance.judge_check
                    else None,
                    "judge_model": f.provenance.judge_check.checker
                    if f.provenance.judge_check
                    else None,
                }
            )
    printed_in_doc = {
        name
        for name, pattern in CATEGORIES
        if any(pattern.search(page_text(lay)) for lay in layouts.values())
    }
    ledger = ledgers[0]
    model = [e for e in ledger.entries if e.stage in ("text", "visual", "judge", "plain")]
    statuses = Counter(f"{e.status}:{e.detail}" if e.detail else e.status for e in model)
    # which provider made (or was asked for) each call: stage:provider:status
    by_provider = Counter(f"{e.stage}:{e.engine}:{e.status}" for e in model)
    stopped = stopping_providers(model)
    return {
        "sha": sha[:12],
        "pages": x.pages,
        "facts": len(x.facts),
        "quotes": len(x.printed),
        "states": dict(Counter(str(f.state) for f in x.facts)),
        "open_items": len(x.open_items),
        "quote_not_on_page": off_page,
        "categories_returned": dict(cats),
        "categories_verified": dict(verified_cats),
        "plain_lines": len(x.plain),
        "usage": [u.model_dump(mode="json") for u in x.model_usage],
        "models": models_used(ledger.entries),
        "categories_printed": sorted(printed_in_doc),
        "model_calls": x.model_calls,
        "cost_usd": x.model_cost_usd,
        "tokens_in": sum(e.input_tokens for e in model),
        "tokens_out": sum(e.output_tokens for e in model),
        "call_status": dict(statuses),
        "calls_by_provider": dict(by_provider),
        "stopped_at_daily_cap": stopped,
        "checks_incomplete_reasons": x.checks_incomplete_reasons,
        "judged_by": dict(
            Counter(f.provenance.judge_check.checker for f in x.facts if f.provenance.judge_check)
        ),
        "pages_sent": sorted({p for e in model if e.status != "skipped" for p in e.pages}),
    }


def main(argv: list[str]) -> int:  # noqa: PLR0911, PLR0912, PLR0915 - a linear script
    ap = argparse.ArgumentParser()
    ap.add_argument("corpus", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--only", type=int, default=0, help="first N documents (pilot)")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--gpt", action="store_true", help="GPT judges Claude's lines (key 2)")
    ap.add_argument("--review", type=Path, help="write verified facts here (outside git)")
    ap.add_argument(
        "--sha",
        action="append",
        default=[],
        help="only the validation documents whose SHA-256 starts with this (repeatable)",
    )
    ap.add_argument(
        "--reader",
        choices=("claude", "gemini", "saved-claude", "saved-claude+gemini", "saved+claude"),
        default="claude",
    )
    ap.add_argument("--judge", choices=("default", "groq"), default="default")
    ap.add_argument("--backup-judge", choices=("none", "nemotron"), default="none")
    ap.add_argument(
        "--saved", type=Path, help="an earlier OUT_DIR whose model cache is copied in first"
    )
    ap.add_argument(
        "--no-calls",
        action="store_true",
        help="saved replies only: no model is called; a reply never saved stays unanswered",
    )
    args = ap.parse_args(argv)
    tokens, refusal = claude_token_ledger()
    spend, spend_refusal = spend_ledger()
    if refusal or spend_refusal:
        print(f"model allowance: {refusal or spend_refusal}")
        return 2
    granted_by = os.environ.get("ENGINE_EVAL_GRANTED_BY", "")
    if not granted_by:
        print("missing ENGINE_EVAL_GRANTED_BY (who authorizes this run)")
        return 2
    setup, problem = choose_setup(args.reader, args.judge, args.backup_judge, args.gpt)
    if setup is None:
        print(problem)
        return 2
    if args.no_calls:
        setup = replay_only(setup)
        for provider in setup.providers:  # nothing can be sent: replays cost nothing
            os.environ[f"ENGINE_PRICE_{provider.upper()}_IN"] = "0"
            os.environ[f"ENGINE_PRICE_{provider.upper()}_OUT"] = "0"
    manifest = json.loads(PUBLIC_MANIFEST.read_text())
    docs = sorted(
        (
            d
            for d in manifest["documents"]
            if d["split"] == "validation" and d["type"] in ("student", "travel")
        ),
        key=lambda d: (d["type"], d["sha256"]),
    )
    pdfs: list[tuple[dict[str, Any], bytes]] = []
    for d in docs:
        path = args.corpus / f"{d['sha256']}.pdf"
        pdf = path.read_bytes()
        if sha256(pdf) != d["sha256"]:
            print(f"hash mismatch {d['sha256'][:12]}: stopping")
            return 2
        pdfs.append((d, pdf))
    if args.sha:
        pdfs = [(d, p) for d, p in pdfs if any(d["sha256"].startswith(x) for x in args.sha)]
    if args.only:
        pdfs = sorted(pdfs, key=lambda t: len(t[1]))[: args.only]
    retention = frozenset(
        p.strip()
        for p in os.environ.get("ENGINE_CLOUD_RETENTION_REVIEWED", "").split(",")
        if p.strip()
    )
    if "kodekey" not in retention and "kodekloud" in os.environ.get(
        "ENGINE_ANTHROPIC_BASE_URL", ""
    ):
        print("Claude goes through KodeKey but the retention record does not name kodekey")
        return 2
    if args.gpt and "openai" not in retention:
        print("--gpt: the retention record (ENGINE_CLOUD_RETENTION_REVIEWED) must name openai")
        return 2
    sent_to = (
        frozenset()
        if args.no_calls
        else setup.providers
        - ({"anthropic"} if args.reader.startswith("saved-claude") else set())
        - ({"google"} if args.reader == "saved+claude" else set())  # Gemini: saved only
    )
    if not sent_to <= retention:
        print(f"the retention record must name {sorted(sent_to - retention)}")
        return 2
    # saved replies only (saved-claude, --no-calls): providers are "enabled" only so their
    # saved replies are read back - nothing can be sent
    policy = CloudPolicy(
        enabled_providers=setup.providers,
        retention_reviewed=retention | setup.providers
        if args.reader.startswith("saved-claude") or args.no_calls
        else retention | ({"google"} if args.reader == "saved+claude" else set()),
    )
    review: list[dict[str, Any]] = []
    args.out.mkdir(parents=True, exist_ok=True)
    if args.saved:
        src = args.saved / "model-cache"
        if not src.is_dir():
            print(f"--saved: no model cache in {args.saved}")
            return 2
        shutil.copytree(src, args.out / "model-cache", dirs_exist_ok=True)
    cache = Cache(args.out / "model-cache")
    stopped: list[str] = []

    def one(item: tuple[dict[str, Any], bytes]) -> dict[str, Any]:
        d, pdf = item
        r = run_one(pdf, granted_by, policy, cache, setup, tokens, review, spend)
        r["type"] = d["type"]
        print(
            f"{d['type']:7} {r['sha']} p={r['pages']:3} quotes={r['quotes']:3} "
            f"off_page={r['quote_not_on_page']} verified={r['states'].get('verified', 0):2} "
            f"plain={r['plain_lines']:2} calls={r['model_calls']:2} "
            f"${r['cost_usd']} {r['calls_by_provider']}",
            flush=True,
        )
        return r

    if setup.free:  # one at a time; a daily cap stops the run - never a retry loop
        results = []
        for item in pdfs:
            r = one(item)
            results.append(r)
            if r["stopped_at_daily_cap"]:
                stopped = r["stopped_at_daily_cap"]
                break
    else:
        with ThreadPoolExecutor(max(1, args.jobs)) as pool:
            results = list(pool.map(one, pdfs))

    total = {
        "documents": len(results),
        "documents_with_quotes": sum(r["quotes"] > 0 for r in results),
        "quotes": sum(r["quotes"] for r in results),
        "quote_not_on_page": sum(r["quote_not_on_page"] for r in results),
        "verified_states": sum(r["states"].get("verified", 0) for r in results),
        "open_items": sum(r["open_items"] for r in results),
        "cost_usd": round(sum(r["cost_usd"] or 0.0 for r in results), 4),
        "max_cost_usd": max((r["cost_usd"] or 0.0 for r in results), default=0.0),
        "unknown_cost_documents": sum(r["cost_usd"] is None for r in results),
        "model_calls": sum(r["model_calls"] for r in results),
        "tokens_in": sum(r["tokens_in"] for r in results),
        "tokens_out": sum(r["tokens_out"] for r in results),
        "plain_lines": sum(r["plain_lines"] for r in results),
        "claude_tokens_committed": None if tokens is None else tokens.committed_usd(),
        "spend_committed_usd": None if spend is None else spend.committed_usd(),
    }
    by_provider: dict[str, dict[str, float]] = {}
    for r in results:
        for u in r["usage"]:
            b = by_provider.setdefault(u["provider"], {"calls": 0, "in": 0, "out": 0, "usd": 0.0})
            b["calls"] += u["calls"]
            b["in"] += u["input_tokens"]
            b["out"] += u["output_tokens"]
            b["usd"] = round(b["usd"] + (u["cost_usd"] or 0.0), 4)
    total["by_provider"] = by_provider
    total["stopped_at_daily_cap"] = stopped
    total["documents_not_started"] = len(pdfs) - len(results)
    if args.review:
        args.review.write_text(json.dumps(review, indent=1, ensure_ascii=False))
    per_cat = {
        name: {
            "printed_in_docs": sum(name in r["categories_printed"] for r in results),
            "returned_in_docs": sum(name in r["categories_returned"] for r in results),
            "verified_in_docs": sum(name in r["categories_verified"] for r in results),
        }
        for name, _ in CATEGORIES
    }
    config = run_config(  # D-090 item 4
        script="brochure_run",
        argv=argv,
        pdfs=[args.corpus / f"{d['sha256']}.pdf" for d, _ in pdfs],
        models=merge_models(r["models"] for r in results),
    )
    (args.out / "brochures.json").write_text(
        json.dumps(
            {"total": total, "categories": per_cat, "documents": results, "config": config},
            indent=1,
        )
    )
    print(json.dumps({"total": total, "categories": per_cat}, indent=1))
    if stopped:
        left = len(pdfs) - len(results)
        print(
            f"stopped: daily cap or overload for {', '.join(stopped)} "
            f"({left} document(s) not started); run the same command after the reset - "
            "saved replies are reused, nothing is asked twice"
        )
        return 3
    return 1 if total["quote_not_on_page"] else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
