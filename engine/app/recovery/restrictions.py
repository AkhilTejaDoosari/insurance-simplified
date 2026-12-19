"""Attach governing text to verified values, using only text printed in the PDF.

A cost is only half the answer when the same printed row says "Prior authorization
required" or a dagger points to a footnote. Two links are made, both deterministic:

1. **Same-row governing column.** On benefit tables the conditions sit in a column of
   their own ("Limitations, Exceptions & Other Important Information"). When BOTH the
   value and that column's cell are verified facts of the same printed row (same page,
   row label and group), the limitation is attached. Cells that only say "none" attach
   nothing; two governing cells in one row are ambiguous and attach nothing.
2. **Footnote markers.** When the verified value, its row label or its group label has a
   marker (†, ‡, §, *), the footnote is the line in the PDF's text layer that starts
   with that marker, outside the table row, on the same page or - for tables whose
   notes are printed later - the first following page that has one. If that page has
   more than one line starting with the marker the link is ambiguous and nothing is
   attached.

Unverified text is never attached; a limitation cell that continues onto the next page
is unresolved in the verifier and therefore attaches nothing.

**Open conditions (P0-04).** Structural verification (D-034 key 1) proves the value is
printed in that row and column. It does not prove the fact is complete for the user.
Every verified fact therefore lists what is still open about the text that governs it:

* ``footnote_unresolved`` - the value or its row label carries a marker whose footnote
  could not be linked to exactly one printed line (missing or ambiguous);
* ``governing_text_unverified`` - the page has a governing column (some row's
  limitation cell was proposed or verified) but this row's cell is not verified;
* ``governing_text_ambiguous`` - two verified governing cells in the row;
* ``cross_reference_unresolved`` - the value, or text attached to it, sends the reader
  elsewhere ("see …", "refer to …", a page or section, the plan document).

A fact is presentable as fully verified only when key 1 holds, no condition is open and
the semantic check (key 2, WP8) has confirmed it. Until key 2 exists, nothing qualifies:
the UI must show verified facts with their open conditions, never as complete.

**Found, not fully confirmed (owner 2026-12-12, beta.1 lane L1).** A table fact whose ONLY
open condition is ``governing_text_unverified`` and that passed everything else a verified
fact needs (key 1, the code reading, the judge by the same votes) is shown as a yellow
"found, not fully confirmed" value - never verified (``found_not_confirmed``). It carries
the printed words a reader proposed for the row's governing cell, when exactly one such
text was located word for word on the page (``proposed_limitation``): quoted as not
confirmed for this row, never attached as a restriction.

**Depends on another document (owner 2026-12-12, beta.1 plan 2 lane X).** A table fact
whose ONLY open condition is ``external_reference``, or ``cross_reference_unresolved``, and
whose every reference the code proved points outside this PDF (``outside_reference``: the
page where it is printed and its printed words; ``governing.outside_reference``), is the
second yellow kind under the same terms - never verified.
"""

import itertools
import re
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, NamedTuple

from app.reconcile.engine import Fact
from app.reconcile.layout import Box, PageLayout, Word, norm
from app.reconcile.verify import Status, Verdict
from app.recovery.labelled import generic_label
from app.recovery.page_context import Binding

GOVERNING_COLUMN = re.compile(
    r"limitation|exception|important information|restriction|prior auth|notes?\b|why this matters",
    re.I,
)
MARKERS = ("†", "‡", "§", "*")
_EMPTY = {"", "none", "na", "notapplicable", "nolimitations"}
CROSS_REFERENCE = re.compile(
    # "see" only with a reference target - "you can see the specialist" is not one
    r"\bsee\s+(?:the\s+|your\s+|our\s+|a\s+|an\s+)?(?:[\w-]+\s+){0,3}?"
    r"(?:list|chart|page|section|below|above|plan document|policy|certificate|summary|"
    r"evidence of coverage|benefit booklet|booklet|document|glossary|appendix|schedule|"
    r"www\.|https?:|[\w.-]+\.(?:com|gov|org|net)\b)|"
    # "section" as a part of the document - never the hyphenated "C-section" (a delivery)
    r"\brefer(?:s|red)? to\b|\bpage \d|(?<![\w-])section\b|\bplan document|"
    r"\bpolicy (?:document|certificate)|\bcertificate of coverage|\bsummary plan description"
    r"|\bevidence of coverage|\bfor more information\b|\bdetails? (?:in|at)\b"
    r"|\bcall\s+(?:us\s+)?(?:at\s+)?(?:1[-\s.])?\(?\d{3}",
    re.I,
)


