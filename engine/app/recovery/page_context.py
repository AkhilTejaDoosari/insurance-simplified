"""What the page prints around a value, from geometry only (owner rules 2026-11-29, WP6).

* ``plan_binding``: the plan-level and person columns a value sits under ("Basic ||
  Premium Plan", "Member || Partner || Kid"), from the nearest such heading row above it.
  A column is carried only when the layout proves it. On a ruled table the rules decide:
  the value's cell is framed by the same vertical rules as the header cells it covers (a
  merged cell with no rule between two plan columns spans both). Without rules, the value
  is aligned with exactly one header and every other column prints something beside it
  (an empty neighbour could mean one cell spanning both); a cell spans several columns
  only when its own printed line runs across the column boundary in one piece. Anything
  else is "under plan columns, column not proven" - couldn't confirm, never verified or
  not covered. Network-tier heading rows are not plan rows.
* ``plan_levels``: the plan levels the document prints as such column headers, in
  document order (levels are never ranked by name).
* ``names_a_level``: a section heading that names one of the document's plan levels - its
  printed level columns, or two or more level-shaped headings ("Gold Plan", "Silver
  Plan"). A value under it is level-specific, which only a proven column can carry (WP6:
  couldn't confirm).
* ``headings_above``: the heading lines printed above a value in the label column - one
  segment, no amount, short, wholly left of the value ("Monthly rates", "(Per Person,
  Annually)"). A basis printed there may define the amount's: it is never "not stated".
  A person level printed there ("Per Person") is the person of a deductible or
  out-of-pocket amount under it, like its period word (owner 2026-11-29, PROGRESS §4 #35;
  ``heading_person_level``; pipeline) - never of a copay, coinsurance or limit.
* ``governing_lines``: lines anywhere in the document that set a basis for amounts in
  general ("... are per certificate period unless specifically indicated otherwise",
  "Limits per Period of Coverage"). Same effect, for every amount of the document.
"""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from itertools import product
from typing import Literal

from app.reconcile.layout import PageLayout, Word
from app.recovery.labelled import TIER_WORDS, _rows, _segment_starts

Box4 = tuple[float, float, float, float]  # x0, top, x1, bottom

_AMOUNT = re.compile(r"\$\s?\d|\d\s?%")
# words that name a plan or a plan level, and words that name a person - never a tier
_LEVEL = re.compile(
    r"\b(?:plans?|standard|platinum|gold|silver|bronze|basic|premier|premium|plus|elite|"
    r"economy|essential|enhanced|option|level)\b",
    re.I,
)
_PERSON = re.compile(
    r"\b(?:students?|spouses?|partners?|child|children|kids?|dependents?|employees?|"
    r"primary\s+insured|insured|adults?|members?)\b",
    re.I,
)
# a section heading shaped like a level's name ("Gold Plan", "Premium Plan")
_LEVEL_HEADING = re.compile(
    r"^(?:the\s+)?(?:standard|platinum|gold|silver|bronze|basic|premier|premium|plus|elite|"
    r"economy|essential|enhanced)(?:\s+plus)?\s+plan$",
    re.I,
)

_GOVERNING = re.compile(
    r"\bunless\s+(?:\w+\s+){0,2}?(?:indicated|stated|noted|specified|shown)\b"
    # no number between: "Benefits are limited to 100 visits per year" is one benefit's
    # count limit, not a rule for every amount
    r"|\b(?:limits|benefits|maximums|amounts|expenses)\b(?:\s+[A-Za-z,]+){0,8}?\s+"
    r"(?:are\s+|is\s+)?(?:per|each)\b",
    re.I,
)
_HEADING_WORDS = 10


def _segments(row: Sequence[Word]) -> list[list[Word]]:
    starts = sorted(_segment_starts(row))
    return [list(row[a:b]) for a, b in zip(starts, [*starts[1:], len(row)], strict=True)]


def _text(words: Iterable[Word]) -> str:
    return " ".join(w.text for w in words)


Kind = Literal["level", "person"]


