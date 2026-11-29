"""What the page prints around a value, from geometry only (owner rules 2026-11-29).

* ``in_plan_columns``: the value sits under a heading row whose columns are plans, plan
  levels or persons ("Basic || Premium Plan", "Member || Partner || Kid"). The contract
  cannot carry that column yet (plan levels come in WP6), so such a value is never shown
  as verified or not covered. Network-tier heading rows are not plan rows.
* ``headings_above``: the heading lines printed above a value in the label column - one
  segment, no amount, short, wholly left of the value ("Monthly rates", "(Per Person,
  Annually)"). A basis printed there may define the amount's: it is never "not stated".
* ``governing_lines``: lines anywhere in the document that set a basis for amounts in
  general ("... are per certificate period unless specifically indicated otherwise",
  "Limits per Period of Coverage"). Same effect, for every amount of the document.
"""

import re
from collections.abc import Iterable, Sequence

from app.reconcile.layout import PageLayout, Word
from app.recovery.labelled import TIER_WORDS, _rows, _segment_starts

Box4 = tuple[float, float, float, float]  # x0, top, x1, bottom

_AMOUNT = re.compile(r"\$\s?\d|\d\s?%")
# words that name a plan, a plan level or a person - never a network tier
_PLAN_OR_PERSON = re.compile(
    r"\b(?:plans?|standard|platinum|gold|silver|bronze|basic|premier|premium|plus|elite|"
    r"economy|essential|enhanced|option|level|students?|spouses?|partners?|child|children|"
    r"kids?|dependents?|employees?|primary\s+insured|insured|adults?|members?)\b",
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


def _is_plan_row(row: Sequence[Word]) -> bool:
    segs = _segments(row)
    if len(segs) < 2 or TIER_WORDS.search(_text(row)) or _AMOUNT.search(_text(row)):
        return False
    return all(len(s) <= 4 and _PLAN_OR_PERSON.search(_text(s)) for s in segs)


def in_plan_columns(layout: PageLayout, box: Box4) -> bool:
    """The value lies below a plan/person heading row and within its columns' span."""
    x0, top, x1, _ = box
    for row in _rows(layout):
        if not _is_plan_row(row) or max(w.box.bottom for w in row) > top + 1:
            continue
        a, b = row[0].box.x0 - 10, row[-1].box.x1 + 10
        if x1 > a and x0 < b:
            return True
    return False


def headings_above(layout: PageLayout, box: Box4) -> list[str]:
    """Heading lines above the value, in the label column (see module docstring)."""
    x0, top, _, _ = box
    out = []
    for row in _rows(layout):
        if max(w.box.bottom for w in row) > top + 1:
            break
        text = _text(row)
        if (
            len(_segment_starts(row)) == 1
            and len(row) <= _HEADING_WORDS
            and not _AMOUNT.search(text)
            and max(w.box.x1 for w in row) < x0
        ):
            out.append(text)
    return out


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


__all__ = ["governing_lines", "headings_above", "in_plan_columns"]
