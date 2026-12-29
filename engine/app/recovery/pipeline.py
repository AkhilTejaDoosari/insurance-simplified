"""Progressive recovery for one PDF: each stage runs only where gaps remain.

The original PDF is the source of truth throughout: its geometry is read once
(``read_layouts``) and every candidate from every stage is checked against it by
``app.reconcile``. A stage that fails, times out, is refused by the privacy policy or
returns off-schema output adds nothing and is recorded in the ledger; the run carries
on with what is already verified (fail-closed).
"""

import base64
import hashlib
import json
import os
import re
import threading
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, replace
from typing import Any

from app.core.config import light_mode
from app.parsing.base import sha256
from app.parsing.ocr import OcrPage
from app.providers.http import OVERLOADED, ProviderError
from app.reconcile.engine import Fact, Reconciled, reconcile
from app.reconcile.layout import PageLayout, norm, ocr_layout, read_layouts
from app.reconcile.verify import Candidate, Status
from app.recovery import experiment, proposals
from app.recovery import instructions as instructions_check
from app.recovery.budget import (
    PROVIDER_REFUSED,
    BudgetExceededError,
    Ledger,
    LedgerEntry,
    RunLimits,
    SpendLedger,
    estimate_image_tokens,
    estimate_text_tokens,
    estimate_visual_tokens,
    is_free,
    page_price_from_env,
    price_from_env,
    retry_charge_usd,
    spend_cap,
    token_cost,
    worst_case_usd,
)
from app.recovery.cache import Cache
from app.recovery.clauses import (
    ClauseCandidate,
    ClauseFact,
    ClauseVerdict,
    candidates_from_layout,
    candidates_from_sub_lines,
    candidates_from_tables,
    clause_facts,
)
from app.recovery.context import (
    layout_text,
    page_png,
    page_subset_pdf,
    tables_hint,
    with_context,
)
from app.recovery.coverage import (
    CoverageItem,
    CoverageReport,
    ItemState,
    coverage,
    proposal_items,
)
from app.recovery.engines import (
    DocumentReader,
    ImageTextModel,
    PageReader,
    TextModel,
    VisualModel,
)
from app.recovery.exclusions import exclusion_facts
from app.recovery.gaps import GapKind, PageGaps, find_gaps
from app.recovery.governing import (
    Unit,
    exclusion_items,
    outside_reference,
    resolve,
    starred_pages,
    units,
)
from app.recovery.grid_cells import grid_candidates
from app.recovery.identity import classify, scanned_pages
from app.recovery.labelled import TIER_WORDS
from app.recovery.ocr import OcrRead, PageOcr, hold_doubtful, hold_hidden, ocr_pages
from app.recovery.page_context import (
    Binding,
    covering_limits_heading,
    governing_lines,
    heading_person_level,
    headings_above,
    level_headings,
    limits_heading,
    limits_headings,
    names_a_level,
    plan_binding,
    plan_levels,
    prints_person_level,
)
from app.recovery.plain import (
    PLAIN_CHECK_PROMPT_VERSION,
    PLAIN_CHECK_SCHEMA,
    PLAIN_CHECK_SYSTEM,
    PLAIN_PROMPT_VERSION,
    PLAIN_SCHEMA,
    PLAIN_SYSTEM,
    PlainCheckItem,
    PlainItem,
    parse_plain,
    parse_plain_check,
    plain_check_request,
    plain_request,
)
from app.recovery.policy import CloudAuthorization, CloudPolicy
from app.recovery.present import page_text
from app.recovery.restrictions import OpenCondition, VerifiedFact, link, yellow_kind
from app.recovery.sbc_lists import form_list_facts
from app.recovery.semantic import (
    JUDGE_NOT_COVERED_PROMPT_VERSION,
    JUDGE_NOT_COVERED_SYSTEM,
    JUDGE_PROMPT_VERSION,
    JUDGE_SCHEMA,
    JUDGE_SYSTEM,
    SBC_TITLE,
    UNKNOWN_FAMILY,
    CodeCheck,
    JudgeItem,
    JudgeVerdict,
    amount_role,
    carry_governing,
    confirmed,
    interpret,
    is_column_header,
    judge_request,
    judged_as_not_covered,
    parse_judge,
    person_scoped,
    printed_basis,
    prints_amount,
    prints_basis,
    prints_owner_incident,
    proposer_families,
)
from app.recovery.visual import ReviewItem, review_items
from app.schemas.document import Document
from app.schemas.extraction import DocumentKind
from app.schemas.facts import Basis, PersonLevel, ValueKind

ROUTABLE = {GapKind.UNSETTLED_ROW, GapKind.CONFLICT, GapKind.TABLE_NOT_FOUND}


@dataclass
class Engines:
    primary: DocumentReader
    docling: PageReader | None = None
    pdfplumber: PageReader | None = None
    # Google Document AI Layout Parser (owner 2026-12-09): one more reader on the same
    # pages, after the hidden-instruction check (it is a model) and only as the cloud
    # policy, spend cap and per-page price allow; never proof
    documentai: PageReader | None = None
    text_model: TextModel | None = None
    text_provider: str = "nvidia"  # cloud-policy and price name of text_model
    # "open the tap" (owner 2026-12-09): reads the pages that have a table, with their
    # images, when limits.read_all_pages; same provider as text_model (its own price)
    table_text_model: TextModel | None = None
    # evaluation (D-045): reads the text batches text_model did not answer (no saved
    # reply, a refusal) - e.g. the free Gemini reader behind Claude's saved replies
    fallback_text_model: TextModel | None = None
    fallback_text_provider: str = "google"
    # evaluation: the reader of last resort - reads only the batches neither text_model
    # nor the fallback answered (owner 2026-12-01: paid Claude only for pages no saved
    # reply covers, after Claude's and Gemini's saved replies)
    last_text_model: TextModel | None = None
    last_text_provider: str = "anthropic"
    visual_model: VisualModel | None = None
    # semantic judge (key 2): a text model of a family other than any proposer's
    judge: TextModel | None = None
    judge_provider: str = "anthropic"  # cloud-policy and price name
    judge_family: str = "anthropic-claude"
    # judges the facts the main judge's own family proposed (e.g. Nemotron for facts
    # Claude read on a page); never used for any other fact
    alt_judge: TextModel | None = None
    alt_judge_provider: str = "nvidia"
    alt_judge_family: str = "nvidia-nemotron"
    # takes over the batches a judge could not answer (daily cap, refusal, timeout) for
    # the rest of the document; same different-family rule (e.g. Nemotron behind Groq)
    backup_judge: TextModel | None = None
    backup_judge_provider: str = "nvidia"
    backup_judge_family: str = "nvidia-nemotron"
    # local OCR of scanned pages (app.recovery.ocr); None: scanned pages stay unread
    ocr: PageOcr | None = None
    # D-090 item 1b: the hidden-instruction checker (a model of another family than the
    # reader: the paid Gemini) and whether a document may reach any model without it
    # (the product: never; evaluation on public documents: the caller decides)
    instructions: TextModel | None = None
    instructions_provider: str = "gemini_paid"
    instructions_required: bool = False


@dataclass(frozen=True)
class Unresolved:
    page: int
    label: str  # "" for page-level states
    state: str  # an ItemState: not_extracted | rejected | conflicting | unresolved
    reasons: tuple[str, ...]


@dataclass
class RecoveryResult:
    document_sha256: str
    facts: list[VerifiedFact]
    conflicts: list[tuple[Fact, Fact]]
    unresolved: list[Unresolved]
    ledger: Ledger
    verified_by_stage: dict[str, int] = field(default_factory=dict)
    reconciled: Reconciled | None = None
    coverage: CoverageReport | None = None  # P0-02: parser-independent completeness
    clauses: list[ClauseFact] = field(default_factory=list)  # P0-01: verified prose
    clause_verdicts: list[ClauseVerdict] = field(default_factory=list)
    review: list[ReviewItem] = field(default_factory=list)  # P0-03: scanned pages
    # model proposals no check confirmed: open items on their pages, never values
    unconfirmed: list[CoverageItem] = field(default_factory=list)
    # the same on a row whose printed value is shown verified (owner 2026-12-02, #43):
    # logged as open items in state "superseded", never displayed as "Couldn't confirm"
    superseded: list[CoverageItem] = field(default_factory=list)
    # the page geometry every check used (OCR words on scanned pages): the caller builds
    # evidence spans from these, never from a second read
    layouts: list[PageLayout] = field(default_factory=list)
    # D-090 item 1b: the hidden-instruction check (None: no model was to be used)
    instructions: instructions_check.Verdict | None = None


Box4 = tuple[float, float, float, float]


class _PageContext:
    """What the page prints around a value (app.recovery.page_context), per fact."""

    def __init__(self, layouts: Sequence[PageLayout]) -> None:
        self.by_page = {lay.number: lay for lay in layouts}
        self.governing = [t for t in governing_lines(layouts) if prints_basis(t)]
        self.levels = [c.name for _, c in plan_levels(layouts)] + level_headings(layouts)
        self.limits = [h for h in limits_headings(layouts) if prints_basis(h.text)]

    def __call__(
        self, page: int, box: Box4, label: str = "", value: str = ""
    ) -> tuple[list[str], Binding, tuple[Basis, str] | None]:
        """(heading and governing lines that may define a basis, the value's plan-level
        and person columns, a basis a heading gives the amount). A value with no level
        column under a heading that names a plan level is level-specific without a proven
        column: not proven (WP6). The heading scope rules: _scoped."""
        layout = self.by_page.get(page)
        if layout is None:
            return list(self.governing), Binding(), None
        headings = headings_above(layout, box)
        binding = plan_binding(layout, box)
        has_level = any(c.kind == "level" for cell in binding.cells for c in cell)
        if (
            binding.proven
            and not has_level
            and any(names_a_level(h, self.levels) for h in headings)
        ):
            binding = Binding(proven=False, reason="level_heading_not_carried")
        context, given = self._scoped(headings, page, box[1], label, value)
        return context, binding, given

    def _scoped(
        self, headings: list[str], page: int, top: float, label: str, value: str
    ) -> tuple[list[str], tuple[Basis, str] | None]:
        """Which printed headings and governing lines may define the amount's basis, and
        the basis a heading gives it (owner 2026-11-29, D-048 rule 2 scope):

        * a heading line above the amount whose only basis is a period word ("(Per Person,
          Annually)") gives that period to a deductible or out-of-pocket amount (its row
          label names one) and never applies to a copay, coinsurance or limit; any other
          amount under it stays unclear;
        * a "Limits per <period>" heading the amount is printed under (the last one
          before it in reading order) gives that period to a limit (its label or value
          names a limit or maximum); an amount printed as the heading's exception ("...
          Unless Stated as Maximum Limit": the value prints "Maximum Limit") is not
          covered by it ("not stated" when nothing else prints a basis); any other amount
          under it stays unclear. Other sections' limits headings do not cover it;
        * every other line that prints a basis still makes the amount unclear."""
        role = amount_role(label, value)
        given: tuple[Basis, str] | None = None
        kept: list[str] = []
        for h in headings:
            if printed_basis(h) is Basis.PER_YEAR:
                if role == "deductible":
                    given = (Basis.PER_YEAR, "heading:period")
                    continue
                if role in ("share", "limit"):
                    continue  # the heading's period word is not this amount's
            kept.append(h)
        governing = list(self.governing)
        cover = covering_limits_heading(self.limits, page, top)
        if cover is not None:
            governing = [g for g in governing if limits_heading(g) is None]
            words = " ".join(value.split()).casefold()
            if cover.exception and cover.exception.casefold() in words:
                pass  # "stated as Maximum Limit": the heading excepts it
            elif role == "limit" and given is None and (b := printed_basis(cover.basis_words)):
                if b is not Basis.UNCLEAR:
                    given = (b, "heading:limits")
                else:
                    governing.append(cover.text)
            else:
                governing.append(cover.text)
        return [*kept, *governing], given

    def person_headings(self, page: int, box: Box4) -> list[str]:
        """The heading lines above the value that print a person level ("(Per Person,
        Annually)")."""
        layout = self.by_page.get(page)
        if layout is None:
            return []
        return [h for h in headings_above(layout, box) if prints_person_level(h)]

    def row_checks(  # noqa: PLR0917 - one value's printed surroundings
        self,
        code: CodeCheck,
        page: int,
        box: Box4,
        label: str,
        own: Sequence[str],
        fact: VerifiedFact | ClauseFact,
    ) -> tuple[CodeCheck, tuple[str, ...]]:
        """What the layout must prove about the value's row, else the code reading fails:
        its plan-level or person column (_carried), its person under a person-level
        heading (_person_carried), and a label without an amount of its own (owner
        2026-11-29). Also returns the heading lines the reading took a person level from
        (shown to the judge with the fact's printed text)."""
        code = _carried(code, fact.binding)
        headings = self.person_headings(page, box)
        value = fact.evidence.text if isinstance(fact, ClauseFact) else fact.fact.value
        code, taken = _person_carried(code, headings, label, own, fact.binding, value)
        return _new_discovery_held(
            _label_without_amount(code, label), fact.proposed_by_all, f"{label} {value}"
        ), taken

    def bind(  # noqa: PLR0917 - one value's place and words
        self,
        fact: VerifiedFact | ClauseFact,
        page: int,
        box: Box4,
        header: str,
        label: str = "",
        value: str = "",
    ) -> tuple[list[str], str, tuple[Basis, str] | None]:
        """Sets the fact's plan-level and person columns; returns (the lines that may define
        its basis, the column words it is read and judged with, a heading's basis)."""
        context, fact.binding, given = self(page, box, label, value)
        if fact.binding.cells and "column_unproven" in fact.open_conditions:
            # the layout proves the value's plan-level or person column: that is the
            # column the clause reader could not name (never a network-tier column)
            fact.open_conditions.remove("column_unproven")
        return context, _bound_header(header, fact.binding), given


