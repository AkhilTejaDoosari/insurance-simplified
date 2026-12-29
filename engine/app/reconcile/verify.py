"""Source-grounded verification of table-cell candidates.

A candidate is what a reader *claims*: on page p, the cell in the row labelled L under
the column headed H says V. It is VERIFIED only when the PDF itself shows all of it:

1. V is printed on page p (located in the text layer, inside one cell region);
2. L is printed on the same row band as V (no ruling line separates them; on unruled
   pages, no other row label starts between them);
3. a header element of the candidate is printed above V in the same column strip and
   identifies a single column (a header that a vertical rule runs through is a spanning
   header such as "What You Will Pay" and is not enough on its own), and it sits in the
   table's header row: no row above it in the same table splits its strip into narrower
   cells (that row is the real header row; the claimed one is a section title or another
   cell's value). A value cell that spans several plan columns therefore never matches
   one plan's header and stays unconfirmed.

The reconciled value is the text of the cell as printed (when ruling lines bound the
cell), not whichever reader's string was longest. How many readers proposed a value is
recorded but never counts as evidence.
"""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from enum import StrEnum

from app.parsing.grid import has_value
from app.reconcile.layout import Box, PageLayout, Rule, Word, norm
from app.recovery import experiment
from app.schemas.document import Table

LINE_GAP = 1.7  # unruled cells end at a vertical gap of this many line heights
# a column that governs the value cells of its row, never a value column of its own (SBC
# "Why This Matters", "Limitations, Exceptions, & Other Important Information", notes)
GOVERNING_COLUMN = re.compile(
    r"limitation|exception|important information|restriction|prior auth|notes?\b|why this matters",
    re.I,
)


class Status(StrEnum):
    VERIFIED = "verified"
    REJECTED = "rejected"
    UNRESOLVED = "unresolved"


@dataclass(frozen=True)
class Candidate:
    reader: str
    page: int
    group_labels: tuple[str, ...]
    label: str
    header_path: tuple[str, ...]
    value: str


@dataclass(frozen=True)
class Occurrence:
    box: Box
    cell_text: str  # the whole cell as printed
    cell_box: Box
    exact: bool  # the located words spell the candidate exactly (no trailing partial word)
    bounded: bool  # cell bounds come from ruling lines, not from spacing
    cell: tuple[Word, ...] = ()
    # the located words as printed, with the marks printed between two of them on one
    # line ("Copay / visit": a "/" has no comparison form, so it is not a word)
    printed: str = ""


@dataclass(frozen=True)
class Verdict:
    candidate: Candidate
    status: Status
    reasons: tuple[str, ...]
    value: Occurrence | None = None
    label: Occurrence | None = None
    header: Occurrence | None = None
    header_page: int | None = None
    header_text: str = ""


def _lines(words: Iterable[Word]) -> list[Word]:
    """Reading order inside a region: by line (tops within 2.5pt), then left to right."""
    out = sorted(words, key=lambda w: (w.box.top, w.box.x0))
    lines: list[list[Word]] = []
    for w in out:
        if lines and abs(lines[-1][0].box.top - w.box.top) <= 2.5:
            lines[-1].append(w)
        else:
            lines.append([w])
    return [w for line in lines for w in sorted(line, key=lambda w: w.box.x0)]


def _cell_words(layout: PageLayout, start: Word) -> tuple[list[Word], bool]:
    """Words of the cell that contains ``start`` (bounded by ruling lines when present)."""
    strip = layout.v_strip(start.box.cx, start.box.top + 1) if layout.ruled else None
    if strip is not None:
        lo, hi = strip
        same = [
            w
            for w in layout.words
            if lo - 0.5 <= w.box.cx <= hi + 0.5
            and not layout.h_rule_between(start.box.cx, start.box.top + 1, w.box.top + 1)
            and not layout.h_rule_between(w.box.cx, start.box.top + 1, w.box.top + 1)
        ]
        return _lines(same), True
    # unruled: a left-aligned block below/right of the start word, until a vertical gap
    height = max(start.box.bottom - start.box.top, 6.0)
    block = [start]
    bottom = start.box.bottom
    for w in _lines(layout.words):
        if w is start or w.box.top < start.box.top - 2.5:
            continue
        same_line = abs(w.box.top - start.box.top) <= 2.5
        if same_line and w.box.x0 >= start.box.x0 and w.box.x0 - block[-1].box.x1 < 2 * height:
            block.append(w)
            continue
        left = min(b.box.x0 for b in block)
        right = max(b.box.x1 for b in block)
        if (
            not same_line
            and w.box.top - bottom <= LINE_GAP * height
            and w.box.x0 < right
            and w.box.x1 > left
        ):
            block.append(w)
            bottom = max(bottom, w.box.bottom)
    return _lines(block), False


