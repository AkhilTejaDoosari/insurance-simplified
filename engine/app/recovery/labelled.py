"""Labelled printed values: brochure lines such as "Deductible  $250 per Policy Year".

Travel and student brochures print their benefits as label/value lines, often in two
columns without drawn rules, so the table verifier (which needs ruling lines) and the
prose rules (a heading line, or "Label:" followed by its text) settle none of them.

A model proposes (page, label, value, quote). It is VERIFIED (key 1) only when the PDF's
own text layer shows all of this, on that page:

1. the label is printed at the start of a text segment (a line, or the part of a line
   after a column gap);
2. the quote is printed verbatim right after the label on the same line - only
   separators (":", leader dots, dashes) may stand between them - or it is the clause
   printed directly under the label (the existing prose rule, ``verify_clause``);
3. the quote is the whole printed text: it ends where its segment ends, and no aligned
   line continues it below (a quote that stops mid-text is refused, never shortened);
   lines it wraps onto must be aligned under its first word with nothing in the label
   column (a new label below starts a new item, never a continuation);
4. the value is a whole-word part of the quote;
5. on a ruled page, a label and quote in different cells are a table row: that is the
   table verifier's job, so this path refuses it (never a way around the table rules).

The result is a ClauseFact (anchor = label, text = quote). It carries ``column_unproven``
(never presentable as verified) unless the line is provably single-column
(``single_column``): the page is unruled, the label starts the printed line, nothing but
the quote follows it on that line - or only a cell of the benefit's coverage-% column
proven by its "Coinsurance" heading (owner 2026-12-02, PROGRESS §4 #56,
``coverage_column_cell``) - and no network-tier wording (in-network, out-of-network,
participating, preferred provider ...) is printed anywhere else on the page - so there is
no column the value could belong to. Agreement and model confidence are never evidence.
"""

import re
from collections.abc import Callable, Sequence

from app.reconcile.layout import PageLayout, Word, norm
from app.reconcile.verify import Status

SEPARATOR = ""  # norm() of ":", "....", dashes and the like
TIER_WORDS = re.compile(
    r"\b(?:in|out)[\s-]*of[\s-]*network\b|\bin[\s-]*network\b|\bnon[\s-]*network\b"
    r"|\b(?:non[\s-]*)?participating\b|\bpreferred\s+provider|\bPPO\b|\bnetwork\s+provider",
    re.IGNORECASE,
)


def single_column(
    layout: PageLayout, label_words: Sequence[Word], quote_words: Sequence[Word]
) -> bool:
    """The verified line cannot belong to one of several columns (see module docstring)."""
    if layout.ruled or not label_words or not quote_words:
        return False
    rows = _rows(layout)
    first = label_words[0]
    row = next((r for r in rows if first in r), None)
    if row is None or row[0] is not first:
        return False  # something printed before the label on its line
    last_on_line = [w for w in quote_words if w in row]
    if not last_on_line:
        return False
    tail = [w for w in row[row.index(last_on_line[-1]) + 1 :] if norm(w.text) != SEPARATOR]
    share = tail[0] if len(tail) == 1 and coverage_column_cell(rows, row, tail[0]) else None
    if tail and share is None:
        return False  # another value follows on the same line: a second column
    used = {id(w) for w in (*label_words, *quote_words, *([share] if share else []))}
    rest = " ".join(w.text for w in layout.words if id(w) not in used)
    return TIER_WORDS.search(rest) is None


# the benefit's coverage-% column (owner 2026-12-02, PROGRESS §4 #56): its heading, and a
# cell of it - a bare percentage
_COVERAGE_HEADING = re.compile(r"^co-?insurance$", re.IGNORECASE)
_BARE_PERCENT = re.compile(r"^\d{1,3}(?:\.\d+)?%$")


