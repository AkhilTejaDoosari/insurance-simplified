"""The SBC basis scorer's rule per amount (owner rule 2026-11-29). No document text."""

import pytest

from evaluation.score_basis import basis_outcome

NO_CONTRACT = ("per_service", "per_occurrence", "per_night", "per_month", "per_condition")


@pytest.mark.parametrize("want", [*NO_CONTRACT, "per_item"])
def test_a_basis_the_contract_cannot_hold_is_right_only_as_not_stated(want: str) -> None:
    assert basis_outcome(want, "not_stated") == "not_stated"
    for got in ("per_incident", "per_visit", "per_year", "per_day"):
        assert basis_outcome(want, got) == "wrong_basis", (want, got)


def test_a_mapped_basis_is_correct_or_not_stated_else_wrong() -> None:
    assert basis_outcome("per_visit", "per_visit") == "correct"
    assert basis_outcome("per_visit", "not_stated") == "not_stated"
    assert basis_outcome("per_visit", "per_year") == "wrong_basis"
    # the keys README table: per_period and per_lifetime name contract values
    assert basis_outcome("per_period", "per_period_of_coverage") == "correct"
    assert basis_outcome("per_lifetime", "lifetime") == "correct"
    assert basis_outcome("not_stated", "not_stated") == "correct"
    assert basis_outcome("not_stated", "per_visit") == "wrong_basis"


def test_unclear_or_conflicting_key_is_wrong_for_any_shown_basis() -> None:
    for want in ("unclear", "conflicting"):
        for got in ("not_stated", "per_incident", "per_visit"):
            assert basis_outcome(want, got) == "wrong_basis", (want, got)


def test_a_question_mark_is_unscored() -> None:
    assert basis_outcome("?", "per_visit") == "unscored"
