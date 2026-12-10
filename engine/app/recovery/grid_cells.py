"""Grid reading (owner 2026-12-09, open the tap): every ruled table cell that prints a
value, proposed as (row label, column header, value) straight from the page's geometry.

A proposal is never proof. Each one goes through the same verifier as every reader's
(label in the row, header above the value's column, the value the whole cell) and the
same judge. The geometry here only decides what to propose:

* a cell is the words between ruling lines (the verifier's own ``_cell_words``);
* the row label is the leftmost cell to the value's left whose top and bottom rules are
  the value's own; cells further left that span the row (merged over several rows, the
  SBC "Common Medical Event") are its group labels; a value whose row has no such cell
  (a merged value, a cell outside any row) is not proposed;
* the column header is the topmost cell of the value's ruled column, and only when no
  other non-value cell stands between it and the value (stacked tables, a second header
  band: whose header it is is not proven, so nothing is proposed); on a table that
  continues from earlier pages, that column's header on the page the table starts on;
* only cells that print a value (an amount, a percentage, "No charge", "Not covered",
  a copay) are proposed, and never the column's own header cell;
* a cell whose line runs on past its edge (text over a shading boundary) is no cell;
* a cell spread over several columns (narrower cells of the page sit inside its width)
  has no one column header: it is not proposed, and never carried as a header.
"""

from collections.abc import Sequence
from dataclasses import dataclass

from app.parsing.grid import has_value
from app.reconcile.layout import PageLayout, Word
from app.reconcile.verify import (
    Candidate,
    _cell_words,
    _continues_from,
    _header_shaped,
    _rules_across,
    _strip_header,
)

READER = "grid"
_EDGE = 1.5  # points: two rules closer than this are the same line


@dataclass(frozen=True)
class _Cell:
    strip: tuple[float, float]
    top: float
    bottom: float
    text: str

    @property
    def cx(self) -> float:
        return (self.strip[0] + self.strip[1]) / 2


def grid_candidates(layouts: Sequence[PageLayout]) -> list[Candidate]:
    """Every value cell of every ruled page, with its row label and column header."""
    out: list[Candidate] = []
    for i, layout in enumerate(layouts):
        if layout.ruled:
            out += _page(layout, list(layouts[:i]))
    return out


def _cells(layout: PageLayout) -> list[_Cell]:
    seen: set[int] = set()
    cells: list[_Cell] = []
    for w in layout.words:
        if id(w) in seen:
            continue
        words, bounded = _cell_words(layout, w)
        seen.update(id(x) for x in words)
        strip = layout.v_strip(w.box.cx, w.box.top + 1)
        if not bounded or strip is None or not words:
            continue
        top, bottom = _row_rules(layout, words)
        if top is None or bottom is None or _runs_across(layout, words):
            continue
        cells.append(_Cell(strip, top, bottom, " ".join(x.text for x in words)))
    return cells


_WORD_GAP = 6.0  # points: closer than this, two words on one line are one sentence


def _runs_across(layout: PageLayout, words: list[Word]) -> bool:
    """A line of the cell continues past its edge with ordinary word spacing: the edge is
    a shading boundary the text runs over, not a cell border (a sentence cut in two)."""
    inside = {id(w) for w in words}
    for w in words:
        for o in layout.words:
            if id(o) in inside or abs(o.box.top - w.box.top) >= 2:
                continue
            if 0 <= w.box.x0 - o.box.x1 < _WORD_GAP or 0 <= o.box.x0 - w.box.x1 < _WORD_GAP:
                return True
    return False


def _row_rules(layout: PageLayout, words: list[Word]) -> tuple[float | None, float | None]:
    """The horizontal rules right above and below the cell's words, across its column."""
    x = words[0].box.cx
    rules = _rules_across(layout, x)
    top_y, bottom_y = min(w.box.top for w in words), max(w.box.bottom for w in words)
    above = [r for r in rules if r <= top_y + 0.5]
    below = [r for r in rules if r >= bottom_y - 0.5]
    return (max(above) if above else None), (min(below) if below else None)