def _printed(used: Sequence[Word], marks: Sequence[Word]) -> str:
    """The located words as printed: each mark ("/", "&", "-") printed between two
    consecutive words of one line is put back between them. When the next word starts the
    cell's next line, a mark printed right after the line's last word, or right before the
    next line's first word, is put back too ("$800 Copay /" + "visit"; b4 step 5): a word
    gap away at most, never left of the located words (another column's). A mark after the
    last word or before the first word is left out (the text then differs, and nothing is
    chosen by it)."""
    out: list[str] = []
    left = min((w.box.x0 for w in used), default=0.0) - 1.0
    for a, b in zip(used, [*used[1:], None], strict=True):
        out.append(a.text)
        if b is None:
            continue
        if abs(a.box.top - b.box.top) > 2.5:
            gap = max(a.box.bottom - a.box.top, 6.0)  # one word gap at this size
            ends = [
                m
                for m in marks
                if abs(m.box.top - a.box.top) <= 2.5 and 0 <= m.box.x0 - a.box.x1 < gap
            ]
            starts = [
                m
                for m in marks
                if abs(m.box.top - b.box.top) <= 2.5
                and m.box.x0 >= left
                and 0 <= b.box.x0 - m.box.x1 < gap
            ]
            out += [m.text for m in sorted([*ends, *starts], key=lambda m: (m.box.top, m.box.x0))]
            continue
        between = [
            m
            for m in marks
            if abs(m.box.top - a.box.top) <= 2.5 and a.box.x1 <= m.box.x0 and m.box.x1 <= b.box.x0
        ]
        out += [m.text for m in sorted(between, key=lambda m: m.box.x0)]
    return " ".join(out)


def locate(layout: PageLayout, text: str) -> list[Occurrence]:
    """Every place on the page where ``text`` is printed as one cell's run of words."""
    target = norm(text)
    if not target:
        return []
    found: list[Occurrence] = []
    for start in layout.words:
        if not (target.startswith(start.key) or start.key.startswith(target)):
            continue
        cell, bounded = _cell_words(layout, start)
        if start not in cell:
            continue
        run = cell[cell.index(start) :]
        acc, used = "", []
        for w in run:
            acc += w.key
            used.append(w)
            if len(acc) >= len(target):
                break
        if not acc.startswith(target):
            continue
        box = used[0].box
        for w in used[1:]:
            box = box.union(w.box)
        cell_box = cell[0].box
        for w in cell[1:]:
            cell_box = cell_box.union(w.box)
        found.append(
            Occurrence(
                box=box,
                cell_text=" ".join(w.text for w in cell),
                cell_box=cell_box,
                exact=acc == target,
                bounded=bounded,
                cell=tuple(cell),
                printed=_printed(used, layout.marks),
            )
        )
    return found


def _same_row(layout: PageLayout, label: Occurrence, value: Occurrence) -> bool:
    if label.box.x0 >= value.box.x0 - 3:  # labels sit left of their values
        return False
    a, b = label.cell_box.top + 1, value.box.top + 1
    if layout.ruled:
        return not (
            layout.h_rule_between(value.box.cx, a, b) or layout.h_rule_between(label.box.cx, a, b)
        )
    height = max(value.box.bottom - value.box.top, 6.0)
    if abs(b - a) > 2.5 * height:
        return False
    lo, hi = sorted((a, b))
    starters = [
        w
        for w in layout.words
        if abs(w.box.x0 - label.box.x0) < 4 and lo + 2 < w.box.top < hi - 2 and w.text[:1].isupper()
    ]
    return not starters


JOG = 3.0  # a column edge may step this far sideways where it crosses a row line (rule A)
JOG_GAP = 4.0  # ... its next segment starting at most this far below the previous one's end
ARRIVE = 0.6  # the followed edge must arrive this close to the value strip's own rule


def _edge_continues(layout: PageLayout, seg: Rule) -> list[Rule]:
    """Drawn segments that carry the column edge ``seg`` on below its end: at most JOG
    sideways, starting between 1.5 pt above and JOG_GAP below where it ends."""
    return [
        r
        for r in layout.v_rules
        if r is not seg
        and abs(r.at - seg.at) <= JOG
        and seg.b - 1.5 <= r.a <= seg.b + JOG_GAP
        and r.b > seg.b + 0.5
    ]


