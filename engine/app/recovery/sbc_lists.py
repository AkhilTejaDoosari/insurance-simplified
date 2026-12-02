"""The SBC form's bullet lists, read from the text layer without a model (P4, #41).

The federal SBC form ends its benefit tables with a box "Excluded Services & Other Covered
Services" holding two bullet lists under fixed headings:

* "Services Your Plan Generally Does NOT Cover (Check your policy or plan document for
  more information and a list of any other excluded services.)"
* "Other Covered Services (Limitations may apply to these services. This isn't a complete
  list. Please see your plan document.)"

Before this module no fact came from them, so a service printed only there ("Weight loss
programs") was "not mentioned". Read only where the layout is unambiguous:

* the document is an SBC (its printed form title, ``SBC_TITLE``);
* a line starts with one of the two headings; a heading line wrapped at the heading's own
  indent belongs to it;
* each printed bullet glyph (``PageLayout.bullets``) below the heading starts one item;
  bullets are grouped into columns by their x position, and an item is the words right of
  its bullet, down to the next bullet of its column;
* the list ends at the next heading, at the first line printed left of the bullets (the
  next section, a footnote or the page footer), or at the end of the page (then the last
  item of each column may continue on the next page);
* no bullet glyph, no list: items are never guessed from line spacing.

What an item means is decided by the code reading (``form_item_check``), with the same
fail-closed rules as the numbered exclusion lists (app.recovery.exclusions):

* **Not covered** needs the heading as second evidence. Owner 2026-12-02 (PROGRESS §4
  #41): each bullet of the form's "Services Your Plan (Generally) Does NOT Cover" box is a
  not-covered fact labelled with its printed words, with page provenance. The form's own
  hedge ("Generally ... Check your policy or plan document") no longer holds the item: it
  travels with it as a printed condition (the reader sees it), never dropped. Nothing is
  inferred: a service is named only by the item's printed words. An item is still held
  like a numbered list item where the layout or its words are not proven: a condition in
  the item (D-046), an item that states its own rule about coverage or names a plan
  level, an item running into the next column or possibly onto the next page, sub-bullets,
  or a footnote marker on the item. (Before #41 the hedge made every item couldn't
  confirm, D-067 §1.)
* **Other covered services** are always couldn't confirm: the heading hedges ("Limitations
  may apply") and the engine never verifies a cover reading (D-061).
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass

from app.reconcile.layout import Box, PageLayout, Word
from app.recovery.clauses import ClauseEvidence, ClauseFact, ClauseKind, _qualify
from app.recovery.exclusions import _CONDITION, _OWN_RULE, _rows
from app.recovery.page_context import level_headings, level_key, plan_levels
from app.recovery.semantic import SBC_TITLE, CodeCheck, Interpretation, sentence_of
from app.schemas.facts import Basis, NetworkTier, PersonLevel, ValueKind

NOT_COVERED = "not_covered"
COVERED = "covered"

_HEADINGS = (
    (NOT_COVERED, re.compile(r"^services\s+your\s+plan\s+(?:\w+\s+)?does\s+not\s+cover\b", re.I)),
    (COVERED, re.compile(r"^other\s+covered\s+services\b", re.I)),
)
# words that say a rule has exceptions the list does not print
_HEDGE = re.compile(
    r"\bgenerally\b|\busually\b|\btypically\b|\bnormally\b|\bin\s+most\s+cases\b|\bmay\b",
    re.I,
)
# a footnote marker printed on the item's words ("surgery1", "care)2")
_FOOTNOTE = re.compile(r"[A-Za-z)\]]\d{1,2}\b|[*†‡]")
_ROW_TOL = 3.0  # a bullet and the first line of its item share a row within this
_COLUMN_TOL = 4.0  # bullets of one column start within this of each other
_NESTED = 60.0  # a bullet this close right of a column's bullets is a sub-item

Box4 = tuple[float, float, float, float]


@dataclass(frozen=True)
class FormItem:
    kind: str  # NOT_COVERED | COVERED
    label: str  # the item's printed words
    page: int
    box: Box4
    heading: str  # the printed heading (and its wrapped lines)
    heading_page: int
    heading_box: Box4
    spans_columns: bool = False  # a word runs into the next column
    may_continue: bool = False  # the list ends with the page: the item may go on
    nested: bool = False  # sub-bullets printed inside the item


def is_sbc(layouts: Sequence[PageLayout]) -> bool:
    return any(
        SBC_TITLE.search(" ".join(w.text for row in _rows(lay) for w in row)) for lay in layouts[:2]
    )


def _text(row: Sequence[Word]) -> str:
    return " ".join(w.text for w in row)


def _box(words: Sequence[Word]) -> Box4:
    return (
        min(w.box.x0 for w in words),
        min(w.box.top for w in words),
        max(w.box.x1 for w in words),
        max(w.box.bottom for w in words),
    )


def _heading_kind(row: Sequence[Word]) -> str | None:
    return next((kind for kind, rx in _HEADINGS if rx.match(_text(row))), None)


def _has_bullet(layout: PageLayout, row: Sequence[Word]) -> bool:
    top = row[0].box.top
    return any(abs(b.top - top) <= _ROW_TOL for b in layout.bullets)


def _columns(bullets: list[Box]) -> tuple[list[list[Box]], list[Box]]:
    """Bullet columns left to right, each top to bottom, and the nested bullets: a bullet
    printed less than ``_NESTED`` right of a column's bullets is a sub-item of that
    column's item (its words stay with the item), never an item of its own."""
    cols: list[list[Box]] = []
    nested: list[Box] = []
    for b in sorted(bullets, key=lambda b: b.x0):
        if cols and b.x0 - cols[-1][0].x0 <= _COLUMN_TOL:
            cols[-1].append(b)
        elif cols and b.x0 - cols[-1][0].x0 < _NESTED:
            nested.append(b)
        else:
            cols.append([b])
    return [sorted(c, key=lambda b: b.top) for c in cols], nested