class OpenCondition:
    FOOTNOTE = "footnote_unresolved"
    GOVERNING_UNVERIFIED = "governing_text_unverified"
    GOVERNING_AMBIGUOUS = "governing_text_ambiguous"
    CROSS_REFERENCE = "cross_reference_unresolved"
    EXTERNAL = "external_reference"  # set by governing.resolve
    HEADING = "heading_unproven"


class FoundKind:
    """Why a fact is "found, not fully confirmed" (``VerifiedFact.found_reason``)."""

    GOVERNING = "governing_text_unverified"
    OUTSIDE = "outside_reference"


@dataclass
class VerifiedFact:
    fact: Fact
    restrictions: list[str] = field(default_factory=list)
    footnotes: list[str] = field(default_factory=list)
    open_conditions: list[str] = field(default_factory=list)
    semantic_confirmed: bool = False  # D-034 key 2: code reading + judge (semantic.py)
    semantic_reasons: list[str] = field(default_factory=list)
    readings: list[Any] = field(default_factory=list)  # semantic.Interpretation (key 2 code)
    judge: Any = None  # semantic.JudgeVerdict, when the judge ran
    context: list[str] = field(default_factory=list)  # P1-01 governing text elsewhere
    definitions: list[str] = field(default_factory=list)
    possible_exclusions: list[str] = field(default_factory=list)
    # its plan-level and person columns, from the layout (WP6; set by the code reading)
    binding: Binding = field(default_factory=Binding)
    # a printed column heading the value is shown with ("Coinsurance": owner 2026-11-29,
    # D-048 rule 4; set by the code reading); "" for none
    column_label: str = ""
    # the printed words a reader proposed for this row's governing cell, located exactly on
    # the page but not proven to be this row's cell ("" for none; governing_text_unverified)
    proposed_limitation: str = ""
    # the page each footnote in ``footnotes`` is printed on (the same order)
    footnote_pages: list[int] = field(default_factory=list)
    # every reference printed with the fact proven to point outside this PDF: the page it
    # is printed on and its printed sentences (governing.outside_reference); None unproven
    outside_reference: tuple[int, tuple[str, ...]] | None = None

    @property
    def is_governing_text(self) -> bool:
        return bool(GOVERNING_COLUMN.search(self.fact.header))

    @property
    def proposed_by_all(self) -> set[str]:
        return set(self.fact.proposed_by)

    @property
    def structurally_verified(self) -> bool:
        return True  # only key-1 facts become VerifiedFacts

    @property
    def presentable_as_verified(self) -> bool:
        """The only state the UI may call fully verified (P0-04)."""
        return self.structurally_verified and self.semantic_confirmed and not self.open_conditions

    @property
    def found_not_confirmed(self) -> bool:
        """Yellow (owner 2026-12-12): everything a verified fact needs holds but one open
        condition, named by ``found_reason``. Never verified."""
        return self.found_reason is not None

    @property
    def found_reason(self) -> str | None:
        """Why the fact is yellow, or None: the judge confirmed it (with key 1 and the code
        reading), and its only open condition is the unproven governing cell of its row
        (L1), or a reference the code proved points outside this PDF (lane X)."""
        if not (self.structurally_verified and self.semantic_confirmed) or self.is_governing_text:
            return None
        return yellow_kind(self.open_conditions, self.outside_reference)

    def _open(self, condition: str) -> None:
        if condition not in self.open_conditions:
            self.open_conditions.append(condition)


