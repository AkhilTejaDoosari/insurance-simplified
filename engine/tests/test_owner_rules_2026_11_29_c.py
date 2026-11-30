"""Owner rules of 2026-11-29 (c), P4 round 3: fail closed, whatever a judge says. Pages use
made-up words in the documents' geometry; each test fails with its rule turned off.

4a. Heading basis (D-048 rule 2 scope): a heading period word ("Annually") applies only
    to deductibles and out-of-pocket amounts under that heading, never to copays,
    coinsurance or limits; a heading that names limits ("Limits per Period of
    Coverage") applies to limits; lines it excepts ("Unless Stated as Maximum Limit")
    are not stated. Every other amount under such a heading stays couldn't confirm.
4b. A bare percentage under a "Coinsurance" column is that coinsurance, shown with the
    column's name, value exactly as printed; nothing says who pays unless printed.
4d. "per illness/injury", "per injury or illness" (both words) read per incident; "per
    Injury" or "per Illness" alone, "per Damage" and "per occurrence" are bases the
    contract cannot hold (unclear). The text-layer discovery's per-incident hold is
    lifted for the both-words case only.
5.  An exclusion list whose lead-in opens "Except as expressly provided for in the
    BENEFIT SUMMARY" is allowed, the opening kept as a condition on each item, unless the
    document's benefit summary may cover the same benefit (then couldn't confirm).
"""

import io
from collections.abc import Sequence
from typing import Any

import pytest
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.layout import read_layouts
from app.recovery.exclusions import exclusion_list, item_check, summary_covers
from app.recovery.page_context import (
    benefit_summary_labels,
    covering_limits_heading,
    limits_heading,
    limits_headings,
)
from app.recovery.pipeline import Engines, RecoveryPipeline, column_label
from app.recovery.plain import PlainItem, check_plain
from app.recovery.present import to_contract
from app.recovery.semantic import amount_role, interpret
from app.schemas.document import ParserInfo
from app.schemas.facts import Basis, FactState, ValueKind
from tests.test_owner_rules_2026_11_28 import _page as _ruled
from tests.test_owner_rules_2026_11_29 import H, _free, _lines, _page, _states
from tests.test_reconcile import _doc
from tests.test_recovery import OPEN, FakeReader, _auth
from tests.test_semantic import FakeJudge

__all__ = ["_free"]  # the autouse fixture: no priced model in these tests


# ------------------------------------------- 4a. a heading period word (4f437c p2)

# the label column's heading line above the rows, a column row between (4f437c p2)
ANNUAL = [
    (50, 60, "Widget Fees"),
    (50, 80, "(Annually)"),
    (214, 90, "Cost"),
    (54, 102, "Clinic Deductible"),
    (214, 102, "$250"),
    (54, 114, "Clinic Copay"),
    (214, 114, "$30 copay"),
    (54, 126, "Clinic Share"),
    (214, 126, "20% coinsurance"),
    (54, 138, "Clinic Limit"),
    (214, 138, "$900 maximum"),
    (54, 150, "Clinic Pass"),
    (214, 150, "$40"),
]
ANNUAL_LINES = _lines(
    ("Clinic Deductible", "$250", "$250"),
    ("Clinic Copay", "$30", "$30 copay"),
    ("Clinic Share", "20%", "20% coinsurance"),
    ("Clinic Limit", "$900", "$900 maximum"),
    ("Clinic Pass", "$40", "$40"),
)


def test_a_heading_period_word_applies_to_a_deductible_only() -> None:
    facts = _states(_page(ANNUAL), ANNUAL_LINES)
    ded = facts["Clinic Deductible"]
    assert ded.state == "verified" and ded.value is not None
    assert ded.value.basis == Basis.PER_YEAR
    # never to a copay, a coinsurance or a limit: nothing prints their basis
    for label in ("Clinic Copay", "Clinic Share", "Clinic Limit"):
        fact = facts[label]
        assert fact.state == "verified" and fact.value is not None, label
        assert fact.value.basis == Basis.NOT_STATED, label
    # any other amount under the heading: the period may define it - couldn't confirm
    assert facts["Clinic Pass"].state == "couldnt_confirm"


