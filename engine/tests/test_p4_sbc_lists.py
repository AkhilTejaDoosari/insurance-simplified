"""P4 (#41): the SBC form's bullet lists - "Services Your Plan Generally Does NOT Cover" and
"Other Covered Services" - read as items with page evidence (app.recovery.sbc_lists).

Before, the engine made no fact from these lists, so the chat said "not mentioned" for a
service the SBC prints in them. Each bullet is now an item, read from the text layer
(bullet glyphs, column by column), and goes through the same fail-closed rules as the
numbered exclusion lists:

1. Owner 2026-12-02 (PROGRESS §4 #41; was: every item couldn't confirm under the hedge):
   each bullet of the not-covered box is a not-covered fact labelled with its printed
   words, with page provenance; the form's hedge ("Generally ... Check your policy or plan
   document") travels with it as a printed condition.
2. With or without the hedge, an item is not covered with the heading as second evidence,
   unless the heading or the item prints a condition (D-046), the item states its own rule,
   runs into the next column, or carries a footnote marker.
3. "Other Covered Services" items are couldn't confirm: the heading hedges ("Limitations may
   apply") and the engine never verifies a cover reading (D-061).
4. Only on SBCs (the printed form title), only under the form's headings, only bullets.

Made-up words in the geometry of the SBC form's "Excluded Services & Other Covered
Services" box (three bullet columns).
"""

import io
from collections.abc import Sequence
from typing import Any

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.layout import read_layouts
from app.recovery.sbc_lists import form_list
from app.schemas.extraction import Extraction
from tests.test_owner_rules_2026_11_29 import H, _free
from tests.test_p4_judge_budget import _run

__all__ = ["_free"]  # the autouse fixture: no priced model in these tests

TITLE = "Summary of Benefits and Coverage: What this Plan Covers & What You Pay"
HEDGED = (
    "Services Your Plan Generally Does NOT Cover (Check your policy or plan document for more "
    "information and a list of any other excluded services.)"
)
PLAIN = "Services Your Plan Does NOT Cover"
OTHER = "Other Covered Services (Limitations may apply to these services. This isn't a complete"
B = "•"
COLUMNS = (40.0, 230.0, 420.0)  # bullet x; the item's words start 14 pt right of it


