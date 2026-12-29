"""POST /v1/extract: read one plan PDF and return its facts (WP5, synchronous first step).

Local readers (OpenDataLoader + pdfplumber, both in the parser sandbox) first, every fact
through the verifier, nothing stored: the PDF lives only for the request. Facts that pass
every check are VERIFIED; anything else is COULDNT_CONFIRM with its page and, when the
words were found, the printed text and its place on the page. Lines nobody could settle
come back as open items ("check page N").

Claude text recovery (owner decision 2026-11-27): on pages the local readers leave
unsettled, Claude proposes table cells, clauses and brochure lines (label, value, page,
quote); the same verifiers decide (app.recovery.labelled for brochure lines). It runs only
when the deployment's cloud policy allows Anthropic (ENGINE_CLOUD_PROVIDERS,
ENGINE_CLOUD_RETENTION_REVIEWED, ENGINE_CLOUD_CUSTOMER_DOCUMENTS=approved), the engine's
own Claude configuration and price are set (ENGINE_ANTHROPIC_*, ENGINE_PRICE_ANTHROPIC_*),
and the caller sends ``X-Engine-Cloud-Consent: anthropic`` for this document. A
caller-supplied header is the user's recorded consent relayed by the web service (which
authenticates with the service token); it is never an authorization on its own - the
policy above must also allow it. Per-document cost is capped (ENGINE_DOCUMENT_COST_CAP_USD,
at most $1.00) and reported.

Key 2 (owner decision 2026-11-28): the semantic judge runs here. Claude judges the facts
the local readers proposed; GPT (ENGINE_OPENAI_*, through KodeKey) judges the facts
Claude proposed - never a judge of the proposer's own family (D-034). GPT is used only
when the consent header also names ``openai`` and the cloud policy allows it. A fact
becomes VERIFIED only with key 1, the code reading and that judge's confirmation.
VERIFIED facts get one plain-words line that explains (D-095, app.recovery.plain): a code
sentence for the owner's common categories, else Claude's line from the printed words,
else the neutral template - kept only when the judge confirms it keeps the printed
words' meaning (D-093). Claude tokens count against a
cumulative allowance (ENGINE_CLAUDE_TOKEN_CAP, file-locked ledger at
ENGINE_CLAUDE_TOKEN_LEDGER; a cap without a ledger runs no Claude call). Tokens and cost
are reported per provider and stage.
"""

import dataclasses
import hashlib
import logging
import os
import re
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from starlette.concurrency import run_in_threadpool

from app.categories.dictionary import CATEGORIES, DICTIONARY_VERSION, comparison_form
from app.categories.mapping import Method, map_labels
from app.categories.sbc import sbc_row
from app.core.auth import require_service_token
from app.core.config import (
    docling_url,
    local_ocr,
    model_concurrency,
    read_all_pages,
    text_page_images,
)
from app.parsing.base import sha256
from app.providers.anthropic import AnthropicClient, AnthropicConfig
from app.providers.gemini_paid import PROVIDER as GEMINI_PAID_PROVIDER
from app.providers.gemini_paid import GeminiPaidClient, GeminiPaidConfig
from app.providers.openai import FAMILY as GPT_FAMILY
from app.providers.openai import PROVIDER as GPT_PROVIDER
from app.providers.openai import OpenAIClient, OpenAIConfig
from app.reconcile.layout import PageLayout, read_layouts
from app.recovery import instructions as instructions_check
from app.recovery.budget import (
    Ledger,
    RunLimits,
    SpendLedger,
    is_free,
    monthly_spend_cap,
    price_from_env,
    spend_cap,
)
from app.recovery.cache import Cache
from app.recovery.clauses import ClauseFact
from app.recovery.contacts import contacts as read_contacts
from app.recovery.coverage import ItemState
from app.recovery.engines import (
    DoclingViaOpenDataLoader,
    OpenDataLoaderPrimary,
    PdfplumberTables,
    TextModel,
)
from app.recovery.identity import Box4, Kind, classify, family_name, scanned_pages
from app.recovery.ocr import SandboxOcr
from app.recovery.page_context import level_key, plan_levels
from app.recovery.pipeline import Engines, RecoveryPipeline, RecoveryResult
from app.recovery.plain import (
    PlainCheckItem,
    check_shown,
    complete_line,
    explain_line,
    template_line,
)
from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass
from app.recovery.present import (
    box_text,
    column_of,
    level_id,
    page_text,
    span_of,
    to_contract,
    unique_id,
)
from app.recovery.restrictions import VerifiedFact
from app.recovery.semantic import model_family
from app.schemas.contacts import Contact
from app.schemas.document import ParserInfo
from app.schemas.extraction import (
    CategoryInfo,
    DocumentClassification,
    DocumentKind,
    Extraction,
    InstructionsCheck,
    InstructionsCheckStatus,
    KindRule,
    ModelUsage,
    OpenItem,
    Printed,
    TokenAllowance,
)
from app.schemas.facts import Evidence, Fact, FactState
from app.schemas.plans import (
    NEUTRAL_FAMILY_NAME,
    DocumentFamily,
    FamilyNameRule,
    NameSource,
    PlanLevel,
)

MAX_PDF_BYTES = 25 * 1024 * 1024
_PLAN_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
OPEN_STATES = (
    ItemState.NOT_EXTRACTED,
    ItemState.UNRESOLVED,
    ItemState.CONFLICTING,
    ItemState.REJECTED,
)