def _carried(code: CodeCheck, binding: Binding) -> CodeCheck:
    """A value under plan-level or person columns that the layout does not bind to one
    (or a proven span of them) fails the code reading - never verified, never not
    covered (WP6, owner 2026-11-29)."""
    if binding.proven:
        return code
    return CodeCheck(code.interpretations, [*code.problems, f"column_not_proven:{binding.reason}"])


_AMOUNT_KINDS = (ValueKind.AMOUNT, ValueKind.PERCENT)

_SKIPPED: Any = object()
# a text batch's pages, request, request with images, and the images (png, width, height)
type _TextJob = tuple[list[int], str, str, list[tuple[bytes, int, int]]]


def _in_turn[J, R](
    jobs: Sequence[J], work: Callable[[J], R], stop: Callable[[int], bool], concurrency: int
) -> tuple[list[R], list[J]]:
    """(the results of the jobs that ran, in job order; the jobs skipped). Up to
    ``concurrency`` jobs run at once (owner 2026-12-08: latency). ``stop(in_flight)`` is
    asked before each job starts, one job at a time; once it says stop, that job and every
    later one are skipped (jobs start in order). With 1 it is exactly a loop. Only the
    model calls run in the workers: pages are rendered and requests built before."""
    if concurrency <= 1 or len(jobs) <= 1:
        done: list[R] = []
        for i, job in enumerate(jobs):
            if stop(0):
                return done, list(jobs[i:])
            done.append(work(job))
        return done, []
    lock = threading.Lock()
    state = {"flight": 0, "stopped": 0}

    def run(job: J) -> Any:
        with lock:
            if state["stopped"] or stop(state["flight"]):
                state["stopped"] = 1
                return _SKIPPED
            state["flight"] += 1
        try:
            return work(job)
        except BaseException:  # e.g. the visitor cancelled: no later job may start
            with lock:
                state["stopped"] = 1
            raise
        finally:
            with lock:
                state["flight"] -= 1

    with ThreadPoolExecutor(max_workers=concurrency, thread_name_prefix="model-call") as pool:
        results = list(pool.map(run, jobs))
    return (
        [r for r in results if r is not _SKIPPED],
        [j for j, r in zip(jobs, results, strict=True) if r is _SKIPPED],
    )


def _person_carried(  # noqa: PLR0917 - one value's row and its headings
    code: CodeCheck,
    headings: list[str],
    label: str,
    own: Sequence[str],
    binding: Binding,
    value: str = "",
) -> tuple[CodeCheck, tuple[str, ...]]:
    """A deductible or out-of-pocket amount under a heading that prints a person level
    ("(Per Person, Annually)"): its person is the row's own when the row proves one - a
    proven person column (D-049), its label, its column header (``own``) or each amount's
    own person level. Otherwise the heading's person level applies to it, the same way the
    heading's period word does (owner 2026-11-29, PROGRESS §4 #35; D-058 rule 2): only to
    an amount the row label names a deductible or out-of-pocket maximum (never a copay,
    coinsurance or limit, ``amount_role``), only when the heading lines above it print one
    person level (individual or family, never both), and only when none of its amounts
    prints one of its own. Anything else fails the code reading (fail closed: a value shown
    without the person it is counted for is a wrong value). Returns the heading lines the
    person level was taken from (empty when none)."""
    if not headings or not person_scoped(label):
        return code, ()
    if any(c.kind == "person" for cell in binding.cells for c in cell):
        return code, ()
    if any(prints_person_level(t) for t in own):
        return code, ()
    amounts = [i for i in code.interpretations if i.kind in _AMOUNT_KINDS]
    if amounts and all(i.person_level is not PersonLevel.UNSPECIFIED for i in amounts):
        return code, ()
    given = heading_person_level(headings)
    if (
        given is not None
        and amounts
        and all(i.person_level is PersonLevel.UNSPECIFIED for i in amounts)
        and amount_role(label, value) == "deductible"
    ):
        level = PersonLevel(given)
        readings = [
            replace(i, person_level=level) if i.kind in _AMOUNT_KINDS else i
            for i in code.interpretations
        ]
        return CodeCheck(readings, list(code.problems)), tuple(headings)
    return CodeCheck(code.interpretations, [*code.problems, "person_heading_not_carried"]), ()


def _label_without_amount(code: CodeCheck, label: str) -> CodeCheck:
    """A row label that prints an amount of its own ("... Fee 100%") holds another printed
    value: the label joins a neighbouring value line, and which amount the shown value is
    and what the other one means is not proven - the code reading fails (owner 2026-11-29,
    fail closed; like an amount printed as a condition, D-048 rule 3)."""
    if not prints_amount(label):
        return code
    return CodeCheck(code.interpretations, [*code.problems, "label_prints_amount"])


def _new_discovery_held(code: CodeCheck, proposed_by: set[str], printed: str) -> CodeCheck:
    """A fact only the text-layer discovery proposed ("layout" sub-lines, P4) whose amount
    reads per incident fails the code reading, unless its printed words (``printed``:
    label and value) say "per illness/injury" or "per injury or illness" (both words),
    "per incident" or "per covered incident" - the wordings the owner ruled per incident
    (2026-11-29 and 2026-12-02, PROGRESS §4 #17, #34 and #65). "per Injury" alone, "per
    Accident", "per Damage" and "per occurrence" never read per incident
    (semantic._UNREPRESENTED)."""
    if proposed_by != {"layout"}:
        return code
    if not any(r.basis is Basis.PER_INCIDENT for r in code.interpretations):
        return code
    if prints_owner_incident(printed):
        return code
    return CodeCheck(code.interpretations, [*code.problems, "per_incident_owner_question"])


# a column whose heading says what its values are: "Coinsurance" (owner 2026-11-29)
_COINSURANCE_COLUMN = re.compile(r"^\W*co-?insurance\W*$", re.I)
_BARE_PERCENT = re.compile(r"^\s*\d{1,3}(?:\.\d+)?\s?%\s*$")


def column_label(value: str, header: str) -> str:
    """The column heading a bare percentage is shown with: under a column headed
    "Coinsurance" a cell that prints only a percentage ("100%") is that coinsurance,
    value exactly as printed (owner 2026-11-29, D-048 rule 4). The heading never says who
    pays, so nothing else is read from it. "" otherwise (the share stays unproven)."""
    if _BARE_PERCENT.match(value) and _COINSURANCE_COLUMN.match(header):
        return " ".join(header.split()).strip(" :")
    return ""


def _shown_label(vf: VerifiedFact, label: str, header: str) -> str:
    """Sets the fact's column label (column_label) and returns the label it is shown,
    read and judged with ("Coinsurance — Surgery")."""
    vf.column_label = column_label(vf.fact.value, header)
    return f"{vf.column_label} — {label}" if vf.column_label else label


def _repeats_header(value: str, header: str, binding: Binding) -> bool:
    """The value only repeats a column header - a heading, nothing to read. Under proven
    plan-level or person columns the headers are the layout's (their names, and the
    reader's header only when it names a network tier): a reader's other "header" there is
    unproven (_bound_header drops it) - a first data row read as the header row, whose
    cells are values (P4, e4a351 p8)."""
    if not binding.cells:
        return is_column_header(value, header)
    names = [c.name for cell in binding.cells for c in cell]
    if TIER_WORDS.search(header):
        names.append(header)
    return any(is_column_header(value, n) for n in names)


def _bound_header(header: str, binding: Binding) -> str:
    """The column words a bound value is read and judged with: its proven plan-level and
    person headers, then its network-tier header when it has one. Any other header the
    table reader gave it under plan columns is unproven and dropped ("365 Days Maximum
    Limit" read as a column header)."""
    if not binding.under_columns:
        return header
    names = list(dict.fromkeys(c.name for cell in binding.cells for c in cell))
    tier = [header] if header and TIER_WORDS.search(header) else []
    return " / ".join([", ".join(names), *tier] if names else tier)