def yellow_kind(
    open_conditions: Sequence[str], outside: tuple[int, tuple[str, ...]] | None
) -> str | None:
    """The yellow kind a fact's open conditions allow, before the judge: exactly the
    unproven governing cell, or exactly one reference condition proven outside."""
    held = list(open_conditions)
    if held == [OpenCondition.GOVERNING_UNVERIFIED]:
        return FoundKind.GOVERNING
    if held in ([OpenCondition.EXTERNAL], [OpenCondition.CROSS_REFERENCE]) and outside:
        return FoundKind.OUTSIDE
    return None


def _lines(words: Sequence[Word]) -> list[list[Word]]:
    lines: list[list[Word]] = []
    for w in sorted(words, key=lambda w: (w.box.top, w.box.x0)):
        if lines and abs(lines[-1][0].box.top - w.box.top) <= 2.5:
            lines[-1].append(w)
        else:
            lines.append([w])
    return [sorted(line, key=lambda w: w.box.x0) for line in lines]


def _footnote(layout: PageLayout, marker: str, below: float) -> list[str] | None:
    """Lines that start with ``marker`` below y=``below``; continuation lines (no new
    marker, small vertical gap) are joined."""
    lines = _lines(layout.words)
    found: list[str] = []
    for i, line in enumerate(lines):
        if line[0].box.top <= below or not line[0].text.startswith(marker):
            continue
        if line[0].text == marker and len(line) == 1:
            continue
        text = [" ".join(w.text for w in line)]
        bottom = max(w.box.bottom for w in line)
        height = max(w.box.bottom - w.box.top for w in line)
        for nxt in lines[i + 1 :]:
            if nxt[0].box.top - bottom > 0.8 * height or nxt[0].text[:1] in MARKERS:
                break
            text.append(" ".join(w.text for w in nxt))
            bottom = max(w.box.bottom for w in nxt)
        found.append(" ".join(text))
    return found


def _markers(*texts: str) -> list[str]:
    return [m for m in MARKERS if any(t.rstrip().endswith(m) or f"{m} " in t for t in texts)]


def link(
    facts: list[Fact],
    layouts: Sequence[PageLayout] = (),
    verdicts: Sequence[Verdict] = (),
) -> list[VerifiedFact]:
    out = [VerifiedFact(f) for f in facts]
    _link_rows(out, verdicts, layouts)
    _link_footnotes(out, layouts)
    for vf in out:
        if any(CROSS_REFERENCE.search(t) for t in (vf.fact.value, *vf.restrictions, *vf.footnotes)):
            vf._open(OpenCondition.CROSS_REFERENCE)
        if generic_label(vf.fact.label) and not vf.fact.group_labels:
            # a table row label that doesn't name the benefit, with no printed group row
            vf._open(OpenCondition.HEADING)
    return out


def _link_rows(
    out: list[VerifiedFact], verdicts: Sequence[Verdict], layouts: Sequence[PageLayout] = ()
) -> None:
    rows: dict[tuple[int, str, str], list[VerifiedFact]] = defaultdict(list)
    for vf in out:
        f = vf.fact
        rows[(f.page, norm(" ".join(f.group_labels)), norm(f.label))].append(vf)

    # pages with a governing column: some row's limitation cell was proposed or verified
    governing_pages = {vf.fact.page for vf in out if vf.is_governing_text}
    proposed_governing: set[tuple[int, str]] = set()
    for v in verdicts:
        c = v.candidate
        if c.header_path and GOVERNING_COLUMN.search(c.header_path[-1]):
            governing_pages.add(c.page)
            if v.status is not Status.VERIFIED:
                proposed_governing.add((c.page, norm(c.label)))
    proposed_text = _proposed_limitations(verdicts)

    by_page = {lay.number: lay for lay in layouts}
    for (page, group, label), members in rows.items():
        governing = [m for m in members if m.is_governing_text]
        values = [m for m in members if not m.is_governing_text]
        if len(governing) > 1:
            for m in values:
                m._open(OpenCondition.GOVERNING_AMBIGUOUS)
            continue
        if not governing:
            if page in governing_pages or (page, label) in proposed_governing:
                around = _Around(by_page.get(page + 1), by_page.get(page - 1))
                cell = _governing_cell(by_page.get(page), values, out, around)
                _attach_cell(values, cell)
                _quote_proposed(values, proposed_text.get((page, group, label), {}))
            continue
        if _crosses_row_rule(by_page.get(page), governing[0].fact):
            # P5 (D-123): the verified text runs across a rule drawn through its column -
            # it is more than this row's cell; the row takes its own cell from the page
            around = _Around(by_page.get(page + 1), by_page.get(page - 1))
            _attach_cell(values, _governing_cell(by_page.get(page), values, out, around))
            continue
        if norm(governing[0].fact.value) in _EMPTY:
            continue  # verified "None": resolved, nothing to attach
        text = governing[0].fact.value
        for m in values:
            m.restrictions.append(text)