@dataclass(frozen=True)
class Column:
    """One printed plan-level or person column header."""

    kind: Kind
    name: str  # as printed
    box: Box4


@dataclass(frozen=True)
class Binding:
    """Where a value sits among plan-level and person columns. ``cells``: one entry per
    column (combination) the value applies to - several only for a proven spanning cell;
    empty when the value is not under such columns. ``proven`` False: it is under them,
    but the layout does not prove which (``reason``)."""

    cells: tuple[tuple[Column, ...], ...] = ()
    proven: bool = True
    reason: str = ""

    @property
    def under_columns(self) -> bool:
        return bool(self.cells) or not self.proven


_ALIGN = 6.0  # a value aligned with its header: left, centre or right edge within this
_BAND = 3.0  # vertical slack when looking for the neighbouring columns' words


_FILLER = re.compile(r"\b(?:per|each|person|only|or|and|the|a|an|for|of)\b|[^A-Za-z]+", re.I)


# words that print a person level - who an amount is counted for ("(Per Person,
# Annually)", "Individual", "per Insured Member", "Family")
_PERSON_LEVEL = re.compile(
    r"\bper\s+(?:insured\s+|covered\s+)?(?:person|individual|member|participant|insured)\b"
    r"|\b(?:individual|family|families)\b",
    re.I,
)


def prints_person_level(text: str) -> bool:
    """The printed words name a person level ("Per Person", "Individual", "Family")."""
    return bool(_PERSON_LEVEL.search(text))


_FAMILY_LEVEL = re.compile(r"\bfamil(?:y|ies)\b", re.I)


def heading_person_level(headings: Iterable[str]) -> Literal["individual", "family"] | None:
    """The one person level these heading lines print ("(Per Person, Annually)" ->
    individual, "Family" -> family), None when they print none or both (fail closed: a
    heading row printing "Individual / Family", or an individual heading and a family one
    above the same value, does not say which applies)."""
    found: set[Literal["individual", "family"]] = set()
    for text in headings:
        for m in _PERSON_LEVEL.finditer(text):
            found.add("family" if _FAMILY_LEVEL.search(m.group(0)) else "individual")
    return found.pop() if len(found) == 1 else None


def names_a_person(text: str) -> bool:
    """The printed words name only a person or group of people ("Student", "Dependent
    (Spouse/Child)", "per person Primary Insured") - never a thing named after one
    ("Member Saving Site")."""
    return bool(_PERSON.search(text)) and not _FILLER.sub("", _PERSON.sub("", text))


def _kind(seg: Sequence[Word]) -> Kind | None:
    text = _text(seg)
    if _PERSON.search(text):
        return "person"
    return "level" if _LEVEL.search(text) else None


def _header_columns(row: Sequence[Word]) -> list[Column] | None:
    """The plan-level or person columns a heading row names: at least two distinct short
    headers of plan or person words, no amount, no tier word. A leading segment that names
    neither is the label column's own header ("Benefits || Basic || Premium")."""
    segs = _segments(row)
    if TIER_WORDS.search(_text(row)) or _AMOUNT.search(_text(row)):
        return None
    if len(segs) > 2 and _kind(segs[0]) is None:
        segs = segs[1:]
    if len(segs) < 2 or any(len(s) > 4 or _kind(s) is None for s in segs):
        return None
    names = [_text(s) for s in segs]
    if len({n.casefold() for n in names}) != len(names):  # "Plan Pays || Plan Pays": a row
        return None
    return [
        Column(
            _kind(s) or "level",
            n,
            (s[0].box.x0, min(w.box.top for w in s), s[-1].box.x1, max(w.box.bottom for w in s)),
        )
        for s, n in zip(segs, names, strict=True)
    ]


def _is_plan_row(row: Sequence[Word]) -> bool:
    return _header_columns(row) is not None


def _words_in(layout: PageLayout, box: Box4) -> list[Word]:
    x0, top, x1, bottom = box
    return [
        w
        for w in layout.words
        if x0 - 1 <= w.box.cx <= x1 + 1 and top - 1 <= (w.box.top + w.box.bottom) / 2 <= bottom + 1
    ]