def coverage_column_cell(rows: Sequence[Sequence[Word]], row: Sequence[Word], word: Word) -> bool:
    """``word`` (on ``row``) is a cell of the page's coverage-% column, proven from the
    layout (owner 2026-12-02, #56; D-042): it is a bare percentage ("100%"), and walking up
    from its row, every word printed across its x-range is a bare percentage until a
    column heading "Coinsurance" (a segment of its own on its row) whose span holds the
    word's centre - a header row above, with nothing else in between in that column.
    Anything else is unproven."""
    if not _BARE_PERCENT.match(word.text.strip()):
        return False
    cx = word.box.cx
    r = next((i for i, other in enumerate(rows) if other is row), None)
    if r is None:
        return False
    for above in reversed(rows[:r]):
        hit = [w for w in above if w.box.x0 - 2 <= cx <= w.box.x1 + 2]
        if not hit:
            continue
        if len(hit) != 1:
            return False
        text = hit[0].text.strip()
        k = list(above).index(hit[0])
        alone = k in _segment_starts(above) and _segment_end(above, k) == k
        if _COVERAGE_HEADING.match(text) and alone:
            return True  # a column heading: a segment of its own on its row
        if not _BARE_PERCENT.match(text):
            return False  # something else printed in that column: unproven
    return False


def _rows(layout: PageLayout) -> list[list[Word]]:
    return _rows_of(layout.words)


def _rows_of(words: Sequence[Word]) -> list[list[Word]]:
    rows: list[list[Word]] = []
    for w in sorted(words, key=lambda w: (w.box.top, w.box.x0)):
        if rows and abs(rows[-1][0].box.top - w.box.top) <= 2.5:
            rows[-1].append(w)
        else:
            rows.append([w])
    return [sorted(r, key=lambda w: w.box.x0) for r in rows]


def _height(row: Sequence[Word]) -> float:
    return max(6.0, *(w.box.bottom - w.box.top for w in row))


def _gap(row: Sequence[Word]) -> float:
    """A horizontal gap wider than this separates two segments (columns) of a line.
    Wide enough that a glyph the text layer dropped ("&") does not split a phrase."""
    return max(15.0, 1.5 * _height(row))


def _segment_starts(row: Sequence[Word]) -> set[int]:
    g = _gap(row)
    return {0} | {i for i in range(1, len(row)) if row[i].box.x0 - row[i - 1].box.x1 > g}


def _segment_end(row: Sequence[Word], i: int) -> int:
    """Index of the last word of the segment holding row[i]."""
    starts = _segment_starts(row)
    j = i
    while j + 1 < len(row) and j + 1 not in starts:
        j += 1
    return j


def _value_in_quote(value: str, quote_words: Sequence[Word]) -> bool:
    target = norm(value)
    keys = [norm(w.text) for w in quote_words]
    for i in range(len(keys)):
        acc = ""
        for k in keys[i:]:
            acc += k
            if acc == target:
                return True
            if not target.startswith(acc):
                break
    return False


def _match_label(rows: list[list[Word]], r: int, label: str) -> list[int]:
    """End indexes (in rows[r]) of the label's first line when the label is printed from
    a segment start of rows[r] - on that line alone, or wrapping onto aligned segments of
    the lines directly below with nothing between (a two-line label cell)."""
    row = rows[r]
    target = norm(label)
    out = []
    for s in sorted(_segment_starts(row)):
        end = _segment_end(row, s)
        acc = ""
        for j in range(s, end + 1):
            acc += norm(row[j].text)
            if acc == target:
                out.append(j)
                break
            if not target.startswith(acc):
                break
        else:  # the first line's segment is a prefix of the label: follow its wrap
            line, x = r, row[s].box.x0
            while target.startswith(acc) and acc != target:
                below = _aligned_below(rows, line, x)
                if below is None:
                    break
                for w in below:
                    acc += norm(w.text)
                line += 1
            if acc == target:
                out.append(end)
    return out


def _aligned_below(rows: list[list[Word]], r: int, x: float) -> list[Word] | None:
    """The segment starting at x (±4) on the row directly below row r."""
    if r + 1 >= len(rows):
        return None
    cur, nxt = rows[r], rows[r + 1]
    if nxt[0].box.top - max(w.box.bottom for w in cur) > 1.7 * _height(cur):
        return None
    for i in sorted(_segment_starts(nxt)):
        if abs(nxt[i].box.x0 - x) <= 4:
            return nxt[i : _segment_end(nxt, i) + 1]
    return None