def _proposed_limitations(
    verdicts: Sequence[Verdict],
) -> dict[tuple[int, str, str], dict[str, str]]:
    """(page, group, label) -> the governing-cell texts readers proposed for that row and
    the verifier did not prove, each located word for word on the page (by norm)."""
    out: dict[tuple[int, str, str], dict[str, str]] = defaultdict(dict)
    for v in verdicts:
        c = v.candidate
        if not (c.header_path and GOVERNING_COLUMN.search(c.header_path[-1])):
            continue
        if v.status is Status.VERIFIED or v.value is None or not v.value.exact:
            continue
        if norm(c.value) not in _EMPTY:
            row = (c.page, norm(" ".join(c.group_labels)), norm(c.label))
            out[row].setdefault(norm(c.value), " ".join(c.value.split()))
    return out


def _quote_proposed(values: Sequence[VerifiedFact], texts: dict[str, str]) -> None:
    """A row left open by its governing cell carries the one printed text a reader proposed
    for that cell (never two that differ), to be quoted as not confirmed for this row."""
    if len(texts) != 1:
        return
    for m in values:
        if OpenCondition.GOVERNING_UNVERIFIED in m.open_conditions:
            m.proposed_limitation = next(iter(texts.values()))


def _attach_cell(values: Sequence[VerifiedFact], cell: str | None) -> None:
    """A row whose governing cell no reader proved: its cell as read from the page, or
    open when that cannot be read (None)."""
    for m in values:
        if cell is None:
            m._open(OpenCondition.GOVERNING_UNVERIFIED)
        elif norm(cell) not in _EMPTY:
            m.restrictions.append(cell)


def _governing_cell(
    layout: PageLayout | None,
    values: Sequence[VerifiedFact],
    out: Sequence[VerifiedFact],
    around: "_Around | None" = None,
) -> str | None:
    """The printed text of the row's own governing-column cell, read from the ruled page
    (procedure 3.3, owner 2026-12-09): a limitation cell merged over several rows, or one
    no reader proposed, is still the cell the row's rules bound. The column is found where
    a verified governing cell of the page sits or under the page's printed governing
    header ("Limitations, Exceptions ..."); the cell is that column's strip between the
    horizontal rules above and below the row's values (_cell), and every word in it lies
    wholly inside. None (the row stays open) unless all of that holds for every value of
    the row with one cell, and the cell prints something readable.

    Lane b1-L2: only printed text in the row's own column names it (_same_column); a page
    with no such text that continues the ``previous`` page's grid takes the column named
    there (_carried_columns); and the column's last cell on a page is read only when the
    ``following`` page proves the cell ends there (_cut_by_page_break)."""
    if layout is None or not layout.ruled or not values:
        return None
    following, previous = around or _Around(None, None)
    sources = _sources(layout, out)
    heads = [w for w in layout.words if _GOVERNING_HEADER.match(w.text)]
    before = _sources(previous, out) if previous is not None and not sources else []
    cells: set[tuple[float, float, float, float] | None] = set()
    for v in values:
        y = v.fact.value_box[1] + 1
        strips = {_same_column(layout, x, at, y) for x, at in sources}
        if before and previous is not None:
            strips = _carried_columns(layout, previous, before, y)
        strips.discard(None)
        if len(strips) != 1:
            cells.add(None)  # no column, or several: nothing to read for this row
            break
        cells.add(_cell(layout, strips.pop() or (0.0, 0.0), y, v.fact.label_box))
    if len(cells) != 1 or (box := cells.pop()) is None:
        return None
    x0, top, x1, _bottom = box
    row_top = min(v.fact.label_box[1] for v in values if v.fact.label_box is not None)
    if any(x0 <= h.box.cx <= x1 and top <= h.box.top < row_top - 1 for h in heads):
        # the "cell" holds the column's header, printed above the row: an unruled column,
        # not a cell. The word "limitations" in a cell's own text, level with or below
        # the row's label, is not a header (P5: a merged cell that mentions limitations).
        return None
    words = _words_in(layout, box)
    if not words or _separate_blocks(words):
        # a blank cell or one a word straddles: nothing proven to attach; or text in
        # blocks far apart - cells whose separator the page draws as a bar, not a rule
        return None
    text = " ".join(" ".join(w.text for w in line) for line in _lines(words))
    label = layout.v_strip(_cx(values[0].fact.label_box or box), values[0].fact.value_box[1] + 1)
    if _cut_by_page_break(layout, box, label, following, text):
        return None  # the cell may go on over the page: its words here are not all of it
    return text