def _header_y(layout: PageLayout, c: Column) -> float:
    """The height at which a header cell's side rules are read: just above the rule that
    closes the header row (a table frame may start there), else the header's middle."""
    below = [
        r.at
        for r in layout.h_rules
        if c.box[3] <= r.at <= c.box[3] + 20 and r.a - 1 <= c.box[0] and c.box[2] <= r.b + 1
    ]
    return min(below) - 1.5 if below else (c.box[1] + c.box[3]) / 2


def _ruled_columns(
    layout: PageLayout, box: Box4, cols: Sequence[Column]
) -> list[Column] | str | None:
    """On a ruled table: the columns whose header cells the value's own cell covers - its
    cell is bounded by the same vertical rules as those header cells (a merged cell with
    no rule between two plan columns spans both). None when the rules don't frame the
    header cells or the value (then the alignment rules decide)."""
    x0, top, x1, _ = box
    heads = [layout.v_strip(c.box[0] + 1, _header_y(layout, c)) for c in cols]
    cell = layout.v_strip((x0 + x1) / 2, top + 3)
    if cell is None or any(h is None for h in heads):
        return None
    strips = [h for h in heads if h is not None]
    if len(set(strips)) != len(strips):  # the header row's columns are not separate cells
        return None
    if x0 < cell[0] - 1 or x1 > cell[1] + 1:
        return "column_span_unproven"  # the value's words run outside its own cell
    covered = [
        c for c, h in zip(cols, strips, strict=True) if cell[0] - 1 <= h[0] and h[1] <= cell[1] + 1
    ]
    edges = sorted(e for c, h in zip(cols, strips, strict=True) if c in covered for e in h)
    if not covered or abs(edges[0] - cell[0]) > 1 or abs(edges[-1] - cell[1]) > 1:
        return "column_span_unproven"  # the cell does not line up with the header cells
    return covered


def _columns_of(layout: PageLayout, box: Box4, cols: Sequence[Column]) -> list[Column] | str:
    """The columns of one heading row a value applies to, or why that is not proven: by
    the table's rules when they frame the header and the value, else by alignment."""
    ruled = _ruled_columns(layout, box, cols)
    if ruled is not None:
        return ruled
    x0, top, x1, bottom = box
    cx = (x0 + x1) / 2

    def aligned(c: Column) -> bool:
        a, _, b, _ = c.box
        return abs(x0 - a) <= _ALIGN or abs(x1 - b) <= _ALIGN or abs(cx - (a + b) / 2) <= _ALIGN

    home = [c for c in cols if aligned(c)]
    spanned = [c for c in cols if c.box[0] < x1 and c.box[2] > x0]
    if len(home) != 1 or home[0] not in spanned:
        return "column_alignment_unproven"
    own = _words_in(layout, box)
    if len(spanned) > 1:
        # a spanning cell: one of its printed lines runs across every column boundary in
        # one piece, and none of its lines starts a separate piece in a later column
        starts = [c.box[0] for c in spanned[1:]]
        lines = _rows(PageLayout(layout.number, layout.width, layout.height, own))
        pieces = [seg for line in lines for seg in _segments(line)]
        crossing = all(
            any(p[0].box.x0 < s - _ALIGN and p[-1].box.x1 > s for p in pieces) for s in starts
        )
        if not crossing or any(p[0].box.x0 >= starts[0] - _ALIGN for p in pieces):
            return "column_span_unproven"
    ids = {id(w) for w in own}
    order = sorted(cols, key=lambda c: c.box[0])
    for i, c in enumerate(order):
        if c in spanned:
            continue
        left = c.box[0] - 10
        right = order[i + 1].box[0] - 10 if i + 1 < len(order) else float("inf")
        beside = any(
            id(w) not in ids
            and left <= w.box.cx < right
            and top - _BAND <= (w.box.top + w.box.bottom) / 2 <= bottom + _BAND
            for w in layout.words
        )
        if not beside:  # an empty neighbour: the cell may span it
            return "column_span_unproven"
    return spanned