def _follow_edge(layout: PageLayout, x: float, y_from: float, y_to: float) -> float | None:
    """Follow the column edge drawn at x (covering y_from) down to y_to through the small
    steps it takes at row lines. Its x at y_to, or None when the drawn edge stops."""
    seg = next(
        (r for r in layout.v_rules if abs(r.at - x) < ARRIVE and r.a - 1 <= y_from <= r.b + 1),
        None,
    )
    for _ in range(len(layout.v_rules)):
        if seg is None or seg.b + 1 >= y_to:
            break
        at = seg.at
        nxt = _edge_continues(layout, seg)
        seg = min(nxt, key=lambda r: abs(r.at - at)) if nxt else None
    if seg is None or not (seg.a - 1 <= y_to <= seg.b + 1):
        return None
    return seg.at


def _stepped_edges(layout: PageLayout, header: Occurrence, value: Occurrence) -> bool:
    """Rule A1 (lane L5; 63e72b0c): the header's and the value's strips differ only because
    the column rules step sideways at a row line. The header heads the value's column when
    its words lie wholly inside the value's strip and each edge of the header's strip,
    followed down segment by segment (``_follow_edge``), arrives on the value strip's own
    rule (within ARRIVE). A header over two columns still fails: the rule splitting it
    starts mid-strip and is no edge's continuation."""
    hs = layout.v_strip(header.box.cx, header.box.bottom - 1)
    vs = layout.v_strip(value.box.cx, value.box.top + 1)
    if hs is None or vs is None or not (vs[0] <= header.box.x0 and header.box.x1 <= vs[1]):
        return False
    y0, y1 = header.box.bottom - 1, value.box.top + 1
    left, right = _follow_edge(layout, hs[0], y0, y1), _follow_edge(layout, hs[1], y0, y1)
    return (
        left is not None
        and right is not None
        and abs(left - vs[0]) < ARRIVE
        and abs(right - vs[1]) < ARRIVE
    )


def _same_column(
    header_layout: PageLayout, header: Occurrence, layout: PageLayout, value: Occurrence
) -> bool:
    if header_layout is layout and header.box.bottom > value.box.top + 1:
        return False
    if header_layout.ruled and layout.ruled:
        hs = header_layout.v_strip(header.box.cx, header.box.bottom - 1)
        vs = layout.v_strip(value.box.cx, value.box.top + 1)
        if hs is None or vs is None:
            return False
        if abs(hs[0] - vs[0]) < 1.5 and abs(hs[1] - vs[1]) < 1.5:
            return True
        return header_layout is layout and _stepped_edges(layout, header, value)
    return header.box.x0 - 10 <= value.box.cx <= header.box.x1 + 10


def _identifies_column(layout: PageLayout, header: Occurrence) -> bool:
    """False for a spanning header: on ruled pages a column rule starts under it; on
    unruled pages the header text directly below it falls into separate x-clusters.

    Rule A2 (lane L5): on a ruled page a rule starting under the header is not a column
    split when it is the stepped continuation (``_edge_continues``) of the rule drawn on
    an edge of the header's own strip; any other rule inside the header still is."""
    box = header.cell_box
    if layout.ruled:
        strip = layout.v_strip(box.cx, box.top + 1)
        if strip is None:
            return not layout.v_rule_through(box, box.bottom)
        # test the whole ruled cell: centred text sits inside it
        box = Box(strip[0], box.top, strip[1], box.bottom)
        edges = [
            r
            for r in layout.v_rules
            if any(abs(r.at - e) < ARRIVE for e in strip) and r.a - 1 <= box.top + 1 <= r.b + 1
        ]
        carried = {id(r) for e in edges for r in _edge_continues(layout, e)}
        return not any(
            id(r) not in carried
            for r in layout.v_rules
            if box.x0 + 2.0 < r.at < box.x1 - 2.0
            and r.a <= box.bottom + 10.0
            and r.b >= box.bottom + 10.0
        )
    height = max(header.box.bottom - header.box.top, 6.0)
    below = sorted(
        (w.box.x0, w.box.x1)
        for w in layout.words
        if box.bottom < w.box.top <= box.bottom + 3 * height
        and box.x0 - 2 <= w.box.cx <= box.x1 + 2
    )
    clusters = 0
    right = -1e9
    for x0, x1 in below:
        if x0 - right > 12:
            clusters += 1
        right = max(right, x1)
    return clusters < 2


