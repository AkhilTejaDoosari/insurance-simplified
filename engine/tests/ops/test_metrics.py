"""The metric line (002 T018, FR-022, FR-024): exactly the fields of data-model.md, one JSON
object per line on stdout, and nothing a visitor or a document said in any log line."""

import json
import logging
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.api.extract import ModelAccess
from app.core.config import Environment, Settings
from app.core.metrics import FIELDS, write_metric
from app.jobs import worker
from app.jobs.worker import ClaimedJob, JobCancelledError, run_job, run_once
from app.main import create_app
from app.providers.base import ModelReply, Usage
from app.recovery.budget import SpendLedger
from app.schemas.extraction import Extraction
from tests.test_gemini_paid_judge import CONSENT, PAID, FakeGemini
from tests.test_jobs_worker import LEASE, MemorySource, Row, staged_read
from tests.test_key2_extract import PDF, FakeClaude

TOKEN = "zz-test-token"  # noqa: S105 - a fake token for the test app
AUTH = {"authorization": f"Bearer {TOKEN}"}


@pytest.fixture(autouse=True)
def _quiet_test_client(monkeypatch: pytest.MonkeyPatch) -> None:
    """The test's own HTTP client logs the addresses it calls; the engine has none."""
    monkeypatch.setattr(logging.getLogger("httpx"), "disabled", True)


def client() -> TestClient:
    return TestClient(create_app(Settings(Environment.TEST, TOKEN, "INFO")))


def metrics(out: str) -> list[dict[str, Any]]:
    """Every metric line; each must have the agreed fields, in order, and no other."""
    rows = [json.loads(line) for line in out.splitlines() if line.startswith("{")]
    found = [r for r in rows if "metric" in r]
    for r in found:
        assert tuple(r) == FIELDS
        assert r["metric"] in ("request", "document")
        assert isinstance(r["status"], int) and 100 <= r["status"] <= 599
        assert min(r["duration_ms"], r["cost_usd"], r["count"]) >= 0
    return found


def test_the_fields_are_those_of_the_data_model() -> None:
    assert FIELDS == ("metric", "route", "status", "duration_ms", "cost_usd", "count")


def test_a_number_out_of_range_never_breaks_the_line(capsys: pytest.CaptureFixture[str]) -> None:
    write_metric("request", route="/x", status=0, duration_ms=float("nan"), cost_usd=-1)
    write_metric("request", route="/x", status=999, duration_ms=float("inf"), cost_usd=0.1)
    first, second = metrics(capsys.readouterr().out)
    assert (first["status"], first["duration_ms"], first["cost_usd"]) == (100, 0, 0)
    assert (second["status"], second["duration_ms"], second["cost_usd"]) == (599, 0, 0.1)


def test_a_request_writes_one_line_with_its_route(capsys: pytest.CaptureFixture[str]) -> None:
    c = client()
    capsys.readouterr()
    c.get("/v1/meta", headers=AUTH)
    c.get("/v1/meta")
    rows = metrics(capsys.readouterr().out)
    assert [(r["metric"], r["route"], r["status"], r["count"]) for r in rows] == [
        ("request", "/v1/meta", 200, 1),
        ("request", "/v1/meta", 401, 1),
    ]


def test_health_checks_are_not_counted(capsys: pytest.CaptureFixture[str]) -> None:
    c = client()
    capsys.readouterr()
    c.get("/health")
    c.get("/ready")
    assert metrics(capsys.readouterr().out) == []


def test_a_template_never_the_filled_in_path(capsys: pytest.CaptureFixture[str]) -> None:
    app = create_app(Settings(Environment.TEST, TOKEN, "INFO"))

    @app.get("/v1/things/{name}")
    def thing(name: str) -> str:
        return name

    capsys.readouterr()
    TestClient(app).get("/v1/things/jane-doe")
    out = capsys.readouterr().out
    assert metrics(out)[0]["route"] == "/v1/things/{name}"
    assert "jane-doe" not in out