def plan_binding(layout: PageLayout, box: Box4) -> Binding:
    """The plan-level and person columns a value applies to (see module docstring)."""
    x0, top, x1, _ = box
    nearest: dict[Kind, list[Column]] = {}
    for row in _rows(layout):
        if max(w.box.bottom for w in row) > top + 1:
            break
        cols = _header_columns(row)
        if cols is None:
            continue
        if not (x1 > cols[0].box[0] - 10 and x0 < cols[-1].box[2] + 10):
            continue
        kinds = {c.kind for c in cols}
        if len(kinds) > 1:
            return Binding(proven=False, reason="column_kinds_mixed")
        nearest[kinds.pop()] = cols
    if not nearest:
        return Binding()
    if len(nearest) > 1:  # a level row and a person row above: nesting is not proven
        return Binding(proven=False, reason="nested_columns_unproven")
    hit = _columns_of(layout, box, next(iter(nearest.values())))
    if isinstance(hit, str):
        return Binding(proven=False, reason=hit)
    return Binding(tuple(product(hit)))


def in_plan_columns(layout: PageLayout, box: Box4) -> bool:
    """The value lies below a plan/person heading row and within its columns' span."""
    return plan_binding(layout, box).under_columns


def level_key(name: str) -> str:
    """A level's name as compared: case and spacing folded, a trailing "plan" dropped."""
    return re.sub(r"\s+plans?$", "", " ".join(name.split()).casefold())


def plan_levels(layouts: Iterable[PageLayout]) -> list[tuple[int, Column]]:
    """Every plan level printed as a column header - (page, header) at its first
    occurrence, in document order."""
    seen: dict[str, tuple[int, Column]] = {}
    for layout in layouts:
        for row in _rows(layout):
            for c in _header_columns(row) or ():
                if c.kind == "level":
                    seen.setdefault(level_key(c.name), (layout.number, c))
    return list(seen.values())


def level_headings(layouts: Iterable[PageLayout]) -> list[str]:
    """Section headings shaped like plan levels ("Gold Plan" ... "Silver Plan"), when the
    document prints at least two different ones: then they name its levels. One alone is
    the document's own plan name, not a level among several."""
    found: dict[str, str] = {}
    for layout in layouts:
        for row in _rows(layout):
            text = _text(row)
            if len(_segment_starts(row)) == 1 and _LEVEL_HEADING.match(text):
                found.setdefault(level_key(text), text)
    return list(found.values()) if len(found) > 1 else []


def names_a_level(heading: str, levels: Iterable[str]) -> bool:
    """A section heading that names one of ``levels`` (the document's printed level
    columns and level_headings), alone or after the family's name ("Acme Standard Plan")."""
    key = level_key(heading)
    return bool(key) and any(
        key == (k := level_key(n)) or key.endswith(" " + k)
        for n in levels  # "ISI ... Standard"
    )


def headings_above(layout: PageLayout, box: Box4) -> list[str]:
    """Heading lines above the value, in the label column (see module docstring)."""
    x0, top, _, bottom = box
    rows = _rows(layout)
    out = []
    for k, row in enumerate(rows):
        if max(w.box.bottom for w in row) > top + 1:
            break
        text = _text(row)
        if (
            len(_segment_starts(row)) == 1
            and len(row) <= _HEADING_WORDS
            and not _AMOUNT.search(text)
            and max(w.box.x1 for w in row) < x0
            and _left_of_amounts(row, rows[k + 1 :], bottom)
        ):
            out.append(text)
    return out


def _left_of_amounts(row: Sequence[Word], below: Sequence[Sequence[Word]], bottom: float) -> bool:
    """The line ends left of every amount printed from it down to the value's row: it is in
    the label column. A short line inside a value column (a "per prescription" line under
    an in-network price) is a cell, not a heading (owner 2026-12-18, D-123 P4)."""
    xs = [
        w.box.x0
        for r in below
        if min(w.box.top for w in r) <= bottom
        for w in r
        if _AMOUNT.search(w.text)
    ]
    return not xs or max(w.box.x1 for w in row) < min(xs)


