"""Metric 3 (D-094): which plain lines count as shown, the independent judge's strict
parse, the verdict cache, and the score (fakes, no model calls)."""

from typing import Any

from app.api.extract import extract_pdf
from app.schemas.facts import Basis, FactValue, ValueKind
from evaluation.faithful_rewrites import (
    judge_all,
    lines_of,
    parse_verdicts,
    score,
    web_keeps_verified,
)
from tests.test_key2_extract import ALLOW, BOTH, PDF, FakeClaude, FakeGPT, prices

__all__ = ["prices"]  # the prices fixture (autouse): without prices nothing is called


def _amount(n: str, basis: Basis) -> FactValue:
    return FactValue(kind=ValueKind.AMOUNT, number=n, currency="USD", basis=basis)


def test_shown_lines_are_the_engine_checked_lines() -> None:
    x = extract_pdf(PDF, "plan-a", BOTH, text_model=FakeClaude(), gpt_model=FakeGPT(), policy=ALLOW)
    shown, hidden = lines_of(x)
    ded = next(r for r in shown if r["label"] == "Deductible")
    assert ded["line"] == (
        "You pay the first $250 of covered care each year before the plan starts paying."
    )
    assert ded["printed"] == "$250 per Policy Year" and ded["page"] >= 1
    # every engine-checked line is shown, except where the web shows the fact as couldn't
    # confirm (several amounts, D-083): "$250 per visit" from "$250 copay per visit, then 100%"
    er = {
        fid
        for fid in x.plain
        if x.printed[fid].text.startswith("$250 copay per visit, then 100%")
        and next(f for f in x.facts if f.id == fid).value.kind == "amount"  # type: ignore[union-attr]
    }
    assert hidden == 0 and len(er) == 1
    assert {r["fact"] for r in shown} == set(x.plain) - er


def test_a_line_the_engine_rejected_is_counted_as_not_shown() -> None:
    claude = FakeClaude(faithful=False)
    x = extract_pdf(PDF, "plan-a", BOTH, text_model=claude, gpt_model=FakeGPT(), policy=ALLOW)
    shown, hidden = lines_of(x)
    assert shown == [] and hidden >= 1


def test_several_amounts_follow_the_web_rule() -> None:
    printed = "$25 Inside the USA $50 Outside the USA"
    assert not web_keeps_verified(printed, _amount("50", Basis.PER_INCIDENT))
    assert web_keeps_verified(printed, _amount("50", Basis.NOT_STATED))  # printed words shown
    assert web_keeps_verified("$25 per visit", _amount("25", Basis.PER_VISIT))
    assert not web_keeps_verified("$250", None)


def test_verdicts_are_strict() -> None:
    data = {
        "checks": [
            {"id": 0, "faithful": True, "differs": "none"},
            {"id": 1, "faithful": True, "differs": "amount"},  # contradiction: not faithful
            {"id": 2, "faithful": True, "differs": "none"},
            {"id": 2, "faithful": True, "differs": "none"},  # twice: unjudged
            {"id": 3, "faithful": "yes", "differs": "none"},  # malformed
            {"id": 9, "faithful": True, "differs": "none"},  # out of range
        ]
    }
    assert parse_verdicts(data, 5) == [(True, "none"), (False, "amount"), None, None, None]
    assert parse_verdicts("nope", 2) == [None, None]


def _row(doc: str, line: str) -> dict[str, Any]:
    return {"doc": doc, "label": "Deductible", "columns": [], "printed": "$250", "line": line}


def test_each_distinct_line_is_judged_once_and_cached() -> None:
    asked: list[int] = []

    def judge(rows: list[dict[str, Any]]) -> list[tuple[bool, str] | None]:
        asked.append(len(rows))
        return [(r["line"] == "good", "none" if r["line"] == "good" else "basis") for r in rows]

    rows = [_row("aa11", "good"), _row("aa11", "good"), _row("bb22", "bad")]
    cache: dict[str, Any] = {}
    judge_all(rows, judge, cache, "gpt-x")
    assert asked == [2] and len(cache) == 2
    judge_all(rows, judge, cache, "gpt-x")
    assert asked == [2]  # nothing asked twice
    result = score(rows, 1, {"aa": "sbc", "bb": "travel"}, cache, "gpt-x")
    assert (result["shown"], result["faithful"], result["unfaithful"]) == (3, 2, 1)
    assert result["verified_lines_not_shown"] == 1 and result["differs"] == {"basis": 1}
    assert result["by_type"] == {
        "sbc": {"shown": 2, "faithful": 2},
        "travel": {"shown": 1, "unfaithful": 1},
    }


def test_an_unanswered_line_stays_unjudged_never_faithful() -> None:
    cache: dict[str, Any] = {}
    judge_all([_row("aa11", "x")], lambda rows: [None] * len(rows), cache, "gpt-x")
    result = score([_row("aa11", "x")], 0, {}, cache, "gpt-x")
    assert result["unjudged"] == 1 and result["faithful"] == 0
