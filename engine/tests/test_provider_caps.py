"""Per-provider TOTAL caps in the spend ledger (owner 2026-12-09: Anthropic $30, Gemini $4
for the brochure push), on top of the daily cap."""

from pathlib import Path

import pytest

from app.api.extract import spend_ledger
from app.recovery.budget import BudgetExceededError, SpendLedger


def test_a_provider_stops_at_its_own_total_across_days(tmp_path: Path) -> None:
    day = {"d": "2026-12-09"}
    led = SpendLedger(tmp_path / "l", 100.0, daily=True, today=lambda: day["d"],
                      provider_caps={"gemini_paid": 4.0})  # fmt: skip
    led.settle(led.reserve(3.0, "a", "gemini_paid"), 3.0)
    day["d"] = "2026-12-10"  # the daily cap resets, the provider total does not
    with pytest.raises(BudgetExceededError, match="gemini_paid budget"):
        led.reserve(1.5, "b", "gemini_paid")
    led.reserve(50.0, "c", "anthropic")  # no cap of its own: only the daily cap
    assert led.provider_committed_usd("gemini_paid") == 3.0


def test_a_settlement_frees_what_the_reservation_held(tmp_path: Path) -> None:
    led = SpendLedger(tmp_path / "l", 100.0, provider_caps={"anthropic": 1.0})
    led.settle(led.reserve(0.9, "a", "anthropic"), 0.1)
    led.reserve(0.85, "b", "anthropic")
    with pytest.raises(BudgetExceededError):
        led.reserve(0.1, "c", "anthropic")


def test_an_unnamed_reservation_fails_closed(tmp_path: Path) -> None:
    led = SpendLedger(tmp_path / "l", 100.0, provider_caps={"anthropic": 1.0})
    with pytest.raises(BudgetExceededError, match="name its provider"):
        led.reserve(0.1, "a")
    # an unnamed row already on the books counts against every provider's cap
    SpendLedger(tmp_path / "l", 100.0).reserve(0.95, "old")
    with pytest.raises(BudgetExceededError):
        led.reserve(0.1, "b", "anthropic")


def test_env_names(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_SPEND_CAP_USD", "40")
    monkeypatch.setenv("ENGINE_SPEND_LEDGER", str(tmp_path / "l"))
    monkeypatch.setenv("ENGINE_SPEND_CAP_USD_ANTHROPIC", "30")
    monkeypatch.setenv("ENGINE_SPEND_CAP_USD_GEMINI_PAID", "4")
    led, refusal = spend_ledger()
    assert refusal == "" and led is not None
    assert led.provider_caps == {"anthropic": 30.0, "gemini_paid": 4.0}
    monkeypatch.setenv("ENGINE_SPEND_CAP_USD_GEMINI_PAID", "0")
    assert spend_ledger() == (None, "spend_cap_invalid")
