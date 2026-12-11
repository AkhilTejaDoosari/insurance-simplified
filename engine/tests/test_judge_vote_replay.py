"""Evaluation-only judge vote replay (owner 2026-12-11, rule-by-rule experiment): off by
default; ``ENGINE_EVAL_JUDGE_VOTES=save`` keeps a run's fresh votes per fact and round
without changing the run; ``=replay`` answers identical facts from them, so only facts
whose judge input changed reach the model."""

from pathlib import Path

import pytest

from app.recovery.cache import Cache
from tests.test_judge_vote import (  # _free: zero prices for the fake judge
    ScriptedJudge,
    _confirmed,
    _free,  # noqa: F401
    _run,
)


def test_off_by_default_every_vote_is_a_fresh_call(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("ENGINE_EVAL_JUDGE_VOTES", raising=False)
    cache = Cache(tmp_path)
    _run(ScriptedJudge([True, False, True]), cache)
    again = ScriptedJudge([True, False, True])
    _run(again, cache)
    assert again.calls == 3


def test_saved_votes_replay_identical_facts_without_a_call(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    cache = Cache(tmp_path)
    monkeypatch.setenv("ENGINE_EVAL_JUDGE_VOTES", "save")
    first = ScriptedJudge([True, False, True])
    saved = _run(first, cache)
    assert first.calls == 3 and _confirmed(saved) == [True]
    # save never reads: a second saving run calls again
    second = ScriptedJudge([True, False, False])
    assert _confirmed(_run(second, cache)) == [False] and second.calls == 3
    monkeypatch.setenv("ENGINE_EVAL_JUDGE_VOTES", "replay")
    replay = ScriptedJudge([False])  # would reject if asked
    assert _confirmed(_run(replay, cache)) == [False]  # the last saved votes: 1 of 3
    assert replay.calls == 0


def test_replay_calls_the_model_for_a_fact_never_voted_on(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ENGINE_EVAL_JUDGE_VOTES", "replay")
    judge = ScriptedJudge([True, True])
    assert _confirmed(_run(judge, Cache(tmp_path))) == [True]
    assert judge.calls == 2
