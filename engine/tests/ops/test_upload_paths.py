"""P8 task 7: where a user's upload can go, proven at the network edge (no model is called).

The deployment below has EVERYTHING configured - KodeKey Claude and GPT, Gemini, Groq and
NVIDIA keys, every provider enabled, retention reviewed, customer documents approved, no
development-only list - and ``urllib.request.urlopen`` (the engine's only HTTP path to a
provider, ``app.providers.http``) records each request's host and refuses it (401, not
billed). A user upload through ``POST /v1/extract`` (and the job worker, same
``model_access``) may reach only the KodeKey host; never Groq, Gemini or NVIDIA (D-045,
D-036). Every paid call needs the engine's spend cap (D-053): unset or used up, nothing
is sent and the read reports a ``spend_cap_*`` / budget reason, which the web shows as
"busy, try again later" (web/tests/ops/engine-spend-cap-reasons.test.ts)."""

import io
import urllib.error
import urllib.request
from email.message import Message
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import pytest
from fastapi.testclient import TestClient

from app.api.extract import CONSENT_PROVIDERS
from app.core.config import Environment, Settings
from app.main import create_app
from app.recovery.budget import SpendLedger
from app.recovery.policy import PUBLIC_DOCUMENTS_ONLY
from tests.test_key2_extract import PDF

GATEWAY = "kodekey.test"
TOKEN = "zz-test-token"  # noqa: S105 - a fake token for the test app
ALL = "anthropic,openai,google,groq,nvidia"


@pytest.fixture
def everything_configured(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    env = {
        "ENGINE_ANTHROPIC_API_KEY": "zz-fake",
        "ENGINE_ANTHROPIC_BASE_URL": f"https://{GATEWAY}/anthropic",
        "ENGINE_OPENAI_API_KEY": "zz-fake",
        "ENGINE_OPENAI_BASE_URL": f"https://{GATEWAY}/openai/v1",
        "GEMINI_API_KEY": "zz-fake",
        "GROQ_API_KEY": "zz-fake",
        "LLM_BASE_URL": "https://integrate.api.nvidia.com/v1",
        "LLM_API_KEY": "zz-fake",
        "ENGINE_CLOUD_PROVIDERS": ALL,
        "ENGINE_CLOUD_RETENTION_REVIEWED": ALL,
        "ENGINE_CLOUD_CUSTOMER_DOCUMENTS": "approved",
        "ENGINE_CLOUD_DEVELOPMENT_ONLY": "",
        "ENGINE_SPEND_CAP_USD": "2",
        "ENGINE_SPEND_LEDGER": str(tmp_path / "spend.jsonl"),
    }
    for p in ("ANTHROPIC", "OPENAI", "GOOGLE", "GROQ", "NVIDIA"):
        env[f"ENGINE_PRICE_{p}_IN"] = "1"
        env[f"ENGINE_PRICE_{p}_OUT"] = "1"
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    return tmp_path / "spend.jsonl"


@pytest.fixture
def hosts(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    seen: list[str] = []

    def refuse(req: Any, *_: Any, **__: Any) -> Any:
        url = req.full_url if isinstance(req, urllib.request.Request) else str(req)
        seen.append(urlparse(url).hostname or "")
        raise urllib.error.HTTPError(url, 401, "refused by test", Message(), io.BytesIO(b"{}"))

    monkeypatch.setattr(urllib.request, "urlopen", refuse)
    return seen


def _read(consent: str | None) -> tuple[int, dict[str, Any]]:
    client = TestClient(create_app(Settings(Environment.TEST, TOKEN, "INFO")))
    headers = {"authorization": f"Bearer {TOKEN}", "content-type": "application/pdf"}
    if consent is not None:
        headers["x-engine-cloud-consent"] = consent
    r = client.post("/v1/extract?plan_id=p1", content=PDF, headers=headers)
    return r.status_code, r.json()


def test_consent_can_name_only_the_paid_providers() -> None:
    # the worker relays a job's consent as exactly these (engine/app/jobs/worker.py).
    # Owner order 2026-12-07 (#44) added the paid Gemini account as the upload judge; the
    # free test tiers can never be among them.
    assert frozenset({"anthropic", "openai", "gemini_paid"}) == CONSENT_PROVIDERS
    assert not CONSENT_PROVIDERS & PUBLIC_DOCUMENTS_ONLY


@pytest.mark.usefixtures("everything_configured")
def test_a_consented_upload_reaches_only_the_kodekey_gateway(hosts: list[str]) -> None:
    status, body = _read("anthropic, openai")
    assert status == 200
    assert hosts, "the consented read must try the paid models (else this proves nothing)"
    assert set(hosts) == {GATEWAY}
    assert body["checks_incomplete"] is True  # the gateway refused: said so, never hidden


@pytest.mark.usefixtures("everything_configured")
def test_without_consent_an_upload_reaches_no_provider(hosts: list[str]) -> None:
    status, body = _read(None)
    assert status == 200
    assert hosts == []
    assert body["model_calls"] == 0


@pytest.mark.usefixtures("everything_configured")
@pytest.mark.parametrize(
    "consent", ["google", "groq", "nvidia", "anthropic,google", "anthropic,groq", "gemini"]
)
def test_consent_naming_a_free_or_development_provider_is_refused(
    hosts: list[str], consent: str
) -> None:
    status, body = _read(consent)
    assert status == 422
    assert body["detail"]["code"] == "BAD_CLOUD_CONSENT"
    assert hosts == []


def test_no_spend_cap_means_no_paid_call(
    everything_configured: Path, hosts: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("ENGINE_SPEND_CAP_USD")
    status, body = _read("anthropic, openai")
    assert status == 200
    assert hosts == []
    assert "spend_cap_not_set" in body["checks_incomplete_reasons"]


def test_a_used_up_cap_sends_nothing(everything_configured: Path, hosts: list[str]) -> None:
    SpendLedger(str(everything_configured), 2.0).reserve(2.0, "earlier reads")  # cap used up
    status, body = _read("anthropic, openai")
    assert status == 200
    assert hosts == []
    assert body["checks_incomplete"] is True
    assert body["model_cost_usd"] in (0, 0.0, None)
    # GAP (reported, lane B): the web maps only spend_cap_* reasons to "busy"
    # (web/app/lib/engine/client.ts SPEND_CAP_REASONS); this one shows as "checks incomplete".
    assert "evaluation_budget_reservation" in body["checks_incomplete_reasons"]
