"""D-164 (owner, 2026-12-29): on an SBC, a limit on how many visits or days are covered is shown
beside the price and does not hold it. Any clause that also speaks of money still holds it."""

import time

import pytest

from app.recovery.semantic import _without_count_limits, interpret
from app.schemas.facts import Basis


def _read(note: str, *, term_rules: bool = True) -> tuple[Basis, bool]:
    check = interpret("$45 copay", governing=[note], term_rules=term_rules)
    return check.interpretations[0].basis, "basis_unclear" in check.problems


@pytest.mark.parametrize(
    "note",
    [
        "Limited to 20 visits per year.",
        "60 days/year for Inpatient physical medicine and rehabilitation.",
        "30 days/admission for skilled nursing services.",
        "Coverage is limited to 60 visits per member per plan year.",
        "Not subject to 15-visit per person annual limit in-network.",
        "45 visit maximum per plan year combined with physical and speech therapy.",
        "Coverage is limited to 100 visits annual max. Cost sharing waived with a referral.",
        "Coverage limited to one pair of glasses/year.",
        "1 exam per calendar year and 1 comprehensive eye exam per calendar year.",
        "Deductible applies first; limited to 100 days per calendar year",
        "60 visits per benefit period, aggregate with visiting nurse.",
    ],
)
def test_a_count_of_a_service_does_not_hold_the_price(note: str) -> None:
    assert _read(note) == (Basis.NOT_STATED, False)


@pytest.mark.parametrize(
    "note",
    [
        "Copay applies per visit.",
        "Copay applies per day for the first 5 days per admission.",
        "Limit of 5 copayments per stay.",
        "First 3 visits per year at no charge.",
        "$250 maximum per visit. Limited to 20 visits per year.",
        "Limited to $500 per year.",
        "You pay this for each visit, up to 20 visits per year.",
        "Per day, limited to 20 visits per year.",
        "Benefits are per year.",
        "Covers up to a 30-day supply per prescription.",
    ],
)
def test_words_that_may_say_what_is_paid_still_hold_the_price(note: str) -> None:
    assert _read(note) == (Basis.UNCLEAR, True)


def test_the_limit_is_kept_as_a_condition_for_the_reader() -> None:
    check = interpret(
        "$45 copay/visit", governing=["Limited to 20 visits per year."], term_rules=True
    )
    assert check.interpretations[0].basis is Basis.PER_VISIT
    assert not check.problems


def test_other_documents_are_read_as_before() -> None:
    assert _read("Limited to 20 visits per year.", term_rules=False) == (Basis.UNCLEAR, True)


def test_a_long_crafted_word_takes_no_time() -> None:
    """A PDF is untrusted: a word that never reaches a period must not hang the engine."""
    for text in ("a" * 5000, "a-" * 2500, "a, " * 1600, " " * 5000, "/a" * 2500, "1 visit " * 600):
        start = time.monotonic()
        _without_count_limits("1 visit " + text)
        assert time.monotonic() - start < 1.0
