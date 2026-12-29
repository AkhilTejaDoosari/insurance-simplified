"""A document's model calls side by side (owner 2026-12-08: p95 latency): the same reading as
one at a time, results in batch order, never past the document cap, call limits kept."""

import io
import json
import random
import threading
import time
from typing import Any

import pytest
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.api.extract import extract_pdf
from app.parsing.base import sha256
from app.providers.base import ModelReply, Usage
from app.providers.http import ProviderError
from app.recovery.budget import Ledger, RunLimits
from app.recovery.pipeline import Engines, RecoveryPipeline, _in_turn
from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass
from tests.test_hidden_instructions import LINES, _table
from tests.test_key2_extract import FakeClaude, FakeGPT, _confirm_all

PROVIDERS = frozenset({"anthropic", "openai"})
POLICY = CloudPolicy(
    enabled_providers=PROVIDERS,
    retention_reviewed=PROVIDERS,
    customer_documents_approved=True,
)


@pytest.fixture(autouse=True)
def prices(monkeypatch: pytest.MonkeyPatch) -> None:
    for p, (i, o) in {"ANTHROPIC": (4, 20), "OPENAI": (5, 30)}.items():
        monkeypatch.setenv(f"ENGINE_PRICE_{p}_IN", str(i))
        monkeypatch.setenv(f"ENGINE_PRICE_{p}_OUT", str(o))
    monkeypatch.delenv("ENGINE_DOCUMENT_COST_CAP_USD", raising=False)


# ------------------------------------------------------------------ the in-order runner


def test_results_come_in_job_order_and_no_more_than_n_run_at_once() -> None:
    lock, now, peak = threading.Lock(), [0], [0]

    def work(j: int) -> int:
        with lock:
            now[0] += 1
            peak[0] = max(peak[0], now[0])
        time.sleep(random.uniform(0.001, 0.02))  # noqa: S311 - test timing only
        with lock:
            now[0] -= 1
        return j * j

    jobs = list(range(20))
    done, skipped = _in_turn(jobs, work, lambda _: False, 4)
    assert done == [j * j for j in jobs] and skipped == []
    assert 2 <= peak[0] <= 4


@pytest.mark.parametrize("n", [1, 3])
def test_once_stop_says_so_every_later_job_is_skipped(n: int) -> None:
    started: list[int] = []
    lock = threading.Lock()

    def work(j: int) -> int:
        with lock:
            started.append(j)
        return j

    def stop(in_flight: int) -> bool:
        return len(started) + (in_flight if n > 1 else 0) >= 5

    done, skipped = _in_turn(list(range(9)), work, stop, n)
    assert done == [0, 1, 2, 3, 4][: len(done)] and len(done) <= 5
    assert skipped == list(range(len(done), 9))


# ------------------------------------------------------------------ the document cap


def test_a_hold_waits_for_calls_in_flight_and_refuses_only_what_never_fits() -> None:
    ledger = Ledger()
    assert ledger.hold(0.4, 1.0) and ledger.hold(0.4, 1.0)
    got: list[bool] = []
    t = threading.Thread(target=lambda: got.append(ledger.hold(0.4, 1.0)))
    t.start()
    time.sleep(0.05)
    assert got == []  # waits: only the two calls in flight stand in the way
    ledger.release(0.4)
    t.join(1)
    assert got == [True]
    assert not Ledger().hold(1.5, 1.0)  # would pass the cap with nothing in flight
    many = Ledger()
    oks = []
    threads = [threading.Thread(target=lambda: oks.append(many.hold(0.1, 1.0))) for _ in range(9)]
    for th in threads:
        th.start()
    for th in threads:
        th.join(1)
    assert oks == [True] * 9 and abs(many.held_usd - 0.9) < 1e-9 and many.holds == 9


# ------------------------------------------------------------------ the whole read


