"""What a document is and what its plan family is called, from its own print (WP6 rest).

No model is involved: the words, their size and their place on the page decide, and every
answer carries the printed lines it came from (the caller turns them into evidence spans).

* ``family_name``: the plan family's name as printed. On an SBC, the header the federal
  form prints between its title ("Summary of Benefits and Coverage: What this Plan Covers
  ...") and its first paragraph, left of "Coverage for:" (one or two lines: insurer and
  plan name). On any other document, its cover title - the largest print on the first page
  with text, letter-spaced capitals read as words - and only when the same words are
  printed again elsewhere in the document: a slogan in large print is not a name. A line
  right under the title joins it only when the title is printed again together with it.
  None when no name is proven; the caller then uses the neutral name, labelled not from the
  document (never a guessed one).
* ``classify``: SBC (the form's title on page 1) · certificate or ID card (a document of at
  most two pages whose cover title or first lines name an ID card, a certificate, proof or
  confirmation of coverage) · international student plan (a visa class - F-1, J-1, M-1,
  "F and J" visa -, visa holders or international students on the first page with text) ·
  travel medical plan (travel, trips, abroad there) · marketing brochure (only a cover
  title) · unknown. Checked in that order: an SBC for J-1 visa holders is an SBC, and a
  student plan that mentions trips is a student plan.
* ``scanned_pages``: pages that are an image with no text layer (fewer words than
  ``gaps.MIN_WORDS``, the same bar under which the verifier cannot check a page, and at
  least half the page covered by images). A blank page is not scanned. A page whose words
  come from local OCR (app.recovery.ocr) is still scanned. A document whose every page is
  scanned is unknown (``no_text_layer``).
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass
from statistics import median

from app.reconcile.layout import PageLayout, Word, norm
from app.recovery.gaps import MIN_WORDS
from app.recovery.labelled import _rows
from app.schemas.extraction import DocumentKind, KindRule
from app.schemas.plans import NEUTRAL_FAMILY_NAME, FamilyNameRule

Box4 = tuple[float, float, float, float]  # x0, top, x1, bottom

__all__ = [
    "NEUTRAL_FAMILY_NAME",
    "Box4",
    "FamilyName",
    "Kind",
    "classify",
    "family_name",
    "scanned_pages",
]

SCANNED_IMAGE_COVER = 0.5  # share of the page an image covers on a scanned page
TITLE_RATIO = 1.4  # a cover title is at least this much larger than the page's usual print
TITLE_SLACK = 1.0  # points: words this close to the largest size are the title's
MAX_NAME_WORDS = 14
MAX_TITLE_EXTENSIONS = 2
SBC_HEADER_ROWS = 6  # the form's header sits within this many lines under its title
CERTIFICATE_MAX_PAGES = 2
CERTIFICATE_FIRST_ROWS = 8
LETTER_RUN = 3  # this many single letters in a row are one letter-spaced word

_SYMBOL = re.compile(r"^[®™℠©]+$")
_SBC_TITLE = ("summaryofbenefitsandcoverage", "whatthisplancovers")
_SBC_FIRST_PARAGRAPH = ("thesummaryofbenefitsandcoverage", "importantquestions")
_CERTIFICATE = re.compile(
    r"\b(?:member\s+)?id(?:entification)?\s+card\b"
    r"|\bcertificate\s+of\s+(?:insurance|coverage)\b"
    r"|\b(?:proof|confirmation|evidence)\s+of\s+(?:insurance|coverage)\b",
    re.I,
)
_VISA_CLASS = r"(?:[FJM]-?1|[FJM]\s*(?:and|&|or|/)\s*[FJM])"
_STUDENT = re.compile(
    rf"\b{_VISA_CLASS}\b(?:[\s,&()]+(?:(?:and|or)\s+)?{_VISA_CLASS}\b)*[\s,&()]*"
    r"(?:visas?|students?|scholars?)\b"
    r"|\bvisa\s+holders?\b"
    r"|\binternational\s+students?\b",
    re.I,
)
_TRAVEL = re.compile(
    r"\btravel(?:s|l?ing|l?ed|l?ers?)?\b|\btrips?\b|\bmulti-?trip|\babroad\b",
    re.I,
)


@dataclass(frozen=True)
class FamilyName:
    """A printed plan family name: its text, the rule that found it, and its printed lines
    (one box per line) on ``page``."""

    text: str
    rule: FamilyNameRule
    page: int
    rows: tuple[Box4, ...]


@dataclass(frozen=True)
class Kind:
    """The document's kind, the rule that decided it, and the printed lines that did (one
    box per line on ``page``; none for unknown)."""

    kind: DocumentKind
    rule: KindRule
    page: int = 0
    rows: tuple[Box4, ...] = ()


def _box(words: Sequence[Word]) -> Box4:
    return (
        min(w.box.x0 for w in words),
        min(w.box.top for w in words),
        max(w.box.x1 for w in words),
        max(w.box.bottom for w in words),
    )


def _size(w: Word) -> float:
    return w.box.bottom - w.box.top


def _words(words: Sequence[Word]) -> list[str]:
    """The printed words of one line as read: a run of three or more single letters
    ("Q U I L L", letter-spaced capitals) is one word."""
    out: list[str] = []
    run: list[str] = []

    def flush() -> None:
        out.extend(["".join(run)] if len(run) >= LETTER_RUN else run)
        run.clear()

    for w in words:
        if len(w.text) == 1 and w.text.isalpha():
            run.append(w.text)
            continue
        flush()
        out.append(w.text)
    flush()
    return out


def _tokens(words: Sequence[Word]) -> list[str]:
    """Comparison tokens of one line (``_words``, then ``norm``; symbols such as ® drop)."""
    return [k for t in _words(words) if (k := norm(t))]


def _shown(words: Sequence[Word]) -> str:
    """The printed words as one name, a trademark sign kept on its word."""
    parts: list[str] = []
    for t in _words(words):
        if _SYMBOL.match(t) and parts:
            parts[-1] += t
        else:
            parts.append(t)
    return " ".join(parts)


def _with_marks(layout: PageLayout, line: Sequence[Word]) -> list[Word]:
    """The line's words with the marks printed between them ("+", "&"), in order."""
    x0, top, x1, bottom = _box(line)
    inside = [
        m
        for m in layout.marks
        if x0 < m.box.cx < x1 and top - 1 <= (m.box.top + m.box.bottom) / 2 <= bottom + 1
    ]
    return sorted([*line, *inside], key=lambda w: w.box.x0)