def _finer_row_above(layout: PageLayout, header: Occurrence) -> bool:
    """Ruled pages: a row above the header, in the same table, splits the header's strip
    into narrower cells (e4a351: "Standard | Platinum Plan" printed above a full-width
    section title, or above a first data row a reader took for the header). Same table:
    the rule on the strip's left edge runs unbroken from that row down to the header."""
    if not layout.ruled:
        return False
    strip = layout.v_strip(header.box.cx, header.box.bottom - 1)
    if strip is None:
        return False
    width = strip[1] - strip[0]
    edges = [r for r in layout.v_rules if abs(r.at - strip[0]) < 1.5]
    for w in layout.words:
        if w.box.bottom > header.box.top + 1 or not strip[0] < w.box.cx < strip[1]:
            continue
        above = layout.v_strip(w.box.cx, w.box.top + 1)
        if above is None or above[1] - above[0] >= width - 1.5:
            continue
        if any(r.a - 1 <= w.box.top and r.b + 1 >= header.box.bottom for r in edges):
            return True
    return False


def _same_strip(a: tuple[float, float] | None, b: tuple[float, float] | None) -> bool:
    return a is not None and b is not None and abs(a[0] - b[0]) < 1.5 and abs(a[1] - b[1]) < 1.5


def _rules_across(layout: PageLayout, x: float) -> list[float]:
    return sorted(r.at for r in layout.h_rules if r.a - 1 <= x <= r.b + 1)


def _continues_from(previous: PageLayout, layout: PageLayout, x: float, y: float) -> bool:
    """The table at (x, y) continues a table that ends at the bottom of ``previous``."""
    prev_rules = _rules_across(previous, x)
    if not (previous.ruled and layout.ruled and prev_rules):
        return False
    return _same_strip(previous.v_strip(x, prev_rules[-1] - 3), layout.v_strip(x, y))


def _strip_header(page: PageLayout, x: float, y: float) -> str:
    """Text of the topmost cell of the table column that contains (x, y)."""
    strip = page.v_strip(x, y)
    if strip is None:
        return ""
    same = [
        w
        for w in page.words
        if strip[0] <= w.box.cx <= strip[1]
        and w.box.top <= y
        and _same_strip(page.v_strip(w.box.cx, w.box.top + 1), strip)
    ]
    if not same:
        return ""
    top = min(same, key=lambda w: (w.box.top, w.box.x0))
    cell, _ = _cell_words(page, top)
    return " ".join(w.text for w in cell)


def _starts_above(layout: PageLayout, head: Occurrence) -> bool:
    """The table begins on this page above ``head``: its first ruled row is laid out
    differently from the head's (a full-width box over the columns). A continued table's
    columns run from its first rule on the page (audit 2026-12-10, 62b9c24f p13)."""
    above = [y for y in _rules_across(layout, head.box.cx) if y < head.box.top]
    if len(above) < 2:
        return False
    first_row = layout.v_strip(head.box.cx, (above[0] + above[1]) / 2)
    return not _same_strip(first_row, layout.v_strip(head.box.cx, head.box.top + 1))


def _header_above(layout: PageLayout, head: Occurrence) -> str:
    """The column name printed right above the claimed header, in its own ruled strip, when the
    claimed "header" is words that continue a sentence: a cell carried over from the page before
    ("(professional fee)"), under the header row this page prints again (D-169). Else ""."""
    if not layout.ruled or not _fragment_shaped(column_header(head)):
        return ""
    strip = layout.v_strip(head.box.cx, head.box.top + 1)
    top = min((w.box.top for w in head.cell), default=head.box.top)
    above = [
        w
        for w in layout.words
        if w.box.bottom <= top + 1
        and _same_strip(layout.v_strip(w.box.cx, w.box.top + 1), strip)
        and strip is not None
        and strip[0] <= w.box.cx <= strip[1]
        # one table: a rule on the strip's edge runs unbroken from that name to the words
        and any(
            min(abs(r.at - e) for e in strip) < 1.5
            and r.a - 1 <= w.box.bottom
            and r.b + 1 >= head.box.bottom
            for r in layout.v_rules
        )
    ]
    if not above:
        return ""
    cell, bounded = _cell_words(layout, max(above, key=lambda w: w.box.bottom))
    name = " ".join(w.text for w in cell)
    return name if bounded and _header_shaped(name) and not _fragment_shaped(name) else ""


