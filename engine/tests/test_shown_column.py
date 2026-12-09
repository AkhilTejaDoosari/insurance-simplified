"""SBC push: a value under a column that names no network is judged as shown - under
that printed column, no network claimed."""

import json

from app.recovery.semantic import JudgeItem, interpret, judge_request

IHCP = "Indian Health Care Provider (IHCP) (You will pay the least)"


def reading(header: str, value: str = "No charge") -> dict[str, object]:
    code = interpret(value, label="Specialist visit", header=header)
    item = JudgeItem("Specialist visit", header, value, (), tuple(code.interpretations))
    out: dict[str, object] = json.loads(judge_request([item]))["facts"][0]["readings"][0]
    return out


def test_a_column_that_names_no_network_is_stated_as_shown() -> None:
    assert reading(IHCP)["network_tier"] == (
        f'no network tier claimed; shown under the printed column "{IHCP}"')  # fmt: skip


def test_a_network_tier_the_code_reads_is_unchanged() -> None:
    assert reading("Out-of-Network Provider")["network_tier"] == "out_of_network"
    assert reading("In-Network Provider")["network_tier"] == "in_network"


def test_no_column_or_the_answers_column_stays_unspecified() -> None:
    assert reading("")["network_tier"] == "unspecified"
    assert reading("Answers", "$500")["network_tier"] == "unspecified"
