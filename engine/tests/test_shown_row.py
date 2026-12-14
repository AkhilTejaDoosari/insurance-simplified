"""beta.1 plan 2, lane J: a deductible or out-of-pocket amount whose printed row names the
person ("What is the overall deductible? Per participant:") is shown under that row with
no person level of its own (the row proves it, pipeline._person_carried). The reading says
so in the printed words, instead of a bare "unspecified" the judge reads as the row's
person being dropped - the same evidence fix as the column (test_shown_column)."""

import json

from app.recovery.semantic import JudgeItem, interpret, judge_request

ROW = "What is the overall deductible? Per participant:"


def reading(label: str, value: str = "$250") -> dict[str, object]:
    code = interpret(value, label=label, header="In-Network Provider", term_rules=True)
    item = JudgeItem(label, "In-Network Provider", value, (), tuple(code.interpretations))
    out: dict[str, object] = json.loads(judge_request([item]))["facts"][0]["readings"][0]
    return out


def test_a_row_that_names_the_person_is_stated_as_shown() -> None:
    assert reading(ROW)["person_level"] == (
        f'no person level claimed; shown under the printed row "{ROW}"')  # fmt: skip
    family = "What is the out-of-pocket limit for this plan? Per family:"
    assert reading(family)["person_level"] == (
        f'no person level claimed; shown under the printed row "{family}"')  # fmt: skip


def test_a_person_level_the_code_reads_is_unchanged() -> None:
    assert reading(ROW, "$250 individual")["person_level"] == "individual"


def test_a_row_naming_no_person_stays_unspecified() -> None:
    assert reading("What is the overall deductible?")["person_level"] == "unspecified"


def test_a_row_that_is_not_a_deductible_or_out_of_pocket_stays_unspecified() -> None:
    # "Family planning" names no person level for a copay (person_scoped rows only)
    assert reading("Family planning services", "$20 copay")["person_level"] == "unspecified"


def test_the_printed_row_and_value_go_to_the_judge_unchanged() -> None:
    code = interpret("$250", label=ROW, header="In-Network Provider", term_rules=True)
    item = JudgeItem(ROW, "In-Network Provider", "$250", (), tuple(code.interpretations))
    printed = json.loads(judge_request([item]))["facts"][0]["printed"]
    assert printed["row_or_question"] == ROW
    assert printed["value"] == "$250"
