"""P4: numbered exclusion lists read from the text layer (app.recovery.exclusions).

Two-column pages with made-up words in e4a351 p14-p17 geometry (lead-in and items in the
left column, the list continuing in the right column). Each test fails with its rule off:

1. an item of a list whose printed lead-in excludes "the following" is not covered, with
   the lead-in as evidence next to the item;
2. a lead-in or an item with a condition ("except", "unless", "other than" ...) keeps it
   and is couldn't confirm (D-046) - never a plain "not covered";
3. an item that states its own rule about coverage, or that continues across a column,
   is couldn't confirm;
4. lettered sub-items of an item ending with ":" are items of their own ("2.a.").
"""

from typing import Any

from app.reconcile.layout import read_layouts
from app.recovery.exclusions import exclusion_list
from tests.test_owner_rules_2026_11_29 import _free, _lines, _page

__all__ = ["_free"]  # the autouse fixture: no priced model in these tests

LEAD = "All charges for any of the following are excluded from coverage under this plan:"


def _list_page(lead: str = LEAD) -> bytes:
    words = lead.split()
    cut = len(words) // 2  # the lead-in printed on two lines
    left = [
        (50, 80, "Widget Plan Exclusions"),
        (50, 110, " ".join(words[:cut])),
        (50, 121, " ".join(words[cut:])),
        (50, 140, "1. Kite repairs"),
        (50, 160, "2. Charges for any widgets that are:"),
        (68, 171, "a. not ordered by a Fixer"),
        (68, 182, "b. bought on a second-hand market"),
        (50, 202, "3. Rocket fuel and launch pads and"),
    ]
    right = [
        (335, 140, "other gear for any reason"),
        (320, 160, "4. Gizmo polish, except when ordered by a Fixer"),
        (320, 180, "5. Snacks are covered only when ordered by a Fixer"),
        (320, 200, "6. Toy storage fees"),
    ]
    return _page([*left, *right, (301, 740, "14")])


def _by_label(pdf: bytes) -> dict[str, Any]:
    from tests.test_wp6_plan_levels import _extract  # noqa: PLC0415

    return {f.benefit_label: f for f in _extract(pdf, _lines()).facts}


def test_the_list_is_read_in_column_order_with_sub_items() -> None:
    items = exclusion_list(read_layouts(_list_page()))
    assert [i.number for i in items] == ["1", "2.a", "2.b", "3", "4", "5", "6"]
    two_a = next(i for i in items if i.number == "2.a")
    assert two_a.label == "2.a. Charges for any widgets that are: not ordered by a Fixer"
    three = next(i for i in items if i.number == "3")
    assert three.spans_columns  # continues at the top of the right column
    assert three.text.endswith("other gear for any reason")


def test_an_item_the_lead_in_excludes_is_not_covered_with_the_lead_in_as_evidence() -> None:
    facts = _by_label(_list_page())
    kite = facts["1. Kite repairs"]
    assert kite.state == "not_covered"
    assert len(kite.evidence) == 2  # the item, then the lead-in that excludes it
    assert facts["2.a. Charges for any widgets that are: not ordered by a Fixer"].state == (
        "not_covered"
    )
    assert facts["6. Toy storage fees"].state == "not_covered"


def test_a_condition_own_rule_or_column_break_is_couldnt_confirm() -> None:
    facts = _by_label(_list_page())
    assert facts["4. Gizmo polish, except when ordered by a Fixer"].state == "couldnt_confirm"
    assert facts["5. Snacks are covered only when ordered by a Fixer"].state == "couldnt_confirm"
    three = next(f for label, f in facts.items() if label.startswith("3. Rocket fuel"))
    assert three.state == "couldnt_confirm"


def test_a_lead_in_with_a_condition_keeps_every_item_unconfirmed() -> None:
    lead = "Except as stated in the Widget Summary, all charges for any of the following are "
    lead += "excluded from coverage under this plan:"
    facts = _by_label(_list_page(lead))
    assert facts["1. Kite repairs"].state == "couldnt_confirm"
    assert facts["6. Toy storage fees"].state == "couldnt_confirm"


def test_without_an_excluding_lead_in_there_is_no_list() -> None:
    lead = "All charges for any of the following are paid in full under this plan as shown:"
    assert exclusion_list(read_layouts(_list_page(lead))) == []
