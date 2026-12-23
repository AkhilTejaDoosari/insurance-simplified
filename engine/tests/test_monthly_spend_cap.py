"""The engine's monthly spend cap (owner 2026-12-22, D-142): ENGINE_MONTHLY_SPEND_CAP_USD
around the daily ENGINE_SPEND_CAP_USD, on the same ledger file. Fakes only."""

import json
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest

from app.api import extract as api
from app.api.extract import extract_pdf
from app.recovery.budget import BudgetExceededError, SpendLedger, spend_cap
from tests.test_provider_refusal import ALLOW, TABLE, auth
from tests.test_spend_cap import Counting, _price

MONTH = "ENGINE_MONTHLY_SPEND_CAP_USD"


def _ledger(path: Path, today: Callable[[], str], cap: float = 2.0) -> SpendLedger:
    return SpendLedger(path, cap, daily=True, today=today, monthly_cap_usd=5.0)


@pytest.mark.parametrize(
    ("raw", "reason"),
    [
        (None, "spend_cap_not_set"),
        ("", "spend_cap_not_set"),
        ("0", "spend_cap_invalid"),
        ("-1", "spend_cap_invalid"),
        ("nan", "spend_cap_invalid"),
        ("inf", "spend_cap_invalid"),
        ("5 USD", "spend_cap_invalid"),
        ("1.99", "spend_cap_invalid"),  # the daily cap is above it
    ],
)
def test_no_usable_monthly_cap_means_no_model_call(
    raw: str | None, reason: str, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("ENGINE_SPEND_CAP_USD", "2")
    monkeypatch.setenv("ENGINE_SPEND_LEDGER", str(tmp_path / "l"))
    if raw is None:
        monkeypatch.delenv(MONTH)
    else:
        monkeypatch.setenv(MONTH, raw)
    _price(monkeypatch, "4", "20")
    model = Counting()
    x: Any = extract_pdf(TABLE, "p", auth(TABLE), text_model=model, policy=ALLOW)
    assert model.calls == 0
    assert reason in x.checks_incomplete_reasons
    assert spend_cap() == (None, reason)
    assert api.spend_ledger() == (None, reason)


def test_equal_caps_are_allowed_and_a_zero_day_needs_no_month(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("ENGINE_SPEND_LEDGER", str(tmp_path / "l"))
    monkeypatch.setenv("ENGINE_SPEND_CAP_USD", "5")
    monkeypatch.setenv(MONTH, "5")
    ledger, why = api.spend_ledger()
    assert why == "" and ledger is not None
    assert (ledger.cap_usd, ledger.monthly_cap_usd) == (5, 5)
    monkeypatch.setenv("ENGINE_SPEND_CAP_USD", "0")  # only providers priced 0: no paid call
    monkeypatch.delenv(MONTH)
    assert spend_cap() == (0.0, "")


def test_a_full_day_does_not_use_up_the_month_and_a_new_month_opens(tmp_path: Path) -> None:
    day = ["2026-12-29"]
    led = _ledger(tmp_path / "l", lambda: day[0])
    led.reserve(2.0, "a")
    for _ in range(5):
        with pytest.raises(BudgetExceededError):
            led.reserve(1.0, "full day")
    day[0] = "2026-12-30"
    led.reserve(2.0, "b")  # the refused calls took nothing from the month
    day[0] = "2026-12-31"
    with pytest.raises(BudgetExceededError, match="monthly"):
        led.reserve(1.5, "c")  # fits the day, not the month's last dollar
    assert led.committed_usd() == 0  # and the refusal took nothing from the day
    led.reserve(1.0, "d")
    day[0] = "2027-01-01"
    led.reserve(2.0, "e")


def test_a_settlement_counts_in_its_reservations_month(tmp_path: Path) -> None:
    day = ["2026-12-31"]
    led = _ledger(tmp_path / "l", lambda: day[0], cap=5.0)
    rid = led.reserve(5.0, "a")
    day[0] = "2027-01-01"
    led.settle(rid, 5.0)
    led.reserve(5.0, "b")
    day[0] = "2026-12-31"
    with pytest.raises(BudgetExceededError):
        led.reserve(0.1, "c")


def test_concurrent_reservations_cannot_pass_the_monthly_cap(tmp_path: Path) -> None:
    path = tmp_path / "l"
    _ledger(path, lambda: "2026-12-01", cap=5.0).reserve(4.0, "earlier")

    def one(_: int) -> bool:
        try:  # its own ledger object, as the server and the worker have
            _ledger(path, lambda: "2026-12-02", cap=5.0).reserve(0.4, "x")
        except BudgetExceededError:
            return False
        return True

    with ThreadPoolExecutor(8) as pool:
        assert sum(pool.map(one, range(16))) == 2


def test_a_ledger_from_before_the_monthly_cap_still_counts(tmp_path: Path) -> None:
    path = tmp_path / "l"
    day = ["2026-12-20"]
    before = SpendLedger(path, 2.0, daily=True, today=lambda: day[0])  # as written until now
    before.settle(before.reserve(2.0, "a"), 1.8)
    day[0] = "2026-12-22"
    before.reserve(1.5, "b")
    rows = path.read_text()
    assert all("month" not in json.loads(r) for r in rows.splitlines())

    led = _ledger(path, lambda: day[0])
    assert path.read_text() == rows
    assert led.committed_usd() == 1.5
    with pytest.raises(BudgetExceededError):
        led.reserve(0.6, "today is nearly full")
    day[0] = "2026-12-23"
    with pytest.raises(BudgetExceededError, match="monthly"):
        led.reserve(1.8, "3.3 already this month")
    led.reserve(1.7, "fits")


def test_rows_without_a_day_count_in_every_month(tmp_path: Path) -> None:
    SpendLedger(tmp_path / "l", 9.0).reserve(1.9, "undated")
    led = _ledger(tmp_path / "l", lambda: "2027-03-01")
    with pytest.raises(BudgetExceededError):
        led.reserve(0.2, "x")


def test_a_ledger_refuses_a_monthly_cap_it_cannot_keep(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="monthly"):
        SpendLedger(tmp_path / "l", 5.0, daily=True, monthly_cap_usd=4.0)
    with pytest.raises(ValueError, match="monthly"):
        SpendLedger(tmp_path / "l", 5.0, monthly_cap_usd=5.0)


def test_meta_does_not_offer_ai_reading_without_a_monthly_cap(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    for name, value in {
        "ENGINE_CLOUD_PROVIDERS": "anthropic",
        "ENGINE_CLOUD_RETENTION_REVIEWED": "anthropic",
        "ENGINE_CLOUD_CUSTOMER_DOCUMENTS": "approved",
        "ENGINE_ANTHROPIC_API_KEY": "test-key",
        "ENGINE_PRICE_ANTHROPIC_IN": "5",
        "ENGINE_PRICE_ANTHROPIC_OUT": "25",
        "ENGINE_SPEND_CAP_USD": "2",
        "ENGINE_SPEND_LEDGER": str(tmp_path / "l"),
        MONTH: "5",
    }.items():
        monkeypatch.setenv(name, value)
    for name in ("ENGINE_CLOUD_DEVELOPMENT_ONLY", "ENGINE_CLAUDE_TOKEN_CAP"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.delenv("ENGINE_DOCUMENT_COST_CAP_USD", raising=False)
    assert api.cloud_uploads_available() is True
    monkeypatch.setenv(MONTH, "1")
    assert api.cloud_uploads_available() is False
    monkeypatch.delenv(MONTH)
    assert api.cloud_uploads_available() is False