def _header_is_continued_data(
    layout: PageLayout, previous: PageLayout | None, head: Occurrence
) -> bool:
    """On a table continued from the previous page, a claimed header is data unless it
    repeats that column's header on the previous page (the strip's topmost cell there)."""
    if previous is None or not _continues_from(previous, layout, head.box.cx, head.box.top + 1):
        return False
    if _starts_above(layout, head):
        return False
    prev_rules = _rules_across(previous, head.box.cx)
    original = _strip_header(previous, head.box.cx, prev_rules[-1] - 3)
    return bool(norm(original)) and norm(original) != norm(column_header(head))


def _column_cells(layout: PageLayout, x: float, y: float) -> list[str]:
    """The texts of the ruled cells of the column strip at (x, y), top to bottom."""
    strip = layout.v_strip(x, y)
    if strip is None:
        return []
    seen: set[int] = set()
    out: list[str] = []
    for w in sorted(layout.words, key=lambda w: (w.box.top, w.box.x0)):
        if id(w) in seen or not (strip[0] <= w.box.cx <= strip[1]):
            continue
        if not _same_strip(layout.v_strip(w.box.cx, w.box.top + 1), strip):
            continue
        cell, bounded = _cell_words(layout, w)
        seen.update(id(c) for c in cell)
        if bounded:
            out.append(" ".join(c.text for c in cell))
    return out


def _prints_own_header(layout: PageLayout, val: Occurrence) -> bool:
    """The value's column on this page starts with a header row of its own: its top cell
    is not the value, is shaped like a heading, and no cell of that row prints a value.
    A header printed on the page before is then not this column's (audit 2026-12-10)."""
    cells = _column_cells(layout, val.box.cx, val.box.top + 1)
    if not cells or norm(cells[0]) == norm(val.cell_text) or not _header_shaped(cells[0]):
        return False
    top = next((w for w in layout.words if norm(w.text) and norm(w.text) in norm(cells[0])), None)
    if top is None:
        return False
    row, _ = _cell_words(layout, top)
    band_top = min(w.box.top for w in row)
    band_bottom = max(w.box.bottom for w in row)
    same_row = [w.text for w in layout.words if w.box.top < band_bottom and w.box.bottom > band_top]
    return not has_value(" ".join(same_row))


def _a_list_entry(candidate: Candidate, layout: PageLayout, verdict: "Verdict") -> bool:
    """A text (no value printed) verified in a column that is a list of names."""
    return (
        verdict.value is not None
        and not has_value(candidate.value)
        and _column_is_a_list(layout, verdict.value)
    )


def _column_refusal(
    page_layout: PageLayout, head: Occurrence, layout: PageLayout, val: Occurrence
) -> str:
    """Why ``head`` (on this page or the page before) does not head the value's column.
    An evaluation run may skip the same-column rule (app.recovery.experiment, off by
    default, never in the product)."""
    if not _same_column(page_layout, head, layout, val) and (
        experiment.rule_off() != "header_not_above_value_column"
    ):
        return "header_not_above_value_column"
    if page_layout is not layout and _prints_own_header(layout, val):
        return "page_prints_its_own_header"
    return ""


def _repeats_in_row(layout: PageLayout, head: Occurrence, element: str) -> bool:
    """The header's text is printed again in another column of its row: two columns are
    never named alike, so the cell is data (audit 2026-12-10, rule 2)."""
    strip = layout.v_strip(head.box.cx, head.box.top + 1)
    for o in locate(layout, element):
        if abs(o.box.top - head.box.top) >= 2:
            continue
        if o.box.x0 < head.box.x1 and head.box.x0 < o.box.x1:
            continue  # the header itself (no column strip on an unruled row: f649df p5)
        other = layout.v_strip(o.box.cx, o.box.top + 1)
        if strip is None or other is None or not _same_strip(other, strip):
            return True
    return False


def _column_is_a_list(layout: PageLayout, val: Occurrence) -> bool:
    """A column of names: four or more cells, none printing a value, none repeated. A
    text beside a name in such a column is a list entry, not that name's value."""
    return list_column_at(layout, val.box.cx, val.box.top + 1)


def list_column_at(layout: PageLayout, x: float, y: float, *, names: bool = False) -> bool:
    """The ruled column at (x, y) is a list (see ``_column_is_a_list``); ``names``: and
    four or more of its cells, at least 4 in 5, are name-shaped (``_header_shaped``; a
    note row may close the list), for the clause path, where answer columns of
    distinct sentences are common."""
    cells = _column_cells(layout, x, y)
    named = sum(_header_shaped(c) for c in cells)
    if names and (named < 4 or named < 0.8 * len(cells)):
        return False
    return (
        len(cells) >= 4
        and not any(has_value(c) for c in cells)
        and len({norm(c) for c in cells}) == len(cells)
    )