def test_a_heading_period_word_never_overrides_the_amounts_own_basis() -> None:
    x = interpret("$30 copay per visit", label="Clinic Copay", context=["(Annually)"])
    assert x.passed and x.interpretations[0].basis is Basis.PER_VISIT
    # a heading basis given by the scope rules still loses to any line that may define it
    given = (Basis.PER_YEAR, "heading:period")
    two = interpret(
        "$250", label="Clinic Deductible", context=["Fees per trip"], heading_basis=given
    )
    assert not two.passed and two.interpretations[0].basis is Basis.UNCLEAR


def test_amount_roles() -> None:
    assert amount_role("Clinic Deductible", "$250") == "deductible"
    assert amount_role("Out-of-Pocket Maximum", "$900") == "deductible"
    assert amount_role("Office Visit", "$50 copay after deductible") == "share"
    assert amount_role("Coinsurance", "0%") == "share"
    assert amount_role("Widget Rescue", "$500 Maximum Limit") == "limit"
    assert amount_role("Deductible", "20% coinsurance") is None  # two roles: neither
    assert amount_role("Clinic Pass", "$40") is None


# ------------------------------------------- 4a. a heading that names limits (e4a351 p9-p11)

LIMITS = [
    (57, 40, "Widget Benefits"),
    (57, 60, "Lantern Hire"),
    (162, 60, "$200 Maximum Limit"),
    (162, 100, "Limits per Period of Coverage Unless Stated as Maximum Limit"),
    (57, 120, "Widget Rescue"),
    (162, 120, "$500 Maximum Limit"),
    (57, 140, "Gadget Care"),
    (162, 140, "Period of Coverage Limit: $350"),
    (57, 160, "Sprocket Sum"),
    (162, 160, "$900 Principal Sum"),
    (162, 190, "Limits per Period of Coverage"),
    (57, 210, "Bolt Care"),
    (162, 210, "$700 Maximum Limit"),
]
LIMITS_LINES = _lines(
    ("Lantern Hire", "$200", "$200 Maximum Limit"),
    ("Widget Rescue", "$500", "$500 Maximum Limit"),
    ("Gadget Care", "$350", "Period of Coverage Limit: $350"),
    ("Sprocket Sum", "$900", "$900 Principal Sum"),
    ("Bolt Care", "$700", "$700 Maximum Limit"),
)


def test_limits_heading_lines_and_the_one_a_value_is_under() -> None:
    assert limits_heading(LIMITS[3][2]) == ("per Period of Coverage", "Maximum Limit")
    assert limits_heading("Limits per Period of Coverage") == ("per Period of Coverage", "")
    assert limits_heading("Limit per day") is None  # one benefit's limit, not a heading
    heads = limits_headings(read_layouts(_page(LIMITS)))
    assert [h.exception for h in heads] == ["Maximum Limit", ""]
    assert covering_limits_heading(heads, 1, 70) is None
    assert covering_limits_heading(heads, 1, 150) == heads[0]
    assert covering_limits_heading(heads, 1, 205) == heads[1]
    assert covering_limits_heading(heads, 2, 10) == heads[1]  # a later page: still under it


def test_a_limits_heading_applies_to_limits_and_excepts_maximum_limits() -> None:
    facts = _states(_page(LIMITS), LIMITS_LINES)
    rescue = facts["Widget Rescue"]  # printed as the heading's exception: not stated
    assert rescue.state == "verified" and rescue.value is not None
    assert rescue.value.basis == Basis.NOT_STATED
    gadget = facts["Gadget Care"]  # a limit under the heading: its period
    assert gadget.state == "verified" and gadget.value is not None
    assert gadget.value.basis == Basis.PER_PERIOD_OF_COVERAGE
    bolt = facts["Bolt Care"]  # a limit under a heading that excepts nothing
    assert bolt.state == "verified" and bolt.value is not None
    assert bolt.value.basis == Basis.PER_PERIOD_OF_COVERAGE
    # neither a limit nor excepted: the heading may define it
    assert facts["Sprocket Sum"].state == "couldnt_confirm"
    # above every limits heading: the document's limits lines may define it
    assert facts["Lantern Hire"].state == "couldnt_confirm"


def test_a_sentence_that_governs_every_amount_still_holds_them() -> None:
    # a governing sentence is not a limits heading: every amount stays unclear
    rule = "Eligible costs are per membership period unless specifically indicated otherwise."
    words = [w for w in LIMITS if "Limits per" not in w[2]] + [(57, 20, rule)]
    facts = _states(_page(words), LIMITS_LINES)
    for label in ("Widget Rescue", "Gadget Care", "Bolt Care"):
        assert facts[label].state == "couldnt_confirm", label