def _usual_size(layout: PageLayout) -> float:
    """The page's usual print size: the median over its printed characters."""
    return median(_size(w) for w in layout.words for _ in w.text)


def _first_text_page(layouts: Sequence[PageLayout]) -> PageLayout | None:
    return next((lay for lay in sorted(layouts, key=lambda lay: lay.number) if lay.words), None)


# ----------------------------------------------------------------------------- SBC


def _sbc_title(layout: PageLayout) -> int | None:
    """Index of the SBC form's title line among the first lines of page 1."""
    rows = _rows(layout)
    for i, row in enumerate(rows[:3]):
        key = "".join(w.key for w in row)
        if all(part in key for part in _SBC_TITLE):
            return i
    return None


def _sbc_name(layout: PageLayout) -> FamilyName | None:
    rows = _rows(layout)
    t = _sbc_title(layout)
    if t is None:
        return None
    end = next(
        (
            i
            for i in range(t + 1, min(len(rows), t + 1 + SBC_HEADER_ROWS))
            if "".join(w.key for w in rows[i]).startswith(_SBC_FIRST_PARAGRAPH)
        ),
        None,
    )
    if end is None:
        return None
    header = rows[t + 1 : end]
    cuts = [
        row[i].box.x0
        for row in header
        for i in range(len(row) - 1)
        if row[i].key == "coverage" and row[i + 1].key == "for"
    ]
    cut = min(cuts, default=layout.width + 1)
    lines = [[w for w in row if w.box.x1 < cut - 1] for row in header]
    lines = [ln for ln in lines if ln and any(c.isalpha() for w in ln for c in w.text)]
    words = [w for ln in lines for w in ln]
    if not words or len(words) > 3 * MAX_NAME_WORDS:
        return None
    text = " ".join(_shown(_with_marks(layout, ln)) for ln in lines)
    return FamilyName(
        text, FamilyNameRule.SBC_HEADER, layout.number, tuple(_box(ln) for ln in lines)
    )


# ----------------------------------------------------------------------------- cover title


def _title_lines(layout: PageLayout) -> tuple[list[list[Word]], list[list[Word]]]:
    """(the cover title's lines - the largest print, adjacent lines of it, only those
    words -, up to two lines printed right under it). Empty when the page has no print
    clearly larger than its usual print."""
    if not layout.words:
        return [], []
    big = max(_size(w) for w in layout.words)
    if big < TITLE_RATIO * _usual_size(layout):
        return [], []
    rows = _rows(layout)
    title: list[list[Word]] = []
    last = -1
    for i, row in enumerate(rows):
        words = [w for w in row if _size(w) >= big - TITLE_SLACK]
        if not words:
            continue
        if title and min(w.box.top for w in words) - max(w.box.bottom for w in title[-1]) > (
            big / 2
        ):
            break  # the next large print is elsewhere on the page
        title.append(words)
        last = i
    under: list[list[Word]] = []
    bottom = max(w.box.bottom for w in title[-1])
    for row in rows[last + 1 :]:
        if len(under) == MAX_TITLE_EXTENSIONS or min(w.box.top for w in row) - bottom > big / 2:
            break
        if any(_size(w) >= big - TITLE_SLACK for w in row):
            break
        under.append(row)
        bottom = max(w.box.bottom for w in row)
    return title, under