def _pages(n: int) -> bytes:
    """``n`` pages, each with the brochure lines and the ruled table: several text batches
    (2 pages a call) and several judge batches."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter, invariant=1)
    for _ in range(n):
        c.setFont("Helvetica", 9)
        for y, label, value in LINES:
            if label:
                c.drawString(40, 792 - y, label)
            c.drawString(250, 792 - y, value)
        _table(c)
        c.showPage()
    c.save()
    return buf.getvalue()


class Slow(FakeClaude):
    """FakeClaude whose replies take a while and arrive out of order; counts how many of
    its calls overlap."""

    def __init__(self) -> None:
        super().__init__()
        self.lock, self.now, self.peak = threading.Lock(), 0, 0

    def complete_json(self, system: str, user: str, name: str, *a: Any) -> ModelReply:
        with self.lock:
            self.now += 1
            self.peak = max(self.peak, self.now)
        time.sleep(random.uniform(0.02, 0.08))  # noqa: S311 - test timing only
        try:
            return super().complete_json(system, user, name, *a)
        finally:
            with self.lock:
                self.now -= 1


def _read(pdf: bytes, claude: FakeClaude, monkeypatch: pytest.MonkeyPatch, n: int) -> Any:
    monkeypatch.setenv("ENGINE_MODEL_CONCURRENCY", str(n))
    auth = CloudAuthorization(sha256(pdf), DocumentClass.CUSTOMER, PROVIDERS, "caller_consent")
    return extract_pdf(pdf, "plan-a", auth, text_model=claude, gpt_model=FakeGPT(), policy=POLICY)


def _reading(x: Any) -> dict[str, Any]:
    """Everything the extraction says, without when: model_usage (seconds; calls and cost
    are compared on their own) and each fact's creation time."""
    out: dict[str, Any] = x.model_dump(mode="json")
    out.pop("model_usage")
    for f in out["facts"]:
        f["provenance"].pop("created_at", None)
    return out


def test_side_by_side_gives_the_same_reading_as_one_at_a_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pdf = _pages(6)
    one = _read(pdf, FakeClaude(), monkeypatch, 1)
    slow = Slow()
    four = _read(pdf, slow, monkeypatch, 4)
    assert slow.peak >= 2  # the calls did overlap
    assert _reading(four) == _reading(one)
    assert four.model_calls == one.model_calls and four.model_cost_usd == one.model_cost_usd
    assert any(f.state == "verified" for f in four.facts)


def test_side_by_side_never_holds_past_the_document_cap(monkeypatch: pytest.MonkeyPatch) -> None:
    """A cap that fits only a few calls' worst cases: what is spent plus what calls in flight
    hold never passes it, and the same calls are made as one at a time (a call waits for
    others to settle; it is never refused because of them)."""
    pdf = _pages(8)
    cap = 0.40
    monkeypatch.setenv("ENGINE_DOCUMENT_COST_CAP_USD", str(cap))
    worst: list[float] = []
    real_hold = Ledger.hold

    def hold(self: Ledger, usd: float, limit: float | None, *a: Any) -> bool:
        ok = real_hold(self, usd, limit, *a)
        if ok:
            worst.append((self.cost_usd() or 0.0) + self.held_usd)
        return ok

    monkeypatch.setattr(Ledger, "hold", hold)
    one = _read(pdf, FakeClaude(), monkeypatch, 1)
    worst.clear()
    slow = Slow()
    four = _read(pdf, slow, monkeypatch, 4)
    assert worst and max(worst) <= cap + 1e-9
    assert slow.peak >= 2  # calls still overlapped under the cap
    assert four.model_cost_usd is not None and four.model_cost_usd <= cap
    assert four.model_calls == one.model_calls
    assert _reading(four) == _reading(one)


# ------------------------------------------------------------------ votes, re-asked pages, cancel


class SplitJudge(Slow):
    """A judge whose answer depends on the fact and on the vote (``round``), never on which
    call came back first: some facts are rejected at once, some split 2 to 1 or 1 to 2."""

    model = "gpt-5.5"

    def __init__(self) -> None:
        super().__init__()
        self.asked: dict[str, int] = {}
        self.sent = 0
        self.round = 0

    def complete_json(self, system: str, user: str, name: str, *a: Any) -> ModelReply:
        if name != "judge":
            return super().complete_json(system, user, name, *a)
        super().complete_json(system, user, name, *a)  # the delay and the overlap count
        data = _confirm_all(user)
        with self.lock:
            self.sent += 1
            for fact, verdict in zip(json.loads(user)["facts"], data["verdicts"], strict=True):
                key = json.dumps({k: v for k, v in fact.items() if k != "id"}, sort_keys=True)
                self.asked[key] = self.asked.get(key, 0) + 1
                if not VOTES[sum(key.encode()) % len(VOTES)][self.round]:
                    verdict["fields"] = dict.fromkeys(verdict["fields"], "reject")
        return ModelReply("openai", self.model, data, Usage(1_500, 300), 0.01)


VOTES = ((True, True, True), (True, False, True), (True, False, False), (False, True, True))


