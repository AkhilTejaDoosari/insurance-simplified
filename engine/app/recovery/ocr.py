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
"""

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Protocol

from app.parsing.ocr import DOUBT_MARK, ENGINE_NAME, OcrPage, engine_version
from app.parsing.sandbox import ocr_isolated
from app.reconcile.layout import UNREADABLE, PageLayout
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


HIDDEN_TEXT = "hidden_text"  # D-090 item 1a: a fact's printed words include a hidden word


def _hidden(layout: PageLayout | None, box: Box4 | None) -> bool:
    """Any hidden word (app.parsing.hidden) inside ``box``, as ``_doubtful`` reads it."""
    if layout is None or not layout.hidden or box is None:
        return False
    x0, top, x1, bottom = box
    return any(
        w.hidden
        for w in layout.words
        if x0 - 1 <= w.box.cx <= x1 + 1 and top - 1 <= (w.box.top + w.box.bottom) / 2 <= bottom + 1
    )


def hold_hidden(
    facts: Sequence[VerifiedFact], clauses: Sequence[ClauseFact], layouts: Mapping[int, PageLayout]
) -> int:
    """Open ``hidden_text`` on every fact whose printed words (its boxes, or its texts on a
    page with hidden words) include a word the page does not show; returns how many."""
    held = 0
    hidden = {n for n, lay in layouts.items() if lay.hidden}
    if not hidden:
        return 0
    items: list[tuple[VerifiedFact | ClauseFact, list[tuple[int, Box4 | None]], Iterable[str]]] = [
        *((vf, list(_fact_boxes(vf)), _fact_texts(vf)) for vf in facts),
        *((cf, list(_clause_boxes(cf)), _clause_texts(cf)) for cf in clauses),
    ]
    for item, boxes, texts in items:
        on_hidden = any(page in hidden for page, _ in boxes)
        if any(_hidden(layouts.get(page), box) for page, box in boxes) or (
            on_hidden and any(UNREADABLE in t for t in texts)
        ):
            if HIDDEN_TEXT not in item.open_conditions:
                item.open_conditions.append(HIDDEN_TEXT)
                held += 1
    return held


def ocr_pages(layouts: Iterable[PageLayout]) -> list[int]:
    """The pages whose words come from OCR."""
    return sorted(lay.number for lay in layouts if lay.ocr)


__all__ = [
    "HIDDEN_TEXT",
    "OCR_DOUBT",
    "OcrRead",
    "PageOcr",
    "SandboxOcr",
    "hold_doubtful",
    "hold_hidden",
    "ocr_pages",
]