def test_no_visitor_input_reaches_any_log_line(capsys: pytest.CaptureFixture[str]) -> None:
    c = client()
    capsys.readouterr()
    c.get("/jane-doe-1990/72201?email=jane@example.com", headers={"user-agent": "zz-agent"})
    c.request("JANEDOE", "/v1/meta")
    c.post("/v1/extract?plan_id=jane-plan", content=b"jane's document", headers=AUTH)
    out, err = capsys.readouterr()
    assert [r["route"] for r in metrics(out)] == ["unmatched", "/v1/meta", "/v1/extract"]
    for word in ("jane", "JANE", "1990", "72201", "example.com", "zz-agent", TOKEN):
        assert word not in out + err


def test_a_crash_is_counted_and_its_text_stays_out(capsys: pytest.CaptureFixture[str]) -> None:
    app = create_app(Settings(Environment.TEST, TOKEN, "INFO"))

    @app.get("/v1/crash")
    def crash() -> None:
        raise RuntimeError("Jane Doe, deductible $500")

    capsys.readouterr()
    assert TestClient(app).get("/v1/crash").status_code == 500
    out, err = capsys.readouterr()
    assert [(r["route"], r["status"]) for r in metrics(out)] == [("/v1/crash", 500)]
    failed = next(json.loads(x) for x in out.splitlines() if '"request failed"' in x)
    assert failed["error"] == "RuntimeError" and failed["place"].startswith("test_metrics.py:")
    assert "Jane" not in out + err


def test_uvicorns_own_logs_are_covered(capsys: pytest.CaptureFixture[str]) -> None:
    for name in ("uvicorn", "uvicorn.access"):  # as uvicorn leaves them before the app loads
        logger = logging.getLogger(name)
        logger.addHandler(logging.StreamHandler(sys.stdout))
        logger.propagate = False
    client()
    capsys.readouterr()
    access = logging.getLogger("uvicorn.access")
    access.info('%s - "%s %s"', "203.0.113.9", "GET", "/jane-doe")
    assert not access.hasHandlers()  # what uvicorn asks before it writes an access line
    try:
        raise RuntimeError("Jane Doe")
    except RuntimeError:
        logging.getLogger("uvicorn.error").exception("Exception in ASGI application")
    out, err = capsys.readouterr()
    assert json.loads(out)["msg"] == "Exception in ASGI application"
    assert "Jane" not in out + err and "jane" not in out + err


# ------------------------------------------------------------------ documents (the worker)


def document_line(out: str) -> dict[str, Any]:
    rows = metrics(out)
    assert [r["metric"] for r in rows] == ["document"]
    assert rows[0]["route"] == "worker" and rows[0]["count"] == 1
    return rows[0]


