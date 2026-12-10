"""2-of-3 judge vote (owner 2026-12-10, D-101): a verdict that would make a fact VERIFIED
counts only when at least 2 of 3 independent judge calls confirm it. Every vote is a
fresh call (the judge cache is bypassed); a first-call rejection stands (fail closed).
Synthetic document, scripted fake judge."""

import json
from pathlib import Path
from typing import Any

import pytest

from app.api.extract import CLAUDE_TEXT_LIMITS
from app.providers.base import ModelReply, Usage
from app.recovery.budget import RunLimits
from app.recovery.cache import Cache
from app.recovery.pipeline import Engines, RecoveryPipeline
from tests.test_reconcile import _doc, _pdf
from tests.test_recovery import NET, OPEN, FakeReader, _auth
from tests.test_semantic import _verdict

PDF = _pdf()
ROWS = [("Specialist visit", NET, "$45 copay/visit")]


@pytest.fixture(autouse=True)
def _free(monkeypatch: pytest.MonkeyPatch) -> None:
    for k in ("NVIDIA", "ANTHROPIC"):
        monkeypatch.setenv(f"ENGINE_PRICE_{k}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{k}_OUT", "0")


class ScriptedJudge:
    """Answers call n with the n-th scripted answer for every fact it is asked about."""

    model = "fake-claude"

    def __init__(self, answers: list[bool]) -> None:
        self.answers = answers
        self.calls = 0

    def complete_json(self, system: str, user: str, *_: Any) -> ModelReply:
        n = len(json.loads(user)["facts"])
        ok = self.answers[min(self.calls, len(self.answers) - 1)]
        self.calls += 1
        data = {"verdicts": [_verdict(i, ok=ok) for i in range(n)]}
        return ModelReply("anthropic", self.model, data, Usage(10, 10), 0.0)


def _run(judge: ScriptedJudge, cache: Cache, votes: int = 3) -> Any:
    engines = Engines(FakeReader(_doc("opendataloader", ROWS)), judge=judge)
    limits = RunLimits(judge_votes=votes)
    return RecoveryPipeline(engines, policy=OPEN, cache=cache, limits=limits).run(PDF, _auth(PDF))


def _confirmed(result: Any) -> list[bool]:
    return [bool(f.judge and f.judge.confirmed) for f in result.facts]


@pytest.mark.parametrize(
    ("answers", "calls", "confirmed"),
    [
        ([True, True], 2, True),  # two confirmations: the third call cannot change it
        ([True, False, True], 3, True),  # 2 of 3
        ([True, False, False], 3, False),  # 1 of 3: not confirmed
        ([False], 1, False),  # a first-call rejection stands
    ],
)
def test_a_fact_is_confirmed_only_when_two_of_three_calls_confirm(
    tmp_path: Path, answers: list[bool], calls: int, confirmed: bool
) -> None:
    judge = ScriptedJudge(answers)
    result = _run(judge, Cache(tmp_path))
    assert judge.calls == calls
    assert _confirmed(result) == [confirmed]
    if not confirmed and answers[0]:
        assert "judge_vote_split" in result.facts[0].judge.reasons


def test_votes_bypass_the_judge_cache(tmp_path: Path) -> None:
    cache = Cache(tmp_path)
    _run(ScriptedJudge([True, True]), cache)
    again = ScriptedJudge([True, False, False])
    result = _run(again, cache)
    assert again.calls == 3  # asked afresh, not answered from the first run's replies
    assert _confirmed(result) == [False]


def test_one_vote_keeps_the_saved_verdict(tmp_path: Path) -> None:
    """Without voting (evaluation replays), D-047 holds: a judged fact is not asked again."""
    cache = Cache(tmp_path)
    _run(ScriptedJudge([True]), cache, votes=1)
    again = ScriptedJudge([False])
    result = _run(again, cache, votes=1)
    assert again.calls == 0
    assert _confirmed(result) == [True]


def test_the_product_judges_by_two_of_three() -> None:
    assert CLAUDE_TEXT_LIMITS.judge_votes == 3