class RecoveryPipeline:
    def __init__(
        self,
        engines: Engines,
        *,
        limits: RunLimits | None = None,
        cache: Cache | None = None,
        policy: CloudPolicy | None = None,
        spend: SpendLedger | None = None,
        progress: Callable[[str], None] | None = None,
        tokens: SpendLedger | None = None,
        token_providers: frozenset[str] = frozenset({"anthropic"}),
    ) -> None:
        self.engines = engines
        # Cumulative token allowance (evaluation only), counted in tokens, for providers
        # whose gateway meters tokens (KodeKey); same reserve-then-settle rule as spend.
        self.tokens = tokens
        self.token_providers = token_providers
        self.progress = progress  # optional per-call progress lines (evaluation only)
        self.spend = spend  # spend ledger (P0-05): per UTC day for ENGINE_SPEND_CAP_USD (#46)
        self.limits = limits or RunLimits()
        self.cache = cache or Cache(None)
        self.policy = policy or CloudPolicy()

    # ---------------------------------------------------------------- readers

    def _read_all(
        self, pdf: bytes, sha: str, ledger: Ledger, twin: bool = False
    ) -> Document | None:
        """``twin``: ``pdf`` is the OCR text twin (app.parsing.ocr.rendition)."""
        reader = self.engines.primary
        key = Cache.key(
            sha, "primary", reader.name, reader.version, **({"twin": 1} if twin else {})
        )
        if (hit := self.cache.get(key)) is not None:
            ledger.add(LedgerEntry("primary", reader.name, reader.version, (), 0.0, "cached"))
            return Document.model_validate(hit)
        t = ledger.elapsed()
        try:
            doc = reader.read(pdf)
        except Exception as exc:
            ledger.add(
                LedgerEntry(
                    "primary",
                    reader.name,
                    reader.version,
                    (),
                    ledger.elapsed() - t,
                    "failed",
                    type(exc).__name__,
                )
            )
            return None
        self.cache.put(key, doc.model_dump(mode="json"))
        ledger.add(
            LedgerEntry("primary", reader.name, reader.version, (), ledger.elapsed() - t, "ok")
        )
        return doc

    def _read_pages(
        self,
        stage: str,
        reader: PageReader,
        pdf: bytes,
        *,
        sha: str,
        pages: list[int],
        ledger: Ledger,
        twin: bool = False,
        cloud: bool = False,
    ) -> Document | None:
        """``cloud``: the reader sends the pages off the engine (a page-subset PDF) and is
        billed per page: the ledger records its cost and the bytes disclosed."""
        key = Cache.key(
            sha, stage, reader.name, reader.version, pages=pages, **({"twin": 1} if twin else {})
        )
        if (hit := self.cache.get(key)) is not None:
            ledger.add(LedgerEntry(stage, reader.name, reader.version, tuple(pages), 0.0, "cached"))
            return Document.model_validate(hit)
        price = page_price_from_env(reader.name) if cloud else 0.0
        one = None if price is None else price * len(pages)
        disclosed = len(page_subset_pdf(pdf, pages)) if cloud else 0
        t = ledger.elapsed()
        try:
            doc = reader.read_pages(pdf, sha, pages)
        except Exception as exc:
            charged = one
            if cloud:
                _mark_unavailable(ledger, reader.name, exc)
                if one is not None and isinstance(exc, ProviderError):
                    charged = retry_charge_usd(exc.failed_attempts, one)
            ledger.add(
                LedgerEntry(
                    stage,
                    reader.name,
                    reader.version,
                    tuple(pages),
                    ledger.elapsed() - t,
                    "failed",
                    getattr(exc, "reason", type(exc).__name__) if cloud else type(exc).__name__,
                    cost_usd=charged,
                    bytes_disclosed=disclosed,
                )
            )
            return None
        self.cache.put(key, doc.model_dump(mode="json"))
        ledger.add(
            LedgerEntry(
                stage,
                reader.name,
                reader.version,
                tuple(pages),
                ledger.elapsed() - t,
                "ok",
                cost_usd=one,
                bytes_disclosed=disclosed,
            )
        )
        return doc

    def _read_scanned(
        self, pdf: bytes, sha: str, layouts: list[PageLayout], ledger: Ledger
    ) -> tuple[list[PageLayout], bytes | None]:
        """Scanned pages (identity.scanned_pages) read by local OCR, and the readers' text
        twin of the document (OCR pages as text, other pages blank); every other page is
        returned as read from its text layer. OCR that fails or is not configured leaves
        the scanned pages as they were (no text layer: unresolved, never guessed)."""
        reader = self.engines.ocr
        pages = scanned_pages(layouts)
        if reader is None or not pages:
            return layouts, None
        key = Cache.key(sha, "ocr", reader.name, reader.version, pages=pages)
        read: OcrRead | None = None
        hit = self.cache.get(key)
        if isinstance(hit, dict) and {"pages", "rendition"} <= hit.keys():
            ledger.add(LedgerEntry("ocr", reader.name, reader.version, tuple(pages), 0.0, "cached"))
            read = OcrRead(
                [OcrPage.from_json(p) for p in hit["pages"]], base64.b64decode(hit["rendition"])
            )
        else:
            t = ledger.elapsed()
            read = reader.read(pdf, pages)
            status = "failed" if read is None else "ok"
            ledger.add(
                LedgerEntry(
                    "ocr", reader.name, reader.version, tuple(pages), ledger.elapsed() - t, status
                )
            )
            if read is not None:
                self.cache.put(
                    key,
                    {
                        "pages": [p.to_json() for p in read.pages],
                        "rendition": base64.b64encode(read.rendition).decode(),
                    },
                )
        if read is None:
            return layouts, None
        by_page = {p.number: p for p in read.pages if p.number in pages}
        engine = f"{reader.name} {reader.version}"
        out = [
            ocr_layout(lay, by_page[lay.number], engine) if lay.number in by_page else lay
            for lay in layouts
        ]
        return out, read.rendition

    def _primary(
        self, pdf: bytes, twin: bytes | None, sha: str, ledger: Ledger, layouts: list[PageLayout]
    ) -> Document | None:
        """The primary reader on the PDF; on OCR pages, its reading of the text twin."""
        doc = self._read_all(pdf, sha, ledger)
        if twin is None:
            return doc
        return _on_ocr_pages(doc, self._read_all(twin, sha, ledger, twin=True), layouts)

    def _stage_read(  # noqa: PLR0917 - one stage's reader, sources and pages
        self,
        stage: str,
        reader: PageReader,
        pdf: bytes,
        twin: bytes | None,
        sha: str,
        pages: list[int],
        ledger: Ledger,
        layouts: list[PageLayout],
        cloud: bool = False,
    ) -> Document | None:
        """A page reader on the PDF's text-layer pages and on the text twin's OCR pages."""
        ocr = set(ocr_pages(layouts))
        native = [p for p in pages if p not in ocr]
        scanned = [p for p in pages if p in ocr]
        doc = (
            self._read_pages(stage, reader, pdf, sha=sha, pages=native, ledger=ledger, cloud=cloud)
            if native
            else None
        )
        if twin is None or not scanned:
            return doc
        from_twin = self._read_pages(
            stage, reader, twin, sha=sha, pages=scanned, ledger=ledger, twin=True, cloud=cloud
        )
        return _on_ocr_pages(doc, from_twin, layouts)

    def _scanned_review(  # noqa: PLR0917 - one document's scanned pages
        self,
        pdf: bytes,
        sha: str,
        n_pages: int,
        gaps: dict[int, PageGaps],
        authorization: CloudAuthorization | None,
        ledger: Ledger,
    ) -> list[ReviewItem]:
        """P0-03: image-only pages are read by the visual model, but nothing on them can
        be checked against printed text - review-required, never verified."""
        scanned = [p for p, g in gaps.items() if GapKind.NO_TEXT_LAYER in g.kinds]
        if not (self.engines.visual_model and scanned):
            return []
        if not self._allowed("anthropic", "visual", sha, authorization, ledger):
            return []
        shown: dict[int, tuple[bytes, tuple[int, ...]]] = {}
        proposed = self._visual_stage(
            pdf, sha, n_pages, gaps=gaps, targets=scanned, ledger=ledger, shown=shown
        )
        return review_items(
            proposed,
            model=self.engines.visual_model.model,
            prompt_version=proposals.PROMPT_VERSION,
            shown=shown,
        )

    def _readable(self, gaps: dict[int, PageGaps], layouts: list[PageLayout]) -> list[int]:
        """The readers' pages: every page with a text layer when the tap is open (owner
        2026-12-09, ``read_all_pages``), else the pages with a routable gap."""
        if self.limits.read_all_pages:
            return [lay.number for lay in layouts if gaps.get(lay.number, PageGaps(0)).verifiable]
        return [p for p, g in gaps.items() if g.verifiable and g.kinds & ROUTABLE]

    def _targets(
        self,
        routable: list[int],
        rec: Reconciled,
        layouts: list[PageLayout],
        gaps: dict[int, PageGaps],
    ) -> list[int]:
        """The text reader's pages: every page with a text layer when ``read_all_pages``
        (owner 2026-12-09, open the tap), else the gap pages (plus pages with amounts
        nobody proposed when ``route_missed_amounts``)."""
        if self.limits.read_all_pages:
            return self._readable(gaps, layouts)
        if self.limits.route_missed_amounts:
            return self._text_targets(routable, rec, layouts)
        return routable

    def _reader_stage(  # noqa: PLR0917 - one reader stage's reader, sources and pages
        self,
        stage: str,
        reader: PageReader | None,
        pdf: bytes,
        twin: bytes | None,
        sha: str,
        pages: list[int],
        ledger: Ledger,
        layouts: list[PageLayout],
        authorization: CloudAuthorization | None,
    ) -> Document | None:
        """One reader stage on the routed pages. Document AI sends pages off the engine:
        it is admitted like a model call first (``_cloud_stage_read``)."""
        if reader is None or not pages or self._light_skip(stage, reader, pages, ledger):
            return None
        if self._exhausted(ledger):
            ledger.add(
                LedgerEntry(
                    stage, reader.name, reader.version, tuple(pages), 0.0, "skipped", "time_budget"
                )
            )
            return None
        if stage == "documentai":
            return self._cloud_stage_read(
                stage, reader, pdf, twin, sha, pages, ledger, layouts, authorization
            )
        return self._stage_read(stage, reader, pdf, twin, sha, pages, ledger, layouts)

    def _cloud_stage_read(  # noqa: PLR0917 - one cloud reader's admission and read
        self,
        stage: str,
        reader: PageReader,
        pdf: bytes,
        twin: bytes | None,
        sha: str,
        pages: list[int],
        ledger: Ledger,
        layouts: list[PageLayout],
        authorization: CloudAuthorization | None,
    ) -> Document | None:
        """A reader that sends pages off the engine, billed per page (Document AI): the
        same cloud policy, spend cap, document cap and reservation as a model call; the
        reservation (price x pages x attempts) is settled with what the reads recorded."""
        provider = reader.name
        if not self._allowed(provider, stage, sha, authorization, ledger, per_page=True):
            return None
        price = page_price_from_env(provider)
        worst = None if price is None else price * len(pages) * _attempts(reader)
        refusal, rid, _ = self._admit(provider, worst, 0, ledger, f"{sha[:12]}:{stage}")
        if refusal:
            ledger.add(
                LedgerEntry(stage, provider, reader.version, tuple(pages), 0.0, "skipped", refusal)
            )
            return None
        before = len(ledger.entries)
        try:
            return self._stage_read(
                stage, reader, pdf, twin, sha, pages, ledger, layouts, cloud=True
            )
        finally:
            if worst is not None:  # its cost is an entry now
                ledger.release(worst)
            if rid is not None and self.spend is not None:
                costs = [e.cost_usd for e in ledger.entries[before:]]
                charged = worst if any(c is None for c in costs) else sum(c or 0.0 for c in costs)
                self.spend.settle(rid, charged or 0.0)

    @staticmethod
    def _text_targets(routable: list[int], rec: Reconciled, layouts: list[PageLayout]) -> list[int]:
        """Gap pages, plus pages where printed amounts were proposed by nobody (P0-02
        coverage: information every reader missed). Scanned pages are not text targets."""
        missed = coverage(layouts, rec.facts, rec.verdicts, rec.conflicts)
        extra = {i.page for i in missed.items if i.state is ItemState.NOT_EXTRACTED}
        return sorted(set(routable) | extra)

    # ---------------------------------------------------------------- prose

    @staticmethod
    def _clauses(
        docs: dict[str, Document],
        layouts: list[PageLayout],
        rec: Reconciled,
        extra: list[ClauseCandidate],
    ) -> tuple[list[ClauseFact], list[ClauseVerdict]]:
        """P0-01: reader cells and text-layer Q&A cells proposed as clauses, verified by
        the prose rules. A clause that repeats a verified table fact is not added twice."""
        cands: list[ClauseCandidate] = []
        for name, doc in docs.items():
            cands += candidates_from_tables(name, [t for p in doc.pages for t in p.tables])
        for layout in layouts:
            cands += candidates_from_layout(layout)
            cands += candidates_from_sub_lines(layout)
        facts, verdicts = clause_facts([*cands, *extra], layouts)
        table = {(f.page, norm(f.label), norm(f.value)) for f in rec.facts}
        facts = [
            c
            for c in facts
            if (c.page, norm(c.evidence.anchor), norm(c.evidence.text)) not in table
        ]
        return [*facts, *exclusion_facts(layouts), *form_list_facts(layouts)], verdicts

    # ---------------------------------------------------------------- key 2

    def _semantic(  # noqa: PLR0915 - the code reading of both fact kinds, kept together
        self,
        sha: str,
        facts: list[VerifiedFact],
        clauses: list[ClauseFact],
        authorization: CloudAuthorization | None,
        ledger: Ledger,
        *,
        sbc: bool = False,
        layouts: Sequence[PageLayout] = (),
    ) -> None:
        """Code reading for every verified fact; the judge only for those that pass it.
        ``sbc``: the document is an SBC (its printed title) - only then the SBC term rules.
        semantic_confirmed needs both (semantic.confirmed); the judge alone never does.

        From the page (owner 2026-11-29, WP6; app.recovery.page_context): a value under
        plan-level or person columns carries the column the layout proves, or fails the
        code reading; headings above the value and the document's governing lines that
        print a basis keep an amount from "not stated"; a heading that prints a person
        level keeps a deductible or out-of-pocket amount unconfirmed unless its row proves
        the person; a label that prints an amount of its own fails the code reading."""
        around = _PageContext(layouts)
        pending: list[tuple[VerifiedFact | ClauseFact, CodeCheck, JudgeItem]] = []
        for vf in facts:
            if vf.is_governing_text:
                continue
            f = vf.fact
            label = " ".join((*f.group_labels, f.label))
            governing = [*vf.restrictions, *vf.footnotes, *vf.context]
            context, header, given = around.bind(vf, f.page, f.value_box, f.header, label, f.value)
            label = _shown_label(vf, label, header)  # read and judged as shown
            code, taken = around.row_checks(
                CodeCheck([], ["value_is_column_header"])
                if _repeats_header(f.value, f.header, vf.binding)
                else interpret(
                    f.value,
                    label=label,
                    header=header,
                    governing=governing,
                    term_rules=sbc,
                    context=context,
                    heading_basis=given,
                ),
                f.page,
                f.value_box,
                label,
                (f.label, header),
                vf,
            )
            code = carry_governing(_rule_off(code), [*vf.restrictions, *vf.footnotes])
            item = JudgeItem(
                label,
                header,
                f.value,
                (*governing, *taken),  # a heading's person level: the judge sees its line
                tuple(code.interpretations),
                tuple(vf.possible_exclusions),
            )
            pending.append((vf, code, item))
        for cf in clauses:
            e = cf.evidence
            governing = [*cf.restrictions, *cf.footnotes, *cf.context]
            context, column, given = around.bind(
                cf, cf.page, e.text_boxes[0], e.column, e.label, e.text
            )
            code = cf.list_reading or interpret(
                e.text, label=e.label, header=column, governing=governing, prose=True
            )
            if _repeats_header(e.text, e.column, cf.binding):
                code = CodeCheck([], ["value_is_column_header"])
            elif cf.list_reading is None and (e.labelled or prints_amount(e.text)):
                # a brochure line is read like a table value when its printed words settle
                # the number and basis (printed words only). Any quote that prints an
                # amount must settle each amount's basis the same way, or the code reading
                # fails: printed text is never a way around rule 2 (owner, 2026-11-28)
                numeric = interpret(
                    e.text,
                    label=e.label,
                    header=column,
                    governing=governing,
                    term_rules=sbc and not e.labelled,
                    context=context,
                    heading_basis=given,
                )
                if numeric.passed and e.labelled:
                    code = numeric
                elif not numeric.passed and prints_amount(e.text):
                    code = CodeCheck(code.interpretations, [*code.problems, *numeric.problems])
            checked, taken = around.row_checks(
                code, cf.page, e.text_boxes[0], e.label, (e.label, column), cf
            )
            checked = carry_governing(_rule_off(checked), [*cf.restrictions, *cf.footnotes])
            # the readings the judge sees are the code's after the row checks (they only
            # fail it, or give it a heading's person level, whose line the judge sees)
            item = JudgeItem(
                e.label,
                column,
                e.text,
                (*governing, *taken),
                tuple(checked.interpretations),
                tuple(cf.possible_exclusions),
            )
            pending.append((cf, checked, item))
        verdicts: dict[int, JudgeVerdict] = {}
        # a proposer whose family is unknown can never be judged "different" (fail-closed);
        # a fact whose outcome no verdict can change is never sent (P4 #42: a free judge's
        # daily cap is spent only on facts it can decide)
        judgeable = [
            i
            for i, (f, code, _it) in enumerate(pending)
            if code.passed
            and not _outcome_fixed(f)
            and UNKNOWN_FAMILY not in proposer_families(f.proposed_by_all)
        ]
        eng = self.engines
        main = [
            i
            for i in judgeable
            if eng.judge_family not in proposer_families(pending[i][0].proposed_by_all)
        ]
        alt = [i for i in judgeable if i not in set(main)]

        # a fact that can only become "found, not fully confirmed" is asked last: it never
        # takes a judge call from a fact that can be verified (the call cap)
        def order(i: int) -> tuple[bool, bool, int]:
            f = pending[i][0]
            return (bool(f.open_conditions), _model_only(f.proposed_by_all), i)

        main.sort(key=order)
        alt.sort(key=order)
        unanswered: list[int] = []  # a judge ran but gave no reply for these
        for idx, model, provider, family in (
            (main, eng.judge, eng.judge_provider, eng.judge_family),
            (alt, eng.alt_judge, eng.alt_judge_provider, eng.alt_judge_family),
        ):
            if model is None or not idx:
                continue
            if not self._allowed(provider, "judge", sha, authorization, ledger):
                continue
            got, missed = self._judge(
                sha, model, [pending[i][2] for i in idx], ledger, provider=provider, family=family
            )
            verdicts.update({idx[k]: v for k, v in got.items()})
            unanswered += [idx[k] for k in missed]
        backup = [
            i
            for i in unanswered
            if eng.backup_judge_family not in proposer_families(pending[i][0].proposed_by_all)
        ]
        if (
            eng.backup_judge is not None
            and backup
            and self._allowed(eng.backup_judge_provider, "judge", sha, authorization, ledger)
        ):
            got, still = self._judge(
                sha,
                eng.backup_judge,
                [pending[i][2] for i in backup],
                ledger,
                provider=eng.backup_judge_provider,
                family=eng.backup_judge_family,
            )
            verdicts.update({backup[k]: v for k, v in got.items() if k not in set(still)})
        for i, (fact, code, _item) in enumerate(pending):
            ok, why = confirmed(code, verdicts.get(i), fact.proposed_by_all)
            fact.semantic_confirmed = ok
            fact.semantic_reasons = list(why)
            fact.readings = list(code.interpretations)
            fact.judge = verdicts.get(i)

    def _checked(
        self,
        sha: str,
        facts: list[VerifiedFact],
        clauses: list[ClauseFact],
        authorization: CloudAuthorization | None,
        ledger: Ledger,
        *,
        sbc: bool,
        layouts: list[PageLayout],
        flagged: bool = False,
    ) -> None:
        """The code reading and the judge (_semantic), with facts on doubtful OCR words
        held (app.recovery.ocr) before it and again after it, for the level and person
        columns the code reading bound. Nothing the judge says removes the hold. Facts on
        hidden words are held the same way; a document the instructions check flagged has
        every fact held (D-090 item 1)."""
        by_page = {lay.number: lay for lay in layouts}
        if (off := experiment.rule_off()) in experiment.OPEN_CONDITIONS:  # evaluation only
            lists = [f.open_conditions for f in facts] + [c.open_conditions for c in clauses]
            for conds in lists:
                conds[:] = [c for c in conds if c != off]
        hold_doubtful(facts, clauses, by_page)
        hold_hidden(facts, clauses, by_page)
        self._semantic(sha, facts, clauses, authorization, ledger, sbc=sbc, layouts=layouts)
        hold_doubtful(facts, clauses, by_page)
        hold_hidden(facts, clauses, by_page)
        if flagged:
            instructions_check.hold([*facts, *clauses])

    def _judge(
        self,
        sha: str,
        judge: TextModel,
        items: list[JudgeItem],
        ledger: Ledger,
        *,
        provider: str,
        family: str,
    ) -> tuple[dict[int, JudgeVerdict], list[int]]:
        """(verdict per item, the items no reply came back for), by vote (owner 2026-12-10,
        D-101): with ``judge_votes`` = 3 a confirmation counts only when at least 2 of 3
        independent calls confirm. Every vote is a fresh call (the cache is bypassed); a
        first-call rejection stands, and a failed vote is no confirmation (fail closed).
        Votes stop once the outcome is decided."""
        votes = max(1, self.limits.judge_votes)
        out, missed = self._judge_round(
            sha, judge, items, ledger, provider=provider, family=family, fresh=votes > 1, vote=0
        )
        if votes == 1:
            return out, missed
        need = votes // 2 + 1
        gone = set(missed)
        yes = {i: 1 for i, v in out.items() if v.confirmed and i not in gone}
        no = dict.fromkeys(yes, 0)
        for r in range(1, votes):
            open_ = [i for i in yes if yes[i] < need and no[i] <= votes - need]
            if not open_:
                break
            got, failed = self._judge_round(
                sha,
                judge,
                [items[i] for i in open_],
                ledger,
                provider=provider,
                family=family,
                fresh=True,
                vote=r,
            )
            for k, i in enumerate(open_):
                v = got.get(k)
                if v is not None and v.confirmed and k not in set(failed):
                    yes[i] += 1
                else:
                    no[i] += 1
        for i, n in yes.items():
            if n < need:
                out[i] = JudgeVerdict(
                    False, family, judge.model, ("judge_vote_split", f"judge_votes:{n}/{votes}")
                )
        return out, missed

    def _judge_round(
        self,
        sha: str,
        judge: TextModel,
        items: list[JudgeItem],
        ledger: Ledger,
        *,
        provider: str,
        family: str,
        fresh: bool = False,
        vote: int = 0,
    ) -> tuple[dict[int, JudgeVerdict], list[int]]:
        """One judge pass. ``fresh``: no saved reply is used and none is saved (a vote).

        EVALUATION ONLY, off unless set (owner 2026-12-11, rule-by-rule experiment):
        ``ENGINE_EVAL_JUDGE_VOTES=save`` also saves each fresh vote per fact and round
        (``vote``) - the run is unchanged; ``=replay`` answers a vote from that saved reply
        when the fact, as the judge sees it, is identical, and calls the model only for
        the rest (saving them too). The product never sets it.
        (verdict per item, the items no reply came back for). An unanswered item still
        gets a not-confirmed verdict here; only a backup judge may replace it.

        Replies are cached per fact (D-047): the key is the fact as the judge sees it - its
        label, column, printed words, governing text and code readings - plus provider,
        model and prompt version. A fact already judged is never asked again, whatever else
        changed in the document; only the facts with no saved verdict go to the model, in
        batches. A reply saved per batch (before D-047) still counts when the same batch
        comes up again, and is then saved per fact."""
        out: dict[int, JudgeVerdict] = {}
        missed: list[int] = []
        pending: dict[bool, list[int]] = {False: [], True: []}  # by the not-covered prompt
        votes_mode = os.environ.get("ENGINE_EVAL_JUDGE_VOTES", "") if fresh else ""
        for i, item in enumerate(items):
            key = self._fact_key(sha, provider, judge.model, item, vote if fresh else None)
            saved = self.cache.get(key) if not fresh or votes_mode == "replay" else None
            if saved is None:
                pending[judged_as_not_covered(item)].append(i)
                continue
            out[i] = parse_judge({"verdicts": [{**saved, "id": 0}]}, 1, family, judge.model)[0]
            ledger.add(LedgerEntry("judge", provider, judge.model, (), 0.0, "cached", "fact"))
        size = max(1, self.limits.judge_facts_per_call)
        # one prompt per batch: covered facts under JUDGE_SYSTEM, not-covered readings under
        # JUDGE_NOT_COVERED_SYSTEM with its own version (owner 2026-12-02, #42/#54)
        batches = [
            (nc, ids[start : start + size])
            for nc, ids in pending.items()
            for start in range(0, len(ids), size)
        ]

        def ask(job: tuple[bool, list[int]]) -> tuple[list[int], Any]:
            not_covered, idx = job
            batch = [items[i] for i in idx]
            request = judge_request(batch)
            batch_key = Cache.key(
                sha,
                "judge",
                provider,
                judge.model,
                prompt=_judge_prompt(not_covered)[0],
                pages=[],
                request=hashlib.sha256(request.encode()).hexdigest(),
            )
            data = None if fresh else self.cache.get(batch_key)
            if data is not None:
                ledger.add(LedgerEntry("judge", provider, judge.model, (), 0.0, "cached"))
            else:
                data = self._judge_call(
                    judge, provider, request, ledger, sha, system=_judge_prompt(not_covered)[1]
                )
            if data is not None and (not fresh or votes_mode in ("save", "replay")):
                self._save_per_fact(
                    sha, provider, judge.model, batch, data, vote=vote if fresh else None
                )
            return idx, data

        def stop(in_flight: int) -> bool:
            cap = self.limits.max_judge_calls * max(1, self.limits.judge_votes)
            return ledger.calls("judge") + in_flight >= cap or self._exhausted(ledger)

        done, skipped = _in_turn(batches, ask, stop, self.limits.model_concurrency)
        if skipped:
            ledger.add(LedgerEntry("judge", provider, judge.model, (), 0.0, "skipped", "limit"))
        for idx, data in done:  # in batch order, whatever order the replies came in
            if data is None:
                missed += idx
            for k, v in enumerate(parse_judge(data, len(idx), family, judge.model)):
                out[idx[k]] = v
        return out, missed

    @staticmethod
    def _fact_key(
        sha: str, provider: str, model: str, item: JudgeItem, vote: int | None = None
    ) -> str:
        parts: dict[str, Any] = {"vote": vote} if vote is not None else {}
        return Cache.key(
            sha,
            "judge-fact" if vote is None else "judge-vote",
            provider,
            model,
            prompt=_judge_prompt(judged_as_not_covered(item))[0],
            fact=hashlib.sha256(judge_request([item]).encode()).hexdigest(),
            **parts,
        )

    def _save_per_fact(
        self,
        sha: str,
        provider: str,
        model: str,
        batch: list[JudgeItem],
        data: Any,
        *,
        vote: int | None = None,
    ) -> None:
        """Each verdict that came back exactly once for its fact, saved under that fact."""
        verdicts = data.get("verdicts") if isinstance(data, dict) else None
        if not isinstance(verdicts, list):
            return
        ids = [v.get("id") for v in verdicts if isinstance(v, dict)]
        for v in verdicts:
            if isinstance(v, dict) and isinstance(i := v.get("id"), int) and ids.count(i) == 1:
                if 0 <= i < len(batch):
                    self.cache.put(self._fact_key(sha, provider, model, batch[i], vote), v)

    def _judge_call(
        self,
        judge: TextModel,
        provider: str,
        request: str,
        ledger: Ledger,
        sha: str,
        *,
        system: str = JUDGE_SYSTEM,
    ) -> Any:
        return self.json_call(
            "judge",
            judge,
            provider,
            system,
            request,
            "judge",
            JUDGE_SCHEMA,
            self.limits.judge_max_tokens,
            ledger,
            sha,
        )

    def json_call(  # noqa: PLR0917 - one call's whole description, all required
        self,
        stage: str,
        judge: TextModel,
        provider: str,
        system: str,
        request: str,
        schema_name: str,
        schema: dict[str, Any],
        max_tokens: int,
        ledger: Ledger,
        sha: str,
    ) -> Any:
        """One capped, reserved, ledgered JSON call (the caller checked the cloud policy).
        Returns the parsed reply, or None on refusal or failure (fail-closed)."""
        price = price_from_env(provider, judge.model)
        est = estimate_text_tokens(system, request, json.dumps(schema))
        worst = worst_case_usd(price, est, max_tokens) if price else None
        reserved = None if worst is None else worst * _attempts(judge)
        one_tokens = est + max_tokens
        refusal, rid, tid = self._admit(
            provider, reserved, one_tokens * _attempts(judge), ledger, f"{sha[:12]}:{stage}"
        )
        if refusal:
            ledger.add(LedgerEntry(stage, provider, judge.model, (), 0.0, "skipped", refusal))
            return None
        try:
            t = ledger.elapsed()
            ledger.note(f"{stage} {provider}: calling")
            try:
                reply = judge.complete_json(system, request, schema_name, schema, max_tokens)
            except Exception as exc:
                self._settle_tokens(tid, exc, one_tokens)
                _mark_unavailable(ledger, provider, exc)
                charged = None
                if worst is not None and isinstance(exc, ProviderError):
                    charged = (token_cost(price, exc.input_tokens, exc.output_tokens) or 0.0) + (
                        retry_charge_usd(exc.failed_attempts, worst)
                    )
                elif worst is not None:
                    charged = worst
                if rid is not None and self.spend is not None and charged is not None:
                    self.spend.settle(rid, charged)
                ledger.add(
                    LedgerEntry(
                        stage,
                        provider,
                        judge.model,
                        (),
                        ledger.elapsed() - t,
                        "failed",
                        getattr(exc, "reason", type(exc).__name__),
                        cost_usd=charged,
                        bytes_disclosed=len(request.encode()),
                    )
                )
                return None
            self._settle_tokens(tid, reply, one_tokens)
            cost = token_cost(price, reply.usage.input_tokens, reply.usage.output_tokens)
            if cost is not None and worst is not None:
                cost += retry_charge_usd(reply.failed_attempts, worst)
            if rid is not None and self.spend is not None and cost is not None:
                self.spend.settle(rid, cost)
            ledger.add(
                LedgerEntry(
                    stage,
                    provider,
                    reply.model,
                    (),
                    reply.seconds,
                    "ok",
                    "",
                    reply.usage.input_tokens,
                    reply.usage.output_tokens,
                    cost,
                    len(request.encode()),
                )
            )
            return reply.data

        finally:  # the call's cost is an entry now, or nothing was sent
            if reserved is not None:
                ledger.release(reserved)

    # ---------------------------------------------------------------- plain words

    def plain_words(  # noqa: PLR0917
        self,
        sha: str,
        model: TextModel,
        provider: str,
        items: list[PlainItem],
        authorization: CloudAuthorization | None,
        ledger: Ledger,
    ) -> list[str]:
        """One plain-words line per item, written from its printed words only and checked
        by code (``check_plain``); "" when refused, failed or dropped. The line is shown
        only if ``plain_check`` then confirms it (D-095). Same policy, cap, reservation
        and cache rules as every other model call; at most ``max_plain_calls`` calls."""
        out = [""] * len(items)
        if not items or not self._allowed(provider, "plain", sha, authorization, ledger):
            return out
        size = max(1, self.limits.plain_items_per_call)

        def word(start: int) -> tuple[int, Any]:
            batch = items[start : start + size]
            request = plain_request(batch)
            key = Cache.key(
                sha,
                "plain",
                provider,
                model.model,
                prompt=PLAIN_PROMPT_VERSION,
                pages=[],
                request=hashlib.sha256(request.encode()).hexdigest(),
            )
            data = self.cache.get(key)
            if data is not None:
                ledger.add(LedgerEntry("plain", provider, model.model, (), 0.0, "cached"))
            else:
                data = self.json_call(
                    "plain",
                    model,
                    provider,
                    PLAIN_SYSTEM,
                    request,
                    "plain_words",
                    PLAIN_SCHEMA,
                    self.limits.plain_max_tokens,
                    ledger,
                    sha,
                )
                if data is not None:
                    self.cache.put(key, data)
            return start, data

        for start, data in self._plain_batches(word, len(items), provider, model.model, ledger):
            batch = items[start : start + size]
            out[start : start + len(batch)] = parse_plain(data, batch)
        return out

    def plain_check(  # noqa: PLR0917
        self,
        sha: str,
        model: TextModel,
        provider: str,
        items: list[PlainCheckItem],
        authorization: CloudAuthorization | None,
        ledger: Ledger,
    ) -> list[bool]:
        """Whether each shown line keeps its printed words' meaning (D-093): True only on a
        judge's clear yes. Refused, failed, skipped or off-schema: False (never shown).
        Same policy, cap, reservation and cache rules as every other model call."""
        out = [False] * len(items)
        if not items or not self._allowed(provider, "plain", sha, authorization, ledger):
            return out
        size = max(1, self.limits.plain_items_per_call)

        def confirm(start: int) -> tuple[int, Any]:
            batch = items[start : start + size]
            request = plain_check_request(batch)
            key = Cache.key(
                sha,
                "plain",
                provider,
                model.model,
                prompt=PLAIN_CHECK_PROMPT_VERSION,
                pages=[],
                request=hashlib.sha256(request.encode()).hexdigest(),
            )
            data = self.cache.get(key)
            if data is not None:
                ledger.add(LedgerEntry("plain", provider, model.model, (), 0.0, "cached"))
            else:
                data = self.json_call(
                    "plain",
                    model,
                    provider,
                    PLAIN_CHECK_SYSTEM,
                    request,
                    "plain_check",
                    PLAIN_CHECK_SCHEMA,
                    self.limits.plain_max_tokens,
                    ledger,
                    sha,
                )
                if data is not None:
                    self.cache.put(key, data)
            return start, data

        for start, data in self._plain_batches(confirm, len(items), provider, model.model, ledger):
            batch = items[start : start + size]
            out[start : start + len(batch)] = parse_plain_check(data, batch)
        return out

    def _plain_batches(
        self,
        work: Callable[[int], tuple[int, Any]],
        items: int,
        provider: str,
        model: str,
        ledger: Ledger,
    ) -> list[tuple[int, Any]]:
        """``work`` on each batch's start, at most ``max_plain_calls`` batches: (start,
        reply) in batch order."""
        starts = list(range(0, items, max(1, self.limits.plain_items_per_call)))
        allowed = starts[: self.limits.max_plain_calls]
        done, skipped = _in_turn(
            allowed, work, lambda _: self._exhausted(ledger), self.limits.model_concurrency
        )
        if skipped or len(allowed) < len(starts):
            ledger.add(LedgerEntry("plain", provider, model, (), 0.0, "skipped", "limit"))
        return done

    # ---------------------------------------------------------------- models

    def _allowed(  # noqa: PLR0917
        self,
        provider: str,
        stage: str,
        sha: str,
        auth: CloudAuthorization | None,
        ledger: Ledger,
        per_page: bool = False,
    ) -> bool:
        """``per_page``: the provider is billed by the page (its price is
        ``page_price_from_env``), not by the token; every other rule is the same."""
        # the engine's spend cap first (owner 2026-11-29): unset or invalid refuses every
        # model call; 0 admits only providers priced 0 - before any provider is contacted
        cap, refusal_reason = spend_cap()
        refusal = refusal_reason or self.policy.refusal(provider, sha, auth)
        if per_page:
            page_price = page_price_from_env(provider)
            known = page_price is not None
            free = costs_nothing = page_price == 0.0
        else:
            price = price_from_env(provider)
            known, free = price is not None, is_free(price)
            costs_nothing = price is not None and price.input_per_mtok + price.output_per_mtok <= 0
        if refusal is None and cap == 0 and not free:
            refusal = "spend_cap_zero_paid_call"
        capped = self.limits.max_cost_usd is not None or self.spend is not None
        if refusal is None and capped and not known:
            refusal = "price_not_configured_under_cost_cap"
        if refusal is None and not capped and not costs_nothing:
            # P0-05: never an uncapped call that may cost money. Only a provider with a
            # configured price of zero (a free development tier) may run without a cap.
            refusal = "uncapped_paid_call_refused"
        if refusal:
            ledger.add(LedgerEntry(stage, provider, "-", (), 0.0, "refused", refusal))
        return refusal is None

    def _model_call(  # noqa: PLR0912 - one call: cache, admission, failure, settle
        self,
        stage: str,
        provider: str,
        model: str,
        *,
        sha: str,
        targets: list[int],
        request_digest: str,
        call: Any,
        ledger: Ledger,
        disclosed: int,
        estimate_in: int,
        max_out: int,
        max_attempts: int,
        clauses_out: list[ClauseCandidate] | None = None,
        prompt_version: str = proposals.PROMPT_VERSION,
    ) -> list[Candidate]:
        key = Cache.key(
            sha,
            stage,
            provider,
            model,
            prompt=prompt_version,
            pages=targets,
            request=request_digest,
        )
        source = f"{stage}:{model}"
        if (hit := self.cache.get(key)) is not None:
            ledger.add(LedgerEntry(stage, provider, model, tuple(targets), 0.0, "cached"))
            parsed = proposals.parse(hit)
            if parsed and clauses_out is not None:
                clauses_out += proposals.to_clauses(source, parsed, set(targets))
            return proposals.to_candidates(source, parsed, set(targets)) if parsed else []
        price = price_from_env(provider, model)
        worst = worst_case_usd(price, estimate_in, max_out) if price is not None else None
        reserved = None if worst is None else worst * max(1, max_attempts)
        one_tokens = estimate_in + max_out
        refusal, rid, tid = self._admit(
            provider,
            reserved,
            one_tokens * max(1, max_attempts),
            ledger,
            f"{sha[:12]}:{stage}:{targets}",
        )
        if refusal:
            ledger.add(LedgerEntry(stage, provider, model, tuple(targets), 0.0, "skipped", refusal))
            return []
        try:
            t = ledger.elapsed()
            ledger.note(f"{stage} {provider} p{','.join(map(str, targets))}: calling")
            try:
                reply = call()
            except Exception as exc:
                self._settle_tokens(tid, exc, one_tokens)
                _mark_unavailable(ledger, provider, exc)
                charged: float | None
                if worst is None:
                    charged = None
                elif isinstance(exc, ProviderError):
                    charged = (token_cost(price, exc.input_tokens, exc.output_tokens) or 0.0) + (
                        retry_charge_usd(exc.failed_attempts, worst)
                    )
                else:  # unknown failure: assume the worst case was billed
                    charged = worst
                if rid is not None and self.spend is not None and charged is not None:
                    self.spend.settle(rid, charged)
                ledger.add(
                    LedgerEntry(
                        stage,
                        provider,
                        model,
                        tuple(targets),
                        ledger.elapsed() - t,
                        "failed",
                        getattr(exc, "reason", type(exc).__name__),
                        getattr(exc, "input_tokens", 0),
                        getattr(exc, "output_tokens", 0),
                        charged,
                        bytes_disclosed=disclosed,
                    )
                )
                return []
            self._settle_tokens(tid, reply, one_tokens)
            cost = token_cost(price, reply.usage.input_tokens, reply.usage.output_tokens)
            if cost is not None and worst is not None:
                cost += retry_charge_usd(reply.failed_attempts, worst)
            if rid is not None and self.spend is not None and cost is not None:
                self.spend.settle(rid, cost)
            parsed = proposals.parse(reply.data)
            ledger.add(
                LedgerEntry(
                    stage,
                    provider,
                    reply.model,
                    tuple(targets),
                    reply.seconds,
                    "ok" if parsed else "invalid_output",
                    "" if parsed else "schema_mismatch",
                    reply.usage.input_tokens,
                    reply.usage.output_tokens,
                    cost,
                    disclosed,
                )
            )
            if parsed is None:
                return []  # off-schema output is rejected whole, never repaired
            self.cache.put(key, parsed.model_dump(mode="json"))
            if clauses_out is not None:
                clauses_out += proposals.to_clauses(source, parsed, set(targets))
            return proposals.to_candidates(source, parsed, set(targets))

        finally:  # the call's cost is an entry now, or nothing was sent
            if reserved is not None:
                ledger.release(reserved)

    def _admit(
        self, provider: str, usd: float | None, tokens: int, ledger: Ledger, label: str
    ) -> tuple[str, str | None, str | None]:
        """Both reservations or neither: (refusal reason or "", spend id, token id)."""
        if provider in ledger.unavailable:  # refused or timed out earlier in this run
            return "provider_unavailable", None, None
        refusal, rid = self._reserve(usd, ledger, label, provider)
        if refusal:
            return refusal, None, None
        try:
            refusal, tid = self._reserve_tokens(provider, tokens, label)
        except BaseException:  # e.g. a ledger file that cannot be written: nothing was sent
            if usd is not None:
                ledger.release(usd)
            raise
        if refusal:
            if usd is not None:
                ledger.release(usd)
            if rid is not None and self.spend is not None:
                self.spend.settle(rid, 0.0)  # nothing was sent
        return refusal, rid, tid

    def _reserve_tokens(self, provider: str, tokens: int, label: str) -> tuple[str, str | None]:
        """Reserve a call's worst-case tokens (input estimate + max output, per attempt)
        against the token allowance; providers it does not meter pass untouched."""
        if self.tokens is None or provider not in self.token_providers:
            return "", None
        try:
            return "", self.tokens.reserve(float(tokens), label)
        except BudgetExceededError:
            return "evaluation_token_reservation", None

    def _settle_tokens(self, tid: str | None, outcome: Any, one_call: int) -> None:
        """Replace the reservation with the tokens used: reported usage plus the worst case
        for each failed attempt that may have been processed; unknown failures keep the
        worst case of one call."""
        if tid is None or self.tokens is None:
            return
        if isinstance(outcome, ProviderError):
            used = float(outcome.input_tokens + outcome.output_tokens)
            used += retry_charge_usd(outcome.failed_attempts, float(one_call))
        elif isinstance(outcome, Exception):
            used = float(one_call)
        else:
            used = float(outcome.usage.input_tokens + outcome.usage.output_tokens)
            used += retry_charge_usd(outcome.failed_attempts, float(one_call))
        self.tokens.settle(tid, used)

    def _reserve(
        self, usd: float | None, ledger: Ledger, label: str, provider: str | None = None
    ) -> tuple[str, str | None]:
        """P0-05: admit a call only if its worst case fits the document cap and the
        spend ledger (per UTC day, #46). Returns (refusal reason or "", reservation id)."""
        if usd is None:  # no price and no cap: _allowed already decided this is free
            return "", None

        def give_up() -> bool:  # asked again after a wait: things may have changed
            return provider in ledger.unavailable or self._exhausted(ledger)

        # held until the call settles (Ledger.release): calls running side by side all count
        if not ledger.hold(usd, self.limits.max_cost_usd, give_up):
            if provider in ledger.unavailable:
                return "provider_unavailable", None
            return "document_cost_cap_reservation", None
        if self.spend is None:
            return "", None
        try:
            return "", self.spend.reserve(usd, label, provider)
        except BudgetExceededError:
            ledger.release(usd)
            return "evaluation_budget_reservation", None
        except BaseException:  # e.g. a ledger file that cannot be written: nothing was sent
            ledger.release(usd)
            raise

    def _read_text(  # noqa: PLR0917 - the text stage's whole input
        self,
        sha: str,
        layouts: list[PageLayout],
        docs: dict[str, Document],
        gaps: dict[int, PageGaps],
        pages: list[int],
        ledger: Ledger,
        clauses_out: list[ClauseCandidate],
        authorization: CloudAuthorization | None,
        pdf: bytes,
    ) -> list[Candidate]:
        """With a table reader and ``read_all_pages``, the pages that have a table go to
        the table reader (with their images), the rest to the text model; otherwise every
        page goes to the text model (owner 2026-12-09, open the tap)."""
        by_page = {lay.number: lay for lay in layouts}
        table = self.engines.table_text_model
        tabled = (
            [p for p in pages if _has_table(by_page[p], docs)]
            if self.limits.read_all_pages and table is not None
            else []
        )
        out: list[Candidate] = []
        for use, chosen in (
            (None if table is None else (table, self.engines.text_provider), tabled),
            (None, [p for p in pages if p not in tabled]),
        ):
            if chosen:
                out += self._text_stage(
                    sha,
                    layouts,
                    docs,
                    gaps=gaps,
                    targets=chosen,
                    ledger=ledger,
                    clauses_out=clauses_out,
                    authorization=authorization,
                    pdf=pdf,
                    use=use,
                )
        return out

    def _text_stage(  # noqa: PLR0915 - build, read, ask again: one stage kept together
        self,
        sha: str,
        layouts: list[PageLayout],
        docs: dict[str, Document],
        *,
        gaps: dict[int, PageGaps],
        targets: list[int],
        ledger: Ledger,
        clauses_out: list[ClauseCandidate] | None = None,
        authorization: CloudAuthorization | None = None,
        pdf: bytes | None = None,
        use: tuple[TextModel, str] | None = None,
    ) -> list[Candidate]:
        """The text reader's proposals for the target pages, a batch at a time. A batch
        the reader did not answer goes to the fallback reader when there is one and the
        cloud policy allows it for this document (evaluation, D-045).

        With ``limits.text_page_images`` (and ``pdf``), a batch holding a page with a
        table also carries that page's rendered image for a reader that takes images
        (owner 2026-12-07). The image only helps the reader propose: the reply is the
        same proposal set, checked by the same verifier and judge as a text-only one."""
        model, provider = use or (self.engines.text_model, self.engines.text_provider)
        assert model is not None  # noqa: S101 - checked by caller
        fallback = self.engines.fallback_text_model
        fallback_provider = self.engines.fallback_text_provider
        by_page = {lay.number: lay for lay in layouts}
        following = {p for p, g in gaps.items() if GapKind.CONTINUES_ON_NEXT_PAGE in g.kinds}
        size = self.limits.max_text_pages_per_call
        readers = [(model, provider)]
        if fallback is not None:
            readers.append((fallback, fallback_provider))
        if self.engines.last_text_model is not None:
            readers.append((self.engines.last_text_model, self.engines.last_text_provider))

        def build(batch: list[int]) -> _TextJob:
            """The batch's request (and page images). Never in a worker: pdfium is not
            thread-safe, only the model calls run side by side."""
            pages = with_context(batch, len(layouts), True, following)
            texts = {p: layout_text(by_page[p], self.limits.max_page_chars) for p in pages}
            hints = {p: tables_hint(docs, p, self.limits.max_page_chars) for p in batch}
            focus = {p: gaps[p].rows for p in batch if p in gaps}
            plain_request = proposals.text_request(batch, texts, hints, focus)
            shown: list[int] = []  # pages whose rendered image goes with the text
            pngs: list[tuple[bytes, int, int]] = []
            if pdf is not None and self.limits.text_page_images:
                shown = [p for p in batch if _has_table(by_page[p], docs)]
                pngs = [page_png(pdf, p, self.limits.text_image_long_side) for p in shown]
            image_request = (
                proposals.text_request(batch, texts, hints, focus, shown) if shown else ""
            )
            return batch, plain_request, image_request, pngs

        def read(job: _TextJob) -> tuple[list[Candidate], list[ClauseCandidate]]:
            batch, plain_request, image_request, pngs = job
            found: list[Candidate] = []
            clauses: list[ClauseCandidate] = []
            for k, (reader, name) in enumerate(readers):
                if k and (
                    _answered(ledger, batch)
                    or not self._allowed(name, "text", sha, authorization, ledger)
                ):
                    break

                images = [png for png, _, _ in pngs] if isinstance(reader, ImageTextModel) else []
                request = image_request if images else plain_request
                digest = hashlib.sha256(request.encode() + b"".join(images)).hexdigest()

                def call(
                    request: str = request, reader: TextModel = reader, images: Any = images
                ) -> Any:
                    if images and isinstance(reader, ImageTextModel):
                        return reader.complete_json_with_images(
                            proposals.TEXT_SYSTEM,
                            request,
                            images,
                            "table_cells",
                            proposals.TEXT_SCHEMA,
                            self.limits.text_max_tokens,
                        )
                    return reader.complete_json(
                        proposals.TEXT_SYSTEM,
                        request,
                        "table_cells",
                        proposals.TEXT_SCHEMA,
                        self.limits.text_max_tokens,
                    )

                found += self._model_call(
                    "text",
                    name,
                    reader.model,
                    sha=sha,
                    targets=batch,
                    request_digest=digest,
                    call=call,
                    ledger=ledger,
                    disclosed=len(request.encode()) + sum(map(len, images)),
                    estimate_in=estimate_text_tokens(
                        proposals.TEXT_SYSTEM, request, json.dumps(proposals.TEXT_SCHEMA)
                    )
                    + sum(estimate_image_tokens(w, h) for _, w, h in pngs if images),
                    max_out=self.limits.text_max_tokens,
                    max_attempts=_attempts(reader),
                    clauses_out=clauses,
                    prompt_version=proposals.TEXT_PROMPT_VERSION,
                )
            return found, clauses

        def stop(in_flight: int) -> bool:
            calls = ledger.calls("text") + in_flight
            return calls >= self.limits.max_text_calls or self._exhausted(ledger)

        def ask(batches: list[list[int]]) -> list[tuple[list[Candidate], list[ClauseCandidate]]]:
            jobs = [build(b) for b in batches]
            done, skipped = _in_turn(jobs, read, stop, self.limits.model_concurrency)
            if skipped:
                left = tuple(p for job in skipped for p in job[0])
                ledger.add(
                    LedgerEntry("text", provider, model.model, left, 0.0, "skipped", "limit")
                )
            return done

        batches = [targets[i : i + size] for i in range(0, len(targets), size)]
        answers = [[a] for a in ask(batches)]
        # An answer cut off at its length limit, or off-schema, is thrown away whole. Its
        # pages are asked again one at a time: a shorter answer each, same caps and checks.
        # Their answers take the thrown-away one's place in the page order.
        again = [
            (k, [p])
            for k, b in enumerate(batches[: len(answers)])
            if len(b) > 1 and _unusable(ledger, b)
            for p in b
        ]
        if again:
            for (k, _), answer in zip(again, ask([b for _, b in again]), strict=False):
                answers[k].append(answer)
        out: list[Candidate] = []
        for found, clauses in (a for batch_answers in answers for a in batch_answers):
            out += found
            if clauses_out is not None:
                clauses_out += clauses
        return out

    def _visual_stage(
        self,
        pdf: bytes,
        sha: str,
        n_pages: int,
        *,
        gaps: dict[int, PageGaps],
        targets: list[int],
        ledger: Ledger,
        shown: dict[int, tuple[bytes, tuple[int, ...]]] | None = None,
    ) -> list[Candidate]:
        """``shown`` (out): target page -> (page-subset bytes, its pages), for provenance."""
        model = self.engines.visual_model
        assert model is not None  # noqa: S101
        following = {p for p, g in gaps.items() if GapKind.CONTINUES_ON_NEXT_PAGE in g.kinds}
        out: list[Candidate] = []
        size = self.limits.max_visual_pages_per_call
        for i in range(0, len(targets), size):
            if ledger.calls("visual") >= self.limits.max_visual_calls or self._exhausted(ledger):
                ledger.add(
                    LedgerEntry(
                        "visual",
                        "anthropic",
                        model.model,
                        tuple(targets[i:]),
                        0.0,
                        "skipped",
                        "limit",
                    )
                )
                break
            batch = targets[i : i + size]
            page_map = with_context(batch, n_pages, True, following)
            subset = page_subset_pdf(pdf, page_map)
            if shown is not None:
                shown.update({p: (subset, tuple(page_map)) for p in batch})
            focus = {p: gaps[p].rows for p in batch if p in gaps}
            instruction = proposals.visual_request(page_map, batch, focus)
            digest = hashlib.sha256(subset + instruction.encode()).hexdigest()

            def call(subset: bytes = subset, instruction: str = instruction) -> Any:
                return model.read_pdf_pages(
                    subset,
                    proposals.VISUAL_SYSTEM,
                    instruction,
                    proposals.SCHEMA,
                    self.limits.visual_max_tokens,
                )

            out += self._model_call(
                "visual",
                "anthropic",
                model.model,
                sha=sha,
                targets=batch,
                request_digest=digest,
                call=call,
                ledger=ledger,
                disclosed=len(subset),
                estimate_in=estimate_visual_tokens(
                    len(page_map),
                    proposals.VISUAL_SYSTEM,
                    instruction,
                    json.dumps(proposals.SCHEMA),
                ),
                max_out=self.limits.visual_max_tokens,
                max_attempts=_attempts(model),
            )
        return out

    @staticmethod
    def _light_skip(stage: str, reader: PageReader, pages: list[int], ledger: Ledger) -> bool:
        """Light mode (ENGINE_LIGHT_MODE, read now): Docling never runs; its pages go on to
        the readers that remain and then to open items, as if no Docling were configured."""
        if stage != "docling" or not light_mode():
            return False
        ledger.add(
            LedgerEntry(
                stage, reader.name, reader.version, tuple(pages), 0.0, "skipped", "light_mode"
            )
        )
        return True

    def _exhausted(self, ledger: Ledger) -> bool:
        if self.limits.max_cost_usd is not None:
            spent = ledger.cost_usd()
            if spent is None or spent >= self.limits.max_cost_usd:
                return True
        return ledger.elapsed() >= self.limits.max_seconds

    # ---------------------------------------------------------------- run

    def run(
        self,
        pdf: bytes,
        authorization: CloudAuthorization | None = None,
        *,
        progress: Callable[[str], None] | None = None,
    ) -> RecoveryResult:
        """``progress`` overrides the pipeline-wide sink for this document (per-document
        labels when documents run concurrently). The pipeline holds no per-run state."""
        sha = sha256(pdf)
        ledger = Ledger(notify=progress or self.progress)
        layouts, twin = self._read_scanned(pdf, sha, read_layouts(pdf), ledger)
        docs: dict[str, Document] = {}
        extra: list[Candidate] = []
        extra_clauses: list[ClauseCandidate] = []  # model clause proposals
        verified_by_stage: dict[str, int] = {}

        grid: list[Candidate] = []  # grid reading's cells (open the tap); not model cells

        def settle(stage: str) -> tuple[Reconciled, dict[int, PageGaps]]:
            rec = reconcile(pdf, docs, candidates=[*extra, *grid], layouts=layouts)
            verified_by_stage[stage] = len(rec.facts)
            return rec, find_gaps(rec, layouts, docs)

        primary = self._primary(pdf, twin, sha, ledger, layouts)
        if primary is not None:
            docs[self.engines.primary.name] = primary
        rec, gaps = settle("primary")

        def routable(limit: int | None = None) -> list[int]:
            pages = [p for p, g in gaps.items() if g.verifiable and g.kinds & ROUTABLE]
            return pages[:limit] if limit is not None else pages

        def read_stage(
            stage: str, reader: PageReader | None, auth: CloudAuthorization | None = None
        ) -> None:
            nonlocal rec, gaps
            pages = _with_ocr_pages(
                self._readable(gaps, layouts)[: self.limits.max_docling_pages], layouts, twin
            )
            doc = self._reader_stage(stage, reader, pdf, twin, sha, pages, ledger, layouts, auth)
            if reader is not None and doc is not None:
                docs[reader.name] = doc
                rec, gaps = settle(stage)

        read_stage("docling", self.engines.docling)
        read_stage("pdfplumber", self.engines.pdfplumber)
        if self.limits.grid_cells:  # open the tap: every ruled value cell, by geometry
            grid += grid_candidates(layouts)
            rec, gaps = settle("grid")

        # D-090 item 1b: before the first model call. Not cleared: no model sees it.
        verdict, authorization = self._gate(sha, layouts, authorization, ledger)
        # Document AI Layout Parser is a model: it reads only a cleared document
        read_stage("documentai", self.engines.documentai, authorization)
        targets = self._targets(routable(), rec, layouts, gaps)
        if self.engines.text_model and (pages := targets):
            if self._allowed(self.engines.text_provider, "text", sha, authorization, ledger):
                extra += self._read_text(
                    sha, layouts, docs, gaps, pages, ledger, extra_clauses, authorization, pdf
                )
                rec, gaps = settle("text")

        if self.engines.visual_model and (pages := routable()):
            if self._allowed("anthropic", "visual", sha, authorization, ledger):
                extra += self._visual_stage(
                    pdf, sha, len(layouts), gaps=gaps, targets=pages, ledger=ledger
                )
                rec, gaps = settle("visual")

        review = self._scanned_review(pdf, sha, len(layouts), gaps, authorization, ledger)

        extra_clauses += _unruled_lines(extra, layouts, rec)
        clauses, clause_verdicts = self._clauses(docs, layouts, rec, extra_clauses)
        # D-136: only an SBC's empty limitation cell may be proven to mean no limitations
        sbc_form = classify(layouts).kind is DocumentKind.SBC
        facts = link(rec.facts, layouts, rec.verdicts, sbc=sbc_form)
        _governing(facts, clauses, layouts, sbc=sbc_form)
        self._checked(
            sha,
            facts,
            clauses,
            authorization,
            ledger,
            sbc=any(SBC_TITLE.search(page_text(lay)) for lay in layouts[:2]),
            layouts=layouts,
            flagged=verdict is not None and verdict.flagged,
        )
        unconfirmed, superseded = _open_proposals(
            layouts, extra, rec, clause_verdicts, (facts, clauses)
        )
        return RecoveryResult(
            document_sha256=sha,
            facts=facts,
            conflicts=rec.conflicts,
            unresolved=_unresolved(rec, gaps),
            coverage=coverage(
                layouts,
                rec.facts,
                rec.verdicts,
                rec.conflicts,
                extra_verified=[(c.page, b) for c in clauses for b in c.evidence.text_boxes],
            ),
            clauses=clauses,
            clause_verdicts=clause_verdicts,
            review=review,
            unconfirmed=unconfirmed,
            superseded=superseded,
            ledger=ledger,
            verified_by_stage=verified_by_stage,
            reconciled=rec,
            layouts=layouts,
            instructions=verdict,
        )

    def _gate(
        self,
        sha: str,
        layouts: list[PageLayout],
        authorization: CloudAuthorization | None,
        ledger: Ledger,
    ) -> tuple[instructions_check.Verdict | None, CloudAuthorization | None]:
        """(the check's verdict, the authorization the rest of the run may use: None when
        the check did not clear the document - no model sees it)."""
        verdict = self._instructions(sha, layouts, authorization, ledger)
        return verdict, authorization if verdict is None or verdict.cleared else None

    def _models_wanted(self) -> bool:
        e = self.engines
        return any(
            m is not None
            for m in (
                e.text_model,
                e.judge,
                e.visual_model,
                e.alt_judge,
                e.fallback_text_model,
                e.documentai,  # Layout Parser is a Google model
            )
        )

    def _instructions(
        self,
        sha: str,
        layouts: list[PageLayout],
        authorization: CloudAuthorization | None,
        ledger: Ledger,
    ) -> instructions_check.Verdict | None:
        """The hidden-instruction check, when a model is to read the document; None when
        none is (or the check is not required and no checker is configured)."""
        if authorization is None or not self._models_wanted():
            return None
        model, provider = self.engines.instructions, self.engines.instructions_provider
        hidden = sorted(lay.number for lay in layouts if lay.hidden)
        if model is None:
            if not self.engines.instructions_required:
                return None
            ledger.add(
                LedgerEntry("instructions", provider, "-", (), 0.0, "refused", "not_configured")
            )
            return instructions_check.Verdict(False, hidden_pages=hidden)
        if not self._allowed(provider, "instructions", sha, authorization, ledger):
            return instructions_check.Verdict(False, checker=model.model, hidden_pages=hidden)

        def key(request: str) -> str:
            return Cache.key(
                sha,
                "instructions",
                provider,
                model.model,
                prompt=instructions_check.PROMPT_VERSION,
                pages=[],
                request=instructions_check.digest(request),
            )

        def ask(request: str) -> Any:
            before = len(ledger.entries)
            data = self.json_call(
                "instructions",
                model,
                provider,
                instructions_check.SYSTEM,
                request,
                "instructions_check",
                instructions_check.SCHEMA,
                instructions_check.MAX_TOKENS,
                ledger,
                sha,
            )
            added = ledger.entries[before:]
            if data is None and added and added[-1].status == "skipped":
                return instructions_check.REFUSED  # a cap refused it: nothing was sent
            return data

        def saved(request: str) -> Any:
            hit = self.cache.get(key(request))
            if hit is not None:
                ledger.add(LedgerEntry("instructions", provider, model.model, (), 0.0, "cached"))
            return hit

        return instructions_check.check(
            instructions_check.requests(layouts, self.limits.max_page_chars),
            ask,
            checker=model.model,
            hidden_pages=hidden,
            saved=saved,
            save=lambda request, data: self.cache.put(key(request), data),
        )


