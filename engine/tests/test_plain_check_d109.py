"""D-109 (owner 2026-12-12): the in-app check fails a line that leaves out a printed price
or its network / plan column (code, before the judge) and is told the stricter rules; the
evaluation's GPT judge keeps the plain-check-3 text plus only two clarifications."""

import hashlib
import json
from typing import Any

import pytest

from app.api import extract
from app.recovery.plain import (
    FAITHFUL_CHECK_PROMPT_VERSION,
    FAITHFUL_CHECK_SYSTEM,
    PLAIN_CHECK_BASE,
    PLAIN_CHECK_CLARIFIED,
    PLAIN_CHECK_PROMPT_VERSION,
    PLAIN_CHECK_STRICT,
    PLAIN_CHECK_SYSTEM,
    PlainCheckItem,
    check_shown,
    plain_check_request,
)
from evaluation import faithful_rewrites
from tests.test_key2_extract import ALLOW, BOTH, PDF, FakeClaude, FakeGPT, prices

__all__ = ["prices"]  # the prices fixture (autouse): without prices nothing is called

TIER1 = "Tier 1 Preferred Network Provider (You will pay the least)"
IHCP = "Indian Heal th Care Provider (IHC P) (You will pay the least)"


def _item(
    line: str, quote: str = "$10 copay", heading: str = "", level: str = ""
) -> PlainCheckItem:
    return PlainCheckItem("Label", (heading, level, ""), quote, line)


@pytest.mark.parametrize(
    ("item", "reasons"),
    [
        # the owner's rows of 2026-12-12
        (_item("For outpatient surgery facility fees, you pay $100/visit, then No Charge.",
               "$100/visit then No Charge", TIER1), ("column_left_out",)),
        (_item("Tier 1 Preferred Network Provider: you pay $100/visit, then No Charge.",
               "$100/visit then No Charge", TIER1), ()),
        (_item("For a diagnostic test such as an x-ray or blood work, you pay nothing.",
               "No charge", IHCP), ("column_left_out",)),
        (_item("At an IHCP, you pay nothing for a diagnostic test.", "No charge", IHCP), ()),
        (_item("At an Indian Health Care Provider you pay nothing.", "No charge", IHCP), ()),
        (_item("You are covered up to the Period of Coverage Limit.",
               "Up to the Period of Coverage Limit", "", "Platinum Plan"),
         ("plan_level_left_out",)),
        (_item("In-Network: you pay $10 for prescriptions, Tier 1, 30 Day Supply.",
               "Tier 1: $10 Copayment Tier 2: $20 Copayment Tier 3: $20 Copayment",
               "In-Network"), ("price_left_out",)),
        (_item("Network Provider: you pay $10 for a specialist visit.", "$10 copay",
               "Network Provider (You will pay the least)"), ()),
        # every price in the cell; a printed $0 may be said as "nothing"
        (_item("You pay $4,000 per individual or $8,000 per family.",
               "$4,000 individual $8,000 family", "Answers"), ()),
        (_item("You pay the first $4,000 of covered care each year.",
               "$4,000 individual $8,000 family", "Answers"), ("price_left_out",)),
        (_item("Network Provider: you pay nothing for a primary care visit.", "$0 copay",
               "Network Provider (You will pay the least)"), ()),
        (_item("Network Provider: you pay 20% of the cost.", "20% coinsurance",
               "Network Provider (You will pay the least)"), ()),
        # a heading that names no network, tier or plan is not required
        (_item("You pay $10.", "$10 copay", "Answers"), ()),
        (_item("You pay $10.", "$10 copay", "Coinsurance"), ()),
        # "Network Provider" is not named by "Out-of-Network Provider" or "Non-Network"
        (_item("Out-of-Network Provider: you pay $10.", "$10 copay",
               "Network Provider (You will pay the least)"), ("column_left_out",)),
        (_item("Out-of-Network Provider: you pay $10.", "$10 copay",
               "Out-of-Network Provider (You will pay the most)"), ()),
    ],
)  # fmt: skip
def test_code_fails_a_left_out_price_or_column(
    item: PlainCheckItem, reasons: tuple[str, ...]
) -> None:
    assert check_shown(item) == reasons


def test_the_faithful_judge_keeps_plain_check_3_and_only_the_two_clarifications() -> None:
    # plain-check-3 word for word (sha256 of the text at 9784b1c)
    assert hashlib.sha256(PLAIN_CHECK_BASE.encode()).hexdigest() == (
        "ade8b877990ce5db394d7477862240e664d05f0d9e13b5216a8702c0fea2da9a"
    )
    assert FAITHFUL_CHECK_SYSTEM == PLAIN_CHECK_BASE + PLAIN_CHECK_CLARIFIED
    assert "'$10 copay'" in PLAIN_CHECK_CLARIFIED and "'for you'" in PLAIN_CHECK_CLARIFIED
    assert "stricter" not in FAITHFUL_CHECK_SYSTEM
    assert FAITHFUL_CHECK_PROMPT_VERSION == "faithful-check-1"