def _continuation(rows: list[list[Word]], r: int, x: float, label_x: float) -> list[Word] | None:
    """The aligned segment on the row directly below row r that continues text starting
    at x: it starts at x (±4), the label column (label_x..x) is empty on that row, and the
    vertical gap is under 1.7 line heights."""
    if r + 1 >= len(rows):
        return None
    cur, nxt = rows[r], rows[r + 1]
    if nxt[0].box.top - max(w.box.bottom for w in cur) > 1.7 * _height(cur):
        return None
    if any(label_x - 4 <= w.box.x0 and w.box.x1 <= x - 4 for w in nxt):
        return None  # something printed in the label column: a new item, not a wrap
    starts = _segment_starts(nxt)
    for i in sorted(starts):
        if abs(nxt[i].box.x0 - x) <= 4:
            return nxt[i : _segment_end(nxt, i) + 1]
    return None


def _quote_from(
    rows: list[list[Word]], r: int, start: int, quote: str, label_x: float
) -> tuple[list[Word], str] | str:
    """The quote's words when it is printed starting at rows[r][start] and is the whole
    text there (segment end, no aligned continuation left over); else a refusal."""
    target = norm(quote)
    row = rows[r]
    x = row[start].box.x0
    seg = row[start : _segment_end(row, start) + 1]
    words: list[Word] = []
    acc = ""
    line = r
    while True:
        for n, w in enumerate(seg):
            acc += norm(w.text)
            words.append(w)
            if acc == target:
                if any(norm(v.text) != SEPARATOR for v in seg[n + 1 :]):
                    return "quote_is_part_of_a_longer_text"
                if _continuation(rows, line, x, label_x) is not None:
                    return "quote_continues_below"
                return words, " ".join(v.text for v in words)
            if not target.startswith(acc):
                return "quote_not_printed_next_to_label"
        nxt = _continuation(rows, line, x, label_x)
        if nxt is None:
            return "quote_not_printed_next_to_label"
        seg, line = nxt, line + 1


def verify_same_line(
    layout: PageLayout, label: str, value: str, quote: str
) -> tuple[Status, tuple[str, ...], tuple[list[Word], list[Word], str] | None]:
    """(status, reasons, (label words, quote words, printed quote)) for rule 2's
    same-line form."""
    rows = _rows(layout)
    reasons: list[str] = []
    for r, row in enumerate(rows):
        for end in _match_label(rows, r, label):
            begin = end
            while begin > 0 and begin not in _segment_starts(row):
                begin -= 1
            label_words = row[begin : end + 1]
            k = end + 1
            while k < len(row) and norm(row[k].text) == SEPARATOR:
                k += 1
            if k >= len(row):
                reasons.append("nothing_after_label_on_its_line")
                continue
            if layout.ruled:
                a = layout.v_strip(label_words[0].box.cx, label_words[0].box.top + 1)
                b = layout.v_strip(row[k].box.cx, row[k].box.top + 1)
                if a is not None and b is not None and a != b:
                    reasons.append("ruled_table_row_use_table_verifier")
                    continue
            got = _quote_from(rows, r, k, quote, label_words[0].box.x0)
            if isinstance(got, str):
                reasons.append(got)
                continue
            words, printed = got
            if not _value_in_quote(value, words):
                reasons.append("value_not_in_quote")
                continue
            return Status.VERIFIED, (), (label_words, words, printed)
    return Status.UNRESOLVED, tuple(dict.fromkeys(reasons)) or ("label_not_printed",), None