MAX_DOCUMENT_COST_USD = 1.00  # owner decision 2026-11-27: never more per document
MODEL_STAGES = ("instructions", "text", "visual", "judge", "plain")
CONSENT_PROVIDERS = frozenset({"anthropic", GPT_PROVIDER, GEMINI_PAID_PROVIDER})
CLAUDE_TEXT_LIMITS = RunLimits(
    max_cost_usd=MAX_DOCUMENT_COST_USD,
    # Worst case per call (input estimate + max output, per attempt) is reserved against
    # the cap before sending; these keep one call's reservation near $0.45 at Opus 5.5
    # list prices so a document gets several calls under $1.
    text_max_tokens=8_000,
    max_text_calls=24,
    max_text_pages_per_call=2,
    route_missed_amounts=True,  # pages with printed amounts nobody verified
    judge_votes=3,  # owner 2026-12-10 (D-101): confirmed only when 2 of 3 fresh calls agree
)

# Open the tap (owner 2026-12-09, ENGINE_READ_ALL_PAGES): every page is read, so the call
# and time limits follow the page count; the per-document and spend caps still hold.
OPEN_TAP_LIMITS: dict[str, Any] = {
    "read_all_pages": True,
    "grid_cells": True,
    "max_text_calls": 400,
    "max_docling_pages": 400,
    "max_seconds": 3600.0,
    # more pages read, more facts: the judge and the plain-words lines follow (the judge's
    # per-fact cache, D-047, keeps a re-run from asking again)
    "max_judge_calls": 80,
    "max_plain_calls": 40,
}

_log = logging.getLogger("engine.extract")
router = APIRouter()


def document_cost_cap() -> float:
    try:
        cap = float(os.environ.get("ENGINE_DOCUMENT_COST_CAP_USD", MAX_DOCUMENT_COST_USD))
    except ValueError:
        cap = MAX_DOCUMENT_COST_USD
    return max(0.0, min(cap, MAX_DOCUMENT_COST_USD))


def claude_text_model() -> AnthropicClient | None:
    config = AnthropicConfig.from_env()
    if config is None:
        return None
    return AnthropicClient(AnthropicConfig(**{**config.__dict__, "max_attempts": 2}))


@dataclass(frozen=True)
class ModelAccess:
    """What one document's read may use, from the user's consent and the deployment."""

    authorization: CloudAuthorization | None = None
    text_model: TextModel | None = None
    gpt_model: TextModel | None = None
    # #44 (owner 2026-12-07): a paid Gemini account judges every fact - the local readers'
    # and Claude's - being of neither family. Set: GPT is not used.
    judge: tuple[TextModel, str] | None = None
    # D-090 item 1: the hidden-instruction checker (the paid Gemini, another family than
    # Claude); a consented read never reaches a model without it
    instructions: tuple[TextModel, str] | None = None
    tokens: SpendLedger | None = None
    spend: SpendLedger | None = None
    # why no model may run ("spend_cap_not_set", ...): reported in
    # checks_incomplete_reasons so the caller can say the checks are unavailable (busy)
    refusal: str = ""


def model_access(document_sha256: str, consent: frozenset[str] | None) -> ModelAccess:
    """Consent names the providers the user agreed to for this document ("anthropic",
    optionally "openai"); None: no consent, no model. The cloud policy still decides each
    call. A missing or misconfigured spend cap or token allowance means no model call at
    all (fail closed, owner 2026-11-29)."""
    if consent is None:
        return ModelAccess()
    auth = CloudAuthorization(document_sha256, DocumentClass.CUSTOMER, consent, "caller_consent")
    tokens, refusal = claude_token_ledger()
    spend, spend_refusal = spend_ledger()
    if refusal or spend_refusal:
        return ModelAccess(authorization=auth, refusal=spend_refusal or refusal)
    gemini = gemini_judge_model() if GEMINI_PAID_PROVIDER in consent else None
    gpt = gpt_judge_model() if GPT_PROVIDER in consent and gemini is None else None
    # D-090 item 1: the checker is of another family than the reader (Claude): the paid
    # Gemini, or GPT on a deployment whose judge is GPT
    checker: tuple[TextModel, str] | None = (
        (gemini, GEMINI_PAID_PROVIDER)
        if gemini is not None
        else (gpt, GPT_PROVIDER)
        if gpt is not None
        else None
    )
    return ModelAccess(
        authorization=auth,
        text_model=claude_text_model(),
        gpt_model=gpt,
        judge=None if gemini is None else (gemini, GEMINI_PAID_PROVIDER),
        instructions=checker,
        tokens=tokens,
        spend=spend,
    )


def gemini_judge_model() -> GeminiPaidClient | None:
    config = GeminiPaidConfig.from_env()
    return None if config is None else GeminiPaidClient(config)


def upload_judge() -> str | None:
    """Which provider judges a consented upload on this deployment (GET /v1/meta): the paid
    Gemini account when it is configured and the cloud policy lets it see customer
    documents, else GPT when that holds for it, else None (Claude's own facts then stay
    unconfirmed). Static configuration only; any doubt: None."""
    try:
        policy = CloudPolicy.from_env()
        for provider, configured in (
            (GEMINI_PAID_PROVIDER, GeminiPaidConfig.from_env() is not None),
            (GPT_PROVIDER, OpenAIConfig.from_env() is not None),
        ):
            if (
                configured
                and policy.customer_documents_allowed(provider)
                and price_from_env(provider) is not None
            ):
                return provider
    except (ValueError, OSError):
        return None
    return None