@pytest.fixture
def paid(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> SpendLedger:
    """A consented read by fake Claude and Gemini, on a real spend ledger."""
    for name, usd in {"ANTHROPIC_IN": "1", "ANTHROPIC_OUT": "5"}.items():
        monkeypatch.setenv(f"ENGINE_PRICE_{name}", usd)
    for name, usd in {"GEMINI_PAID_IN": "2", "GEMINI_PAID_OUT": "8"}.items():
        monkeypatch.setenv(f"ENGINE_PRICE_{name}", usd)
    for name in ("PROVIDERS", "RETENTION_REVIEWED"):
        monkeypatch.setenv(f"ENGINE_CLOUD_{name}", f"anthropic,{PAID}")
    monkeypatch.setenv("ENGINE_CLOUD_CUSTOMER_DOCUMENTS", "approved")
    monkeypatch.delenv("ENGINE_CLOUD_DEVELOPMENT_ONLY", raising=False)
    monkeypatch.delenv("ENGINE_DOCUMENT_COST_CAP_USD", raising=False)
    ledger = SpendLedger(tmp_path / "spend.jsonl", 50.0, daily=True)

    def access(*_: Any) -> ModelAccess:
        return ModelAccess(
            authorization=CONSENT,
            text_model=FakeClaude(),
            judge=(FakeGemini(), PAID),
            instructions=(Clean(), PAID),
            spend=ledger,
        )

    monkeypatch.setattr(worker, "model_access", access)
    return ledger


class Clean(FakeGemini):
    """The hidden-instruction checker: nothing found."""

    def complete_json(self, system: str, user: str, name: str, *rest: Any) -> ModelReply:
        if name == "judge":
            return super().complete_json(system, user, name, *rest)
        self.calls += 1
        return ModelReply(PAID, self.model, CLEAN_REPLY, Usage(1_000, 20), 0.01)


CLEAN_REPLY = {"flagged": False, "reason": ""}


def test_a_document_line_has_the_real_cost(
    paid: SpendLedger, capsys: pytest.CaptureFixture[str]
) -> None:
    src = MemorySource(pdf=PDF)
    src.enqueue("d1", consent=True)
    capsys.readouterr()
    assert run_once(src, "w1") == "completed"
    row = document_line(capsys.readouterr().out)
    x = Extraction.model_validate(src.row("d1").result)
    assert row["status"] == 200
    assert x.model_cost_usd and row["cost_usd"] == pytest.approx(x.model_cost_usd)
    assert row["cost_usd"] == pytest.approx(paid.committed_usd())


def test_a_cancelled_read_still_counts_what_it_spent(
    paid: SpendLedger, capsys: pytest.CaptureFixture[str]
) -> None:
    def cancel_at_the_judge(s: MemorySource, r: Row, status: str) -> None:
        if status == "verifying":
            s.cancel()

    src = MemorySource(pdf=PDF, on_progress=cancel_at_the_judge)
    src.enqueue("d1", consent=True)
    capsys.readouterr()
    assert run_once(src, "w1") == "cancelled"
    row = document_line(capsys.readouterr().out)
    assert row["status"] == 499
    assert row["cost_usd"] > 0
    assert row["cost_usd"] == pytest.approx(paid.committed_usd())


def _broken(pdf: bytes, job: ClaimedJob, progress: Callable[[str], None]) -> Extraction:
    raise ValueError("Jane Doe, deductible $500")


def _cancelled(pdf: bytes, job: ClaimedJob, progress: Callable[[str], None]) -> Extraction:
    raise JobCancelledError


@pytest.mark.parametrize(
    ("read", "outcome", "status"),
    [(staged_read, "completed", 200), (_broken, "failed", 500), (_cancelled, "cancelled", 499)],
)
def test_every_end_of_a_job_is_one_line_without_ids(
    read: Any, outcome: str, status: int, capsys: pytest.CaptureFixture[str]
) -> None:
    src = MemorySource()
    src.enqueue("doc-jane")
    capsys.readouterr()
    assert run_once(src, "w1", read) == outcome
    out, err = capsys.readouterr()
    row = document_line(out)
    assert row["status"] == status and row["cost_usd"] == 0
    assert "jane" not in out + err and "Jane" not in out + err


def test_a_job_lost_to_another_worker_and_no_job_at_all(
    capsys: pytest.CaptureFixture[str],
) -> None:
    src = MemorySource()
    assert run_once(src, "w1", staged_read) is None
    assert metrics(capsys.readouterr().out) == []
    src.enqueue("d1")
    job = src.claim("w1")
    assert job is not None
    src.now += LEASE + 1
    src.claim("w2")
    assert run_job(src, "w1", job, staged_read) == "lease_lost"
    assert document_line(capsys.readouterr().out)["status"] == 409


def test_an_end_that_cannot_be_reported_is_a_failure(capsys: pytest.CaptureFixture[str]) -> None:
    class Down(MemorySource):
        def finish(self, *_: Any) -> None:
            raise RuntimeError("job api")

    src = Down()
    src.enqueue("d1")
    with pytest.raises(RuntimeError):
        run_once(src, "w1", staged_read)
    assert document_line(capsys.readouterr().out)["status"] == 500


def test_the_worker_logs_json_on_stdout() -> None:
    done = subprocess.run(
        [sys.executable, "-m", "app.jobs.worker"],
        env={"PATH": "", "PYTHONPATH": str(Path(worker.__file__).parents[2])},
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 2 and done.stderr == ""
    assert "required" in json.loads(done.stdout)["msg"]
