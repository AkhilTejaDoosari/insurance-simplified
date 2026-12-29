"""The PDF's own geometry for one page: words with boxes and the ruling lines drawn on it.

This is the source the reconciler checks candidates against. It is read straight from
the PDF's text layer and vector graphics (pdfplumber is used only as a PDF object
reader here, not as a table parser), so it is independent of every candidate reader's
table reconstruction.
"""

import io
import itertools
import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

import pdfplumber

from app.parsing.hidden import TINY, HiddenChar, hidden_chars

if TYPE_CHECKING:
    from app.parsing.ocr import OcrPage

MIN_RULE = 20.0  # shorter strokes are decoration, not cell borders
UNDERLINE_GAP = 3.5  # a stroke this close under a word and no wider than it is an underline
# OCR (scanned pages): a word whose least certain character is below this is doubtful. A
# doubtful word keeps its place on the page but is printed as UNREADABLE with a key no
# comparison form can contain, so no value, label or header can be matched across it.
MIN_OCR_CONFIDENCE = 0.95
UNREADABLE = "\ufffd"


def norm(text: str) -> str:
    """Comparison form: lower case, letters, digits, $ and % only. Robust to the
    whitespace, hyphenation and line-break differences between readers."""
    return re.sub(r"[^0-9a-z$%]", "", text.lower())


@dataclass(frozen=True)
class Box:
    x0: float
    top: float
    x1: float
    bottom: float

    @property
    def cx(self) -> float:
        return (self.x0 + self.x1) / 2

    def union(self, other: "Box") -> "Box":
        return Box(
            min(self.x0, other.x0),
            min(self.top, other.top),
            max(self.x1, other.x1),
            max(self.bottom, other.bottom),
        )


@dataclass(frozen=True)
class Word:
    text: str
    key: str
    box: Box
    # OCR words only (a scanned page read by app.parsing.ocr): the lowest probability the
    # recogniser gave any of the word's characters. None for a printed text-layer word.
    confidence: float | None = None
    # D-090 item 1a: why the renderer would not show the word ("near_background",
    # "tiny_font", ...; app.parsing.hidden), "" for a visible word. A hidden word is kept
    # as UNREADABLE, like a doubtful OCR word: nothing it says is ever matched.
    hidden: str = ""

    @property
    def doubtful(self) -> bool:
        """An OCR word below MIN_OCR_CONFIDENCE (or unread ink): never read as text."""
        return self.confidence is not None and self.confidence < MIN_OCR_CONFIDENCE


@dataclass(frozen=True)
class Drawn:
    """Something drawn on the page that is not a word (D-136, the empty-cell proof): an
    ``image``, a ``curve``, a stroked ``line`` (a stroked rectangle gives its four sides), a
    filled rectangle (``fill``; ``light`` when its colour is known and not dark: a cell's
    background), an annotation (``annot``) or a path pdfplumber reports neither stroked
    nor filled (``shape``)."""

    kind: str
    box: Box
    light: bool = False


@dataclass(frozen=True)
class Rule:
    """A horizontal (y, a..b along x) or vertical (x, a..b along y) line."""

    at: float
    a: float
    b: float