def gpt_judge_model() -> OpenAIClient | None:
    config = OpenAIConfig.from_env()
    return None if config is None else OpenAIClient(config)


def claude_token_ledger() -> tuple[SpendLedger | None, str]:
    """(the cumulative Claude token allowance or None, why Claude may not run or "").
    No cap set: no allowance. A cap that is invalid or has no ledger file: no Claude."""
    raw = os.environ.get("ENGINE_CLAUDE_TOKEN_CAP", "").strip()
    if not raw:
        return None, ""
    try:
        cap = int(raw)
    except ValueError:
        return None, "token_cap_invalid"
    if cap <= 0:
        return None, "token_cap_invalid"
    path = os.environ.get("ENGINE_CLAUDE_TOKEN_LEDGER", "").strip()
    if not path:
        return None, "token_ledger_not_configured"
    return SpendLedger(path, float(cap)), ""


def spend_ledger() -> tuple[SpendLedger | None, str]:
    """(the model spend allowance across documents for today (UTC) or None, why models may
    not run or ""). ENGINE_SPEND_CAP_USD is required (owner, 2026-11-29; budget.spend_cap):
    unset or invalid - no model call at all; ``0`` - only providers priced 0, no ledger
    needed; positive - with a ledger file at ENGINE_SPEND_LEDGER, every call reserves its
    worst case against it first (a hard stop across documents and runs). The cap is per
    UTC day (owner 2026-12-02, PROGRESS §4 #46): the ledger counts today's calls only, and
    this UTC month's against ENGINE_MONTHLY_SPEND_CAP_USD (owner 2026-12-22, required with a
    positive cap). A positive cap without a ledger: no model call at all."""
    cap, refusal = spend_cap()
    if cap is None or cap == 0:  # 0: no refusal, the pipeline admits only providers priced 0
        return None, refusal
    path = os.environ.get("ENGINE_SPEND_LEDGER", "").strip()
    if not path:
        return None, "spend_ledger_not_configured"
    caps: dict[str, float] = {}
    for provider in PROVIDER_CAP_NAMES:
        raw = os.environ.get(f"ENGINE_SPEND_CAP_USD_{provider.upper()}", "").strip()
        if not raw:
            continue
        try:
            caps[provider] = float(raw)
        except ValueError:
            return None, "spend_cap_invalid"
        if not caps[provider] > 0:
            return None, "spend_cap_invalid"
    month, refusal = monthly_spend_cap()
    if month is None:  # spend_cap() refuses this already; never a ledger without a month
        return None, refusal
    return SpendLedger(path, cap, daily=True, provider_caps=caps, monthly_cap_usd=month), ""


# providers that may carry their own TOTAL cap in the ledger (an evaluation push's budget,
# owner 2026-12-09): ENGINE_SPEND_CAP_USD_ANTHROPIC, ENGINE_SPEND_CAP_USD_GEMINI_PAID, ...
PROVIDER_CAP_NAMES = ("anthropic", "gemini_paid", "openai")


def cloud_uploads_available(policy: CloudPolicy | None = None) -> bool:
    """Whether a consented upload can reach a cloud model on this deployment at all
    (GET /v1/meta ``cloud_uploads``; the web shows the upload consent checkbox only then,
    owner 2026-12-04). Claude is the uploads' reader: without it no model runs
    (``extract_pdf``) and GPT only judges what Claude proposed, so this is "Claude may read
    a customer document": the cloud policy allows it (enabled, retention reviewed, customer
    documents approved, not development-only; Groq, Gemini and NVIDIA never), Claude is
    configured, and the engine's spend configuration lets a paid Claude call run. Static
    configuration only: a spend cap used up today is "busy", not "off". Any doubt: False."""
    try:
        policy = policy or CloudPolicy.from_env()
        if not policy.customer_documents_allowed("anthropic"):
            return False
        if AnthropicConfig.from_env() is None:
            return False
        _, token_refusal = claude_token_ledger()
        _, spend_refusal = spend_ledger()
        cap, _ = spend_cap()
        price = price_from_env("anthropic")
        return (
            not token_refusal
            and not spend_refusal
            and cap is not None
            # a capped read never calls a provider without a price; cap 0: free ones only
            and price is not None
            and (cap > 0 or is_free(price))
            and document_cost_cap() > 0
        )
    except (ValueError, OSError):  # an unreadable setting or ledger: no model would run
        return False


def model_usage(ledger: Ledger) -> list[ModelUsage]:
    rows: dict[tuple[str, str, str], ModelUsage] = {}
    for e in ledger.entries:
        if e.stage not in MODEL_STAGES or e.status not in ("ok", "failed", "invalid_output"):
            continue
        k = (e.engine, e.version, e.stage)
        r = rows.get(k) or ModelUsage(
            provider=e.engine,
            model=e.version,
            stage=e.stage,
            calls=0,
            input_tokens=0,
            output_tokens=0,
            cost_usd=0.0,
        )
        cost = None if r.cost_usd is None or e.cost_usd is None else r.cost_usd + e.cost_usd
        rows[k] = r.model_copy(
            update={
                "calls": r.calls + 1,
                "input_tokens": r.input_tokens + e.input_tokens,
                "output_tokens": r.output_tokens + e.output_tokens,
                "cost_usd": None if cost is None else round(cost, 6),
            }
        )
    return list(rows.values())


