"""Owner rules of 2026-11-29 (d), P4 round 4: fail closed, whatever a judge says. Pages use
made-up words in the documents' geometry; each test fails with its rule turned off.

#34. "per Accident" means injury only, which the contract cannot hold: unclear (couldn't
     confirm). "per incident" is the contract's own meaning: it stays per incident, also
     on a line only the text-layer discovery proposed.
#35. A person level printed in a heading above the rows ("(Per Member, Yearly)") is the
     person of a deductible or out-of-pocket amount under it, the same way the heading's
     period word is (D-058 rule 2) - never of a copay, coinsurance or limit. A heading
     that prints both levels, or two headings with different levels, does not say which
     applies: couldn't confirm. The judge sees the heading line it was taken from.
"""

import json
from typing import Any, ClassVar

import pytest

from app.api.extract import extract_pdf
from app.parsing.base import sha256
from app.recovery.page_context import heading_person_level
from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass
from app.recovery.semantic import interpret
from app.schemas.facts import Basis
from tests.test_owner_rules_2026_11_29 import _free, _Gpt, _lines, _page, _Reader, _states

__all__ = ["_free"]  # the autouse fixture: no priced model in these tests

# ------------------------------------------- #34. per accident / per incident


@pytest.mark.parametrize(
    "value",
    ["$60 per Accident", "$60 each accident", "$60/accident", "$60 per new Accident"],
)
def test_per_accident_is_a_basis_the_contract_cannot_hold(value: str) -> None:
    x = interpret(value, label="Widget Ride")
    assert not x.passed and x.interpretations[0].basis is Basis.UNCLEAR


@pytest.mark.parametrize("value", ["$60 per Incident", "$60 each incident", "$60/incident"])
def test_per_incident_stays_per_incident(value: str) -> None:
    x = interpret(value, label="Widget Ride")
    assert x.passed and x.interpretations[0].basis is Basis.PER_INCIDENT


def _ride_page(value: str) -> bytes:
    # e4a351 p9: label column at x=57, the value cell at x=162
    return _page([(57, 100, "Widget Ride"), (162, 100, value)])


def test_a_table_value_per_incident_verifies_and_per_accident_does_not() -> None:
    incident = "$60 per Incident"
    fact = _states(_ride_page(incident), _lines(("Widget Ride", "$60", incident)))["Widget Ride"]
    assert fact.state == "verified" and fact.value is not None
    assert fact.value.basis == Basis.PER_INCIDENT
    accident = "$60 per Accident"
    other = _states(_ride_page(accident), _lines(("Widget Ride", "$60", accident)))
    assert other["Widget Ride"].state == "couldnt_confirm"


# f649df p8 geometry: a benefit name, its indented "Sub-label: amount" lines (text layer)
DISCOVERED = [
    (127, 87, "Benefit"),
    (59, 165, "Hobby Cover"),
    (67, 176, "Excess per incident: $80"),
    (59, 260, "Kite Cover"),
    (67, 271, "Excess per accident: $70"),
]


def test_a_discovered_line_per_incident_is_no_longer_held() -> None:
    from tests.test_wp6_plan_levels import _extract  # noqa: PLC0415

    facts = {f.benefit_label: f for f in _extract(_page(DISCOVERED), _lines()).facts}
    held = facts["Hobby Cover — Excess per incident:"]
    assert held.state == "verified" and held.value is not None
    assert held.value.basis == Basis.PER_INCIDENT
    assert facts["Kite Cover — Excess per accident:"].state == "couldnt_confirm"


# ------------------------------------------- #35. a heading's person level (4f437c p2)


def _plan_page(heading: str, rows: list[tuple[str, str]], second: str = "") -> bytes:
    # 4f437c / 9f0351 p2: a title, the label column's heading line under the column row,
    # then the rows; values well right of the headings. ``second``: another heading line
    # between the first row and the others.
    words: list[tuple[float, float, str]] = [
        (104, 48, "Widget Union Plan"),
        (106, 111, "Plan Outline"),
        (280, 118, "Amount"),
        (79, 125, heading),
    ]
    y = 147.0
    for i, (label, value) in enumerate(rows):
        if i == 1 and second:
            words.append((79, y, second))
            y += 22
        words += [(88, y, label), (298, y, value)]
        y += 30
    return _page(words)


