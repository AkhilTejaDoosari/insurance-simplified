"""Scanned pages read by local OCR, and the rule that keeps doubtful OCR out of VERIFIED.

A scanned page (identity rule ``scanned_pages``: no text layer, mostly image) is read by
the local OCR engine (app.parsing.ocr, in the parser sandbox) and its words take the
place of the empty text layer (``layout.ocr_layout``). From there every check is the one
a printed page gets - the verifier, the code reading and row checks, the judge where the
normal path uses one - on the OCR words. Two things are added, both fail-closed:

* a doubtful OCR word (a character below ``MIN_OCR_CONFIDENCE``, or ink no text was read
  in) is UNREADABLE in the layout: it never matches a value, label or header;
* ``hold_doubtful``: a fact on an OCR page whose value (its whole cell), label, column
  header or level and person columns include any doubtful word, or whose printed texts
  (group labels and context lines included) carry the twin's doubt mark, gets the open condition
  ``ocr_low_confidence`` and can never be shown as verified ("couldn't confirm", with its
  page).

The table readers read OCR pages from a text twin of the document (app.parsing.ocr
``rendition``: the OCR words printed as text, other pages blank); what they return is
only a candidate, verified against the OCR words like any reader's cell.

Native text-layer pages are never sent to OCR and never change.

``CloudOcr`` (D-089, ENGINE_CLOUD_OCR=google) reads the same scanned pages with Google
Document AI instead: only each page's rendered image leaves the engine, the words come back
in the same form (text, box, confidence) and every rule above applies unchanged. Each read
first reserves its pages against a monthly page ledger capped inside Document AI's free
tier; a read the cap refuses, or one that fails, leaves the pages unread.
"""

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Protocol

from app.core.config import cloud_ocr, cloud_ocr_pages
from app.parsing.ocr import DOUBT_MARK, ENGINE_NAME, OcrPage, engine_version
from app.parsing.sandbox import ocr_isolated
from app.reconcile.layout import UNREADABLE, PageLayout
from app.recovery.budget import BudgetExceededError, SpendLedger
from app.recovery.clauses import ClauseFact
from app.recovery.restrictions import VerifiedFact

Box4 = tuple[float, float, float, float]

OCR_DOUBT = "ocr_low_confidence"


@dataclass(frozen=True)
class OcrRead:
    pages: list[OcrPage]
    # the readers' text twin of the document (app.parsing.ocr.rendition): the OCR pages
    # as text, every other page blank
    rendition: bytes


class PageOcr(Protocol):
    """Reads the given pages' images; None when it could not (nothing is then read)."""

    name: str
    version: str

    def read(self, pdf: bytes, pages: list[int]) -> OcrRead | None: ...


class SandboxOcr:
    """The local OCR engine, in the parser sandbox (app.parsing.sandbox.ocr_isolated)."""

    name = ENGINE_NAME

    def __init__(self) -> None:
        self.version = engine_version()

    def read(self, pdf: bytes, pages: list[int]) -> OcrRead | None:
        result = ocr_isolated(pdf, pages)
        if result.pages is None or result.rendition is None:
            return None
        return OcrRead([OcrPage.from_json(p) for p in result.pages], result.rendition)


def utc_month() -> str:
    """This month in UTC: the cloud OCR page ledger counts per month (Google's free tier)."""
    from datetime import UTC, datetime  # noqa: PLC0415

    return datetime.now(UTC).strftime("%Y-%m")


class CloudOcr:
    """Scanned pages' images read by Google Document AI, in the parser sandbox
    (app.parsing.cloud_ocr through ``ocr_isolated``). Every read reserves its pages first
    against ``ledger`` (pages, not dollars: one per page image sent, per UTC month)."""

    name = "docai"

    def __init__(self, version: str, ledger: SpendLedger) -> None:
        self.version = version
        self.ledger = ledger
        self.refusal = ""

    def read(self, pdf: bytes, pages: list[int]) -> OcrRead | None:
        try:
            self.ledger.reserve(float(len(pages)), "docai pages")
        except BudgetExceededError:
            self.refusal = "cloud_ocr_monthly_pages_used"
            return None
        result = ocr_isolated(pdf, pages, reader_name="docai")
        if result.pages is None or result.rendition is None:
            self.refusal = result.failure.value if result.failure else "cloud_ocr_failed"
            return None
        return OcrRead([OcrPage.from_json(p) for p in result.pages], result.rendition)