def incomplete_checks(
    ledger: Ledger, consented: bool, models_configured: bool, models_refused: str = ""
) -> tuple[bool, list[str]]:
    """Whether checks the user consented to could not all run, and why (short codes).
    ``models_refused``: why the deployment gave this read no model (ModelAccess.refusal)."""
    if not consented:
        return False, []
    reasons = {
        e.detail or e.status
        for i, e in enumerate(ledger.entries)
        if e.stage in MODEL_STAGES
        and e.status in ("failed", "invalid_output", "skipped", "refused")
        and not _read_page_by_page(ledger, i)
    }
    if not models_configured:
        reasons.add(models_refused or "models_not_configured")
    return bool(reasons), sorted(reasons)


def _read_page_by_page(ledger: Ledger, failed: int) -> bool:
    """A text call on several pages came back unusable, and afterwards every one of those
    pages was answered on its own: that check did run."""
    entry = ledger.entries[failed]
    if entry.stage != "text" or len(entry.pages) < 2:
        return False
    answered = {
        e.pages
        for e in ledger.entries[failed + 1 :]
        if e.stage == "text" and e.status in ("ok", "cached")
    }
    return all((p,) in answered for p in entry.pages)


def model_cost(ledger: Ledger) -> float | None:
    costs = [e.cost_usd for e in ledger.entries if e.stage in MODEL_STAGES]
    return None if any(c is None for c in costs) else round(sum(c or 0.0 for c in costs), 6)


def _contract_facts(
    items: list[VerifiedFact | ClauseFact],
    layouts: dict[int, PageLayout],
    *,
    sha: str,
    plan_id: str,
    parser: ParserInfo,
    levels: dict[str, str],
) -> tuple[list[Fact], dict[str, Printed]]:
    """The user contract's facts, in document order, and each evidenced fact's printed
    words. An extraction never repeats a fact id (``unique_id``)."""
    facts: list[Fact] = []
    printed: dict[str, Printed] = {}
    taken: set[str] = set()
    for f in items:
        for made in to_contract(
            f,
            f.readings,
            f.judge,
            layouts=layouts,
            document_sha256=sha,
            plan_id=plan_id,
            parser=_parser_of(f, layouts, parser),
            levels=levels,
        ):
            c = unique_id(made, taken)
            facts.append(c)
            if c.evidence and (text := _printed(f, layouts)):
                printed[c.id] = Printed(text=text, column_header=column_of(f))
    return facts, printed


def _extra_models(
    engines: Engines,
    *,
    gpt_model: TextModel | None,
    fallback_text: tuple[TextModel, str] | None,
    last_text: tuple[TextModel, str] | None,
    backup_judge: tuple[TextModel, str] | None,
    instructions: tuple[TextModel, str] | None,
    instructions_required: bool,
) -> None:
    """The models besides the reader and its judge (``extract_pdf``)."""
    if gpt_model is not None:
        engines.alt_judge, engines.alt_judge_provider = gpt_model, GPT_PROVIDER
        engines.alt_judge_family = GPT_FAMILY
    if fallback_text is not None:
        engines.fallback_text_model, engines.fallback_text_provider = fallback_text
    if last_text is not None:
        engines.last_text_model, engines.last_text_provider = last_text
    if backup_judge is not None:
        engines.backup_judge, engines.backup_judge_provider = backup_judge
        engines.backup_judge_family = model_family(backup_judge[0].model)
    if instructions is not None:
        engines.instructions, engines.instructions_provider = instructions
    engines.instructions_required = instructions_required


def _plain_lines(  # noqa: PLR0917
    pipeline: RecoveryPipeline,
    sha: str,
    verified: list[Fact],
    printed: dict[str, Printed],
    levels: list[PlanLevel],
    cleared: CloudAuthorization,
    ledger: Ledger,
) -> dict[str, str]:
    """The shown line per VERIFIED fact (D-093, D-095, D-112): a code sentence for the
    owner's common categories, else the neutral template - the lines the web rebuilds -
    completed by construction (D-110); kept only when the judge confirms it says what the
    printed words and the fact's conditions say (a material condition left out fails the
    line) - else the fact keeps its printed words, its conditions and its page link."""
    judge = pipeline.engines.judge
    if not verified or judge is None:
        return {}
    names = {lvl.id: lvl.name or "" for lvl in levels}
    lines: list[tuple[Fact, PlainCheckItem]] = []
    for c in verified:
        columns = (
            printed[c.id].column_header,
            names.get(c.qualifiers.plan_level_id or "", ""),
            c.qualifiers.covered_person or "",
        )
        quote = printed[c.id].text
        line = explain_line(c.category_key, list(columns), c.value, quote, c.semantics.conditions)
        conditions = tuple(c.semantics.conditions)
        lines.append((c, PlainCheckItem(c.benefit_label, columns, quote, line, conditions)))
    # D-112 (owner 2026-12-12): no model-written line. The web shows a line only when it
    # rebuilds the very same line (the explaining sentence or the template, completed), so a
    # model's line was never shown and hid the template the web would have shown
    for i, (c, it) in enumerate(lines):
        if not it.line:
            line = template_line(it.label, list(it.columns), c.value, it.quote)
            lines[i] = (c, dataclasses.replace(it, line=line))
    # D-110: every line complete by construction (its column in front, any printed price or
    # condition it left out appended in the printed words), exactly as the web rebuilds it
    lines = [
        (
            c,
            dataclasses.replace(
                it, line=complete_line(it.line, it.columns, it.quote, it.conditions)
            ),
        )
        for c, it in lines
    ]
    # D-109: a line that leaves out a printed price or its network / plan column fails in
    # code, before the judge (never shown; the card keeps the printed words and conditions)
    pairs = [(c.id, it) for c, it in lines if it.line and not check_shown(it)]
    kept = pipeline.plain_check(
        sha, judge, pipeline.engines.judge_provider, [it for _, it in pairs], cleared, ledger
    )
    return {fid: it.line for (fid, it), ok in zip(pairs, kept, strict=True) if ok}