_SENTENCE = re.compile(r"[.;!?](?:\s|$)")


def _header_shaped(text: str) -> bool:
    """A column heading, not data: printed words, at most 10 of them, no amount, no
    sentence (a full stop, semicolon ... inside or at the end)."""
    return (
        bool(norm(text))
        and len(text.split()) <= 10
        and not has_value(text)
        and not (_SENTENCE.search(text))
    )


def _carried_header(
    candidate: Candidate,
    layout: PageLayout,
    previous: PageLayout,
    claimed: Occurrence,
    rowed: list[tuple[Occurrence, Occurrence]],
) -> Verdict | None:
    """A table continued from the previous page whose first data row a reader took for
    the header row (P4): the column's header is the one the table prints at the top of
    that column on the previous page - the same ruled strip - when the value sits in
    that column and is its whole cell. The claimed "header" is data and never used."""
    prev_rules = _rules_across(previous, claimed.box.cx)
    original = _strip_header(previous, claimed.box.cx, prev_rules[-1] - 3)
    if not _header_shaped(original):
        return None  # the strip's top cell there is data too (a table continued twice)
    for head in locate(previous, original):
        if not _identifies_column(previous, head) or _finer_row_above(previous, head):
            continue
        for lab, val in rowed:
            if not _same_column(previous, head, layout, val):
                continue
            if val.bounded and _rest_of_cell(val, lab, head, False) != norm(candidate.value):
                continue
            return Verdict(
                candidate,
                Status.VERIFIED,
                (),
                value=val,
                label=lab,
                header=head,
                header_page=previous.number,
                header_text=original,
            )
    return None


def _continues_onto(
    layout: PageLayout, following: PageLayout | None, lab: Occurrence, val: Occurrence
) -> bool:
    """The value's cell is in the table's last row and carries on into a first row of the
    next page whose label cell is empty: the text on this page alone is incomplete."""
    if following is None or not (layout.ruled and following.ruled):
        return False
    below = [at for at in _rules_across(layout, val.box.cx) if at > val.box.bottom]
    if len(below) > 1:
        return False
    nxt = _rules_across(following, val.box.cx)
    if len(nxt) < 2 or not _same_strip(
        layout.v_strip(val.box.cx, val.box.top + 1), following.v_strip(val.box.cx, nxt[0] + 3)
    ):
        return False
    top, bottom = nxt[0], nxt[1]

    def band_has_words(x: float) -> bool:
        strip = following.v_strip(x, top + 3)
        if strip is None:
            return False
        return any(
            strip[0] <= w.box.cx <= strip[1] and top < w.box.top < bottom for w in following.words
        )

    return band_has_words(val.box.cx) and not band_has_words(lab.box.cx)


def column_header(header: Occurrence) -> str:
    """The column's full printed header: the whole header cell that holds the element."""
    return " ".join(w.text for w in header.cell) or header.cell_text


def _labels(candidate: Candidate, layout: PageLayout) -> list[Occurrence]:
    """Where the row's own label is printed; only when it is blank, its group label. A
    named row that is not found is never looked up by its group instead: the group's
    label sits beside another of its rows, and the value would be read from that one
    (dbd77c91 p2: "Preventive care" bound to the "Specialist visit" cells).

    A cell that prints the label whole is the row; a longer cell that only holds its
    words ("Inpatient Physician/surgeon fees") is another row and is used only when no
    cell prints the label whole."""
    text = next((t for t in (candidate.label, *reversed(candidate.group_labels)) if t.strip()), "")
    found = locate(layout, text)
    whole = [o for o in found if o.bounded and norm(o.cell_text) == norm(text)]
    return whole or found


def _in_named_group(candidate: Candidate, layout: PageLayout, lab: Occurrence) -> bool:
    """Ruled pages: the row's label sits beside the group label the reader named for it, with
    no rule between them in the group's own column (D-170)."""
    group = next((g for g in reversed(candidate.group_labels) if g.strip()), "")
    if not (layout.ruled and group and candidate.label.strip()):
        return False
    return any(
        o.box.x1 <= lab.box.x0
        and not layout.h_rule_between(o.box.cx, o.cell_box.top + 1, lab.box.top + 1)
        for o in locate(layout, group)
    )


def _rest_of_cell(val: Occurrence, lab: Occurrence, head: Occurrence, same_page: bool) -> str:
    """The cell's words below its header and outside its label (ruled cells only)."""
    words = [
        w
        for w in val.cell
        if not (same_page and w.box.bottom <= head.box.bottom + 1)
        and not (
            lab.box.x0 - 1 <= w.box.x0
            and w.box.x1 <= lab.box.x1 + 1
            and lab.box.top - 1 <= w.box.top
            and w.box.bottom <= lab.box.bottom + 1
        )
    ]
    return norm(" ".join(w.text for w in words))