# A row label that does not name a benefit on its own (owner 2026-11-28): age bands, a
# person level, "Each", a network or drug tier, a limb, "Death", a bare "Maximum". Such a
# fact needs the printed section heading it sits under, proven from the layout.
_GENERIC_WHOLE = re.compile(
    r"^(?:each|per\s+(?:person|family|member|individual|day|visit|trip)|individual|family|"
    r"employee|spouse|child(?:ren)?|dependents?|single|members?|students?|"
    r"(?:lifetime\s+|overall\s+|annual\s+)?maximum|death|(?:maximum\s+|max\.?\s+)?limits?|"
    r"in[\s-]*network|out[\s-]*of[\s-]*network|non[\s-]*network|"
    r"(?:non[\s-]*)?preferred(?:\s+brand)?|generic|brand(?:\s+name)?|specialty|"
    r"tier\s*\d+|level\s*\d+|option\s*\w)$",
    re.IGNORECASE,
)
_GENERIC_START = re.compile(
    r"^(?:ages?\s+\d|age\s+(?:under|over|\d)|under\s+(?:age\s+)?\d|over\s+(?:age\s+)?\d|"
    r"\d+\s*(?:and|or)\s+(?:older|over|under|younger)|\d+\s*(?:through|to|-|\u2013)\s*\d+|"
    r"loss\s+of\s+(?:\d|one|two|both|an?\b))",
    re.IGNORECASE,
)


# A label made only of limit words names no benefit either (P4, 2026-12-02): "Maximum
# Limit per Family", "Combined Maximum Limit", "Overnight limit", "Limit per day". Closed
# word lists, whole words only: at least one limit word; every other word a modifier or
# a unit, and a unit only after a limit word or "per"/"each" ("Accident maximum" names
# something before its limit word and is left alone).
_LIMIT_WORDS = frozenset(
    "maximum maximums max limit limits limitation amount amounts sum cap".split()
)
_LIMIT_MODIFIERS = frozenset(
    "the a an of for any all combined overall total aggregate lifetime annual yearly daily "
    "nightly weekly monthly overnight principal benefit benefits covered".split()
)
_LIMIT_UNITS = frozenset(
    "person persons people adult adults child children family families individual "
    "individuals member members insured traveler travelers traveller travellers student "
    "students spouse dependent dependents day days night nights week weeks month months "
    "year years trip trips visit visits period policy certificate occurrence occurrences "
    "incident incidents accident accidents injury injuries illness illnesses sickness "
    "item items article articles pet pets claim claims event events confinement stay "
    "coverage lifetime".split()
)
_PER_WORDS = frozenset({"per", "each"})


def limit_only_label(label: str) -> bool:
    """True when every printed word of the label is a limit, modifier or unit word (see
    the word lists above): the label says how much, never of which benefit."""
    words = re.findall(r"[a-z]+", label.casefold())
    seen_limit = False
    for i, w in enumerate(words):
        if w in _LIMIT_WORDS:
            seen_limit = True
        elif w in _LIMIT_UNITS and (seen_limit or _PER_WORDS & set(words[:i])):
            continue
        elif w not in _LIMIT_MODIFIERS and w not in _PER_WORDS:
            return False
    return seen_limit


def generic_label(label: str) -> bool:
    """True when the printed label alone doesn't name the benefit."""
    text = " ".join(label.replace("…", " ").split()).strip(" .:;,-\u2013\u2014*")
    return bool(text) and bool(
        _GENERIC_WHOLE.match(text) or _GENERIC_START.match(text) or limit_only_label(text)
    )


def _vertical(w: Word) -> bool:
    """A word printed top to bottom (a rotated side tab, "LAICNANIF"): three or more
    letters in a box much taller than wide. It is not part of any horizontal line."""
    return len(w.key) >= 3 and (w.box.bottom - w.box.top) > 1.5 * (w.box.x1 - w.box.x0)


_VALUE_ONLY = re.compile(r"^[\d$%.,\s]+$")
_COLUMN_REACH = 30.0  # a label's column reaches this far left of the label's first word