def extract_pdf(
    pdf: bytes,
    plan_id: str,
    authorization: CloudAuthorization | None = None,
    *,
    text_model: TextModel | None = None,
    gpt_model: TextModel | None = None,
    policy: CloudPolicy | None = None,
    cache: Cache | None = None,
    tokens: SpendLedger | None = None,
    spend: SpendLedger | None = None,
    on_ledger: Callable[[Ledger], None] | None = None,
    progress: Callable[[str], None] | None = None,
    text_provider: str = "anthropic",
    judge: tuple[TextModel, str] | None = None,
    backup_judge: tuple[TextModel, str] | None = None,
    models_refused: str = "",
    fallback_text: tuple[TextModel, str] | None = None,
    last_text: tuple[TextModel, str] | None = None,
    on_result: Callable[[RecoveryResult], None] | None = None,
    instructions: tuple[TextModel, str] | None = None,
    instructions_required: bool = False,
    table_text: TextModel | None = None,
) -> Extraction:
    """The whole read, synchronous (called off the event loop). Without an authorization
    (or without a text model) no model is called.

    Default (the product): Claude reads and judges the readers' facts, GPT judges Claude's.
    Evaluation on public documents (D-045) may pass another reader (``text_provider``
    names it for the cloud policy and prices), one ``judge`` (model, provider) for every
    fact whose proposers are all of other families, and a ``backup_judge`` for the
    batches that judge could not answer, and a ``fallback_text`` reader (model, provider)
    for the text batches the reader did not answer (e.g. Gemini behind Claude's saved
    replies), and a ``last_text`` reader for the batches neither answered (paid Claude
    after the saved replies). Families always come from the model names.

    ``instructions`` (model, provider) checks the document for hidden instructions before
    any model reads it (D-090 item 1); ``instructions_required``: without a checker no
    model reads it (the product: ``model_access`` sets both). Evaluation callers on public
    documents leave it off."""
    primary = OpenDataLoaderPrimary()
    # owner 2026-12-10: the open tap lowered SBC coverage; an SBC keeps main's path
    # (no Docling, no page images, no every-page read, no grid, no table reader)
    sbc = classify(read_layouts(pdf)).kind is DocumentKind.SBC
    tap = read_all_pages() and not sbc
    engines = Engines(
        primary,
        docling=DoclingViaOpenDataLoader(docling_url()) if docling_url() and not sbc else None,
        pdfplumber=PdfplumberTables(),
        ocr=SandboxOcr() if local_ocr() else None,
    )
    limits = None
    if authorization is not None and text_model is not None:
        engines.text_model, engines.text_provider = text_model, text_provider
        engines.table_text_model = table_text if tap else None
        if judge is not None:
            engines.judge, engines.judge_provider = judge
            engines.judge_family = model_family(judge[0].model)
        else:
            # key 2: the reader judges the local readers' facts, GPT judges the reader's
            engines.judge, engines.judge_provider = text_model, text_provider
            engines.judge_family = (
                "anthropic-claude"
                if text_provider == "anthropic"
                else model_family(text_model.model)
            )
        _extra_models(
            engines,
            gpt_model=gpt_model,
            fallback_text=fallback_text,
            last_text=last_text,
            backup_judge=backup_judge,
            instructions=instructions,
            instructions_required=instructions_required,
        )
        limits = RunLimits(
            **{
                **CLAUDE_TEXT_LIMITS.__dict__,
                "max_cost_usd": document_cost_cap(),
                "text_page_images": text_page_images() and not sbc,
                "model_concurrency": model_concurrency(),
                **(OPEN_TAP_LIMITS if tap else {}),
            }
        )
    pipeline = RecoveryPipeline(
        engines,
        limits=limits,
        policy=policy or CloudPolicy.from_env(),
        cache=cache,
        tokens=tokens,
        spend=spend,
    )
    result = pipeline.run(pdf, authorization, progress=progress)
    if on_ledger is not None:  # evaluation: per-call stages, tokens and cost
        on_ledger(result.ledger)
    if on_result is not None:  # evaluation: the pipeline's result, for the SBC scorers
        on_result(result)
    sha = sha256(pdf)
    # the geometry the checks used: OCR words on scanned pages (app.recovery.ocr)
    layouts = {lay.number: lay for lay in result.layouts}
    parser = ParserInfo(name=primary.name, version=primary.version)
    items: list[VerifiedFact | ClauseFact] = [
        *(f for f in result.facts if not f.is_governing_text),
        *result.clauses,
    ]
    levels = _plan_levels(layouts, sha)
    facts, printed = _contract_facts(
        items,
        layouts,
        sha=sha,
        plan_id=plan_id,
        parser=parser,
        levels={level_key(lvl.name or ""): lvl.id for lvl in levels},
    )
    facts, printed = _one_fact_per_cell(facts, printed)
    document_class = _document_class(layouts, sha)
    facts, search = categorise(facts, layouts, document_class.kind)
    plain: dict[str, str] = {}
    verified = [c for c in facts if c.state is FactState.VERIFIED and c.id in printed]
    check = result.instructions
    if instructions_check.unrun(check):
        _alert_unrun(result.ledger, check)
    # no model sees a document the check did not clear
    cleared = authorization if check is None or check.cleared else None
    if text_model is not None and cleared is not None:
        plain = _plain_lines(
            pipeline, sha, verified, printed, levels, cleared,
            result.ledger,
        )  # fmt: skip
    open_items = _open_items(result, facts, printed)
    incomplete = _incomplete(result.ledger, authorization, text_model, models_refused, check)
    if set(incomplete[1]) - {
        instructions_check.INSTRUCTIONS
    }:  # a flagged document is not a failure
        _warn_incomplete(result.ledger, incomplete[1])
    calls = sum(
        e.stage in MODEL_STAGES and e.status in ("ok", "failed", "invalid_output")
        for e in result.ledger.entries
    )
    family = _plan_family(layouts, sha, levels)
    return Extraction(
        document_sha256=sha,
        pages=max(1, len(layouts)),
        parser=parser,
        facts=facts,
        plan_levels=levels,
        plan_family=family,
        # contacts have no judge: read from printed text-layer pages only, never from OCR
        contacts=read_contacts(
            [layouts[n] for n in sorted(layouts) if not layouts[n].ocr], sha, family.id
        ),
        document_class=document_class,
        open_items=open_items,
        printed=printed,
        model_calls=calls,
        model_cost_usd=model_cost(result.ledger),
        plain=plain,
        model_usage=model_usage(result.ledger),
        checks_incomplete=incomplete[0],
        checks_incomplete_reasons=incomplete[1],
        instructions_check=None if check is None else _instructions_contract(check),
        claude_tokens=None
        if tokens is None
        else TokenAllowance(
            cap=int(tokens.cap_usd),
            committed=round(used := tokens.committed_usd()),
            remaining=max(0, int(tokens.cap_usd - used)),
        ),
        dictionary_version=DICTIONARY_VERSION,
        categories=[
            CategoryInfo(key=c.key, name=c.name, tier=c.tier, order=c.order, explain=c.explain)
            for c in CATEGORIES
        ],
        category_search=search,
    )


