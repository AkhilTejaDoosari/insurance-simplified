"""D-093 (owner charter 2026-12-09): a shown plain line is the D-062 template, kept only
when a judge confirms it keeps the printed words' meaning; anything else is never shown."""

import json
from pathlib import Path
from typing import Any

import pytest

from app.recovery.plain import (
    PLAIN_CHECK_DIFFERS,
    PLAIN_CHECK_SYSTEM,
    PlainCheckItem,
    explain_line,
    parse_plain_check,
    plain_check_request,
    template_line,
)
from app.schemas.facts import FactValue

CASES = json.loads((Path(__file__).parent / "fixtures" / "plain_lines.json").read_text())["cases"]


@pytest.mark.parametrize("case", CASES, ids=[c["line"] or "covered" for c in CASES])
def test_the_engine_builds_the_web_s_line(case: dict[str, Any]) -> None:
    value = FactValue.model_validate(case["value"])
    assert template_line(case["label"], case["columns"], value, case["quote"]) == case["line"]


def test_no_value_no_line() -> None:
    assert template_line("Deductible", [], None, "$250") == ""


ITEMS = [PlainCheckItem("A", ("", "", ""), "$1", "For A, the document states $1.")] * 2


def _check(i: int, faithful: bool = True, differs: str = "none") -> dict[str, Any]:
    return {"id": i, "faithful": faithful, "differs": differs}


def test_only_a_clear_yes_keeps_a_line() -> None:
    assert parse_plain_check({"checks": [_check(0), _check(1)]}, ITEMS) == [True, True]
    assert parse_plain_check({"checks": [_check(0), _check(1, False, "condition")]}, ITEMS) == [
        True,
        False,
    ]
    # faithful but naming a difference: a doubt, not shown
    assert parse_plain_check({"checks": [_check(0, True, "basis")]}, ITEMS) == [False, False]


@pytest.mark.parametrize(
    "data",
    [
        None,
        {"checks": "x"},
        {"checks": [], "extra": 1},
        {"checks": [_check(0), _check(0)]},  # answered twice
        {"checks": [{"id": 0, "faithful": "yes", "differs": "none"}]},
        {"checks": [{"id": 0, "faithful": True, "differs": "spelling"}]},
        {"checks": [{"id": 0, "faithful": True}]},
    ],
)
def test_any_doubt_fails_the_check(data: Any) -> None:
    assert parse_plain_check(data, ITEMS)[0] is False


def test_the_judge_sees_the_printed_words_columns_and_line_only() -> None:
    item = PlainCheckItem("Ded", ("In-Network", "", "Child"), "$250 per year", "For Ded ...")
    sent = json.loads(plain_check_request([item]))
    assert sent == {
        "items": [
            {
                "id": 0,
                "label": "Ded",
                "columns": ["In-Network", "Child"],
                "printed": "$250 per year",
                "line": "For Ded ...",
            }
        ]
    }
    assert "none" in PLAIN_CHECK_DIFFERS


# ---------------------------------------------------------------- D-095: lines explain


EXPLAIN = json.loads((Path(__file__).parent / "fixtures" / "explain_lines.json").read_text())[
    "cases"
]


@pytest.mark.parametrize("case", EXPLAIN, ids=[c["line"] or c["quote"] for c in EXPLAIN])
def test_the_engine_explains_as_the_web_rebuilds(case: dict[str, Any]) -> None:
    value = FactValue.model_validate(case["value"])
    line = explain_line(case["category"], case["columns"], value, case["quote"], case["conditions"])
    assert line == case["line"]


def test_the_check_names_who_pays_and_allows_general_definitions() -> None:
    assert "payer" in PLAIN_CHECK_DIFFERS
    assert "who pays" in PLAIN_CHECK_SYSTEM and "in general" in PLAIN_CHECK_SYSTEM
