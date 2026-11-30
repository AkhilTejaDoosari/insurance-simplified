"""Owner rules of 2026-11-29 (b), after the P3 brochure scorer found 5 false verified:
fail closed, whatever a judge says. Pages use made-up words in the documents' geometry;
each test fails with its rule turned off (checked one rule at a time).

1. A deductible or out-of-pocket amount under a heading that prints a person level
   ("(Per Person, Yearly)", 4f437c p2 / 9f0351 p2 geometry) takes its person from its row
   when the row proves one: a proven person column (D-049), or the row's own printed
   words. Otherwise the heading's person level applies (owner 2026-11-29, PROGRESS §4 #35,
   replacing "never borrowed"; the fail-closed cases: test_owner_rules_2026_11_29_d).
2. Two bases: a limit named after a period ("Coverage Period Maximum") next to another
   printed basis ("per Accident") gives the amount two bases - unclear (D-046 rule 2; the
   period-limit name was never counted, so the rule missed it; e4a351 p9 geometry). Since
   §4 #34 "per Accident" alone is unclear too.
3. A row label that prints an amount of its own holds another printed value (a label
   that joins a neighbouring value line, e4a351 p6 geometry): couldn't confirm.
4. SBC term rule: the form's "other deductibles for specific services" question prints no
   period, so it never takes the per-year term rule (owner's SBC key answer 1).
"""

from typing import Any

from app.reconcile.layout import read_layouts
from app.recovery.page_context import headings_above, prints_person_level
from app.recovery.pipeline import Engines, RecoveryPipeline
from app.recovery.semantic import interpret
from app.schemas.facts import Basis
from tests.test_owner_rules_2026_11_28 import _page as _ruled
from tests.test_owner_rules_2026_11_29 import _free, _lines, _page, _states
from tests.test_reconcile import _doc
from tests.test_recovery import OPEN, FakeReader, _auth

__all__ = ["_free"]  # the autouse fixture: no priced model in these tests


# ------------------------------------------- 1. person level printed in a heading


def _plan_page(heading: str, label: str, value: str) -> bytes:
    # 4f437c / 9f0351 p2: a title, the label column's two heading lines around the
    # column row, then the rows; values well right of the headings
    return _page(
        [
            (104, 48, "Widget Union Plan"),
            (106, 111, "Plan Outline"),
            (280, 118, "Amount"),
            (79, 125, heading),
            (88, 147, label),
            (298, 147, value),
            (105, 177, "Clinic Fee"),
            (303, 177, "$15 copay per visit"),
        ]
    )


def _deductible(heading: str, label: str = "Yearly Deductible", value: str = "$100") -> Any:
    lines = _lines((label, value, value), ("Clinic Fee", "$15", "$15 copay per visit"))
    return _states(_plan_page(heading, label, value), lines)


def test_a_deductible_under_a_person_level_heading_takes_its_person() -> None:
    # owner 2026-11-29 (PROGRESS §4 #35) replaces "never borrowed": the heading's person
    # level applies to a deductible or out-of-pocket row under it, like its period word
    # (this test asserted couldn't confirm before that rule)
    (layout,) = read_layouts(_plan_page("(Per Person, Yearly)", "Yearly Deductible", "$100"))
    assert "(Per Person, Yearly)" in headings_above(layout, (298, 140, 320, 150))
    by_label = _deductible("(Per Person, Yearly)")
    deductible = by_label["Yearly Deductible"]
    assert deductible.state == "verified"
    assert deductible.qualifiers.person_level == "individual"
    # a copay under the same heading is not counted per person: unchanged
    assert by_label["Clinic Fee"].state == "verified"
    assert by_label["Clinic Fee"].qualifiers.person_level == "unspecified"


def test_a_deductible_under_a_heading_without_a_person_level_verifies() -> None:
    # control: the same rows under a heading that names no person level
    fact = _deductible("(Plan Terms, Yearly)")["Yearly Deductible"]
    assert fact.state == "verified" and fact.value is not None
    assert fact.value.basis == Basis.PER_YEAR


def test_the_rows_own_words_prove_the_person() -> None:
    # the amount's own words print its person level
    own = _deductible("(Per Person, Yearly)", value="$100 per person")["Yearly Deductible"]
    assert own.state == "verified"
    assert own.qualifiers.person_level == "individual"
    # the row's own label prints it
    label = _deductible("(Per Person, Yearly)", label="Individual Yearly Deductible")
    assert label["Individual Yearly Deductible"].state == "verified"


