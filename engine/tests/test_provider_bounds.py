"""Every provider call ends within its bounds (owner 2026-11-29: a run never hangs).

A fake endpoint that never answers, or answers 503 forever, behind the real HTTP path
(app.providers.http): the call fails within ``ENGINE_PROVIDER_DEADLINE_S`` after at most
``ENGINE_PROVIDER_MAX_ATTEMPTS`` attempts, the document's read still ends, and the
evaluation run would stop cleanly (brochure_run.stopping_providers -> exit 3). Fakes
only - no model is called."""

import threading
import time
import urllib.error
from collections.abc import Iterator
from email.message import Message
from typing import Any

import pytest

from app.api.extract import extract_pdf
from app.providers import google, groq, http
from app.providers.http import ProviderError
from evaluation.brochure_run import stopping_providers
from tests.test_free_providers import POLICY, FakeGemini, free_prices, public
from tests.test_key2_extract import PDF

__all__ = ["free_prices"]  # the autouse fixture: the free providers are priced 0


@pytest.fixture
def never_answers(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[int]]:
    """urlopen blocks until the test ends (a server that never answers)."""
    release = threading.Event()
    calls: list[int] = []

    def hang(req: Any, timeout: float) -> Any:
        calls.append(1)
        release.wait(30)
        raise TimeoutError

    monkeypatch.setattr("urllib.request.urlopen", hang)
    monkeypatch.setenv("ENGINE_PROVIDER_DEADLINE_S", "0.5")
    yield calls
    release.set()


@pytest.fixture
def overloaded_forever(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """urlopen answers 503 every time; sleeps are recorded, not slept."""
    sleeps: list[float] = []

    def busy(req: Any, timeout: float) -> Any:
        raise urllib.error.HTTPError("https://x", 503, "busy", Message(), None)

    monkeypatch.setattr("urllib.request.urlopen", busy)
    monkeypatch.setattr("time.sleep", sleeps.append)
    return sleeps


def test_a_call_that_never_answers_fails_at_its_deadline(never_answers: list[int]) -> None:
    start = time.monotonic()
    with pytest.raises(ProviderError) as err:
        http.post_json("groq", "https://x", {}, {}, timeout_s=120, max_attempts=3)
    assert time.monotonic() - start < 3
    assert err.value.reason == "deadline_exceeded" and err.value.status == 0
    assert never_answers == [1]  # the deadline is for the whole call: no second attempt


def test_503_forever_stops_after_the_attempt_cap(
    overloaded_forever: list[float], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ENGINE_PROVIDER_MAX_ATTEMPTS", "3")
    failed: list[int] = []
    with pytest.raises(ProviderError) as err:
        http.post_json(
            "google", "https://x", {}, {}, timeout_s=1, max_attempts=50, failed_attempts=failed
        )
    assert err.value.reason == "overloaded" and failed == [503, 503, 503]
    assert overloaded_forever == [1.5, 3.0]  # exponential back-off between attempts


def test_a_back_off_that_would_pass_the_deadline_is_not_waited(
    overloaded_forever: list[float], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ENGINE_PROVIDER_DEADLINE_S", "2")
    with pytest.raises(ProviderError) as err:
        http.post_json("google", "https://x", {}, {}, timeout_s=1, max_attempts=3, base_delay_s=5)
    assert err.value.reason == "overloaded" and overloaded_forever == []


def test_bounds_come_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    assert http.bounds(180.0, 2) == (180.0, 2, 600.0)  # defaults
    monkeypatch.setenv("ENGINE_PROVIDER_TIMEOUT_S", "30")
    monkeypatch.setenv("ENGINE_PROVIDER_MAX_ATTEMPTS", "1")
    monkeypatch.setenv("ENGINE_PROVIDER_DEADLINE_S", "90")
    assert http.bounds(180.0, 2) == (30.0, 1, 90.0)
    monkeypatch.setenv("ENGINE_PROVIDER_DEADLINE_S", "nonsense")
    assert http.bounds(180.0, 2)[2] == 600.0  # an unreadable setting falls back


def test_a_judge_that_never_answers_ends_the_read_and_stops_the_run(
    never_answers: list[int],
) -> None:
    judge = groq.GroqClient(groq.GroqConfig(api_key="k", min_interval_s=0))
    ledgers: list[Any] = []
    start = time.monotonic()
    x = extract_pdf(
        PDF,
        "p",
        public(PDF),
        text_model=FakeGemini(),
        text_provider="google",
        judge=(judge, "groq"),
        policy=POLICY,
        on_ledger=ledgers.append,
    )
    assert time.monotonic() - start < 10
    assert "verified" not in {f.state for f in x.facts}  # nothing judged, nothing shown
    assert stopping_providers(ledgers[0].entries) == ["groq"]  # brochure_run: exit 3


def test_a_reader_overloaded_forever_ends_the_read_and_stops_the_run(
    overloaded_forever: list[float],
) -> None:
    reader = google.GoogleClient(google.GoogleConfig(api_key="k", min_interval_s=0))
    ledgers: list[Any] = []
    extract_pdf(
        PDF,
        "p",
        public(PDF),
        text_model=reader,
        text_provider="google",
        judge=(groq.GroqClient(groq.GroqConfig(api_key="k", min_interval_s=0)), "groq"),
        policy=POLICY,
        on_ledger=ledgers.append,
    )
    assert "google" in stopping_providers(ledgers[0].entries)
    assert len(overloaded_forever) <= 2  # one call's back-offs, then never called again