ROWS = [
    ("Yearly Deductible", "$100"),
    ("Out-of-Pocket Maximum", "$900"),
    ("Clinic Fee", "$15 copay per visit"),
    ("Clinic Coinsurance", "20%"),
    ("Gadget Maximum", "$700"),
]


def _rows_lines(rows: list[tuple[str, str]]) -> dict[str, Any]:
    return _lines(*((label, value.split()[0], value) for label, value in rows))


def _facts(heading: str, rows: list[tuple[str, str]] = ROWS, second: str = "") -> Any:
    return _states(_plan_page(heading, rows, second), _rows_lines(rows))


def test_the_heading_person_level_applies_to_deductible_and_out_of_pocket_rows() -> None:
    facts = _facts("(Per Member, Yearly)")
    for label in ("Yearly Deductible", "Out-of-Pocket Maximum"):
        fact = facts[label]
        assert fact.state == "verified" and fact.value is not None, label
        assert fact.qualifiers.person_level == "individual", label
        assert fact.value.basis == Basis.PER_YEAR, label  # the period word, as before
    family = _facts("(Per Family, Yearly)")["Yearly Deductible"]
    assert family.state == "verified" and family.qualifiers.person_level == "family"


def test_the_heading_person_level_never_applies_to_copays_coinsurance_or_limits() -> None:
    facts = _facts("(Per Member, Yearly)")
    for label in ("Clinic Fee", "Clinic Coinsurance", "Gadget Maximum"):
        assert facts[label].qualifiers.person_level == "unspecified", label
    assert facts["Clinic Fee"].state == "verified"
    # a deductible row whose value is a copay is neither: never given the heading's person
    copay = _facts("(Per Member, Yearly)", [("Yearly Deductible", "$20 copay")])
    assert copay["Yearly Deductible"].state == "couldnt_confirm"


def test_a_heading_that_does_not_say_which_person_fails_closed() -> None:
    both = _facts("(Individual / Family, Yearly)")["Yearly Deductible"]
    assert both.state == "couldnt_confirm"
    # a second heading with the other level above the same row
    two = _facts("(Per Member, Yearly)", second="Family")
    assert two["Out-of-Pocket Maximum"].state == "couldnt_confirm"
    for headings in (["(Individual / Family)"], ["Per Member", "Family"], ["Plan Outline"]):
        assert heading_person_level(headings) is None, headings
    assert heading_person_level(["(Per Insured Member, Yearly)"]) == "individual"
    assert heading_person_level(["Families"]) == "family"


def test_the_rows_own_person_level_is_kept() -> None:
    own = _facts("(Per Member, Yearly)", [("Yearly Deductible", "$100 family")])
    fact = own["Yearly Deductible"]
    assert fact.state == "verified" and fact.qualifiers.person_level == "family"


class _Recorder(_Reader):
    seen: ClassVar[list[str]] = []

    def complete_json(self, system: str, user: str, name: str, *rest: Any) -> Any:
        if name == "judge":
            type(self).seen.append(user)
        return super().complete_json(system, user, name, *rest)


class _GptRecorder(_Recorder, _Gpt):
    pass


def test_the_judge_sees_the_heading_line_the_person_level_came_from() -> None:
    _Recorder.seen = []
    rows = [("Yearly Deductible", "$100"), ("Clinic Fee", "$15 copay per visit")]
    pdf = _plan_page("(Per Member, Yearly)", rows)
    both = frozenset({"anthropic", "openai"})
    auth = CloudAuthorization(sha256(pdf), DocumentClass.PUBLIC_CORPUS, both, "t")
    extract_pdf(
        pdf,
        "p",
        auth,
        text_model=_Recorder(_rows_lines(rows)),
        gpt_model=_GptRecorder(_rows_lines(rows)),
        policy=CloudPolicy(enabled_providers=both, retention_reviewed=both),
    )
    judged = [f for user in _Recorder.seen for f in json.loads(user)["facts"]]
    deductible = [f for f in judged if f["printed"]["row_or_question"].endswith("Deductible")]
    assert deductible, "the deductible was judged"
    for f in deductible:
        assert "(Per Member, Yearly)" in f["printed"]["governing_text_same_row_or_footnote"]
        assert {r["person_level"] for r in f["readings"]} == {"individual"}
    copay = [f for f in judged if f["printed"]["row_or_question"].endswith("Clinic Fee")]
    for f in copay:
        assert "(Per Member, Yearly)" not in f["printed"]["governing_text_same_row_or_footnote"]