def _printed_again(tokens: list[str], stream: list[str]) -> bool:
    n = len(tokens)
    return n > 0 and any(stream[i : i + n] == tokens for i in range(len(stream) - n + 1))


def _cover_name(layouts: Sequence[PageLayout]) -> FamilyName | None:
    first = _first_text_page(layouts)
    if first is None:
        return None
    title, under = _title_lines(first)
    if not title:
        return None
    used = {id(w) for ln in (*title, *under) for w in ln}
    stream = [
        t
        for lay in sorted(layouts, key=lambda lay: lay.number)
        for row in _rows(lay)
        for t in _tokens([w for w in row if id(w) not in used])
    ]
    best: list[list[Word]] | None = None
    for k in range(len(under) + 1):
        lines = [*title, *under[:k]]
        tokens = [t for ln in lines for t in _tokens(ln)]
        if len(tokens) > MAX_NAME_WORDS or not any(c.isalpha() for t in tokens for c in t):
            break
        if _printed_again(tokens, stream):
            best = lines
    if best is None:
        return None
    text = " ".join(_shown(_with_marks(first, ln)) for ln in best)
    return FamilyName(
        text, FamilyNameRule.COVER_TITLE, first.number, tuple(_box(ln) for ln in best)
    )


def family_name(layouts: Sequence[PageLayout]) -> FamilyName | None:
    """The plan family's printed name (module docstring), or None when none is proven."""
    page_one = next((lay for lay in layouts if lay.number == 1), None)
    if page_one is not None and _sbc_title(page_one) is not None:
        return _sbc_name(page_one)  # an SBC's name is its header, never a cover title
    return _cover_name(layouts)


# ----------------------------------------------------------------------------- kind


def scanned_pages(layouts: Sequence[PageLayout]) -> list[int]:
    """Image-only pages; a page read by local OCR (``layout.ocr``) is still one."""
    return sorted(
        lay.number
        for lay in layouts
        if lay.ocr or (len(lay.words) < MIN_WORDS and lay.image_cover >= SCANNED_IMAGE_COVER)
    )


def _find(rows: Sequence[Sequence[Word]], pattern: re.Pattern[str]) -> Box4 | None:
    """The words printing ``pattern`` on the first line (reading order) that prints it."""
    for row in rows:
        starts, pos = [], 0
        for w in row:
            starts.append(pos)
            pos += len(w.text) + 1
        m = pattern.search(" ".join(w.text for w in row))
        if m is not None:
            hit = [
                w
                for w, s in zip(row, starts, strict=True)
                if s < m.end() and s + len(w.text) > m.start()
            ]
            return _box(hit)
    return None


def classify(layouts: Sequence[PageLayout]) -> Kind:
    """The document's kind (module docstring)."""
    ordered = sorted(layouts, key=lambda lay: lay.number)
    if ordered and scanned_pages(ordered) == [lay.number for lay in ordered]:
        return Kind(DocumentKind.UNKNOWN, KindRule.NO_TEXT_LAYER)
    page_one = ordered[0] if ordered and ordered[0].number == 1 else None
    if page_one is not None and (t := _sbc_title(page_one)) is not None:
        row = _rows(page_one)[t]
        return Kind(DocumentKind.SBC, KindRule.SBC_FORM_TITLE, 1, (_box(row),))
    first = _first_text_page(ordered)
    if first is None:
        return Kind(DocumentKind.UNKNOWN, KindRule.NO_RULE)
    title, _ = _title_lines(first)
    rows = _rows(first)
    checks: list[tuple[DocumentKind, KindRule, Sequence[Sequence[Word]], re.Pattern[str]]] = []
    if len(ordered) <= CERTIFICATE_MAX_PAGES:
        checks.append(
            (
                DocumentKind.CERTIFICATE_OR_ID_CARD,
                KindRule.CERTIFICATE_TITLE,
                [*title, *rows[:CERTIFICATE_FIRST_ROWS]],
                _CERTIFICATE,
            )
        )
    checks += [
        (DocumentKind.INTERNATIONAL_STUDENT, KindRule.STUDENT_WORDS, rows, _STUDENT),
        (DocumentKind.TRAVEL_MEDICAL, KindRule.TRAVEL_WORDS, rows, _TRAVEL),
    ]
    for kind, rule, where, pattern in checks:
        if (hit := _find(where, pattern)) is not None:
            return Kind(kind, rule, first.number, (hit,))
    if title:
        return Kind(
            DocumentKind.MARKETING_BROCHURE,
            KindRule.COVER_TITLE,
            first.number,
            tuple(_box(ln) for ln in title),
        )
    return Kind(DocumentKind.UNKNOWN, KindRule.NO_RULE)