@dataclass
class PageLayout:
    number: int
    width: float
    height: float
    words: list[Word]
    h_rules: list[Rule] = field(default_factory=list)
    v_rules: list[Rule] = field(default_factory=list)
    # Dark filled bands (x0, top, x1, bottom): white header text on a coloured bar. Not
    # cell borders - table verification never reads them (R8 was rejected); the prose
    # path uses them only to tell a header line from the clause text in the same cell.
    bands: list[tuple[float, float, float, float]] = field(default_factory=list)
    # Share of the page area images cover (0..1): with almost no words, a scanned page.
    image_cover: float = 0.0
    # Printed words with no comparison form ("+", "&", "(+"): never matched or verified,
    # kept only so a printed name is shown with them (identity.family_name).
    marks: list[Word] = field(default_factory=list)
    # Bullet glyphs ("\u2022", the Symbol font's private-use bullet ...): printed list
    # markers. They have no comparison form, so they are not words (page text and spans
    # are unchanged); only a bullet list reader uses them (app.recovery.sbc_lists).
    bullets: list[Box] = field(default_factory=list)
    # "" for a page read from its text layer; the OCR engine and version for a scanned page
    # whose words come from local OCR (ocr_layout): its words carry a confidence each.
    ocr: str = ""
    # D-090 item 1a: the hidden words (their own text, why hidden), for the instructions
    # check only (app.recovery.instructions); in ``words`` they are UNREADABLE
    hidden: list[tuple[str, str]] = field(default_factory=list)
    # D-136: every drawn object of the page (``_drawn``), read from the PDF's own objects;
    # None when the page was not read that way (an OCR page, a hand-built layout): then
    # nothing can be proven absent from a box
    drawn: list[Drawn] | None = None

    @property
    def ruled(self) -> bool:
        return len(self.h_rules) >= 3 and len(self.v_rules) >= 2

    def h_rule_between(self, x: float, y_a: float, y_b: float, tol: float = 1.5) -> bool:
        lo, hi = sorted((y_a, y_b))
        return any(r.a - 1 <= x <= r.b + 1 and lo + tol < r.at < hi - tol for r in self.h_rules)

    def v_strip(self, x: float, y: float) -> tuple[float, float] | None:
        """The column strip around x at height y, bounded by vertical rules."""
        left = [r.at for r in self.v_rules if r.at <= x + 0.5 and r.a - 1 <= y <= r.b + 1]
        right = [r.at for r in self.v_rules if r.at >= x - 0.5 and r.a - 1 <= y <= r.b + 1]
        if not left or not right:
            return None
        return max(left), min(right)

    def v_rule_through(self, box: Box, below: float, tol: float = 2.0, pad: float = 10.0) -> bool:
        """A vertical rule starts within ``pad`` below ``box`` (cell padding) inside its
        x-range and continues downwards: the box is a spanning header over several columns."""
        return any(
            box.x0 + tol < r.at < box.x1 - tol and r.a <= below + pad and r.b >= below + pad
            for r in self.v_rules
        )


# printed list markers: bullet, black circle, small and large squares, white bullet,
# triangular bullet, hyphen bullet, and the Symbol/Wingdings private-use bullets
BULLETS = frozenset("\u2022\u25cf\u25aa\u25a0\u25e6\u2023\u2043\uf0b7\uf0a7")
THIN = 2.5  # a filled rectangle this thin is a drawn border, not a background


# a linked word's underline also runs under the space printed after it (dbd77c91 p2:
# "Preventive " ends 3.4 pt past the word): up to this share of the word's height
TRAILING_SPACE = 0.35
# a link's underline is drawn inside the word's box, above its bottom: up to this share of
# the word's height (a bold 12 pt header, 3.2 pt above it; live test 2026-12-29, D-168)
UNDERLINE_RISE = 0.3


def _is_underline(y: float, a: float, b: float, words: list[Word]) -> bool:
    above = [
        w
        for w in words
        if -max(2.5, UNDERLINE_RISE * (w.box.bottom - w.box.top))
        <= y - w.box.bottom
        <= UNDERLINE_GAP
        and w.box.x1 > a - 1
        and w.box.x0 < b + 1
    ]
    if not above:
        return False
    last = max(above, key=lambda w: w.box.x1).box
    space = max(3.0, TRAILING_SPACE * (last.bottom - last.top))
    return min(w.box.x0 for w in above) - 3 <= a and b <= last.x1 + space


DARK = 0.55  # fill luminance below this reads as a solid band, not a page tint


def _luminance(color: Any) -> float | None:
    """Luminance of a pdfplumber fill colour (gray, RGB or CMYK); None when unknown."""
    try:
        c = [float(x) for x in color] if isinstance(color, (list, tuple)) else [float(color)]
    except (TypeError, ValueError):
        return None
    if len(c) == 1:
        return c[0]
    if len(c) == 3:
        return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]
    if len(c) == 4:
        r, g, b = ((1 - c[i]) * (1 - c[3]) for i in range(3))
        return 0.299 * r + 0.587 * g + 0.114 * b
    return None


def _is_dark(color: Any) -> bool:
    """A fill colour below DARK; unknown -> not dark."""
    lum = _luminance(color)
    return lum is not None and lum < DARK


def _is_light(color: Any) -> bool:
    """A fill colour known to be at least DARK; unknown -> not light (fail closed)."""
    lum = _luminance(color)
    return lum is not None and lum >= DARK