def _incomplete(
    ledger: Ledger,
    authorization: CloudAuthorization | None,
    text_model: TextModel | None,
    models_refused: str,
    check: instructions_check.Verdict | None,
) -> tuple[bool, list[str]]:
    """``incomplete_checks``, plus the instructions check's code when it did not clear the
    document (no model read it)."""
    out = incomplete_checks(
        ledger, authorization is not None, text_model is not None, models_refused
    )
    if check is None or check.cleared:
        return out
    code = instructions_check.INSTRUCTIONS if check.flagged else instructions_check.UNAVAILABLE
    return True, sorted({*out[1], code})


def _alert_unrun(ledger: Ledger, check: instructions_check.Verdict | None) -> None:
    """One warning for operations (the web counts it for the ops alert): the
    hidden-instruction check could not run on a consented read. Never the document, its
    name or any text: the provider, the checker and why."""
    tried = [e for e in ledger.entries if e.stage == "instructions"]
    last = tried[-1] if tried else None
    _log.warning(
        "instructions check did not run",
        extra={
            "alert": "instructions_check_unrun",
            "provider": last.engine if last else "",
            "checker": check.checker if check else "",
            "why": f"{last.status}:{last.detail}" if last else "no_entry",
        },
    )


def _warn_incomplete(ledger: Ledger, reasons: list[str]) -> None:
    """One warning for operations when a consented read shows "Some checks couldn't run right
    now": the short codes the contract already carries, and how many calls of each stage did
    not run. Never the document, its name or any text (D-169)."""
    missed = Counter(
        f"{e.stage}:{e.status}"
        for i, e in enumerate(ledger.entries)
        if e.stage in MODEL_STAGES
        and e.status in ("failed", "invalid_output", "skipped", "refused")
        and not _read_page_by_page(ledger, i)
    )
    _log.warning(
        "some checks did not run",
        extra={
            "event": "checks_incomplete",
            "why": reasons,
            "missed": dict(sorted(missed.items())),
        },
    )


def _instructions_contract(check: instructions_check.Verdict) -> InstructionsCheck:
    status = (
        InstructionsCheckStatus.PASSED
        if check.cleared
        else InstructionsCheckStatus.FLAGGED
        if check.flagged
        else InstructionsCheckStatus.NOT_RUN
    )
    return InstructionsCheck(
        status=status,
        reason=check.reason,
        checker=check.checker,
        checker_version=instructions_check.PROMPT_VERSION if check.checker else "",
        hidden_pages=check.hidden_pages,
    )


def _parser_of(
    item: VerifiedFact | ClauseFact, layouts: dict[int, PageLayout], parser: ParserInfo
) -> ParserInfo:
    """The reader of the fact's printed words: the local OCR engine for a fact on a
    scanned page (its provenance says so), else the document's reader."""
    page = layouts.get(item.fact.page if isinstance(item, VerifiedFact) else item.page)
    if page is None or not page.ocr:
        return parser
    name, _, version = page.ocr.partition(" ")
    return ParserInfo(name=f"ocr:{name}", version=version or "unknown")