def _fragment_shaped(text: str) -> bool:
    """Words that continue a sentence, not a column name: the first letter is lower
    case, or the text ends a sentence (a full stop, semicolon ... inside or at the end)."""
    first = next((ch for ch in text if ch.isalpha()), "")
    return first.islower() or bool(_SENTENCE.search(text))


def _lone_fragment(layout: PageLayout, head: Occurrence) -> bool:
    """The lone-fragment rule (owner-approved 2026-12-11, D-102 §7; every reader).

    A claimed header element is a lone fragment, never a column header, when BOTH hold:

    1. its cell is the only printed text in its row: no word of the page outside the
       header's own cell has its vertical centre inside the row band, where the band is
       bounded by the horizontal rules across the header just above and below it (ruled
       pages), or is the cell's own line span (unruled pages); and
    2. its cell text is fragment-shaped (``_fragment_shaped``): it starts with a lower
       case letter or ends a sentence.

    85c5ad0d p3: a page break carries "amount." (the end of the previous page's last
    cell sentence) into the network column of the row under the header row; the other
    cells of that row are empty. A real header row names every column it starts in."""
    if not _fragment_shaped(column_header(head)):
        return False
    own = {id(w) for w in head.cell}
    if layout.ruled:
        rules = _rules_across(layout, head.box.cx)
        above = [y for y in rules if y <= head.box.top + 1]
        below = [y for y in rules if y >= head.box.bottom - 1]
        if not above or not below:
            return False
        top, bottom = above[-1], below[0]
    else:
        cell = head.cell or ()
        top = min((w.box.top for w in cell), default=head.box.top)
        bottom = max((w.box.bottom for w in cell), default=head.box.bottom)
    return not any(
        id(w) not in own and top < (w.box.top + w.box.bottom) / 2 < bottom for w in layout.words
    )


def _under_governing_heading(layout: PageLayout, head: Occurrence) -> bool:
    """Ruled pages: the claimed header element is a cell of a governing column - the
    topmost cell of its ruled strip in the same table is a governing heading ("Why This
    Matters", "Limitations ...") and the element's own cell is not one. That cell explains
    or limits its own row; it is never the header of another cell (b5 Y52: a reader that
    folded an SBC questions table's first row into the header row claimed the first
    row's "Why This Matters" sentence as the column of every later row's explanation).
    Same table: the rule on the strip's left edge runs unbroken from the heading down to
    the element (as in ``_finer_row_above``)."""
    if not layout.ruled or GOVERNING_COLUMN.search(column_header(head)):
        return False
    strip = layout.v_strip(head.box.cx, head.box.top + 1)
    if strip is None:
        return False
    edges = [r for r in layout.v_rules if abs(r.at - strip[0]) < 1.5]
    above = [
        w
        for w in layout.words
        if w.box.bottom <= head.box.top + 1
        and strip[0] <= w.box.cx <= strip[1]
        and _same_strip(layout.v_strip(w.box.cx, w.box.top + 1), strip)
        and any(r.a - 1 <= w.box.top and r.b + 1 >= head.box.bottom for r in edges)
    ]
    if not above:
        return False
    top = min(above, key=lambda w: (w.box.top, w.box.x0))
    cell, _ = _cell_words(layout, top)
    heading = " ".join(w.text for w in cell)
    return _header_shaped(heading) and bool(GOVERNING_COLUMN.search(heading))


def _head_refusal(page_layout: PageLayout, head: Occurrence, element: str, *, single: bool) -> str:
    """Why the printed ``head`` cannot be a column header, whatever value it heads."""
    if len(norm(element)) < 0.6 * len(norm(head.cell_text)):
        return "header_is_part_of_a_longer_cell"
    if _lone_fragment(page_layout, head):
        return "header_is_a_lone_fragment"
    if not _identifies_column(page_layout, head):
        return "header_spans_several_columns"
    if _finer_row_above(page_layout, head):
        return "header_not_in_header_row"
    if single and _repeats_in_row(page_layout, head, element):
        return "header_repeats_in_its_row"  # rule 2 (D-101): a data cell, not a header
    return _governing_refusal(page_layout, head)


def _governing_refusal(page_layout: PageLayout, head: Occurrence) -> str:
    if _under_governing_heading(page_layout, head):
        return "header_is_governing_column_text"
    return ""


