"""Numbered exclusion lists read from the text layer, without a model (P4).

A document prints a lead-in that excludes "the following" ("... are expressly excluded
from coverage under this insurance ... any of the following:") and then numbered items
(1., 2., ... with lettered sub-items a., b., ...), often in two columns and across pages.
Each item is a clause the lead-in excludes. Read only where the layout is unambiguous:

* the lead-in prints an exclusion ("excluded", "not covered") and ends with ":", and the
  next line in reading order starts item "1.";
* reading order is the page's left column top to bottom, then its right column (split at
  the middle of the page), page after page; a line that crosses the middle ends the list
  on that page, a line printing only a page number is skipped;
* items follow in strict numeric order (a number out of sequence is item text); lettered
  sub-items of an item whose own words end with ":" follow in strict letter order (a
  roman "i." under "b." is part of b's text) and become items of their own ("7.a.");
* the list ends at the last item in sequence, at the end of the document, or after a
  line that is a heading of its own (short, no full stop, at the list's left edge after
  a gap).

An item whose printed words lie in one column of one page carries that box as its
evidence; any other item (across a column or a page) is still returned, marked
``spans_columns``, and stays "couldn't confirm" (its evidence would not be one box).

What the lead-in and the item's own words mean is decided by the code reading
(``item_reading``): a negation with a condition (D-046: "except", "unless", "until",
"other than", "excluding" ... in the lead-in or the item) keeps the condition and is
never a plain "not covered"; an item that states its own rule about coverage or a plan
level is couldn't confirm.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass

from app.reconcile.layout import PageLayout, Word
from app.recovery.clauses import ClauseEvidence, ClauseFact, ClauseKind, _qualify
from app.recovery.page_context import (
    benefit_summary_labels,
    level_headings,
    level_key,
    plan_levels,
)
from app.recovery.semantic import CodeCheck, Interpretation, sentence_of
from app.schemas.facts import Basis, NetworkTier, PersonLevel, ValueKind

_ITEM = re.compile(r"^(\d{1,2})\.\s+\S")
_SUB = re.compile(r"^([a-z])\.\s+\S")
_EXCLUDES = re.compile(
    r"\b(?:are|is|be)\s+(?:expressly\s+|specifically\s+)?excluded\b|\bnot\s+covered\b", re.I
)
_PAGE_NUMBER = re.compile(r"^\d{1,4}$")

Box4 = tuple[float, float, float, float]


@dataclass(frozen=True)
class Line:
    page: int
    words: tuple[Word, ...]

    @property
    def text(self) -> str:
        return " ".join(w.text for w in self.words)

    @property
    def x0(self) -> float:
        return self.words[0].box.x0

    @property
    def top(self) -> float:
        return min(w.box.top for w in self.words)

    @property
    def bottom(self) -> float:
        return max(w.box.bottom for w in self.words)


@dataclass(frozen=True)
class ListItem:
    number: str  # "7", "7.a"
    label: str  # as shown: "7.a. Charges for any ... that are: not incurred ..."
    text: str  # the item's own printed words (the sub-item's, for a sub-item)
    page: int
    box: Box4  # the item's words (first part when it spans columns)
    lead_in: str  # the printed lead-in that excludes the list
    lead_in_page: int
    lead_in_box: Box4
    spans_columns: bool = False


def _rows(layout: PageLayout) -> list[list[Word]]:
    rows: list[list[Word]] = []
    for w in sorted(layout.words, key=lambda w: (w.box.top, w.box.x0)):
        if rows and abs(rows[-1][0].box.top - w.box.top) <= 2.5:
            rows[-1].append(w)
        else:
            rows.append([w])
    return [sorted(r, key=lambda w: w.box.x0) for r in rows]


def _stream(layout: PageLayout) -> list[Line]:
    """The page's lines in reading order: left column, then right column. A line whose
    words cross the middle ends the page (a footer or a full-width block)."""
    mid = layout.width / 2
    left: list[Line] = []
    right: list[Line] = []
    for row in _rows(layout):
        if any(w.box.x0 < mid < w.box.x1 for w in row):
            if left or right:
                break
            continue  # a full-width title above the columns
        a = tuple(w for w in row if w.box.x1 <= mid)
        b = tuple(w for w in row if w.box.x0 >= mid)
        for side, words in ((left, a), (right, b)):
            if words and not _PAGE_NUMBER.match(" ".join(w.text for w in words)):
                side.append(Line(layout.number, words))
    return [*left, *right]


def _box(lines: Sequence[Line]) -> Box4:
    ws = [w for ln in lines for w in ln.words]
    return (
        min(w.box.x0 for w in ws),
        min(w.box.top for w in ws),
        max(w.box.x1 for w in ws),
        max(w.box.bottom for w in ws),
    )


def _one_place(lines: Sequence[Line], mid: dict[int, float]) -> bool:
    pages = {ln.page for ln in lines}
    if len(pages) != 1:
        return False
    page = pages.pop()
    return len({ln.x0 < mid[page] for ln in lines}) == 1


def _lead_in(stream: list[Line], i: int) -> list[Line] | None:
    """The lead-in ending at stream[i] (a line ending with ":"), when it prints an
    exclusion: the contiguous lines of the same column and page above it."""
    if not stream[i].text.rstrip().endswith(":"):
        return None
    lines = [stream[i]]
    j = i - 1
    while j >= 0:
        up, cur = stream[j], lines[0]
        same = up.page == cur.page and (up.x0 < cur.x0 + 40) and up.bottom <= cur.top
        if not same or cur.top - up.bottom > 1.7 * (cur.bottom - cur.top):
            break
        if up.text.rstrip().endswith((".", ":")):
            break  # the previous paragraph's end
        lines.insert(0, up)
        j -= 1
    text = " ".join(ln.text for ln in lines)
    return lines if _EXCLUDES.search(text) else None


def _split_subs(number: str, lines: list[Line]) -> list[tuple[str, list[Line], list[Line]]]:
    """(number, lead lines, own lines) per sub-item when the item's own lead ends with
    ":" and lettered sub-items a., b., ... follow in strict order; else the item itself."""
    lead: list[Line] = []
    subs: list[tuple[str, list[Line]]] = []
    expected = "a"
    for ln in lines:
        m = _SUB.match(ln.text)
        if m and m.group(1) == expected and (subs or (lead and lead[-1].text.endswith(":"))):
            subs.append((expected, [ln]))
            expected = chr(ord(expected) + 1)
        elif subs:
            subs[-1][1].append(ln)
        else:
            lead.append(ln)
    if not subs:
        return [(number, [], lines)]
    return [(f"{number}.{letter}", lead, own) for letter, own in subs]


_MARKER = re.compile(r"^(?:\d{1,2}|[a-z])\.\s+")
_TITLE = re.compile(r"^[A-Z][A-Za-z&/,' -]{1,60}$")


def _heading_after_gap(stream: list[Line], k: int) -> bool:
    """stream[k] is a heading of its own: a short title (at most 6 words, no closing
    punctuation, no item marker) after a vertical gap of more than 1.7 line heights, or
    at the top of its column."""
    ln = stream[k]
    if not _TITLE.match(ln.text) or len(ln.words) > 6:
        return False
    up = stream[k - 1] if k else None
    if up is None or up.page != ln.page or up.x0 < ln.x0 - 120 or up.top > ln.top:
        return True  # first line of a page or column
    return ln.top - up.bottom > 1.7 * (ln.bottom - ln.top)


def exclusion_list(layouts: Sequence[PageLayout]) -> list[ListItem]:
    """Every numbered exclusion list item of the document (module docstring)."""
    mid = {lay.number: lay.width / 2 for lay in layouts}
    stream = [ln for lay in sorted(layouts, key=lambda lay: lay.number) for ln in _stream(lay)]
    out: list[ListItem] = []
    i = 0
    while i < len(stream) - 1:
        lead = _lead_in(stream, i)
        first = _ITEM.match(stream[i + 1].text)
        if lead is None or first is None or first.group(1) != "1":
            i += 1
            continue
        items: list[tuple[str, list[Line]]] = []
        k = i + 1
        while k < len(stream):
            if _heading_after_gap(stream, k):
                break  # a new section: the list has ended
            m = _ITEM.match(stream[k].text)
            if m and int(m.group(1)) == len(items) + 1:
                items.append((m.group(1), [stream[k]]))
            elif items:
                items[-1][1].append(stream[k])
            k += 1
        lead_text = " ".join(ln.text for ln in lead)
        for number, lines in items:
            for num, head, own in _split_subs(number, lines):
                head_text = _MARKER.sub("", " ".join(ln.text for ln in head), count=1)
                own_text = _MARKER.sub("", " ".join(ln.text for ln in own), count=1)
                label = f"{num}. " + (f"{head_text} {own_text}" if head else own_text)
                out.append(
                    ListItem(
                        num,
                        label.strip(),
                        own_text.strip(),
                        own[0].page,
                        _box(own if _one_place(own, mid) else own[:1]),
                        lead_text,
                        lead[0].page,
                        _box(lead),
                        spans_columns=not _one_place(own, mid),
                    )
                )
        i = k
    return out


# D-046 conditions, plus the list forms of an exception ("other than", "excluding")
_CONDITION = re.compile(
    r"\buntil\b|\bfor\s+the\s+first\b|\bunless\b|\bexcept\b|\bother\s+than\b|\bexcluding\b"
    r"|\bafter\s+(?:\w+\s+){0,2}?(?:\d+|one|two|three|six|twelve)\s+(?:days?|weeks?|months?|years?)\b"
    r"|\bwaiting\s+period\b",
    re.I,
)
# an item that states its own rule about coverage: its own words decide, not the lead-in
_OWN_RULE = re.compile(
    r"\bcover(?:s|ed|age)?\b|\bliable\b|\bbenefits?\b|\bpayable\b|\breimburs|\bexclu",
    re.I,
)


# The lead-in's opening that defers to the benefit summary (owner 2026-11-29, PROGRESS §4
# #27): allowed - kept as a condition on each item - unless the summary covers the item's
# benefit (then couldn't confirm). Only this exact opening; any other condition holds.
_SUMMARY_EXCEPTION = re.compile(
    r"^\s*except\s+as\s+expressly\s+provided\s+for\s+in\s+the\s+benefit\s+summary\s*,\s*",
    re.I,
)
# words that name no benefit: an item and a summary line sharing only these are not
# thereby about the same benefit (everything else shared is: fail closed)
_GENERIC = frozenset(
    """about above added addition additional after against amount amounts another apply
    applied approved arising around based because before being below between cases cause
    caused certificate charge charges claim claims company complete completed condition
    conditions contract costs country coverage covered customary deductible described
    description details direct directed direction directly during effect effective either
    eligible every except excess excluded exclusion expense expenses expressly facility
    first following further having hereunder illness illnesses incurred include included
    includes including indirectly injuries injury insurance insured issued least limit
    limited limitation limits maximum medical medically must necessary noted order ordered
    other otherwise outside payable payment people period person persons place plans
    policy prior provide provided provider provides provision reason reasonable received
    refer related relating remainder require required requirement requirements residence
    result resulting results rendered schedule secondary services shall shown sound
    specifically state stated states subject summary supplies supply taken there these
    those through total towards treatment treatments under united unless usual whether
    which while within without""".split()
)
_WORD = re.compile(r"[a-z]{5,}")
# word families one benefit goes by: an item naming one member and a summary naming
# another may be about the same benefit ("backcountry skiing" / "Club Sports")
_FAMILIES: tuple[tuple[str, ...], ...] = (
    ("sport", "athlet", "skiing", "snowboard", "skating", "diving", "climbing", "racing",
     "riding", "surfing", "kayak", "rafting", "hunting", "jumping", "martial"),
    ("trip", "travel", "transport", "accommodation", "lodging", "meals"),
    ("equipment", "device", "aids", "eyeglass", "lenses", "prosthe", "orthop", "wheelchair"),
    ("dental", "teeth", "tooth", "oral"),
    ("pregnan", "concept", "insemin", "fertil", "newborn", "maternity", "natal", "delivery"),
    ("death", "dismember"),
)  # fmt: skip


def _family_hits(own: set[str], names: set[str]) -> list[str]:
    def has(words: set[str], stem: str) -> bool:
        return any(w.startswith(stem) or (len(stem) >= 5 and stem in w) for w in words)

    return [
        f"family:{fam[0]}"
        for fam in _FAMILIES
        if any(has(own, s) for s in fam) and any(has(names, s) for s in fam)
    ]


def summary_covers(text: str, summary: Sequence[str] | None) -> list[str]:
    """The words an item shares with the benefit summary's labels (a word of five or more
    letters, not generic, equal to or contained in the other's), and the word families
    both name (_FAMILIES): the summary may cover the same benefit. ``summary`` None (the
    summary cannot be located): ["summary_unlocated"]."""
    if summary is None:
        return ["summary_unlocated"]
    words = re.compile(r"[a-z]{4,}")
    names = {w for t in summary for w in words.findall(t.lower())}
    own = {w for w in words.findall(text.lower())}
    shared = sorted(
        w
        for w in own
        if len(w) >= 5 and w not in _GENERIC
        if any(w in n or n in w for n in names if len(n) >= 5 and n not in _GENERIC)
    )
    return shared + _family_hits(own, names)


def item_check(
    item: ListItem, levels: Sequence[str], summary: Sequence[str] | None = None
) -> CodeCheck:
    """The code reading of a list item (key 2, layer 1): not covered by its lead-in, or
    the reasons it is couldn't confirm (module docstring). ``levels``: the document's plan
    level names; ``summary``: the benefit summary's labels (benefit_summary_labels).

    A lead-in opening "Except as expressly provided for in the BENEFIT SUMMARY, ..." is
    kept as a condition on each item and does not hold it, when the item shares no
    benefit word with the summary (summary_covers); when it does, or the summary cannot
    be located, the item is couldn't confirm (owner 2026-11-29). Any other condition in
    the lead-in or the item still holds it (D-046)."""
    lead_in, deferred = item.lead_in, ""
    if m := _SUMMARY_EXCEPTION.match(lead_in):
        deferred = lead_in[: m.end()].strip(" ,")
        lead_in = lead_in[m.end() :]
    held = tuple(
        dict.fromkeys(
            sentence_of(t, m.start(), m.end())
            for t in (lead_in, item.label)
            for m in _CONDITION.finditer(t)
        )
    )
    conditions = (deferred, *held) if deferred else held
    reading = Interpretation(
        ValueKind.COVERED,
        None,
        None,
        Basis.NOT_APPLICABLE,
        "list_lead_in",
        None,
        network_tier=NetworkTier.UNSPECIFIED,
        person_level=PersonLevel.UNSPECIFIED,
        negated=True,
        conditions=conditions,
        printed=item.text,
    )
    problems = []
    if held:
        problems.append("negation_has_condition")  # D-046: never a plain "not covered"
    if deferred and summary_covers(item.label, summary):
        problems.append("benefit_summary_may_cover")
    if _OWN_RULE.search(item.label):
        problems.append("item_states_its_own_rule")
    if any(re.search(rf"\b{re.escape(level_key(n))}\b", item.label, re.I) for n in levels):
        problems.append("level_named_in_item")
    if item.spans_columns:
        problems.append("item_spans_columns")
    return CodeCheck([reading], problems)


def exclusion_facts(layouts: Sequence[PageLayout]) -> list[ClauseFact]:
    """The document's exclusion list items as clause facts (key 1 by construction: the
    words are the page's own), each with its code reading from the list (item_check)."""
    levels = [c.name for _, c in plan_levels(layouts)] + level_headings(layouts)
    summary = benefit_summary_labels(layouts)
    by_page = {lay.number: lay for lay in layouts}
    out = []
    for item in exclusion_list(layouts):
        evidence = ClauseEvidence(
            (item.page,),
            item.label,
            item.box,
            item.text,
            (item.box,),
            "",
            False,
            single_column=True,  # a list item in a page column: no table column to prove
            lead_in=item.lead_in,
            lead_in_page=item.lead_in_page,
            lead_in_box=item.lead_in_box,
        )
        fact = ClauseFact(evidence, ClauseKind.EXCLUSION, proposed_by={"layout"})
        fact.context = [item.lead_in]  # the judge reads why the item is excluded
        fact.list_reading = item_check(item, levels, summary)
        _qualify(fact, by_page)  # cross-references, footnotes: as for any clause
        out.append(fact)
    return out


__all__ = ["ListItem", "exclusion_facts", "exclusion_list", "item_check", "summary_covers"]