def cloud_ocr_reader() -> CloudOcr | None:
    """The cloud OCR reader when ENGINE_CLOUD_OCR=google and Document AI, the monthly page
    cap and its ledger are all configured; otherwise None (nothing is sent anywhere)."""
    from app.providers.docai import DocAiConfig  # noqa: PLC0415

    if cloud_ocr() != "google":
        return None
    config = DocAiConfig.from_env()
    cap, ledger = cloud_ocr_pages()
    if config is None or cap is None:
        return None
    return CloudOcr(config.version, SpendLedger(ledger, float(cap), daily=True, today=utc_month))


def _doubtful(layout: PageLayout | None, box: Box4 | None) -> bool:
    """Any doubtful OCR word inside ``box`` (the evidence rule: its centre inside, the
    words ``present.span_of`` shows), or a box on an OCR page that is missing."""
    if layout is None or not layout.ocr:
        return False
    if box is None:
        return True
    x0, top, x1, bottom = box
    return any(
        w.doubtful
        for w in layout.words
        if x0 - 1 <= w.box.cx <= x1 + 1 and top - 1 <= (w.box.top + w.box.bottom) / 2 <= bottom + 1
    )


def _fact_boxes(vf: VerifiedFact) -> Iterable[tuple[int, Box4 | None]]:
    f = vf.fact
    yield f.page, f.value_box
    yield f.page, f.cell_box
    yield f.page, f.label_box
    yield f.header_page, f.header_box
    for cell in vf.binding.cells:
        for column in cell:
            yield f.page, column.box


def _clause_boxes(cf: ClauseFact) -> Iterable[tuple[int, Box4 | None]]:
    e = cf.evidence
    yield e.pages[0], e.anchor_box
    yield from zip(e.pages, e.text_boxes, strict=False)
    if e.lead_in:
        yield e.lead_in_page, e.lead_in_box
    for cell in cf.binding.cells:
        for column in cell:
            yield cf.page, column.box


def _fact_texts(vf: VerifiedFact) -> Iterable[str]:
    f = vf.fact
    return (f.label, *f.group_labels, f.header, f.value, *vf.restrictions, *vf.footnotes)


def _clause_texts(cf: ClauseFact) -> Iterable[str]:
    e = cf.evidence
    return (e.anchor, e.text, e.column, *e.governing, e.heading, e.lead_in)


def _marked(texts: Iterable[str]) -> bool:
    """A doubtful OCR word, as the readers' text twin prints it, inside the text: a label,
    group label or context line the boxes above do not cover."""
    return any(DOUBT_MARK in t or UNREADABLE in t for t in texts)


def hold_doubtful(
    facts: Sequence[VerifiedFact], clauses: Sequence[ClauseFact], layouts: Mapping[int, PageLayout]
) -> int:
    """Open ``ocr_low_confidence`` on every fact whose printed words on an OCR page
    include a doubtful one; returns how many were held. A fact on printed pages only is
    never touched."""
    held = 0
    ocr = {n for n, lay in layouts.items() if lay.ocr}
    items: list[tuple[VerifiedFact | ClauseFact, list[tuple[int, Box4 | None]], Iterable[str]]] = [
        *((vf, list(_fact_boxes(vf)), _fact_texts(vf)) for vf in facts),
        *((cf, list(_clause_boxes(cf)), _clause_texts(cf)) for cf in clauses),
    ]
    for item, boxes, texts in items:
        on_ocr = any(page in ocr for page, _ in boxes)
        if any(_doubtful(layouts.get(page), box) for page, box in boxes) or (
            on_ocr and _marked(texts)
        ):
            if OCR_DOUBT not in item.open_conditions:
                item.open_conditions.append(OCR_DOUBT)
                held += 1
    return held


def ocr_pages(layouts: Iterable[PageLayout]) -> list[int]:
    """The pages whose words come from OCR."""
    return sorted(lay.number for lay in layouts if lay.ocr)


__all__ = [
    "OCR_DOUBT",
    "CloudOcr",
    "OcrRead",
    "PageOcr",
    "SandboxOcr",
    "cloud_ocr_reader",
    "hold_doubtful",
    "ocr_pages",
]