# ------------------------------------------- 4b. a bare percentage under "Coinsurance"

# f649df p5: a ruled table, a "Coinsurance" column beside the benefit names
SHARE_PAGE = _ruled(
    [(108, 54, 558), (137, 54, 558), (166, 54, 558)],
    [(54, 108, 166), (301, 108, 166), (558, 108, 166)],
    [
        (66, 126, "Benefit"),
        (380, 126, "Coinsurance"),
        (66, 155, "Widget Scans"),
        (410, 155, "100%"),
    ],
)


def _share_facts(header: str) -> list[Any]:
    result = RecoveryPipeline(
        Engines(
            FakeReader(_doc("opendataloader", [("Widget Scans", header, "100%")])),
            judge=FakeJudge(),
        ),
        policy=OPEN,
    ).run(SHARE_PAGE, _auth(SHARE_PAGE))
    layouts = {lay.number: lay for lay in read_layouts(SHARE_PAGE)}
    return [
        c
        for f in result.facts
        if f.fact.label == "Widget Scans"
        for c in to_contract(
            f,
            f.readings,
            f.judge,
            layouts=layouts,
            document_sha256=result.document_sha256,
            plan_id="p",
            parser=ParserInfo(name="opendataloader", version="t"),
        )
    ]


def test_a_bare_percentage_under_a_coinsurance_column_is_that_coinsurance() -> None:
    (fact,) = _share_facts("Coinsurance")
    assert fact.state == FactState.VERIFIED and fact.value is not None
    assert fact.benefit_label == "Coinsurance — Widget Scans"
    assert fact.value.kind is ValueKind.PERCENT and fact.value.number == 100
    assert fact.value.basis is Basis.NOT_STATED


def test_column_label_only_for_a_bare_percentage_under_coinsurance() -> None:
    assert column_label("100%", "Coinsurance") == "Coinsurance"
    assert column_label("80 %", "Co-insurance:") == "Co-insurance"
    assert column_label("100%", "Plan Pays") == ""  # another heading: unproven as before
    assert column_label("100% after excess", "Coinsurance") == ""  # not a bare percentage
    assert column_label("$40", "Coinsurance") == ""


def test_a_plain_line_never_says_who_pays_a_percentage_unless_printed() -> None:
    item = PlainItem("Coinsurance — Widget Scans", "100%")
    assert check_plain("The plan pays 100% of widget scans.", item)[1] == ("payer_not_printed",)
    assert check_plain("You pay 100% of widget scans.", item)[1] == ("payer_not_printed",)
    assert check_plain("Widget scans have 100% coinsurance.", item)[0]
    printed = PlainItem("Widget Scans", "Plan pays 100%")
    assert check_plain("The plan pays 100% of widget scans.", printed)[0]


# ------------------------------------------- 4d. per incident wording (e4a351 p6, p11)


@pytest.mark.parametrize(
    "value",
    ["$100 per Injury or Illness", "$100 per illness/injury", "$100 per illness and injury"],
)
def test_illness_and_injury_together_read_per_incident(value: str) -> None:
    x = interpret(value, label="Widget Excess")
    assert x.passed and x.interpretations[0].basis is Basis.PER_INCIDENT


@pytest.mark.parametrize(
    "value",
    ["$100 per Injury", "$100 per Illness", "$100 per Damage", "$100 per occurrence"],
)
def test_one_of_them_alone_or_a_damage_is_a_basis_the_contract_cannot_hold(value: str) -> None:
    x = interpret(value, label="Widget Excess")
    assert not x.passed and x.interpretations[0].basis is Basis.UNCLEAR


def test_both_words_with_a_period_named_limit_are_still_two_bases() -> None:
    x = interpret("$5,000 Period of Coverage Limit per Illness or Injury", label="Widget Sports")
    assert not x.passed and x.interpretations[0].basis is Basis.UNCLEAR


# f649df p8 geometry: a benefit name, its indented "Sub-label: amount" lines
INCIDENT = [
    (127, 87, "Benefit"),
    (59, 165, "Hobby Cover"),
    (67, 176, "Excess per injury or illness: $80"),
    (59, 260, "Kite Cover"),
    (67, 271, "Excess per occurrence: $70"),
]