def test_two_of_three_votes_decide_the_same_side_by_side(monkeypatch: pytest.MonkeyPatch) -> None:
    pdf, got = _pages(6), []
    for n in (1, 4):
        monkeypatch.setenv("ENGINE_MODEL_CONCURRENCY", str(n))
        judge = SplitJudge()
        real = RecoveryPipeline._judge_round

        def noted(self: Any, *a: Any, judge: SplitJudge = judge, real: Any = real, **k: Any) -> Any:
            judge.round = k["vote"]
            return real(self, *a, **k)

        monkeypatch.setattr(RecoveryPipeline, "_judge_round", noted)
        auth = CloudAuthorization(sha256(pdf), DocumentClass.CUSTOMER, PROVIDERS, "caller_consent")
        x = extract_pdf(
            pdf, "p", auth, text_model=FakeClaude(), judge=(judge, "openai"), policy=POLICY
        )
        got.append((_reading(x), judge.asked, judge.sent))
        monkeypatch.setattr(RecoveryPipeline, "_judge_round", real)
    assert got[0] == got[1]
    asked = got[0][1].values()
    assert {1, 2, 3} & set(asked) and max(asked) >= 2  # later votes were needed


class CutPairs(Slow):
    """Every answer for two pages is cut off; the pages alone are answered."""

    def complete_json(self, system: str, user: str, name: str, *a: Any) -> ModelReply:
        reply = super().complete_json(system, user, name, *a)
        if name == "table_cells" and "," in user.split(".", 1)[0]:  # "TARGET pages: 1, 2."
            raise ProviderError("anthropic", 200, "incomplete_generation", output_tokens=8_000)
        return reply


def test_pages_asked_again_keep_their_place(monkeypatch: pytest.MonkeyPatch) -> None:
    pdf = _pages(6)
    one = _read(pdf, CutPairs(), monkeypatch, 1)
    four = _read(pdf, CutPairs(), monkeypatch, 4)
    assert _reading(four) == _reading(one)
    assert four.model_calls == one.model_calls and four.model_cost_usd == one.model_cost_usd


class CancelledError(BaseException):
    pass


@pytest.mark.parametrize("n", [1, 2])
def test_after_a_cancel_no_later_call_starts(n: int) -> None:
    started: list[int] = []

    def work(j: int) -> int:
        started.append(j)
        if j == 0:
            raise CancelledError
        time.sleep(0.05)
        return j

    with pytest.raises(CancelledError):
        _in_turn(list(range(10)), work, lambda _: False, n)
    assert set(started) <= set(range(n))  # only calls already on their way


def test_nothing_stays_held_after_a_read(monkeypatch: pytest.MonkeyPatch) -> None:
    ledgers: list[Ledger] = []
    pdf = _pages(4)
    monkeypatch.setenv("ENGINE_MODEL_CONCURRENCY", "4")
    auth = CloudAuthorization(sha256(pdf), DocumentClass.CUSTOMER, PROVIDERS, "caller_consent")
    extract_pdf(
        pdf,
        "p",
        auth,
        text_model=CutPairs(),
        gpt_model=FakeGPT(),
        policy=POLICY,
        on_ledger=ledgers.append,
    )
    assert ledgers[0].holds == 0 and ledgers[0].held_usd == 0.0


# ------------------------------------------------------------------ a call that waited


def _pipeline(spend: Any = None, seconds: float = 900.0) -> RecoveryPipeline:
    reader: Any = None  # no document is read here
    limits = RunLimits(max_cost_usd=1.0, max_seconds=seconds)
    return RecoveryPipeline(Engines(reader), limits=limits, spend=spend)


def test_a_call_that_waited_is_not_sent_to_a_provider_that_refused_meanwhile() -> None:
    ledger, got = Ledger(), []
    assert ledger.hold(0.9, 1.0)
    p = _pipeline()
    t = threading.Thread(target=lambda: got.append(p._admit("anthropic", 0.5, 0, ledger, "x")))
    t.start()
    time.sleep(0.05)
    ledger.unavailable.add("anthropic")  # the call in flight was refused, then settled
    ledger.release(0.9)
    t.join(3)
    assert got == [("provider_unavailable", None, None)] and ledger.holds == 0


def test_a_wait_ends_at_the_time_limit() -> None:
    ledger = Ledger()
    assert ledger.hold(0.9, 1.0)  # never released
    refusal, _, _ = _pipeline(seconds=0.0)._admit("anthropic", 0.5, 0, ledger, "x")
    assert refusal and ledger.holds == 1


def test_a_ledger_that_cannot_be_written_leaves_nothing_held() -> None:
    class Broken:
        def reserve(self, *_: Any) -> str:
            raise OSError("disk full")

    ledger = Ledger()
    with pytest.raises(OSError, match="disk full"):
        _pipeline(Broken())._admit("anthropic", 0.5, 0, ledger, "x")
    assert ledger.holds == 0 and ledger.held_usd == 0.0