def _bands(page: Any) -> list[tuple[float, float, float, float]]:
    out = []
    for r in page.rects:
        x0, x1, top, bottom = (float(r[k]) for k in ("x0", "x1", "top", "bottom"))
        if r.get("fill") and _is_dark(r.get("non_stroking_color")):
            if x1 - x0 >= MIN_RULE and bottom - top > THIN:
                out.append((x0, top, x1, bottom))
    return out


ROW_BAR = 3.5  # a filled bar up to this thick may be a row border (rule C, see _row_bars)
CORNER = 1.0  # rule C: a column rule stops / starts this close to the bar's top / bottom
UNDERLINE_END = 1.5  # rule D: a stroke end this close to a column rule meets it


def _meets_rule(v: list[Rule], x: float, y: float) -> bool:
    """A drawn vertical rule at x (within UNDERLINE_END) covers height y."""
    return any(
        abs(r.at - x) <= UNDERLINE_END and r.a - UNDERLINE_END <= y <= r.b + UNDERLINE_END
        for r in v
    )


def _corner(v: list[Rule], x: float, top: float, bottom: float) -> bool:
    """Rule C: at x a column rule stops at the bar's top and one starts again at its
    bottom (within CORNER), and none runs through the bar."""
    here = [r for r in v if abs(r.at - x) <= CORNER]
    stops = any(abs(r.b - top) <= CORNER and r.a < top for r in here)
    starts = any(abs(r.a - bottom) <= CORNER and r.b > bottom for r in here)
    through = any(r.a < top - CORNER and r.b > bottom + CORNER for r in here)
    return stops and starts and not through


def _row_bars(bars: list[tuple[float, float, float, float]], v: list[Rule]) -> list[Rule]:
    """Rule C (lane L5): a filled bar thicker than THIN and at most ROW_BAR is a row
    border between two column rules when, at both of those rules, the page's vertical
    rules stop at the bar's top and start again at its bottom (within CORNER) and none
    runs through it: the bar closes the cells above and opens the cells below. A band
    the rules run through is a background (R8: band edges are never borders).

    ``bars`` are the drawn pieces (x0, top, x1, bottom); pieces of one height that touch
    (a bar drawn per cell, a small square over each rule crossing) are one bar. ``v`` are
    the drawn vertical rules before merging, so a rule drawn twice cannot hide a corner."""
    out: list[Rule] = []
    runs: list[list[float]] = []
    for x0, top, x1, bottom in sorted(bars, key=lambda b: (round(b[1], 1), b[0])):
        last = runs[-1] if runs else None
        if (
            last is not None
            and abs(last[1] - top) < 0.3
            and abs(last[3] - bottom) < 0.3
            and x0 <= last[2] + 1
        ):
            last[2] = max(last[2], x1)
        else:
            runs.append([x0, top, x1, bottom])
    for x0, top, x1, bottom in runs:
        if not THIN < bottom - top <= ROW_BAR:
            continue
        at_bar = [
            r
            for r in v
            if x0 - CORNER <= r.at <= x1 + CORNER and r.a - CORNER <= bottom and r.b + CORNER >= top
        ]
        xs: list[float] = []
        for r in sorted(at_bar, key=lambda r: r.at):
            if not xs or r.at - xs[-1] > CORNER:
                xs.append(r.at)
        for left, right in itertools.pairwise(xs):
            if (
                right - left >= MIN_RULE
                and _corner(at_bar, left, top, bottom)
                and _corner(at_bar, right, top, bottom)
            ):
                out.append(Rule((top + bottom) / 2, left, right))
    return out