def _with_ocr_pages(
    pages: list[int], layouts: Sequence[PageLayout], twin: bytes | None
) -> list[int]:
    """A stage's pages plus every OCR page when the text twin exists: the primary reader
    finds no table there, so the gaps that route printed pages never show."""
    if twin is None:
        return pages
    return sorted(set(pages) | set(ocr_pages(layouts)))


def _on_ocr_pages(
    doc: Document | None, twin: Document | None, layouts: Sequence[PageLayout]
) -> Document | None:
    """``doc`` with its OCR pages taken from the reading of the text twin (whose other
    pages are blank); either alone when the other is missing."""
    if twin is None:
        return doc
    if doc is None:
        return twin
    ocr = set(ocr_pages(layouts))
    from_twin = {p.number: p for p in twin.pages if p.number in ocr}
    return doc.model_copy(update={"pages": [from_twin.get(p.number, p) for p in doc.pages]})


def _judge_prompt(not_covered: bool) -> tuple[str, str]:
    """(prompt version, system prompt) a fact is judged with: the not-covered prompt for a
    fact whose readings are all "not covered" (owner 2026-12-02, #42/#54), else judge-1."""
    if not_covered:
        return JUDGE_NOT_COVERED_PROMPT_VERSION, JUDGE_NOT_COVERED_SYSTEM
    return JUDGE_PROMPT_VERSION, JUDGE_SYSTEM