def _page_items(layout: PageLayout) -> list[FormItem]:
    rows = _rows(layout)
    out: list[FormItem] = []
    k = 0
    while k < len(rows):
        kind = _heading_kind(rows[k])
        if kind is None:
            k += 1
            continue
        head = [rows[k]]
        x0 = rows[k][0].box.x0
        j = k + 1
        while (
            j < len(rows)
            and len(head) < 3
            and abs(rows[j][0].box.x0 - x0) <= _ROW_TOL
            and _heading_kind(rows[j]) is None
            and not _has_bullet(layout, rows[j])
        ):
            head.append(rows[j])
            j += 1
        start = max(w.box.bottom for w in head[-1])
        nxt = next((r[0].box.top for r in rows[j:] if _heading_kind(r) is not None), None)
        below = [b for b in layout.bullets if b.top >= start - 1 and (nxt is None or b.top < nxt)]
        if not below:
            k = j
            continue
        # the list's text edge: every item line starts right of the leftmost bullets; a
        # line starting left of it with no bullet (the next section, a footnote, the
        # page footer) ends the list
        edge = min(b.x1 for b in below if b.x0 <= min(c.x0 for c in below) + _COLUMN_TOL)
        end, by_page_end = (nxt, False) if nxt is not None else (layout.height, True)
        for r in rows[j:]:
            if r[0].box.top >= end:
                break
            if r[0].box.x0 < edge - 0.5 and not _has_bullet(layout, r):
                end, by_page_end = r[0].box.top, False
                break
        region = [w for r in rows[j:] for w in r if start - 1 <= w.box.top < end]
        columns, nested = _columns([b for b in below if b.top < end])
        heading_words = [w for r in head for w in r]
        out += _items(
            kind,
            layout.number,
            region,
            (columns, nested),
            (" ".join(_text(r) for r in head), _box(heading_words)),
            (end, by_page_end),
            layout.width,
        )
        k = j
    return out


def _lines_of(words: list[Word]) -> list[list[Word]]:
    rows: list[list[Word]] = []
    for w in sorted(words, key=lambda w: (w.box.top, w.box.x0)):
        if rows and abs(rows[-1][0].box.top - w.box.top) <= 2.5:
            rows[-1].append(w)
        else:
            rows.append([w])
    return [sorted(r, key=lambda w: w.box.x0) for r in rows]


def _contiguous(lines: list[list[Word]]) -> list[list[Word]]:
    """The item's first line and the lines right under it: a vertical gap larger than
    the line's own height ends the item (a page number or a note printed further down
    in the same column is not the item's text)."""
    out = lines[:1]
    for ln in lines[1:]:
        up = out[-1]
        height = max(w.box.bottom for w in up) - min(w.box.top for w in up)
        if min(w.box.top for w in ln) - max(w.box.bottom for w in up) > max(0.8 * height, 4):
            break
        out.append(ln)
    return out


def _crossings(region: list[Word], columns: list[list[Box]]) -> list[tuple[float, float]]:
    """The heights (top, bottom) where printed words cross from one bullet column into
    the next: a word over a column boundary, or a word in the gutter between the next
    column's bullets and its text (it belongs to no item). Every item at that height, on
    either side, is held: its words may have been split between two items."""
    out = []
    for c in range(len(columns) - 1):
        edge = columns[c + 1][0].x0
        text = min(b.x1 for b in columns[c + 1]) - 0.5
        out += [
            (w.box.top, w.box.bottom)
            for w in region
            if w.box.x0 < edge - 0.5 < w.box.x1 or edge - 1 <= w.box.x0 < text
        ]
    return out