def section_heading(layout: PageLayout, label_words: Sequence[Word]) -> str:
    """The printed benefit heading a generic row label belongs to, or "" when it can't be
    proven. From geometry only (never from a model's words), on the page's horizontal
    lines (``_vertical`` words are not part of a line):

    * **above** (``_heading_above``): the label sits in its benefit's block, under the
      benefit name - walking up through sibling lines (same indentation, ±2 pt) with no
      vertical gap over 1.7 line heights, the next line starts at least 3 pt to the left (less
      indented), lies in the label column (left of the value column, and the label starts
      under its text or less than a column gap after it) as one segment and prints no
      amount. A line that lies wholly right of the label's own text and prints
      only numbers ("100%", the benefit's share column) belongs to another column and is
      passed over; any other line ends the walk. A name wrapped over several lines at the
      same x is joined;
    * **beside** (``_heading_beside``): the label opens its block in the value column, on
      the benefit name's own printed line (as a table row: name, then value) - see there;
      only on a page that prints one benefit list (``_benefit_lists``): with two, the
      name on the label's line may be another list's (owner 2026-12-02, #64).

    A heading that itself names no benefit (``generic_label``: "Maximum Limits") is not a
    benefit heading: unproven. Anything else - no such line, a gap, a line with a value,
    an indentation the outline does not prove - is unproven."""
    if not label_words:
        return ""
    words = [w for w in layout.words if not _vertical(w)]
    rows = _rows_of(words)
    first = label_words[0]
    r = next((i for i, row in enumerate(rows) if first in row), None)
    if r is None:
        return ""
    heading = _heading_above(rows, r, first) or (
        _heading_beside(words, first) if _benefit_lists(words) <= 1 else ""
    )
    return "" if generic_label(heading) else heading


def _benefit_name(row: Sequence[Word]) -> bool:
    """One printed segment with no amount that does not end in ":" (a sub-label that
    opens its values, "Injury to third person:", is not a benefit name)."""
    return _one_line_name(row) and not row[-1].text.rstrip().endswith(":")


def _benefit_lists(words: Sequence[Word]) -> int:
    """How many benefit lists the page prints (owner 2026-12-02, PROGRESS §4 #64): the
    columns its benefit names stand in. A benefit name is a segment of a line
    (``_benefit_name``) that opens a block: the next line below it in its column
    (contiguous, words starting from 3 pt left of it to its end) is indented 3 to 30 pt
    right of it. Names whose x positions lie within 30 pt of each other are one list
    (a list's sub-names are indented under its names); more than 30 pt apart, two."""
    rows = _rows_of(words)
    xs: list[float] = []
    for r, row in enumerate(rows):
        for s in sorted(_segment_starts(row)):
            seg = row[s : _segment_end(row, s) + 1]
            if not _benefit_name(seg):
                continue
            x0, x1 = seg[0].box.x0, seg[-1].box.x1
            below = next(
                (
                    band
                    for later in rows[r + 1 :]
                    if (band := [w for w in later if x0 - 3 <= w.box.x0 <= x1])
                ),
                None,
            )
            if below is not None and _contiguous(seg, below):
                if 3 <= below[0].box.x0 - x0 <= _SUB_INDENT:
                    xs.append(x0)
    lists = 0
    last: float | None = None
    for x in sorted(xs):
        if last is None or x - last > _COLUMN_REACH:
            lists += 1
        last = x
    return lists


def _contiguous(upper: Sequence[Word], lower: Sequence[Word]) -> bool:
    return min(w.box.top for w in lower) - max(w.box.bottom for w in upper) <= 1.7 * _height(upper)


def _one_line_name(row: Sequence[Word]) -> bool:
    """One printed segment with no amount: a name, never a value line."""
    return len(_segment_starts(row)) == 1 and not _AMOUNT.search(" ".join(w.text for w in row))


def _other_column(rows: list[list[Word]], r: int, first: Word) -> Callable[[list[Word]], bool]:
    """Whether a line lies wholly right of the label line's own text and prints only
    numbers: a share/value cell beside the block ("100%"), never a heading, a line or a
    boundary of the label column."""
    row = rows[r]
    text_end = row[_segment_end(row, row.index(first))].box.x1  # the label's text ends here

    def other(line: list[Word]) -> bool:
        return min(w.box.x0 for w in line) > text_end and bool(
            _VALUE_ONLY.match(" ".join(w.text for w in line))
        )

    return other


def _step(
    rows: list[list[Word]], i: int, by: int, other: Callable[[list[Word]], bool]
) -> int | None:
    """The nearest line above (by=-1) or below (by=1) rows[i] in the label column, passing
    over lines of another column (``other``), if contiguous with rows[i]; else None."""
    j = i + by
    while 0 <= j < len(rows) and other(rows[j]):
        j += by
    if not 0 <= j < len(rows):
        return None
    upper, lower = (rows[j], rows[i]) if by < 0 else (rows[i], rows[j])
    return j if _contiguous(upper, lower) else None