def _page(words: Sequence[tuple[float, float, str]]) -> bytes:
    """A one-page PDF, words at (x, baseline y) top-down; a bullet in the Symbol font (as
    SBCs print it), everything else in Helvetica."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for x, y, s in words:
        c.setFont("Symbol" if s == B else "Helvetica", 9)
        c.drawString(x, H - y, s)
    c.showPage()
    c.save()
    return buf.getvalue()


def _sbc_page(
    *,
    heading: str = HEDGED,
    not_cover: Sequence[Sequence[str]] = (
        ("Kite repairs", "Gizmo polish (except when", "ordered by a Fixer)"),
        ("Toy storage", "Bubble wrap"),
        (
            "Rocket fuel for adult",
            "Fixers",
        ),
    ),
    starts: Sequence[Sequence[int]] = ((0, 1), (0, 1), (0,)),
    other: Sequence[Sequence[str]] = (("Snack delivery",), ("Widget tuning",), ()),
    title: str = TITLE,
    bullets: bool = True,
    other_heading: str = OTHER,
    after: bool = True,
    extra: Sequence[tuple[float, float, str]] = (),
) -> bytes:
    """``not_cover[c]``: the printed lines of column c; ``starts[c]``: the lines that begin
    with a bullet (the others continue the item above, at the same indent)."""
    words: list[tuple[float, float, str]] = [(40, 40, title), (30, 100, "Excluded Services")]
    cut = heading.rfind(" ", 0, 95) if len(heading) > 95 else len(heading)
    words.append((30, 120, heading[:cut]))
    if heading[cut:].strip():
        words.append((30, 131, heading[cut:].strip()))  # the heading wraps at its own indent
    y0 = 150.0
    for c, lines in enumerate(not_cover):
        for i, line in enumerate(lines):
            y = y0 + 15 * i
            if bullets and i in starts[c]:
                words.append((COLUMNS[c], y, B))
            words.append((COLUMNS[c] + 14, y, line))
    if other_heading:
        words.append((30, 230, other_heading))
    for c, lines in enumerate(other):
        for i, line in enumerate(lines):
            if bullets:
                words.append((COLUMNS[c], 250 + 15 * i, B))
            words.append((COLUMNS[c] + 14, 250 + 15 * i, line))
    if after:
        words.append((30, 300, "Your Rights to Continue Coverage: call the number on your card."))
    return _page([*words, *extra])


def _facts(pdf: bytes) -> tuple[dict[str, Any], list[str]]:
    x, sent = _run(pdf)
    return {f.benefit_label: f for f in x.facts}, sent


def _items(pdf: bytes) -> list[tuple[str, str]]:
    return [(i.kind, i.label) for i in form_list(read_layouts(pdf))]


def test_bullets_are_read_column_by_column_with_their_continuation_lines() -> None:
    assert _items(_sbc_page()) == [
        ("not_covered", "Kite repairs"),
        ("not_covered", "Gizmo polish (except when ordered by a Fixer)"),
        ("not_covered", "Toy storage"),
        ("not_covered", "Bubble wrap"),
        ("not_covered", "Rocket fuel for adult Fixers"),
        ("covered", "Snack delivery"),
        ("covered", "Widget tuning"),
    ]


def test_a_hedged_heading_item_is_not_covered_with_the_hedge_as_its_condition() -> None:
    # owner 2026-12-02 (#41): the form's own box is read as not-covered facts
    facts, sent = _facts(_sbc_page())
    for label in ("Kite repairs", "Toy storage", "Bubble wrap", "Rocket fuel for adult Fixers"):
        f = facts[label]
        assert f.state == "not_covered", label
        assert f.evidence and f.evidence[0].page == 1 and len(f.evidence) == 2  # item, heading
        assert f.semantics is not None and HEDGED in f.semantics.conditions  # printed caveat
        assert label in sent  # the judge decides it (not-covered prompt)


def test_without_a_hedge_a_plain_item_is_not_covered_with_the_heading_as_evidence() -> None:
    facts, _ = _facts(_sbc_page(heading=PLAIN))
    kite = facts["Kite repairs"]
    assert kite.state == "not_covered"
    assert len(kite.evidence) == 2  # the item, then the heading that excludes it
    assert facts["Bubble wrap"].state == "not_covered"
    assert facts["Rocket fuel for adult Fixers"].state == "not_covered"


def test_without_a_hedge_an_item_with_a_condition_is_couldnt_confirm() -> None:
    facts, sent = _facts(_sbc_page(heading=PLAIN))
    gizmo = facts["Gizmo polish (except when ordered by a Fixer)"]
    assert gizmo.state == "couldnt_confirm"  # D-046: the condition is kept, never plain
    assert not [s for s in sent if "Gizmo polish" in s]


def test_an_item_with_a_footnote_marker_or_its_own_rule_is_couldnt_confirm() -> None:
    cols = (("Kite repairs1",), ("Toys are covered when ordered",), ("Bubble wrap",))
    facts, _ = _facts(_sbc_page(heading=PLAIN, not_cover=cols, starts=((0,), (0,), (0,))))
    assert facts["Kite repairs1"].state == "couldnt_confirm"
    assert facts["Toys are covered when ordered"].state == "couldnt_confirm"
    assert facts["Bubble wrap"].state == "not_covered"


def test_other_covered_services_are_couldnt_confirm_never_verified() -> None:
    facts, _ = _facts(_sbc_page(heading=PLAIN))
    for label in ("Snack delivery", "Widget tuning"):
        assert facts[label].state == "couldnt_confirm"
        assert facts[label].check_page == 1


def test_only_on_an_sbc_and_only_with_bullets() -> None:
    assert _items(_sbc_page(title="Widget Plan Brochure")) == []
    assert _items(_sbc_page(bullets=False)) == []


def _not_covered_labels(x: Extraction) -> list[str]:
    return [f.benefit_label for f in x.facts if f.state == "not_covered"]


def test_a_hedged_list_yields_not_covered_only_for_its_unheld_items() -> None:
    # owner 2026-12-02 (#41): the hedge no longer holds the items; a D-046 condition in an
    # item still does, and "Other Covered Services" never becomes not covered
    x, _ = _run(_sbc_page())
    assert _not_covered_labels(x) == [
        "Kite repairs",
        "Toy storage",
        "Bubble wrap",
        "Rocket fuel for adult Fixers",
    ]


def test_other_covered_services_without_a_hedge_are_still_never_verified() -> None:
    facts, _ = _facts(_sbc_page(heading=PLAIN, other_heading="Other Covered Services"))
    assert facts["Snack delivery"].state == "couldnt_confirm"  # D-061: no cover reading
    assert facts["Widget tuning"].state == "couldnt_confirm"


def _crossing(line: str) -> dict[str, Any]:
    cols = (("Kite repairs", line), ("Toy storage",), ("Bubble wrap",))
    return _facts(_sbc_page(heading=PLAIN, not_cover=cols, starts=((0,), (0,), (0,))))[0]


def test_an_item_running_into_the_next_column_is_couldnt_confirm() -> None:
    facts = _crossing("ordered for every model of kite or string and glue")  # past x=230
    kite = next(f for label, f in facts.items() if label.startswith("Kite repairs"))
    assert kite.state == "couldnt_confirm"  # "glue" printed in the gutter is lost to it
    assert facts["Toy storage"].state == "not_covered"  # its own words only
    assert facts["Bubble wrap"].state == "not_covered"


def test_words_carried_into_the_next_columns_item_hold_that_item_too() -> None:
    facts = _crossing("ordered for every model of kite or string and glue and tape")
    toy = next(f for label, f in facts.items() if label.startswith("Toy storage"))
    assert toy.benefit_label != "Toy storage"  # it took the run-on words as its own line
    assert toy.state == "couldnt_confirm"
    assert facts["Bubble wrap"].state == "not_covered"


def test_a_list_ending_with_the_page_keeps_each_columns_last_item_couldnt_confirm() -> None:
    facts, _ = _facts(_sbc_page(heading=PLAIN, other=(), other_heading="", after=False))
    assert facts["Kite repairs"].state == "not_covered"
    assert facts["Toy storage"].state == "not_covered"
    for last in ("Gizmo polish (except when ordered by a Fixer)", "Bubble wrap"):
        assert facts[last].state == "couldnt_confirm"  # may go on over the page
    assert facts["Rocket fuel for adult Fixers"].state == "couldnt_confirm"


def test_an_item_with_sub_bullets_is_couldnt_confirm() -> None:
    sub = ((COLUMNS[1] + 20, 165, B), (COLUMNS[1] + 34, 165, "in winter"))
    cols = (("Kite repairs",), ("Toy storage",), ("Bubble wrap",))
    pdf = _sbc_page(heading=PLAIN, not_cover=cols, starts=((0,), (0,), (0,)), extra=sub)
    assert ("not_covered", "Toy storage in winter") in _items(pdf)  # never an item of its own
    facts, _ = _facts(pdf)
    assert facts["Toy storage in winter"].state == "couldnt_confirm"
    assert facts["Kite repairs"].state == "not_covered"


def test_a_line_printed_left_of_the_bullets_ends_the_list() -> None:
    note = (30, 195, "1 This list applies only to members who joined before the start of the year")
    pdf = _sbc_page(heading=PLAIN, other=(), other_heading="", after=False, extra=(note,))
    labels = [label for _, label in _items(pdf)]
    assert labels == [
        "Kite repairs",
        "Gizmo polish (except when ordered by a Fixer)",
        "Toy storage",
        "Bubble wrap",
        "Rocket fuel for adult Fixers",
    ]  # the footnote's words join no item
    facts, _ = _facts(pdf)
    assert facts["Bubble wrap"].state == "not_covered"  # the list ended before the page did


def test_words_printed_further_down_a_column_are_not_the_items_text() -> None:
    footer = (500, 262, "Page 4 of 9")
    pdf = _sbc_page(heading=PLAIN, other=(), other_heading="", after=False, extra=(footer,))
    assert ("not_covered", "Rocket fuel for adult Fixers") in _items(pdf)
