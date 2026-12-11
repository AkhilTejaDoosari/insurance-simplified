"""The rule-by-rule experiment switch (owner 2026-12-11): evaluation only, off by default,
one rule at a time; an unknown name or a list stops the run."""

import pytest

from app.recovery import experiment
from app.recovery.pipeline import _rule_off
from app.recovery.semantic import CodeCheck, interpret

NET = "Network Provider (You will pay the least)"


def test_off_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ENGINE_EXPERIMENT_RULE_OFF", raising=False)
    assert experiment.rule_off() == ""
    code = interpret("$10 or $20", label="Visit", header=NET)
    assert _rule_off(code) is code
    assert "several_amounts_unassigned" in code.problems


@pytest.mark.parametrize("bad", ["basis_unclear,external_reference", "column_unproven", "x"])
def test_two_rules_or_an_unknown_name_stop_the_run(
    monkeypatch: pytest.MonkeyPatch, bad: str
) -> None:
    monkeypatch.setenv("ENGINE_EXPERIMENT_RULE_OFF", bad)
    with pytest.raises(ValueError, match="ENGINE_EXPERIMENT_RULE_OFF"):
        experiment.rule_off()


def test_only_the_named_problem_is_skipped(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_EXPERIMENT_RULE_OFF", "several_amounts_unassigned")
    code = CodeCheck([], ["several_amounts_unassigned", "basis_unclear"])
    assert _rule_off(code).problems == ["basis_unclear"]