_GOVERNING_HEADER = re.compile(r"limitations?\b|exceptions?\b", re.I)


def _sources(layout: PageLayout, out: Sequence[VerifiedFact]) -> list[tuple[float, float]]:
    """Printed text that names the governing column on ``layout``: its verified governing
    cells and its "Limitations/Exceptions" header words, as (x, y) points."""
    cells = [
        (_cx(g.fact.value_box), g.fact.value_box[1] + 1)
        for g in out
        if g.is_governing_text and g.fact.page == layout.number
    ]
    heads = [w for w in layout.words if _GOVERNING_HEADER.match(w.text)]
    return cells + [(h.box.cx, h.box.top + 1) for h in heads]


def _words_in(layout: PageLayout, box: tuple[float, float, float, float]) -> list[Word]:
    """The cell's words; [] when a word straddles its edges or one is unreadable.

    P5 (D-123): a line of text may run a little past the row rule under or over it (its
    descenders, a tight cell). A word whose middle lies inside the cell and that runs at
    most _OVERHANG of its height past the rule is the cell's; one whose middle lies in
    the next row's cell and that reaches at most that far into this cell is that row's,
    not this one's. Any other word across a row rule, and every word across a column
    rule, straddles the cell: nothing is read."""
    x0, top, x1, bottom = box
    inside = []
    for w in layout.words:
        b = w.box
        if b.x1 < x0 or b.x0 > x1 or b.bottom < top or b.top > bottom:
            continue
        if not (b.x0 >= x0 - 1 and b.x1 <= x1 + 1):
            return []
        mine = _in_row(b, top, bottom)
        if mine is None:
            return []
        if not mine:
            continue  # the neighbouring row's line running past the rule
        if w.hidden or w.doubtful:
            return []
        inside.append(w)
    return inside


_OVERHANG = 0.3


def _in_row(b: Box, top: float, bottom: float) -> bool | None:
    """Whether a word overlapping the band ``top``..``bottom`` is printed in it (True), in
    the row above or below it running a little over the rule (False), or across the rule
    (None: the drawing does not say whose it is)."""
    if b.top >= top - 1 and b.bottom <= bottom + 1:
        return True
    slack = _OVERHANG * (b.bottom - b.top)
    mid = (b.top + b.bottom) / 2
    if top < mid < bottom:
        return True if top - b.top <= slack and b.bottom - bottom <= slack else None
    reach = min(b.bottom, bottom) - max(b.top, top)
    return False if reach <= slack else None