def _match_header(
    candidate: Candidate,
    layout: PageLayout,
    previous: PageLayout | None,
    rowed: list[tuple[Occurrence, Occurrence]],
    *,
    renamed: bool = False,
) -> tuple[Verdict | None, list[str]]:
    """Only the innermost header element can confirm the column: falling back to an
    outer element (e.g. "What You Will Pay") would accept a header that does not name
    one column. ``renamed``: the element is already the name found above a carried cell;
    it is looked up once, since the carried cell may repeat that name."""
    elements = [e for e in candidate.header_path if e.strip()]
    if not elements:
        return None, ["no_header"]
    element = elements[-1]
    if has_value(element):  # an amount is a data row a reader took as a header
        return None, ["header_is_a_value"]
    reasons: list[str] = []
    for page_layout in (p for p in (layout, previous) if p is not None):
        for head in locate(page_layout, element):
            refusal = _head_refusal(page_layout, head, element, single=len(elements) == 1)
            if refusal:
                reasons.append(refusal)
                continue
            if page_layout is layout and (above := _header_above(layout, head)):
                if renamed or norm(above) == norm(element):
                    reasons.append("header_is_carried_text")
                    continue
                named = replace(candidate, header_path=(above,))
                return _match_header(named, layout, previous, rowed, renamed=True)
            if page_layout is layout and _header_is_continued_data(layout, previous, head):
                reasons.append("header_is_first_row_of_continued_table")
                assert previous is not None  # noqa: S101 - _header_is_continued_data checked
                carried = _carried_header(candidate, layout, previous, head, rowed)
                if carried is not None:
                    return carried, reasons
                continue
            for lab, val in rowed:
                refusal = _column_refusal(page_layout, head, layout, val)
                if refusal:
                    reasons.append(refusal)
                    continue
                if val.bounded and _rest_of_cell(val, lab, head, page_layout is layout) != norm(
                    candidate.value
                ):
                    reasons.append("candidate_is_not_the_whole_cell")
                    continue
                return Verdict(
                    candidate,
                    Status.VERIFIED,
                    (),
                    value=val,
                    label=lab,
                    header=head,
                    header_page=page_layout.number,
                    header_text=element,
                ), reasons
    return None, reasons or ["header_not_printed"]


def verify(
    candidate: Candidate,
    layout: PageLayout,
    previous: PageLayout | None = None,
    following: PageLayout | None = None,
) -> Verdict:
    values = locate(layout, candidate.value)
    if not values:
        return Verdict(candidate, Status.REJECTED, ("value_not_printed_on_page",))
    labels = _labels(candidate, layout)
    if not labels:
        return Verdict(candidate, Status.UNRESOLVED, ("label_not_printed_on_page",))
    rowed = [(lab, val) for val in values for lab in labels if _same_row(layout, lab, val)]
    if not rowed:
        return Verdict(candidate, Status.REJECTED, ("value_not_in_the_labelled_row",))
    # two groups print a row of one name and one price ("Physician/surgeon fees"): the row of
    # the group the reader named is read first, else both readings end on the first row's cells
    rowed.sort(key=lambda pair: not _in_named_group(candidate, layout, pair[0]))
    verdict, reasons = _match_header(candidate, layout, previous, rowed)
    if verdict is not None and _a_list_entry(candidate, layout, verdict):
        verdict, reasons = None, ["column_is_a_list"]
    if verdict is not None:
        if (
            verdict.label
            and verdict.value
            and _continues_onto(layout, following, verdict.label, verdict.value)
        ):
            return Verdict(candidate, Status.UNRESOLVED, ("cell_continues_on_next_page",))
        return verdict
    hard = {"header_not_above_value_column"} >= set(reasons) and bool(reasons)
    status = Status.REJECTED if hard else Status.UNRESOLVED
    return Verdict(candidate, status, tuple(dict.fromkeys(reasons)) or ("header_not_printed",))


def candidates_from(reader: str, tables: Sequence[Table]) -> list[Candidate]:
    """Flatten a reader's tables into candidates."""
    out: list[Candidate] = []
    for table in tables:
        heads = {c.id: tuple(c.header_path) for c in table.columns}
        rows = {r.id: r for r in table.rows}
        for cell in table.cells:
            row = rows[cell.row_id]
            out.append(
                Candidate(
                    reader=reader,
                    page=table.page,
                    group_labels=tuple(row.group_labels),
                    label=row.label,
                    header_path=heads[cell.column_id],
                    value=cell.text,
                )
            )
    return out