def _rules(page: Any, words: list[Word]) -> tuple[list[Rule], list[Rule]]:
    """Visible borders only: stroked lines, stroked rectangle sides and thin filled bars.
    The edges of large filled rectangles are backgrounds (many PDFs paint one behind
    every line of text) and underlines are decoration; neither is a cell border.

    Two drawn shapes are borders only by their corners (lane L5): a filled bar up to
    ROW_BAR thick that closes the cells on both sides (rule C, ``_row_bars``), and a
    stroke the underline test would drop whose two ends each meet a column rule (rule D:
    an underline never closes a cell, a table's top border drawn right under the last
    line of a paragraph does)."""
    h: list[Rule] = []
    v: list[Rule] = []
    under: list[Rule] = []  # strokes dropped as underlines, kept only by rule D
    bars: list[tuple[float, float, float, float]] = []  # filled pieces for rule C

    def add_h(y: float, a: float, b: float) -> None:
        if b - a < MIN_RULE:
            return
        if _is_underline(y, a, b, words):
            under.append(Rule(y, a, b))
        else:
            h.append(Rule(y, a, b))

    def add_v(x: float, a: float, b: float) -> None:
        if b - a >= MIN_RULE / 2:
            v.append(Rule(x, a, b))

    for ln in page.lines:
        x0, x1, top, bottom = (float(ln[k]) for k in ("x0", "x1", "top", "bottom"))
        if abs(bottom - top) < 1:
            add_h(top, x0, x1)
        elif abs(x1 - x0) < 1:
            add_v(x0, top, bottom)
    for r in page.rects:
        x0, x1, top, bottom = (float(r[k]) for k in ("x0", "x1", "top", "bottom"))
        w, ht = x1 - x0, bottom - top
        if r.get("fill") and THIN < ht <= ROW_BAR:
            bars.append((x0, top, x1, bottom))
        if ht <= THIN and w > ht:
            add_h((top + bottom) / 2, x0, x1)
        elif w <= THIN and ht > w:
            add_v((x0 + x1) / 2, top, bottom)
        elif r.get("stroke") and float(r.get("linewidth") or 0) > 0:
            add_h(top, x0, x1)
            add_h(bottom, x0, x1)
            add_v(x0, top, bottom)
            add_v(x1, top, bottom)
    h += [u for u in under if _meets_rule(v, u.a, u.at) and _meets_rule(v, u.b, u.at)]
    h += _row_bars(bars, v)
    return _dedupe(h), _dedupe(v)


def _dedupe(rules: list[Rule]) -> list[Rule]:
    out: list[Rule] = []
    for r in sorted(rules, key=lambda r: (round(r.at), r.a)):
        if out and abs(out[-1].at - r.at) < 0.8 and r.a <= out[-1].b + 1:
            last = out[-1]
            out[-1] = Rule(last.at, min(last.a, r.a), max(last.b, r.b))
        else:
            out.append(r)
    return out


def _image_cover(page: Any) -> float:
    """Share of the page's area covered by images (overlaps counted once per image)."""
    width, height = float(page.width), float(page.height)
    if width <= 0 or height <= 0:
        return 0.0
    area = 0.0
    for im in page.images:
        x0, x1 = max(0.0, float(im["x0"])), min(width, float(im["x1"]))
        top, bottom = max(0.0, float(im["top"])), min(height, float(im["bottom"]))
        area += max(0.0, x1 - x0) * max(0.0, bottom - top)
    return min(1.0, area / (width * height))


def _drawn(page: Any) -> list[Drawn]:
    """Every object pdfplumber reads on the page besides its characters (``Drawn``)."""

    def box(o: Any) -> Box:
        return Box(float(o["x0"]), float(o["top"]), float(o["x1"]), float(o["bottom"]))

    out = [Drawn("image", box(o)) for o in page.images]
    out += [Drawn("curve", box(o)) for o in page.curves]
    out += [Drawn("line", box(o)) for o in page.lines]
    out += [Drawn("annot", box(o)) for o in page.annots]
    for r in page.rects:
        b = box(r)
        stroked = bool(r.get("stroke")) and float(r.get("linewidth") or 0) > 0
        if stroked:
            out += [
                Drawn("line", Box(b.x0, b.top, b.x1, b.top)),
                Drawn("line", Box(b.x0, b.bottom, b.x1, b.bottom)),
                Drawn("line", Box(b.x0, b.top, b.x0, b.bottom)),
                Drawn("line", Box(b.x1, b.top, b.x1, b.bottom)),
            ]
        if r.get("fill"):
            out.append(Drawn("fill", b, _is_light(r.get("non_stroking_color"))))
        elif not stroked:
            out.append(Drawn("shape", b))
    return out