def test_a_discovered_line_printing_both_words_is_no_longer_held() -> None:
    from tests.test_wp6_plan_levels import _extract  # noqa: PLC0415

    facts = {f.benefit_label: f for f in _extract(_page(INCIDENT), _lines()).facts}
    both = facts["Hobby Cover — Excess per injury or illness:"]
    assert both.state == "verified" and both.value is not None
    assert both.value.basis == Basis.PER_INCIDENT
    assert facts["Kite Cover — Excess per occurrence:"].state == "couldnt_confirm"


# ------------------------------------------- 5. the exclusion list's opening (e4a351)

OPENING = (
    "Except as expressly provided for in the BENEFIT SUMMARY, all charges for any of the "
    "following are excluded from coverage under this plan:"
)


def _pages(*pages: Sequence[tuple[float, float, str]]) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for words in pages:
        c.setFont("Helvetica", 9)
        for x, y, s in words:
            c.drawString(x, H - y, s)
        c.showPage()
    c.save()
    return buf.getvalue()


# e4a351 p6-p11: the benefit summary, plan-level columns, labels at x=57
SUMMARY = [
    (160, 75, "Basic"),
    (360, 75, "Premium Plan"),
    (57, 99, "Gizmo Repairs"),
    (162, 99, "$400 Maximum Limit"),
    (57, 120, "Kite Sports"),
    (162, 120, "$900 Maximum Limit"),
]


def _list_page(lead: str = OPENING) -> list[tuple[float, float, str]]:
    words = lead.split()
    third = len(words) // 3 + 1  # the lead-in on three lines, all in the left column
    lines = [" ".join(words[i : i + third]) for i in range(0, len(words), third)]
    return [
        (50, 80, "Widget Plan Exclusions"),
        *((50, 110 + 11 * k, line) for k, line in enumerate(lines)),
        (50, 150, "1. Gizmo repairs at home"),
        (50, 170, "2. Toy storage fees"),
        (50, 190, "3. Any injury while skiing"),
        (50, 210, "4. Lamp polish, unless ordered by a Fixer"),
        (301, 740, "14"),
    ]


def _excluded(pdf: bytes) -> dict[str, Any]:
    from tests.test_wp6_plan_levels import _extract  # noqa: PLC0415

    return {f.benefit_label: f for f in _extract(pdf, _lines()).facts}


def test_the_opening_is_a_condition_unless_the_summary_may_cover_the_item() -> None:
    facts = _excluded(_pages(SUMMARY, _list_page()))
    toy = facts["2. Toy storage fees"]
    assert toy.state == "not_covered"
    assert "Except as expressly provided for in the BENEFIT SUMMARY" in toy.semantics.conditions
    assert len(toy.evidence) == 2  # the item, then the lead-in
    # the summary names the same benefit: couldn't confirm
    assert facts["1. Gizmo repairs at home"].state == "couldnt_confirm"
    assert facts["3. Any injury while skiing"].state == "couldnt_confirm"  # sports family
    # the item's own condition still holds it (D-046)
    assert facts["4. Lamp polish, unless ordered by a Fixer"].state == "couldnt_confirm"


def test_without_a_summary_to_check_every_item_is_unconfirmed() -> None:
    facts = _excluded(_pages(_list_page()))
    assert facts["2. Toy storage fees"].state == "couldnt_confirm"


def test_any_other_opening_condition_still_holds_every_item() -> None:
    lead = OPENING.replace("expressly provided for in the BENEFIT SUMMARY", "stated in a rider")
    facts = _excluded(_pages(SUMMARY, _list_page(lead)))
    assert facts["2. Toy storage fees"].state == "couldnt_confirm"


def test_summary_labels_and_shared_benefit_words() -> None:
    (summary_page, _) = read_layouts(_pages(SUMMARY, _list_page()))
    labels = benefit_summary_labels([summary_page])
    assert labels == ["Gizmo Repairs", "Kite Sports"]
    assert benefit_summary_labels(read_layouts(_pages(_list_page()))) is None
    assert summary_covers("1. Gizmo repairs at home", labels) == ["gizmo", "repairs"]
    assert summary_covers("2. Toy storage fees", labels) == []
    assert summary_covers("3. Any injury while skiing", labels) == ["family:sport"]
    assert summary_covers("2. Toy storage fees", None) == ["summary_unlocated"]
    items = exclusion_list(read_layouts(_pages(SUMMARY, _list_page())))
    toy = next(i for i in items if i.number == "2")
    assert item_check(toy, [], labels).passed
    assert not item_check(toy, [], None).passed