def _heading_above(rows: list[list[Word]], r: int, first: Word) -> str:
    x = first.box.x0
    row = rows[r]
    value_x = next(
        (row[s].box.x0 for s in sorted(_segment_starts(row)) if row[s].box.x0 > first.box.x1),
        None,
    )
    other = _other_column(rows, r, first)

    def up_from(i: int) -> int | None:
        """The nearest line above rows[i] in the label column, if contiguous with it."""
        return _step(rows, i, -1, other)

    i = r
    while (j := up_from(i)) is not None and abs(rows[j][0].box.x0 - x) <= 2:
        i = j  # a sibling sub-line (same indentation)
    if j is None:
        return ""
    head = rows[j]
    hx = head[0].box.x0
    if hx > x - 3 or not _one_line_name(head):
        return ""  # not less indented, or a line with a value of its own
    if x - max(w.box.x1 for w in head) > _gap(head):
        return ""  # the label starts a column gap right of the line's text: another column
    if value_x is not None and max(w.box.x1 for w in head) >= value_x:
        return ""  # reaches into the value column: not a heading of the label column
    lines = [head]
    at: int | None = j
    while (
        at is not None
        and (at := up_from(at)) is not None
        and abs(rows[at][0].box.x0 - hx) <= 2
        and _one_line_name(rows[at])
        and (value_x is None or max(w.box.x1 for w in rows[at]) < value_x)
        and not rows[at][-1].text.rstrip().endswith((".", ":"))
    ):
        lines.insert(0, rows[at])
    return " ".join(w.text for line in lines for w in line).strip()


# a printed condition line of a benefit's block ("Subject to deductible and coinsurance")
_SUBJECT_TO = re.compile(r"^subject\s+to\b", re.IGNORECASE)


def block_conditions(
    layout: PageLayout, label_box: tuple[float, float, float, float]
) -> tuple[str, ...] | None:
    """The "Subject to ..." lines printed in the same benefit block as the labelled line
    whose label is in ``label_box`` (owner 2026-12-02, PROGRESS §4 #63): its conditions,
    as printed. The block is proven from the layout only, as ``_heading_above`` proves
    the heading: the benefit name above (less indented), the label's sibling lines (same
    indentation, ±2 pt) up to it, and the lines below the label down to the first gap
    (over 1.7 line heights) or line less indented than the label; number-only cells of
    another column ("100%") are passed over. A condition line is a sibling line starting
    "Subject to".

    () when no block is proven or it prints no such line (nothing attached: today's
    behaviour). None when a sibling "Subject to" line is in the block but its words are
    not proven whole - it prints an amount, its line prints another column's text, or the
    next line of the block could continue it (a sibling that is not a "Sub-label: amount"
    line, or a line indented under it) and it does not end with "." - the fact is then
    couldn't confirm (a printed condition is never shortened or dropped)."""
    if layout.ruled:
        return ()
    rows = _rows_of([w for w in layout.words if not _vertical(w)])
    x0, top, x1, bottom = label_box
    hit = next(
        (
            (r, w)
            for r, row in enumerate(rows)
            for w in row
            if x0 - 1 <= w.box.cx <= x1 + 1
            and top - 1 <= (w.box.top + w.box.bottom) / 2 <= bottom + 1
        ),
        None,
    )
    if hit is None:
        return ()
    r, first = hit
    if not _heading_above(rows, r, first):
        return ()  # the block is not proven
    x = first.box.x0
    other = _other_column(rows, r, first)
    block = [r]
    i = r
    while (j := _step(rows, i, -1, other)) is not None and abs(rows[j][0].box.x0 - x) <= 2:
        block.insert(0, j)  # sibling lines up to the benefit name
        i = j
    i = r
    while (j := _step(rows, i, 1, other)) is not None and rows[j][0].box.x0 >= x - 2:
        block.append(j)  # sibling and indented lines down to the block's end
        i = j
    out: list[str] = []
    for n, b in enumerate(block):
        row = rows[b]
        if b == r or abs(row[0].box.x0 - x) > 2:
            continue
        end = _segment_end(row, 0)
        text = " ".join(w.text for w in row[: end + 1])
        if not _SUBJECT_TO.match(text):
            continue
        rest = row[end + 1 :]
        if _AMOUNT.search(text) or (rest and not _VALUE_ONLY.match(" ".join(w.text for w in rest))):
            return None
        nxt = block[n + 1] if n + 1 < len(block) else None
        if not text.rstrip().endswith(".") and nxt is not None:
            line = rows[nxt]
            sibling = abs(line[0].box.x0 - x) <= 2
            m = _SUB_LINE.match(" ".join(w.text for w in line[: _segment_end(line, 0) + 1]))
            if not (sibling and m is not None and _AMOUNT.search(m.group(2))):
                return None  # the next line could continue it: its extent is unproven
        out.append(text)
    return tuple(dict.fromkeys(out))