def _unruled_lines(
    model_cells: list[Candidate], layouts: list[PageLayout], rec: Reconciled
) -> list[ClauseCandidate]:
    """A model's table-cell proposal on a page WITHOUT drawn table rules, that the table
    verifier did not verify, is re-checked as a brochure line (app.recovery.labelled):
    the same claim - this label reads this value - under rules that need no ruling lines.
    The claimed column header is not trusted and not carried (it stays unproven). Ruled
    pages never take this path: their cells answer to the table rules alone."""
    by_page = {lay.number: lay for lay in layouts}
    settled = {(f.page, norm(f.label), norm(f.value)) for f in rec.facts}
    out: list[ClauseCandidate] = []
    for c in model_cells:
        lay = by_page.get(c.page)
        if lay is None or lay.ruled or (c.page, norm(c.label), norm(c.value)) in settled:
            continue
        out.append(ClauseCandidate(c.reader, c.page, c.label, c.value, "labelled", c.value))
    return out


def _unconfirmed(
    model_cells: Sequence[Candidate], rec: Reconciled, clause_verdicts: Sequence[ClauseVerdict]
) -> list[tuple[int, str]]:
    """(page, label) of every model proposal - table cell, brochure line or clause - that
    no check confirmed: not verified itself, and not the same claim (page, label, value)
    as a verified or conflicting reading (owner 2026-11-30). Such a proposal is never a
    value; it is kept as the page to check (coverage.proposal_items)."""
    settled: set[tuple[int, str, str]] = set()
    for f in (*rec.facts, *(f for pair in rec.conflicts for f in pair)):
        settled |= {(f.page, norm(f.label), norm(v)) for v in (f.value, *f.candidate_values)}
    for v in clause_verdicts:
        if v.status is Status.VERIFIED:
            c = v.candidate
            settled |= {(c.page, norm(c.anchor), norm(t)) for t in (c.text, c.value) if t}
    confirmed = {v.candidate for v in rec.verdicts if v.status is Status.VERIFIED}
    out: list[tuple[int, str]] = []
    for cell in model_cells:
        if cell in confirmed or (cell.page, norm(cell.label), norm(cell.value)) in settled:
            continue
        out.append((cell.page, cell.label))
    for v in clause_verdicts:
        c = v.candidate
        if v.status is Status.VERIFIED or not _model_only({c.source}):
            continue
        if any((c.page, norm(c.anchor), norm(t)) in settled for t in (c.text, c.value) if t):
            continue
        out.append((c.page, c.anchor))
    return out