def test_the_in_app_check_is_stricter() -> None:
    assert PLAIN_CHECK_SYSTEM == PLAIN_CHECK_BASE + PLAIN_CHECK_CLARIFIED + PLAIN_CHECK_STRICT
    assert PLAIN_CHECK_PROMPT_VERSION == "plain-check-4"
    for words in ("Platinum Plan", "IHCP", "every one", "aren't preventive", "family"):
        assert words in PLAIN_CHECK_STRICT


def test_the_evaluation_judges_with_its_own_prompt_and_key() -> None:
    row = {"label": "A", "columns": [], "printed": "$1", "line": "You pay $1.", "conditions": []}
    assert faithful_rewrites.score([row], 0, {}, {}, "gpt-x")["prompt"] == "faithful-check-1"
    # the key names the faithful judge's version, so a plain-check-3 verdict is not reused
    request = plain_check_request([faithful_rewrites.check_item(row)])

    def key(version: str) -> str:
        blob = json.dumps([request, "gpt-x", version], ensure_ascii=False)
        return hashlib.sha256(blob.encode()).hexdigest()

    assert faithful_rewrites._key(row, "gpt-x") == key("faithful-check-1")
    assert faithful_rewrites._key(row, "gpt-x") != key("plain-check-3")


def test_a_line_failing_in_code_is_never_judged_nor_shown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    shown = extract.extract_pdf(
        PDF, "plan-a", BOTH, text_model=FakeClaude(), gpt_model=FakeGPT(), policy=ALLOW
    )
    assert shown.plain  # the fake judge keeps lines when code passes them
    monkeypatch.setattr(extract, "check_shown", lambda _item: ("column_left_out",))
    claude = FakeClaude()
    x = extract.extract_pdf(
        PDF, "plan-a", BOTH, text_model=claude, gpt_model=FakeGPT(), policy=ALLOW
    )
    assert not x.plain
    assert "plain_check" not in claude.by_stage


# ---------------------------------------------------------------- D-111: GPT votes


def _vote_row(line: str) -> dict[str, Any]:
    return {"doc": "aa11", "label": "A", "columns": [], "printed": "$1", "line": line,
            "conditions": []}  # fmt: skip


def test_each_line_is_judged_three_times_and_the_majority_wins() -> None:
    answers = iter([(True, "none"), (False, "condition"), (True, "none")])
    calls: list[int] = []

    def judge(rows: list[dict[str, Any]]) -> list[tuple[bool, str] | None]:
        calls.append(len(rows))
        return [next(answers)] * len(rows)

    row = _vote_row("You pay $1.")
    cache: dict[str, Any] = {}
    faithful_rewrites.judge_all([row], judge, cache, "gpt-x", votes=3)
    assert calls == [1, 1, 1]
    assert faithful_rewrites.verdict(row, cache, "gpt-x", 3) == {
        "faithful": True, "differs": "none", "votes": "2/3 faithful"}  # fmt: skip
    # all votes cached: nothing asked again
    faithful_rewrites.judge_all([row], judge, cache, "gpt-x", votes=3)
    assert calls == [1, 1, 1]


def test_a_majority_of_unfaithful_votes_fails_the_line_with_the_most_named_difference() -> None:
    answers = iter([(False, "network"), (True, "none"), (False, "network")])
    row = _vote_row("You pay $1.")
    cache: dict[str, Any] = {}
    faithful_rewrites.judge_all([row], lambda rows: [next(answers)] * len(rows), cache, "gpt-x", 3)
    got = faithful_rewrites.verdict(row, cache, "gpt-x", 3)
    assert got == {"faithful": False, "differs": "network", "votes": "1/3 faithful"}
    result = faithful_rewrites.score([row], 0, {}, cache, "gpt-x", votes=3)
    assert (result["unfaithful"], result["votes"]) == (1, 3)


def test_a_single_cached_verdict_counts_as_the_first_vote_and_a_missing_vote_is_unjudged() -> None:
    row = _vote_row("You pay $1.")
    cache: dict[str, Any] = {
        faithful_rewrites._key(row, "gpt-x"): {"faithful": True, "differs": "none"}
    }
    asked: list[int] = []

    def silent(rows: list[dict[str, Any]]) -> list[tuple[bool, str] | None]:
        asked.append(1)
        return [None] * len(rows)

    faithful_rewrites.judge_all([row], silent, cache, "gpt-x", 3)
    assert asked == [1, 1, 1, 1]  # votes 2 and 3, each tried twice; vote 1 was cached
    assert faithful_rewrites.verdict(row, cache, "gpt-x", 3) is None
    assert faithful_rewrites.score([row], 0, {}, cache, "gpt-x", votes=3)["unjudged"] == 1