_CHECK_PAGE = frozenset(
    str(s) for s in (ItemState.NOT_EXTRACTED, ItemState.UNRESOLVED, ItemState.REJECTED)
)


def contacts_of_pdf(pdf: bytes) -> list[Contact]:
    """The contacts ``extract_pdf`` returns for this PDF (no model is involved): the
    contact scorer reads them without running the fact readers."""
    sha = sha256(pdf)
    layouts = {lay.number: lay for lay in read_layouts(pdf)}
    family = _plan_family(layouts, sha, _plan_levels(layouts, sha))
    return read_contacts([layouts[n] for n in sorted(layouts)], sha, family.id)


def _open_items(
    result: RecoveryResult, facts: list[Fact], printed: dict[str, Printed]
) -> list[OpenItem]:
    """The coverage report's open lines, then - never dropped (owner 2026-11-30) - every
    model proposal no check confirmed, and every fact whose printed words cannot be shown
    (surfaces do not show it): each sends the user to its page with printed words or ""
    only, never a model's words."""
    items = [
        OpenItem(page=i.page, state=str(i.state), line=i.line)
        for i in (result.coverage.items if result.coverage else [])
        if i.state in OPEN_STATES
    ]
    unshown = [
        OpenItem(page=page, state=str(ItemState.UNRESOLVED), line="")
        for c in facts
        if c.id not in printed and (page := _page_of(c))
    ]
    for item in [
        *(OpenItem(page=i.page, state=str(i.state), line=i.line) for i in result.unconfirmed),
        *unshown,
        # last: a proposal on a row shown verified is logged, never a "check page" line
        # (owner 2026-12-02, PROGRESS §4 #43; state "superseded", not in _CHECK_PAGE)
        *(OpenItem(page=i.page, state=str(i.state), line=i.line) for i in result.superseded),
    ]:
        if not _already_open(items, item):
            items.append(item)
    return items


def _page_of(fact: Fact) -> int | None:
    return fact.check_page or (fact.evidence[0].page if fact.evidence else None)


def _already_open(items: list[OpenItem], item: OpenItem) -> bool:
    """The same printed line on the same page is already open; for a page-level item
    (no line), the page already has a couldn't-confirm item sending the user there. A
    superseded item (#43) never stands in for a "check page" one: they come last."""
    if item.line:
        return any(i.page == item.page and i.line == item.line for i in items)
    if item.state == str(ItemState.SUPERSEDED):
        return any(i.page == item.page and i.line == "" for i in items)
    return any(i.page == item.page and i.state in _CHECK_PAGE for i in items)


def _plan_levels(layouts: dict[int, PageLayout], sha: str) -> list[PlanLevel]:
    """The plan levels the document prints as column headers (WP6), in document order,
    each with its first printed header as evidence."""
    out: list[PlanLevel] = []
    for page, col in plan_levels(layouts[n] for n in sorted(layouts)):
        span = span_of(layouts[page], col.box)
        if span is None:
            continue
        evidence = Evidence(
            document_sha256=sha, page=page, value_span=span, column_header_spans=[span]
        )
        out.append(
            PlanLevel(
                id=level_id(sha, col.name), name=col.name, order=len(out), evidence=[evidence]
            )
        )
    return out


def _line_evidence(
    layouts: dict[int, PageLayout], sha: str, page: int, rows: tuple[Box4, ...]
) -> list[Evidence] | None:
    """One evidence span per printed line; None when a line's words cannot be located."""
    out = []
    for box in rows:
        span = span_of(layouts[page], box)
        if span is None:
            return None
        out.append(Evidence(document_sha256=sha, page=page, value_span=span))
    return out


def _plan_family(
    layouts: dict[int, PageLayout], sha: str, levels: list[PlanLevel]
) -> DocumentFamily:
    """The document's plan family (WP6): its printed name with the printed lines as
    evidence, else the neutral name labelled not from the document; and its levels."""
    ids = [lvl.id for lvl in levels]
    family_id = "fam-" + hashlib.sha256(f"family|{sha}".encode()).hexdigest()[:16]
    name = family_name([layouts[n] for n in sorted(layouts)])
    evidence = None if name is None else _line_evidence(layouts, sha, name.page, name.rows)
    if name is None or not evidence:
        return DocumentFamily(
            id=family_id,
            name=NEUTRAL_FAMILY_NAME,
            name_source=NameSource.NOT_FROM_DOCUMENT,
            rule=FamilyNameRule.NONE,
            level_ids=ids,
        )
    return DocumentFamily(
        id=family_id,
        name=name.text[:200],
        name_source=NameSource.DOCUMENT,
        rule=name.rule,
        evidence=evidence,
        level_ids=ids,
    )


def _one_fact_per_cell(
    facts: list[Fact], printed: dict[str, Printed]
) -> tuple[list[Fact], dict[str, Printed]]:
    """Owner 2026-12-10: one cell is one fact, keeping its evidence. Verified facts shown
    identically - same label, value, qualifiers, plan, printed words and column - become
    the first of them, with every evidence span (a cell repeating one amount: "Tier 1:
    $0 Copayment Tier 2: $0 Copayment"). Anything shown differently stays apart."""
    kept: dict[tuple[str, ...], Fact] = {}
    out: list[Fact] = []
    for f in facts:
        shown = printed.get(f.id)
        if f.state is not FactState.VERIFIED or shown is None or not f.evidence:
            out.append(f)
            continue
        key = (
            f.plan_id,
            f.benefit_label,
            f.value.model_dump_json() if f.value else "",
            f.qualifiers.model_dump_json(),
            shown.text,
            shown.column_header,
            str(f.evidence[0].page),
        )
        first = kept.get(key)
        if first is None:
            kept[key] = f
            out.append(f)
            continue
        spans = {e.value_span for e in first.evidence}
        extra = [e for e in f.evidence if e.value_span not in spans]
        merged = first.model_copy(update={"evidence": [*first.evidence, *extra]})
        kept[key] = merged
        out[out.index(first)] = merged
    ids = {f.id for f in out}
    return out, {k: v for k, v in printed.items() if k in ids}