def _heading_beside(words: Sequence[Word], first: Word) -> str:
    """The benefit name printed on the label's own line, left of it in the benefit column
    ("Personal Liability ... Combined Maximum Limit: $25,000"). Proven when:

    * the words left of the label whose tops lie within half a line height of the label's
      form one segment, ending a column gap before the label, with no amount and no
      final ":" (``_benefit_name``);
    * the label opens its own column's block: nothing printed in the label's column
      (from the label's x, -30 pt, to its line's end) on the lines directly above it
      (contiguous, under 1.7 line heights);
    * the name opens a block in the benefit column: the next line below it there
      (contiguous) is indented at least 3 pt more (its sub-lines), and the line directly
      above it there (contiguous) is not at its x (no name wrapped from above) nor left of
      it (it is not itself a sub-line).
    Anything else is unproven."""
    lx = first.box.x0
    h = max(6.0, first.box.bottom - first.box.top)
    upright = [w for w in words if w is not first]
    left = sorted(
        (w for w in upright if w.box.x1 < lx and abs(w.box.top - first.box.top) <= h / 2),
        key=lambda w: w.box.x0,
    )
    if not left or not _benefit_name(left) or lx - left[-1].box.x1 <= _gap(left):
        return ""
    bx, top, bottom = left[0].box.x0, min(w.box.top for w in left), max(w.box.bottom for w in left)
    own = [first, *left]
    same_line = {id(w) for w in own}
    # the label's column above it: the label must open its block there
    line_end = max(
        (w.box.x1 for w in upright if abs(w.box.top - first.box.top) <= h / 2 and w.box.x0 >= lx),
        default=first.box.x1,
    )
    column_above = [
        w
        for w in upright
        if id(w) not in same_line
        and w.box.bottom <= first.box.top + 1
        and w.box.x1 > lx - _COLUMN_REACH
        and w.box.x0 < line_end
    ]
    if column_above and first.box.top - max(w.box.bottom for w in column_above) <= 1.7 * h:
        return ""
    benefit_rows = _rows_of(
        [w for w in upright if id(w) not in same_line and w.box.x1 < lx - _gap(left)]
    )
    below = next((row for row in benefit_rows if min(w.box.top for w in row) > top), None)
    above = next(
        (row for row in reversed(benefit_rows) if max(w.box.bottom for w in row) < bottom), None
    )
    if below is None or not _contiguous(left, below):
        return ""
    if below[0].box.x0 < bx + 3:
        return ""  # no indented sub-line under it: not proven a benefit name
    if above is not None and _contiguous(above, left) and above[0].box.x0 <= bx + 2:
        return ""  # a wrapped name, or itself a sub-line of the line above
    return " ".join(w.text for w in left).strip()


# "Sub-label: value" printed as one line ("Maximum limit: $100,000"): the sub-label, then
# the printed text after the colon (it must print an amount)
_SUB_LINE = re.compile(r"^([A-Za-z][\w/&,'()\- ]{1,60}?):\s+(\S.*)$")
_AMOUNT = re.compile(r"\$\s?\d|\d\s?%")
_SUB_INDENT = 30.0  # a sub-line starts at most this far right of its heading
# a sub-label that names only a limit ("Limit", "Maximum limit"): two of them under one
# heading with different amounts contradict each other
_LIMIT_ONLY = re.compile(r"^(?:(?:the|maximum|max\.?|limit|limits)\s*)+$", re.I)