def _items(  # noqa: PLR0917 - one list's words, columns and heading
    kind: str,
    page: int,
    region: list[Word],
    bullets: tuple[list[list[Box]], list[Box]],
    heading: tuple[str, Box4],
    end: tuple[float, bool],
    width: float,
) -> list[FormItem]:
    columns, nested = bullets
    crossings = _crossings(region, columns)
    out = []
    for c, col in enumerate(columns):
        right = columns[c + 1][0].x0 if c + 1 < len(columns) else width
        for i, b in enumerate(col):
            bottom = col[i + 1].top - 1 if i + 1 < len(col) else end[0]
            mine = [
                w
                for w in region
                if w.box.x0 >= b.x1 - 0.5 and w.box.x0 < right and b.top - _ROW_TOL <= w.box.top
                if w.box.top < bottom
            ]
            lines = _lines_of(mine)
            if not lines or abs(lines[0][0].box.top - b.top) > _ROW_TOL:
                continue  # a bullet with no words on its own line: nothing to read
            lines = _contiguous(lines)
            words = [w for ln in lines for w in ln]
            box = _box(words)
            out.append(
                FormItem(
                    kind,
                    " ".join(_text(ln) for ln in lines),
                    page,
                    box,
                    heading[0],
                    page,
                    heading[1],
                    spans_columns=any(t < box[3] and box[1] < bt for t, bt in crossings),
                    may_continue=end[1]
                    and i + 1 == len(col)
                    and len(lines) == len(_lines_of(mine)),
                    nested=any(
                        box[0] <= n.x0 <= box[2] and box[1] <= n.top <= box[3] for n in nested
                    ),
                )
            )
    return out


def form_list(layouts: Sequence[PageLayout]) -> list[FormItem]:
    """Every item of the SBC form's two bullet lists (module docstring); [] when the
    document is not an SBC."""
    if not is_sbc(layouts):
        return []
    return [i for lay in sorted(layouts, key=lambda lay: lay.number) for i in _page_items(lay)]


def form_item_check(item: FormItem, levels: Sequence[str]) -> CodeCheck:
    """The code reading of a list item (key 2, layer 1): not covered by its heading, or the
    reasons it is couldn't confirm (module docstring)."""
    negated = item.kind == NOT_COVERED
    # the form's not-covered heading hedges ("Generally"): that is the printed caveat of
    # every item, kept as a condition (owner 2026-12-02, #41), no longer a hold. A D-046
    # condition printed in the heading or the item still holds it.
    hedged = bool(_HEDGE.search(item.heading))
    held = tuple(
        dict.fromkeys(
            sentence_of(t, m.start(), m.end())
            for t in (item.heading, item.label)
            for m in _CONDITION.finditer(t)
        )
    )
    reading = Interpretation(
        ValueKind.COVERED,
        None,
        None,
        Basis.NOT_APPLICABLE,
        "form_list_heading",
        None,
        network_tier=NetworkTier.UNSPECIFIED,
        person_level=PersonLevel.UNSPECIFIED,
        negated=negated,
        conditions=(item.heading, *held) if hedged else held,
        printed=item.label,
    )
    problems = []
    if hedged and not negated:
        problems.append("heading_hedged")  # "Limitations may apply": another document
    if not negated:
        problems.append("covered_list_item")  # D-061: a cover reading is never verified
    if held:
        problems.append("negation_has_condition")  # D-046: never a plain "not covered"
    if _OWN_RULE.search(item.label):
        problems.append("item_states_its_own_rule")
    if any(re.search(rf"\b{re.escape(level_key(n))}\b", item.label, re.I) for n in levels):
        problems.append("level_named_in_item")
    if item.spans_columns:
        problems.append("item_spans_columns")
    if item.may_continue:
        problems.append("item_may_continue")
    if item.nested:
        problems.append("item_has_sub_items")
    if _FOOTNOTE.search(item.label):
        problems.append("footnote_marker")
    return CodeCheck([reading], problems)


def form_list_facts(layouts: Sequence[PageLayout]) -> list[ClauseFact]:
    """The SBC form's list items as clause facts (key 1 by construction: the words are the
    page's own), each with its code reading (form_item_check). A not-covered item carries
    its heading as the second evidence; a covered item names its heading as context only."""
    items = form_list(layouts)
    if not items:
        return []
    levels = [c.name for _, c in plan_levels(layouts)] + level_headings(layouts)
    by_page = {lay.number: lay for lay in layouts}
    out = []
    for item in items:
        excluded = item.kind == NOT_COVERED
        evidence = ClauseEvidence(
            (item.page,),
            item.label,
            item.box,
            item.label,
            (item.box,),
            "",
            False,
            single_column=True,  # a list item in its bullet column: no table column
            lead_in=item.heading if excluded else "",
            lead_in_page=item.heading_page if excluded else 0,
            lead_in_box=item.heading_box if excluded else (0.0, 0.0, 0.0, 0.0),
        )
        fact = ClauseFact(
            evidence,
            ClauseKind.EXCLUSION if excluded else ClauseKind.OTHER,
            proposed_by={"layout"},
        )
        fact.context = [item.heading]  # the judge reads the heading the item sits under
        fact.list_reading = form_item_check(item, levels)
        _qualify(fact, by_page)
        out.append(fact)
    return out


__all__ = ["COVERED", "NOT_COVERED", "FormItem", "form_item_check", "form_list", "form_list_facts"]