def governing_lines(layouts: Iterable[PageLayout]) -> list[str]:
    """Printed lines that set a basis for amounts in general, anywhere in the document:
    a default ("... unless otherwise stated") or a rule for amounts in the plural ("Limits
    per Period of Coverage"), printed without an amount of their own (a benefit's own line,
    "Limit per day: $250", is not a rule for the others). The caller keeps those that
    print a basis (semantic.prints_basis)."""
    return [
        text
        for layout in layouts
        for row in _rows(layout)
        if _GOVERNING.search(text := _text(row)) and not _AMOUNT.search(text)
    ]


# a heading that names limits and the period they run for, with the amounts it excepts:
# "Limits per Period of Coverage Unless Stated as Maximum Limit" (e4a351 section headers)
_LIMITS_HEADING = re.compile(
    r"^\s*limits\s+(?P<basis>(?:per|each)\s+[a-z ]+?)"
    r"(?:\s+unless\s+(?:otherwise\s+)?stated\s+as\s+(?P<exc>[a-z ]+?))?\s*$",
    re.I,
)


@dataclass(frozen=True)
class LimitsHeading:
    """A printed "Limits per <period> [Unless Stated as <words>]" line and its place."""

    page: int
    top: float
    text: str  # the whole printed line
    basis_words: str  # "per Period of Coverage"
    exception: str  # "Maximum Limit", or ""


def limits_heading(text: str) -> tuple[str, str] | None:
    """(the basis words, the excepted words) of a limits heading line, else None."""
    m = _LIMITS_HEADING.match(" ".join(text.split()))
    if m is None or len(text.split()) > 12:
        return None
    return m.group("basis"), m.group("exc") or ""


def limits_headings(layouts: Iterable[PageLayout]) -> list[LimitsHeading]:
    """Every limits heading line of the document (no amount of its own), in reading order."""
    out = []
    for layout in sorted(layouts, key=lambda lay: lay.number):
        for row in _rows(layout):
            text = _text(row)
            if _AMOUNT.search(text) or (parts := limits_heading(text)) is None:
                continue
            top = min(w.box.top for w in row)
            out.append(LimitsHeading(layout.number, top, text, *parts))
    return out


def covering_limits_heading(
    headings: Sequence[LimitsHeading], page: int, top: float
) -> LimitsHeading | None:
    """The limits heading a value at (page, top) is printed under: the last one before it
    in reading order (an earlier page, or above it on its page). None before the first."""
    before = [h for h in headings if (h.page, h.top) < (page, top - 1)]
    return before[-1] if before else None


def benefit_summary_labels(layouts: Iterable[PageLayout]) -> list[str] | None:
    """What the document's benefit summary names: on each page that prints plan-level
    column headers (the summary table), every row's label-column words (the row's first
    printed piece, wholly left of the level columns) and every one-piece line without an
    amount below the header row (section titles). None when no page prints such a table:
    the summary cannot be located."""
    out: list[str] = []
    found = False
    for layout in layouts:
        rows = _rows(layout)
        head = next(
            (
                (k, cols)
                for k, row in enumerate(rows)
                if (cols := _header_columns(row)) and all(c.kind == "level" for c in cols)
            ),
            None,
        )
        if head is None:
            continue
        found = True
        k, cols = head
        edge = min(c.box[0] for c in cols) - 2
        for row in rows[k + 1 :]:
            first = _segments(row)[0]
            text = _text(row)
            if first[-1].box.x1 < edge:
                out.append(_text(first))
            elif len(_segment_starts(row)) == 1 and not _AMOUNT.search(text):
                if len(row) <= _HEADING_WORDS:
                    out.append(text)
    return out if found else None


__all__ = [
    "Binding",
    "Column",
    "LimitsHeading",
    "benefit_summary_labels",
    "covering_limits_heading",
    "governing_lines",
    "heading_person_level",
    "headings_above",
    "in_plan_columns",
    "level_headings",
    "level_key",
    "limits_heading",
    "limits_headings",
    "names_a_level",
    "names_a_person",
    "plan_binding",
    "plan_levels",
    "prints_person_level",
]