def sub_lines_from_layout(layout: PageLayout) -> list[tuple[str, str, bool]]:
    """Discovery without a model (P4): on an unruled page, every line whose first segment
    is "<sub-label>: <text with an amount>" in the label column under a section heading -
    a line indented (by at most 30 pt) under a less-indented benefit name, proven by
    ``section_heading`` - as (label, quote, contradicted). A proposer like any other: the
    same verifiers decide (same line, whole text, heading, code reading, judge). Lines
    outside such a section, or in a value column far right of it, are not proposed: a
    sub-label such as "Maximum limit" does not name the benefit on its own.
    ``contradicted``: two limit-only sub-labels ("Maximum limit", "Limit") under the same
    heading print different amounts - the document contradicts itself there."""
    if layout.ruled:
        return []
    rows = _rows(layout)

    def sub_line(row: list[Word]) -> re.Match[str] | None:
        text = " ".join(w.text for w in row[: _segment_end(row, 0) + 1])
        m = _SUB_LINE.match(text)
        return m if m is not None and _AMOUNT.search(m.group(2)) else None

    found: list[tuple[str, str, bool]] = []
    for r, row in enumerate(rows):
        m = sub_line(row)
        if m is None:
            continue
        h = _heading_row(layout, rows, r)
        if h is None or row[0].box.x0 - rows[h][0].box.x0 > _SUB_INDENT:
            continue  # no heading, or not in the label column under it
        label = m.group(1).strip()
        contradicted = bool(_LIMIT_ONLY.match(label)) and len(_section_limits(rows, h)) > 1
        found.append((label, m.group(2).strip(), contradicted))
    return found


def _heading_row(layout: PageLayout, rows: list[list[Word]], r: int) -> int | None:
    """The row index of the proven section heading (``section_heading``) row r sits
    under, or None."""
    heading = section_heading(layout, rows[r][:1])
    if not heading:
        return None
    return next(
        (
            i
            for i in range(r - 1, -1, -1)
            if rows[i][0].box.x0 < rows[r][0].box.x0 - 3
            and " ".join(w.text for w in rows[i]) in heading
        ),
        None,
    )


def _section_limits(rows: list[list[Word]], h: int) -> set[str]:
    """The amounts of every limit-only "Label: amount" line printed in the section that
    starts at heading row h (up to the next line at the heading's indentation or less)."""
    hx = rows[h][0].box.x0
    out: set[str] = set()
    for row in rows[h + 1 :]:
        if row[0].box.x0 <= hx + 3:
            break
        for s in sorted(_segment_starts(row)):
            seg = row[s : _segment_end(row, s) + 1]
            m = _SUB_LINE.match(" ".join(w.text for w in seg))
            if m and _LIMIT_ONLY.match(m.group(1).strip()) and _AMOUNT.search(m.group(2)):
                out.add(norm(m.group(2)))
    return out


def limit_contradicted(layout: PageLayout, label_box: tuple[float, float, float, float]) -> bool:
    """A brochure line whose label (the words in ``label_box``) names only a limit sits
    in a section whose limit-only lines print different amounts: the document contradicts
    itself there (P4, any proposer)."""
    if layout.ruled:
        return False
    x0, top, x1, bottom = label_box
    rows = _rows(layout)
    for r, row in enumerate(rows):
        words = [
            w
            for w in row
            if x0 - 1 <= w.box.cx <= x1 + 1
            and top - 1 <= (w.box.top + w.box.bottom) / 2 <= bottom + 1
        ]
        if not words:
            continue
        if not _LIMIT_ONLY.match(" ".join(w.text for w in words).strip(" :")):
            return False
        h = _heading_row(layout, rows, r)
        return h is not None and len(_section_limits(rows, h)) > 1
    return False


__all__ = [
    "block_conditions",
    "coverage_column_cell",
    "generic_label",
    "limit_contradicted",
    "section_heading",
    "single_column",
    "sub_lines_from_layout",
    "verify_same_line",
]