def _crosses_row_rule(layout: PageLayout | None, cell: Fact) -> bool:
    """A verified governing cell whose printed words fall on both sides of a horizontal
    rule drawn across its column (inside its box): text of more than one ruled cell."""
    if layout is None or not layout.ruled:
        return False
    x0, top, x1, bottom = cell.value_box
    cx = (x0 + x1) / 2
    mids = [
        (w.box.top + w.box.bottom) / 2
        for w in layout.words
        if x0 - 1 <= w.box.cx <= x1 + 1 and top - 1 <= (w.box.top + w.box.bottom) / 2 <= bottom + 1
    ]
    return any(
        any(m < r.at for m in mids) and any(m > r.at for m in mids)
        for r in layout.h_rules
        if r.a - 1 <= cx <= r.b + 1 and top < r.at < bottom
    )


def _same_column(layout: PageLayout, x: float, at: float, y: float) -> tuple[float, float] | None:
    """The column strip around ``x`` at the row's height ``y``, when the printed text at
    (``x``, ``at``) that names it - the governing header or a verified governing cell -
    sits in that same strip (the same vertical rules bound it at both heights, or the
    header row's own rules sit a little inside the body's: _same_strip). Text of another
    table on the page ("Why This Matters"), or prose outside the table that only uses
    the word "limitations", names no column of this row: None."""
    here, there = layout.v_strip(x, y), layout.v_strip(x, at)
    if here is None or there is None or not _same_strip(here, there):
        return None
    return here


def _same_strip(a: tuple[float, float], b: tuple[float, float]) -> bool:
    """Two column strips are one column: both edges within the rule tolerance, or they
    overlap by at least 90 % of their union (a header row drawn with its own rules a few
    points inside the body's; another column overlaps a column by far less)."""
    if abs(a[0] - b[0]) <= _RULE_TOL and abs(a[1] - b[1]) <= _RULE_TOL:
        return True
    inter = min(a[1], b[1]) - max(a[0], b[0])
    union = max(a[1], b[1]) - min(a[0], b[0])
    return union > 0 and inter / union >= _SAME_STRIP


class _Around(NamedTuple):
    """The pages after and before a row's page (a cell cut by the page break; a table
    continued without its header)."""

    following: PageLayout | None
    previous: PageLayout | None


def _separate_blocks(words: Sequence[Word]) -> bool:
    """The cell's lines fall into blocks with a gap of two line heights or more between
    them. Paragraphs of one cell are set at most a blank line apart; a wider gap is two
    rows' cells inside one box whose separating rule was not read."""
    lines = _lines(words)
    for upper, lower in itertools.pairwise(lines):
        height = max(w.box.bottom - w.box.top for w in upper)
        gap = min(w.box.top for w in lower) - max(w.box.bottom for w in upper)
        if height > 0 and gap >= _BLOCK_GAP * height:
            return True
    return False


_BLOCK_GAP = 2.0


def _grid(layout: PageLayout, y: float) -> list[float]:
    """The x of every vertical rule crossing height ``y``: the table's column grid there."""
    return sorted(r.at for r in layout.v_rules if r.a - 1 <= y <= r.b + 1)


def _carried_columns(
    layout: PageLayout, previous: PageLayout, sources: Sequence[tuple[float, float]], y: float
) -> set[tuple[float, float] | None]:
    """A page that continues the table without printing its header again: the columns
    the sources on the previous page name, each where the previous page's grid at the
    source's height is this page's grid at the row's height, rule for rule (the same
    table). The caller reads a cell only when exactly one column is named."""
    here = _grid(layout, y)
    named: set[tuple[float, float] | None] = set()
    for x, at in sources:
        there = _grid(previous, at)
        if len(here) == len(there) and all(
            abs(a - b) <= _RULE_TOL for a, b in zip(here, there, strict=True)
        ):
            named.add(layout.v_strip(x, y))
    return named


_RULE_TOL = 1.5
_SAME_STRIP = 0.9


