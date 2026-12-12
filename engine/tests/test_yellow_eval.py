"""evaluation.yellow: the yellow scorecard's statistics (owner 2026-12-12, beta.1 L1)."""

import pytest

from evaluation.yellow import clopper_pearson_lower, distinct


def test_clopper_pearson_lower_bound_known_values() -> None:
    assert clopper_pearson_lower(38, 38) == pytest.approx(0.9075, abs=1e-4)  # D-103's 38/38
    assert clopper_pearson_lower(9, 10) == pytest.approx(0.5550, abs=1e-4)
    assert clopper_pearson_lower(95, 100) == pytest.approx(0.8872, abs=1e-4)
    assert clopper_pearson_lower(0, 5) == 0.0 and clopper_pearson_lower(0, 0) == 0.0


def test_distinct_counts_a_value_once_and_a_wrong_sighting_as_wrong() -> None:
    row = {"type": "sbc", "doc": "d", "page": 1, "label": "L", "value": "$5"}
    rows = [
        {**row, "outcome": "correct"},
        {**row, "outcome": "correct"},  # the same value in another run
        {**row, "value": "$6", "outcome": "correct"},
        {**row, "value": "$6", "outcome": "wrong_value"},
        {**row, "value": "$7", "outcome": "unkeyed"},
    ]
    got = distinct(rows)["sbc"]
    assert (got["values"], got["correct"], got["wrong"]) == (3, 1, 1)