def _document_class(layouts: dict[int, PageLayout], sha: str) -> DocumentClassification:
    """What the document is, with the printed words that decided it (identity.classify)."""
    ordered = [layouts[n] for n in sorted(layouts)]
    kind = classify(ordered)
    scanned = scanned_pages(ordered)
    evidence = _line_evidence(layouts, sha, kind.page, kind.rows) if kind.rows else []
    if evidence is None:  # the deciding words cannot be shown: nothing decided
        kind = Kind(DocumentKind.UNKNOWN, KindRule.NO_RULE)
        evidence = []
    return DocumentClassification(
        kind=kind.kind,
        rule=kind.rule,
        evidence=evidence,
        scanned=kind.rule is KindRule.NO_TEXT_LAYER,
        scanned_pages=scanned,
    )


def categorise(
    facts: list[Fact], layouts: dict[int, PageLayout], kind: DocumentKind | None = None
) -> tuple[list[Fact], dict[str, int | None]]:
    """Each fact's printed label mapped to a dictionary category (synonym only - see
    app.categories.mapping; in an SBC, a known form row by the form's own table -
    app.categories.sbc), and for every category no fact maps to, the first page where
    one of its wordings is printed (or None)."""
    mapping = map_labels(f.benefit_label for f in facts)
    out: list[Fact] = []
    for f in facts:
        row = sbc_row(f.benefit_label, f.group_heading) if kind is DocumentKind.SBC else None
        if row is not None:
            out.append(f.model_copy(update={"category_key": row.key}) if row.key else f)
        elif (m := mapping[f.benefit_label]).method is Method.SYNONYM:
            out.append(f.model_copy(update={"category_key": m.key}))
        else:
            out.append(f)
    found = {f.category_key for f in out if f.category_key}
    pages = {n: f" {comparison_form(page_text(lay))} " for n, lay in sorted(layouts.items())}
    search: dict[str, int | None] = {}
    for c in CATEGORIES:
        if c.key in found:
            continue
        forms = [f" {comparison_form(w)} " for w in c.synonyms]
        search[c.key] = next((n for n, t in pages.items() if any(f in t for f in forms)), None)
    return out, search


def _printed(item: VerifiedFact | ClauseFact, layouts: dict[int, PageLayout]) -> str:
    """The fact's own printed words: the whole clause as verified, or the words
    inside the value's cell (never a neighbouring column's words)."""
    if isinstance(item, ClauseFact):
        return item.evidence.text
    return box_text(layouts[item.fact.page], item.fact.value_box)


@router.post(
    "/v1/extract",
    response_model=Extraction,
    tags=["extraction"],
    dependencies=[Depends(require_service_token)],
)
async def extract(
    request: Request,
    plan_id: Annotated[str, Query(description="The caller's plan id for these facts.")],
    cloud_consent: Annotated[
        str | None,
        Header(
            alias="X-Engine-Cloud-Consent",
            description="Comma-separated providers the user consented to for this document: "
            "'anthropic' (Claude reads unsettled pages, judges reader facts, writes plain "
            "words) and optionally 'gemini_paid' (a paid Gemini account judges every fact; "
            "GPT is then not used) or 'openai' (GPT judges Claude's facts). Used only when "
            "the deployment's cloud policy also allows it.",
        ),
    ] = None,
) -> Extraction:
    if not _PLAN_ID.match(plan_id):
        raise HTTPException(422, detail={"code": "BAD_PLAN_ID"})
    if request.headers.get("content-type", "").split(";")[0].strip() != "application/pdf":
        raise HTTPException(415, detail={"code": "PDF_REQUIRED"})
    pdf = await request.body()
    if len(pdf) > MAX_PDF_BYTES:
        raise HTTPException(413, detail={"code": "PDF_TOO_LARGE"})
    if not pdf.startswith(b"%PDF-"):
        raise HTTPException(415, detail={"code": "PDF_REQUIRED"})
    names = None
    if cloud_consent is not None:
        names = frozenset(p.strip().lower() for p in cloud_consent.split(","))
        if not names or not names <= CONSENT_PROVIDERS or "anthropic" not in names:
            raise HTTPException(422, detail={"code": "BAD_CLOUD_CONSENT"})
    access = model_access(sha256(pdf), names)
    try:
        return await run_in_threadpool(
            extract_pdf,
            pdf,
            plan_id,
            access.authorization,
            text_model=access.text_model,
            gpt_model=access.gpt_model,
            judge=access.judge,
            instructions=access.instructions,
            instructions_required=access.authorization is not None,
            tokens=access.tokens,
            spend=access.spend,
            models_refused=access.refusal,
        )
    except HTTPException:
        raise
    except Exception as exc:  # a document the readers cannot open; never echo its content
        raise HTTPException(422, detail={"code": "UNREADABLE_PDF"}) from exc