def _cut_by_page_break(
    layout: PageLayout,
    box: tuple[float, float, float, float],
    label: tuple[float, float] | None,
    following: PageLayout | None,
    text: str,
) -> bool:
    """False only when the cell (printing ``text``) provably ends where its rules close
    it. The first ruled band after it - further down its page, else on the ``following``
    page below a repeated governing header - that prints in its column or in the row's
    label column decides: an empty label column is this cell going on (True); a printed
    label starts a new row. Over the page break a new row ends the cell only when the
    column prints nothing in that band, or the cell's text ends a sentence and the band's
    column text starts one - a cell can run on into the next row's merged band. With no
    such band the cell ends only on the document's last page; anything unproven is True
    (the row stays open)."""
    x0, _top, x1, bottom = box
    cx = (x0 + x1) / 2
    if label is None:
        return True

    def across(page: PageLayout, after: float) -> list[tuple[PageLayout, float, float]]:
        rules = sorted(r.at for r in page.h_rules if r.a - 1 <= cx <= r.b + 1 and r.at >= after)
        return [(page, a, b) for a, b in itertools.pairwise(rules)]

    def printed(page: PageLayout, lo: float, hi: float, a: float, b: float) -> list[Word]:
        return [w for w in page.words if lo <= w.box.cx <= hi and a <= w.box.top < b]

    bands = across(layout, bottom - 1)
    if following is not None:
        bands += across(following, 0.0)
    for page, a, b in bands:
        here = printed(page, x0, x1, a, b)
        named = printed(page, label[0], label[1], a, b)
        if page is following and any(_GOVERNING_HEADER.match(w.text) for w in here):
            continue  # the column's header printed again on the next page
        if not (here or named):
            continue
        if page is layout or not named:
            return not named
        if not here:
            return False  # a new row, and the column prints nothing more: the cell ended
        first = min(here, key=lambda w: (w.box.top, w.box.x0)).text
        return not (text.rstrip().endswith(_SENTENCE_END) and _starts_sentence(first))
    return following is not None


_SENTENCE_END = (".", "!", "?")


def _starts_sentence(word: str) -> bool:
    return word[:1].isupper() or word[:1].isdigit() or word[:1] == "$"


def _cx(box: tuple[float, float, float, float]) -> float:
    return (box[0] + box[2]) / 2


def _cell(
    layout: PageLayout,
    strip: tuple[float, float],
    y: float,
    label_box: tuple[float, float, float, float] | None,
) -> tuple[float, float, float, float] | None:
    """The cell of ``strip`` around height ``y``: between the nearest horizontal rules
    across the strip above and below ``y``. Each of those rules must also be a row
    boundary of the label column (a rule there at the same height): the cell is a table
    cell, never a whole unruled column."""
    if label_box is None:
        return None
    x0, x1 = strip
    cx, lx = (x0 + x1) / 2, _cx(label_box)

    def across(x: float) -> list[float]:
        return [r.at for r in layout.h_rules if r.a - 1 <= x <= r.b + 1]

    above = [at for at in across(cx) if at <= y]
    below = [at for at in across(cx) if at > y]
    if not above or not below:
        return None
    top, bottom = max(above), min(below)
    rows = across(lx)
    if not any(abs(at - top) < 2 for at in rows) or not any(abs(at - bottom) < 2 for at in rows):
        return None
    if bottom - top > 0.4 * layout.height:
        return None
    return (x0, top, x1, bottom)


def _link_footnotes(out: list[VerifiedFact], layouts: Sequence[PageLayout]) -> None:
    by_page = {lay.number: lay for lay in layouts}
    for vf in out:
        f = vf.fact
        for marker in _markers(f.value, f.label, *f.group_labels):
            linked = False
            for page in range(f.page, max(by_page, default=0) + 1):
                layout = by_page.get(page)
                if layout is None:
                    continue
                below = f.value_box[3] if page == f.page else -1.0
                notes = _footnote(layout, marker, below)
                if notes is None or not notes:
                    continue
                if len(notes) == 1:
                    vf.footnotes.append(notes[0])
                    vf.footnote_pages.append(page)
                    linked = True
                break  # the first page that defines the marker decides (or is ambiguous)
            if not linked:
                vf._open(OpenCondition.FOOTNOTE)
