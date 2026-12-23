"""The month's AI spend for the dashboard: the same count as the monthly cap (002 T019)."""

from pathlib import Path

import pytest

from app.recovery import month_spend
from app.recovery.budget import SpendLedger


def test_counts_this_month_only_settled_or_reserved(tmp_path: Path) -> None:
    day = "2026-11-30"
    ledger = SpendLedger(tmp_path / "l.json", 2.0, daily=True, today=lambda: day)
    ledger.reserve(1.0, "last month")
    day = "2026-12-01"
    ledger.settle(ledger.reserve(1.0, "settled"), 0.25)
    day = "2026-12-23"
    ledger.reserve(0.5, "still open")
    assert ledger.month_usd() == 0.75


def test_prints_one_number(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / "l.json"
    SpendLedger(path, 2.0, daily=True).reserve(0.125, "call")
    monkeypatch.setenv("ENGINE_SPEND_LEDGER", str(path))
    assert month_spend.main() == 0
    assert capsys.readouterr().out == "0.125000\n"


def test_no_ledger_prints_nothing(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("ENGINE_SPEND_LEDGER", raising=False)
    assert month_spend.main() == 1
    assert capsys.readouterr().out == ""
