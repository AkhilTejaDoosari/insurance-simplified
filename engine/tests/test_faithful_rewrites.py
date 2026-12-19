"""Metric 3 (D-094): which plain lines count as shown, the independent judge's strict
parse, the verdict cache, and the score (fakes, no model calls)."""

import hashlib
import json
from pathlib import Path
from typing import Any

import pytest

from app.api.extract import extract_pdf
from app.reconcile.layout import Box, PageLayout, Word, norm
from app.recovery.cache import Cache
from app.recovery.plain import plain_check_request
from app.schemas.facts import Basis, FactValue, ValueKind
from evaluation.faithful_rewrites import (
    check_item,
    grader_conditions,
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
    # confirm (several amounts, D-083): "$250 per visit" from "$250 copay per visit, then 100%".
    # D-109 (owner 2026-12-12) failed that line in code (it left out the "100%"); since D-110
    # the line is completed with the printed words, so it is stored again and still not shown.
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


# ---------------------------------------------------------------- conditions in the check


class _Capturing(FakeClaude):
    """FakeClaude that keeps what the engine's plain check was sent."""

    def __init__(self) -> None:
        super().__init__()
        self.checked: list[dict[str, Any]] = []

    def complete_json(self, system: str, user: str, name: str, *rest: Any) -> Any:
        if name == "plain_check":
            self.checked += json.loads(user)["items"]
        return super().complete_json(system, user, name, *rest)


def _without_id(item: dict[str, Any]) -> str:
    return json.dumps({k: v for k, v in item.items() if k != "id"}, sort_keys=True)


def test_the_evaluation_judges_the_engine_s_own_check_item() -> None:
    claude = _Capturing()
    x = extract_pdf(PDF, "plan-a", BOTH, text_model=claude, gpt_model=FakeGPT(), policy=ALLOW)
    shown, _ = lines_of(x)
    coins = next(r for r in shown if r["label"] == "Coinsurance")
    assert coins["conditions"] == ["after Deductible"]
    engine = {_without_id(it) for it in claude.checked}
    evaluation = json.loads(plain_check_request([check_item(r) for r in shown]))["items"]
    assert evaluation and {_without_id(it) for it in evaluation} <= engine


def _old_key(row: dict[str, Any], model: str) -> str:
    """faithful_rewrites._key before the conditions (prompt plain-check-2)."""
    item = [row["label"], row["columns"], row["printed"], row["line"], model]
    blob = json.dumps([*item, "plain-check-2"], ensure_ascii=False)
    return hashlib.sha256(blob.encode()).hexdigest()


def test_a_verdict_given_without_the_conditions_is_not_reused() -> None:
    row = {**_row("aa11", "good"), "conditions": ["Limited to 10 visits per year"]}
    cache: dict[str, Any] = {_old_key(row, "gpt-x"): {"faithful": True, "differs": "none"}}
    asked: list[int] = []

    def judge(rows: list[dict[str, Any]]) -> list[tuple[bool, str] | None]:
        asked.append(len(rows))
        return [(False, "condition")] * len(rows)

    judge_all([row], judge, cache, "gpt-x")
    assert asked == [1]
    assert score([row], 0, {}, cache, "gpt-x")["differs"] == {"condition": 1}
    # the same line with other conditions is another item, judged on its own
    other = {**row, "conditions": ["Includes retail clinics."]}
    judge_all([other], judge, cache, "gpt-x")
    assert asked == [1, 1]


def test_the_engine_does_not_reuse_a_plain_check_2_verdict(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.recovery import pipeline  # noqa: PLC0415

    cache = Cache(tmp_path)
    with monkeypatch.context() as m:
        m.setattr(pipeline, "PLAIN_CHECK_PROMPT_VERSION", "plain-check-2")
        old = FakeClaude()
        extract_pdf(PDF, "plan-a", BOTH, text_model=old, gpt_model=FakeGPT(), policy=ALLOW,
                    cache=cache)  # fmt: skip
        assert old.by_stage.get("plain_check") == 1
    again = FakeClaude()
    extract_pdf(PDF, "plan-a", BOTH, text_model=again, gpt_model=FakeGPT(), policy=ALLOW,
                cache=cache)  # fmt: skip
    assert again.by_stage.get("plain_check") == 1  # asked again, not read from the cache
    cached = FakeClaude()
    extract_pdf(PDF, "plan-a", BOTH, text_model=cached, gpt_model=FakeGPT(), policy=ALLOW,
                cache=cache)  # fmt: skip
    assert "plain_check" not in cached.by_stage  # its own verdict is cached


def _page(*cells: tuple[str, float, float]) -> PageLayout:
    """A page from (text, x0, top) cells: one word after another, 5 points per character."""
    words: list[Word] = []
    for text, x0, top in cells:
        x = x0
        for t in text.split():
            words.append(Word(t, norm(t), Box(x, top, x + 5 * len(t), top + 10)))
            x += 5 * len(t) + 4
    return PageLayout(number=1, width=612, height=792, words=words)


# an SBC "Important Questions" table: Answers from x 150, Why This Matters from x 320
SBC_PAGE = _page(
    ("Important Questions", 20, 100),
    ("Answers", 150, 100),
    ("Why This Matters:", 320, 100),
    ("Are there other deductibles?", 20, 130),
    ("Yes. $500 for drugs.", 150, 130),
    ("Applies to brand drugs only.", 150, 142),
    ("You must pay all of the costs", 320, 124),
    ("up to the specific deductible.", 320, 136),
    ("What is the out-of-pocket limit?", 20, 260),
    ("$6,000", 150, 260),
    ("Applies to brand drugs only.", 320, 260),
)
OWN = "Applies to brand drugs only."
WHY = "You must pay all of the costs up to the specific deductible."


def test_an_sbc_answers_row_sends_its_own_condition_but_not_why_this_matters() -> None:
    # owner 2026-12-19: drop only conditions printed in the "Why This Matters" column
    assert grader_conditions("sbc", "Answers", [OWN, WHY], SBC_PAGE, 130) == [OWN]
    assert grader_conditions("sbc", " answers ", [WHY], SBC_PAGE, 130) == []
    # the same words printed in another row's Why This Matters cell do not decide it
    assert grader_conditions("sbc", "Answers", [OWN], SBC_PAGE, 130) == [OWN]
    assert grader_conditions("sbc", "Answers", [OWN], SBC_PAGE, 260) == []


def test_a_condition_is_kept_unless_the_page_proves_it_is_why_this_matters_text() -> None:
    # no page, a page with no "Why This Matters" header, or words not found: kept (stricter)
    assert grader_conditions("sbc", "Answers", [OWN, WHY], None, 130) == [OWN, WHY]
    bare = _page(("Answers", 150, 100), ("You must pay all of the costs", 320, 130))
    assert grader_conditions("sbc", "Answers", [WHY], bare, 130) == [WHY]
    assert grader_conditions("sbc", "Answers", ["Not printed here."], SBC_PAGE, 130) == [
        "Not printed here."
    ]
    # any other column, or a document that is not an SBC, keeps every condition
    assert grader_conditions("sbc", "Network Provider", [WHY], SBC_PAGE, 130) == [WHY]
    assert grader_conditions("international_student_plan", "Answers", [WHY], SBC_PAGE, 130) == [WHY]