def test_person_level_words() -> None:
    for t in ("(Per Person, Yearly)", "Per Insured Member", "Individual", "Family"):
        assert prints_person_level(t), t
    for t in ("Plan Outline", "(Plan Terms, Yearly)", "Personal Items"):
        assert not prints_person_level(t), t


# ------------------------------------------- 2. a period-named limit next to a basis


def _ride_page(value: str) -> bytes:
    # e4a351 p9: label column at x=57, the value cell at x=162
    return _page([(57, 100, "Widget Ride"), (162, 100, value)])


def test_a_period_named_limit_with_another_basis_is_two_bases() -> None:
    value = "$60 Coverage Period Maximum per Accident"
    x = interpret(value, label="Widget Ride")
    assert not x.passed and x.interpretations[0].basis is Basis.UNCLEAR
    fact = _states(_ride_page(value), _lines(("Widget Ride", "$60", value)))["Widget Ride"]
    assert fact.state == "couldnt_confirm"
    # the same cell without the period-named limit: "per Accident" means injury only, a
    # basis the contract cannot hold (owner 2026-11-29, PROGRESS §4 #34; this control
    # asserted verified per incident before that rule)
    plain = "$60 per Accident"
    control = _states(_ride_page(plain), _lines(("Widget Ride", "$60", plain)))["Widget Ride"]
    assert control.state == "couldnt_confirm"


def test_two_amounts_each_with_two_bases_are_both_unclear() -> None:
    x = interpret(
        "$60 Coverage Period Maximum per Accident $60 Coverage Period Maximum per Illness",
        label="Widget Ride",
    )
    assert not x.passed
    assert [r.basis for r in x.interpretations] == [Basis.UNCLEAR, Basis.UNCLEAR]


def test_a_period_named_limit_alone_is_still_not_a_basis() -> None:
    # D-046: the limit's name is not the amount's basis
    for value in ("$60 Coverage Period Maximum", "$60 Policy Year Limit"):
        x = interpret(value, label="Widget Ride")
        assert x.passed and x.interpretations[0].basis is Basis.NOT_STATED, value
    # the same period printed twice is one basis
    same = interpret("$60 Policy Year Limit per year", label="Widget Ride")
    assert same.passed and same.interpretations[0].basis is Basis.PER_YEAR


# ------------------------------------------- 3. a label that prints an amount


def _clinic_reasons(label_lines: list[str]) -> list[tuple[str, list[str]]]:
    """e4a351 p6: a ruled table whose row-label cell prints several lines (the last one a
    value line of its own); the table reader joins them into the row label."""
    words = [(280, 126, "In-Network"), (298, 155, "$5 per visit")]
    words += [(88, 155 + 11 * i, t) for i, t in enumerate(label_lines)]
    pdf = _ruled(
        [(108, 54, 558), (137, 54, 558), (200, 54, 558)],
        [(54, 108, 200), (221, 108, 200), (401, 108, 200), (558, 108, 200)],
        words,
    )
    rows = [(" ".join(label_lines), "In-Network", "$5 per visit")]
    reader = FakeReader(_doc("opendataloader", rows))
    result = RecoveryPipeline(Engines(reader), policy=OPEN).run(pdf, _auth(pdf))
    return [(f.fact.label, list(f.semantic_reasons)) for f in result.facts]


def test_a_label_that_prints_an_amount_fails_the_code_reading() -> None:
    assert _clinic_reasons(["Gadget Clinic", "Fee", "Share 100%"]) == [
        ("Gadget Clinic Fee Share 100%", ["label_prints_amount"])
    ]
    # control: the same row without the amount line passes the code reading (no judge
    # in this test, so it waits for one)
    assert _clinic_reasons(["Gadget Clinic", "Fee"]) == [("Gadget Clinic Fee", ["judge_not_run"])]


# ------------------------------------------- 4. SBC: deductibles for specific services


def test_other_deductibles_for_specific_services_take_no_term_rule() -> None:
    other = interpret(
        "Yes. $70 for widget services.",
        label="Are there other deductibles for specific services?",
        term_rules=True,
    )
    assert other.passed and other.interpretations[0].basis is Basis.NOT_STATED
    # control: the form's overall deductible question is per year (D-047)
    overall = interpret("$70", label="What is the overall deductible?", term_rules=True)
    assert overall.passed and overall.interpretations[0].basis is Basis.PER_YEAR