def _open_proposals(
    layouts: list[PageLayout],
    model_cells: Sequence[Candidate],
    rec: Reconciled,
    clause_verdicts: Sequence[ClauseVerdict],
    read: tuple[list[VerifiedFact], list[ClauseFact]],
) -> tuple[list[CoverageItem], list[CoverageItem]]:
    """(unconfirmed, superseded): the model proposals no check confirmed as open items
    (D-062 #3), split by whether their row's printed value is shown verified (owner
    2026-12-02, #43: superseded - logged, never displayed). Call after the judge."""
    proposed = _unconfirmed(model_cells, rec, clause_verdicts)
    shown = _shown_rows(*read)
    on_shown = [(p, label) for p, label in proposed if (p, norm(label)) in shown]
    return (
        proposal_items(layouts, [p for p in proposed if p not in on_shown]),
        proposal_items(layouts, on_shown, superseded=True),
    )


def _shown_rows(facts: list[VerifiedFact], clauses: list[ClauseFact]) -> set[tuple[int, str]]:
    """(page, label) of every row whose printed value is shown verified or not covered
    (both keys, no open condition): an unconfirmed model proposal there is superseded
    (owner 2026-12-02, PROGRESS §4 #43)."""
    out = {
        (vf.fact.page, norm(vf.fact.label))
        for vf in facts
        if not vf.is_governing_text and vf.presentable_as_verified
    }
    for c in clauses:
        if c.presentable_as_verified:
            out |= {(c.page, norm(t)) for t in (c.evidence.anchor, c.evidence.label) if t}
    return out