def _page(layout: PageLayout, before: list[PageLayout]) -> list[Candidate]:
    cells = _cells(layout)
    out: list[Candidate] = []
    for c in cells:
        if not has_value(c.text) or _spans_columns(cells, c.strip):
            continue
        # the cells to the value's left that hold its whole row
        left = sorted(
            (
                o
                for o in cells
                if o.strip[1] <= c.strip[0] + _EDGE
                and o.top <= c.top + _EDGE
                and o.bottom >= c.bottom - _EDGE
            ),
            key=lambda o: o.strip[0],
        )
        own = [
            o
            for o in left
            if abs(o.top - c.top) < _EDGE
            and abs(o.bottom - c.bottom) < _EDGE
            and not has_value(o.text)
        ]
        if not own:
            continue
        label = own[0]  # the leftmost cell with exactly the value's row rules
        groups = tuple(o.text for o in left if o.strip[1] <= label.strip[0] + _EDGE)
        header = _header(layout, before, c, cells)
        if header:
            out.append(Candidate(READER, layout.number, groups, label.text, (header,), c.text))
    return out


def _spans_columns(cells: list[_Cell], strip: tuple[float, float]) -> bool:
    """Narrower cells of the page sit inside ``strip``: it is several columns merged."""
    width = strip[1] - strip[0]
    return any(
        o.strip[0] >= strip[0] - _EDGE
        and o.strip[1] <= strip[1] + _EDGE
        and o.strip[1] - o.strip[0] < width - _EDGE
        for o in cells
    )


def _carried(layout: PageLayout, before: list[PageLayout], x: float, y: float) -> str:
    """On a table continued from earlier pages, the column's header on the page the table
    starts on (a middle page's topmost cell is data); "" when it does not continue, or
    when another text cell stands below that header in the column there."""
    page, start, y_here = layout, None, y
    for previous in reversed(before):
        if not _continues_from(previous, page, x, y_here):
            break
        start, page = previous, previous
        rules = _rules_across(previous, x)
        y_here = rules[0] + 1
    if start is None:
        return ""
    rules = _rules_across(start, x)
    if not rules:
        return ""
    head = _strip_header(start, x, rules[-1] - 3)
    strip = start.v_strip(x, rules[-1] - 3)
    cells = _cells(start)
    if strip is None or _spans_columns(cells, strip):
        return ""
    texts = [
        o
        for o in cells
        if abs(o.strip[0] - strip[0]) < _EDGE
        and abs(o.strip[1] - strip[1]) < _EDGE
        and not has_value(o.text)
    ]
    # the header only when no other text cell ends the column below it
    if not texts or max(texts, key=lambda o: o.bottom).text != head:
        return ""
    return head


def _header(layout: PageLayout, before: list[PageLayout], c: _Cell, cells: list[_Cell]) -> str:
    """The value's column header: the column's topmost cell on this page, or, on a table
    continued from earlier pages, that column's header on the page the table starts on.
    "" when the topmost cell is the value itself, is not shaped like a header, or is not
    the nearest cell above the value that prints no value (another table's cell or a
    second header band stands between them)."""
    above = [
        o
        for o in cells
        if abs(o.strip[0] - c.strip[0]) < _EDGE
        and abs(o.strip[1] - c.strip[1]) < _EDGE
        and o.bottom <= c.top + _EDGE
        and not has_value(o.text)
    ]
    here = _strip_header(layout, c.cx, c.top + 1)
    if not above:
        there = _carried(layout, before, c.cx, c.top + 1)
        if _header_shaped(there):
            return there
    if not above or max(above, key=lambda o: o.bottom).text != here:
        return ""
    if here == c.text or not _header_shaped(here):
        return ""
    return here