def _hidden_reason(w: dict[str, Any], page: Any, hidden: "list[HiddenChar]") -> str:
    """Why a text-layer word cannot be seen (any of its characters), or "" (D-090 1a)."""
    x_lo, y_lo, x_hi, y_hi = (float(v) for v in page.bbox)
    for ch in w.get("chars", []):
        # the glyph box, not "size": a rotated character's size reads near 0
        if max(float(ch["x1"]) - float(ch["x0"]), float(ch["bottom"]) - float(ch["top"])) < TINY:
            return "tiny_font"
        cx = (float(ch["x0"]) + float(ch["x1"])) / 2
        cy = (float(ch["top"]) + float(ch["bottom"])) / 2
        if not (x_lo <= cx <= x_hi and y_lo <= cy <= y_hi):
            return "off_page"
        ux, uy = cx, (float(ch["y0"]) + float(ch["y1"])) / 2  # PDF user space, as pdfium
        for h in hidden:
            if h.holds(ux, uy):
                return h.reason
    return ""


def read_layouts(pdf: bytes) -> list[PageLayout]:
    layouts = []
    hidden_by_page = hidden_chars(pdf)
    with pdfplumber.open(io.BytesIO(pdf), raise_unicode_errors=False) as doc:
        for number, page in enumerate(doc.pages, start=1):
            printed: list[Word] = []
            hidden: list[tuple[str, str]] = []
            for w in page.extract_words(use_text_flow=False, return_chars=True):
                box = Box(float(w["x0"]), float(w["top"]), float(w["x1"]), float(w["bottom"]))
                why = _hidden_reason(w, page, hidden_by_page.get(number, []))
                if why:
                    hidden.append((w["text"], why))
                    printed.append(Word(UNREADABLE, UNREADABLE, box, hidden=why))
                else:
                    printed.append(Word(w["text"], norm(w["text"]), box))
            bullets = [w.box for w in printed if w.text and set(w.text) <= BULLETS]
            words = [w for w in printed if w.key]
            h, v = _rules(page, words)
            layouts.append(
                PageLayout(
                    number,
                    float(page.width),
                    float(page.height),
                    words,
                    h,
                    v,
                    _bands(page),
                    _image_cover(page),
                    [w for w in printed if not w.key],
                    bullets,
                    hidden=hidden,
                    drawn=_drawn(page),
                )
            )
    return layouts


def ocr_layout(native: PageLayout, page: "OcrPage", engine: str) -> PageLayout:
    """A scanned page's layout from its local OCR (app.parsing.ocr): the OCR words in
    place of the empty text layer, the ruling lines drawn in the image, and ``ocr`` naming
    the engine. Fail-closed: a doubtful word (below MIN_OCR_CONFIDENCE, or ink no text was
    read in) is kept as UNREADABLE - shown as such and never matched - so nothing it might
    say can verify a value, a label or a header."""
    sx = native.width / page.width if page.width else 1.0
    sy = native.height / page.height if page.height else 1.0
    words: list[Word] = []
    marks: list[Word] = []
    for w in page.words:
        box = Box(w.box[0] * sx, w.box[1] * sy, w.box[2] * sx, w.box[3] * sy)
        key = norm(w.text)
        if w.text and w.confidence >= MIN_OCR_CONFIDENCE and not key:
            marks.append(Word(w.text, "", box, w.confidence))  # "+", "&": as on a text layer
        elif w.confidence < MIN_OCR_CONFIDENCE or not key:
            words.append(Word(UNREADABLE, UNREADABLE, box, w.confidence if key else 0.0))
        else:
            words.append(Word(w.text, key, box, w.confidence))
    h: list[Rule] = []
    v: list[Rule] = []
    for r in page.h_rules:
        y, a, b = r.at * sy, r.a * sx, r.b * sx
        if b - a >= MIN_RULE and not _is_underline(y, a, b, words):
            h.append(Rule(y, a, b))
    for r in page.v_rules:
        x, a, b = r.at * sx, r.a * sy, r.b * sy
        if b - a >= MIN_RULE / 2:
            v.append(Rule(x, a, b))
    return PageLayout(
        native.number,
        native.width,
        native.height,
        words,
        _dedupe(h),
        _dedupe(v),
        [(b[0] * sx, b[1] * sy, b[2] * sx, b[3] * sy) for b in page.bands],
        native.image_cover,
        marks,
        [],
        engine,
    )