def _governing(
    facts: list[VerifiedFact],
    clauses: list[ClauseFact],
    layouts: list[PageLayout],
    *,
    sbc: bool = False,
) -> None:
    """P1-01: context printed elsewhere in the document (see governing.py). ``sbc``: on
    the federal form a sentence that only says where to read more holds nothing."""
    all_units = units(layouts)
    excluded = exclusion_items(all_units, layouts)
    complete = not scanned_pages(layouts)  # lane X: a page without text proves nothing absent
    items: list[tuple[VerifiedFact | ClauseFact, str, list[str]]] = [
        (
            vf,
            " ".join((*vf.fact.group_labels, vf.fact.label)),
            [vf.fact.value, *vf.restrictions, *vf.footnotes],
        )
        for vf in facts
        if not vf.is_governing_text
    ]
    items += [
        (c, c.evidence.anchor, [c.evidence.text, *c.restrictions, *c.footnotes]) for c in clauses
    ]
    starred = starred_pages(all_units, layouts) if sbc else frozenset()
    for fact, label, texts in items:
        page = fact.page if isinstance(fact, ClauseFact) else fact.fact.page
        g = resolve(
            texts=texts,
            label=label,
            all_units=all_units,
            n_pages=len(layouts),
            exclusions=excluded,
            page=page,
            pointers=sbc,
            starred=page in starred,
        )
        fact.context += [t for _p, t in g.context]
        fact.definitions += [t for _p, t in g.definitions]
        fact.possible_exclusions += [t for _p, t in g.exclusions]
        fact.open_conditions[:] = [c for c in fact.open_conditions if c not in g.conditions_remove]
        for c in g.conditions_add:
            if c not in fact.open_conditions and c != "cross_reference_located":
                fact.open_conditions.append(c)
        if isinstance(fact, VerifiedFact) and fact.open_conditions in _REFERENCE_ONLY:
            fact.outside_reference = _outside(fact, all_units, text_complete=complete)


_REFERENCE_ONLY = ([OpenCondition.EXTERNAL], [OpenCondition.CROSS_REFERENCE])


def _outside(
    vf: VerifiedFact, all_units: Sequence[Unit], *, text_complete: bool
) -> tuple[int, tuple[str, ...]] | None:
    """Lane X (owner 2026-12-12): the page and printed words of a reference-only fact's
    references when the code proves every one points outside this PDF; None otherwise (a
    footnote whose page is not known included)."""
    if len(vf.footnote_pages) != len(vf.footnotes):
        return None
    on_page = [vf.fact.value, *vf.restrictions]  # the row's own words: the fact's page
    texts = [(vf.fact.page, t) for t in on_page]
    texts += list(zip(vf.footnote_pages, vf.footnotes, strict=True))
    return outside_reference(texts, all_units, text_complete=text_complete)


def _unresolved(rec: Reconciled, gaps: dict[int, PageGaps]) -> list[Unresolved]:
    """Rows and pages left open, in the P0-02 states: a row nobody proposed a value for
    is ``not_extracted``; one whose proposals the verifier refused is ``rejected`` (with
    the rules); a scanned page is ``unresolved``; a ruled page without any table found
    is ``not_extracted``."""
    reasons: dict[tuple[int, str], set[str]] = {}
    for v in rec.verdicts:
        if v.status is not Status.VERIFIED:
            reasons.setdefault((v.candidate.page, norm(v.candidate.label)), set()).update(v.reasons)
    out: list[Unresolved] = []
    for page, g in gaps.items():
        if GapKind.NO_TEXT_LAYER in g.kinds:
            out.append(Unresolved(page, "", ItemState.UNRESOLVED, ("no_text_layer",)))
        if GapKind.TABLE_NOT_FOUND in g.kinds:
            out.append(Unresolved(page, "", ItemState.NOT_EXTRACTED, ("table_not_found",)))
        for label in dict.fromkeys(g.rows):
            why = tuple(sorted(reasons.get((page, norm(label)), set())))
            state = ItemState.REJECTED if why else ItemState.NOT_EXTRACTED
            out.append(Unresolved(page, label, state, why or ("not_proposed",)))
    for a, b in rec.conflicts:
        out.append(Unresolved(a.page, a.label, ItemState.CONFLICTING, (a.value, b.value)))
    return out


def _has_table(layout: PageLayout, docs: dict[str, Document]) -> bool:
    """The page has a table: drawn table rules (``PageLayout.ruled``) or a table any
    parser found on it."""
    n = layout.number
    return layout.ruled or any(n <= len(d.pages) and d.pages[n - 1].tables for d in docs.values())


def _mark_unavailable(ledger: Ledger, provider: str, exc: Exception) -> None:
    """A refusal (budget, auth, rate limit, unprocessable), a timeout, or an endpoint still
    overloaded after its retries (503/529): stop calling this
    provider for the rest of the document. What is already verified stays; the rest is
    "couldn't confirm" with its page."""
    status = getattr(exc, "status", None)
    if isinstance(exc, ProviderError) and (
        status in PROVIDER_REFUSED or status == 0 or status in OVERLOADED
    ):
        ledger.unavailable.add(provider)


def _answered(ledger: Ledger, batch: Sequence[int]) -> bool:
    """The last text call for exactly these pages returned a reply (fresh or saved)."""
    last = next(
        (e for e in reversed(ledger.entries) if e.stage == "text" and e.pages == tuple(batch)),
        None,
    )
    return last is not None and last.status in ("ok", "cached")


def _unusable(ledger: Ledger, batch: Sequence[int]) -> bool:
    """The last text call for exactly these pages came back, but as no usable answer."""
    last = next(
        (e for e in reversed(ledger.entries) if e.stage == "text" and e.pages == tuple(batch)),
        None,
    )
    return last is not None and last.detail in ("incomplete_generation", "schema_mismatch")


def _rule_off(code: CodeCheck) -> CodeCheck:
    """The code reading without the one problem an evaluation run skips
    (app.recovery.experiment; off by default, never in the product)."""
    off = experiment.rule_off()
    if off not in experiment.CODE_PROBLEMS or off not in code.problems:
        return code
    return CodeCheck(code.interpretations, [p for p in code.problems if p != off])


def _outcome_fixed(fact: VerifiedFact | ClauseFact) -> bool:
    """The fact stays couldn't confirm whatever a judge says: it keeps an open condition
    (``presentable_as_verified`` needs none, and nothing after the code reading removes
    one). Read after the code reading, which may settle an unproven column (bind).
    Except a table fact whose only open condition is its row's unproven governing cell:
    the judge's verdict decides whether it is shown as "found, not fully confirmed"
    (owner 2026-12-12, beta.1 lane L1; ``VerifiedFact.found_not_confirmed``), never
    verified."""
    return bool(fact.open_conditions) and not _yellow_candidate(fact)


def _yellow_candidate(fact: VerifiedFact | ClauseFact) -> bool:
    """A table fact whose only open condition is ``governing_text_unverified`` (L1), or a
    reference the code proved points outside this PDF (lane X; restrictions.yellow_kind)."""
    return (
        isinstance(fact, VerifiedFact)
        and not fact.is_governing_text
        and yellow_kind(fact.open_conditions, fact.outside_reference) is not None
    )


def _model_only(proposed_by: set[str]) -> bool:
    """Proposed by a model and by no reader (sorts after reader-found facts)."""
    return bool(proposed_by) and all(p.startswith(("text:", "visual:")) for p in proposed_by)


def _attempts(model: Any) -> int:
    """How many billable attempts one call may make (provider retry budget)."""
    config = getattr(model, "config", None)
    return int(getattr(config, "max_attempts", 1) or 1)
