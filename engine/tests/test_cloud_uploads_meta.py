"""Owner order 2026-12-04 (live demo, lane B8): the upload screen shows the consent
checkbox only when a consented customer upload can actually reach a cloud model. The
engine answers that as one boolean, ``cloud_uploads`` on GET /v1/meta.

Claude is the uploads' reader: without it no model runs at all (``extract_pdf``) and GPT
only judges what Claude proposed, so the boolean is "Claude may read a customer document
here": the cloud policy (enabled, retention reviewed, customer documents approved, not a
development-only endpoint), Claude configured (a key), and the engine's spend
configuration letting a paid Claude call run. Groq, Gemini, NVIDIA (and GPT alone) never
make it true."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.api.extract import cloud_uploads_available
from app.core.config import Environment, Settings
from app.main import create_app
from app.recovery.policy import PUBLIC_DOCUMENTS_ONLY, CloudPolicy

TOKEN = "test-token"  # noqa: S105 - test-only value

ALL_ON = {
    "ENGINE_CLOUD_PROVIDERS": "anthropic,openai",
    "ENGINE_CLOUD_RETENTION_REVIEWED": "anthropic,openai",
    "ENGINE_CLOUD_CUSTOMER_DOCUMENTS": "approved",
    "ENGINE_ANTHROPIC_API_KEY": "test-key",
    "ENGINE_PRICE_ANTHROPIC_IN": "5",
    "ENGINE_PRICE_ANTHROPIC_OUT": "25",
    "ENGINE_SPEND_CAP_USD": "5",
}
CLEARED = (
    "ENGINE_CLOUD_DEVELOPMENT_ONLY",
    "ENGINE_CLAUDE_TOKEN_CAP",
    "ENGINE_CLAUDE_TOKEN_LEDGER",
    "ENGINE_DOCUMENT_COST_CAP_USD",
    "ENGINE_OPENAI_API_KEY",
    "GROQ_API_KEY",
    "GEMINI_API_KEY",
    "NVIDIA_API_KEY",
)


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> pytest.MonkeyPatch:
    for name in CLEARED:
        monkeypatch.delenv(name, raising=False)
    for name, value in ALL_ON.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("ENGINE_SPEND_LEDGER", str(tmp_path / "spend.jsonl"))
    return monkeypatch


def test_everything_configured_is_true(env: pytest.MonkeyPatch) -> None:
    assert cloud_uploads_available() is True


@pytest.mark.parametrize(
    "name",
    [
        "ENGINE_CLOUD_PROVIDERS",
        "ENGINE_CLOUD_RETENTION_REVIEWED",
        "ENGINE_CLOUD_CUSTOMER_DOCUMENTS",
        "ENGINE_ANTHROPIC_API_KEY",
        "ENGINE_SPEND_CAP_USD",
        "ENGINE_SPEND_LEDGER",
        "ENGINE_PRICE_ANTHROPIC_IN",
    ],
)
def test_each_missing_setting_is_false(env: pytest.MonkeyPatch, name: str) -> None:
    env.delenv(name)
    assert cloud_uploads_available() is False


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("ENGINE_CLOUD_PROVIDERS", "openai"),  # Claude not enabled
        ("ENGINE_CLOUD_RETENTION_REVIEWED", "openai"),  # Claude's terms not reviewed
        ("ENGINE_CLOUD_CUSTOMER_DOCUMENTS", "yes"),  # only the exact word approves
        ("ENGINE_CLOUD_DEVELOPMENT_ONLY", "anthropic"),  # a development-only endpoint
        ("ENGINE_ANTHROPIC_API_KEY", ""),
        ("ENGINE_SPEND_CAP_USD", "0"),  # only providers priced 0; Claude is paid
        ("ENGINE_SPEND_CAP_USD", "lots"),
        ("ENGINE_CLAUDE_TOKEN_CAP", "nope"),  # an invalid token allowance runs no Claude
        ("ENGINE_CLAUDE_TOKEN_CAP", "1000"),  # a token cap without its ledger: no Claude
        ("ENGINE_PRICE_ANTHROPIC_OUT", "not-a-number"),
        ("ENGINE_DOCUMENT_COST_CAP_USD", "0"),  # no per-document budget at all
    ],
)
def test_each_rule_off_is_false(env: pytest.MonkeyPatch, name: str, value: str) -> None:
    env.setenv(name, value)
    assert cloud_uploads_available() is False


def test_a_token_allowance_with_its_ledger_still_counts(
    env: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    env.setenv("ENGINE_CLAUDE_TOKEN_CAP", "1000000")
    env.setenv("ENGINE_CLAUDE_TOKEN_LEDGER", str(tmp_path / "tokens.jsonl"))
    assert cloud_uploads_available() is True


@pytest.mark.parametrize("provider", sorted({*PUBLIC_DOCUMENTS_ONLY, "nvidia", "openai"}))
def test_other_providers_never_count(env: pytest.MonkeyPatch, provider: str) -> None:
    """Groq, Gemini and NVIDIA never see an upload (D-045, D-036); GPT only judges what
    Claude proposed. Enabled, reviewed, approved and keyed, without Claude: still false."""
    everything = f"{provider},google,groq,nvidia,openai"
    env.setenv("ENGINE_CLOUD_PROVIDERS", everything)
    env.setenv("ENGINE_CLOUD_RETENTION_REVIEWED", everything)
    env.setenv("ENGINE_CLOUD_DEVELOPMENT_ONLY", "")
    for key in ("GROQ_API_KEY", "GEMINI_API_KEY", "NVIDIA_API_KEY", "ENGINE_OPENAI_API_KEY"):
        env.setenv(key, "test-key")
    env.delenv("ENGINE_ANTHROPIC_API_KEY")
    assert cloud_uploads_available() is False


def test_policy_allows_customer_documents_only_for_an_approved_paid_provider() -> None:
    both = frozenset({"anthropic", "groq", "google", "nvidia"})
    approved = CloudPolicy(both, both, customer_documents_approved=True)
    assert approved.customer_documents_allowed("anthropic") is True
    for provider in ("groq", "google", "nvidia", "openai"):
        assert approved.customer_documents_allowed(provider) is False
    assert CloudPolicy(both, both).customer_documents_allowed("anthropic") is False


def _meta(token: str = TOKEN) -> dict[str, object]:
    c = TestClient(create_app(Settings(Environment.TEST, token, "INFO")))
    res = c.get("/v1/meta", headers={"authorization": f"Bearer {token}"})
    assert res.status_code == 200
    body: dict[str, object] = res.json()
    return body


def test_meta_reports_cloud_uploads(env: pytest.MonkeyPatch) -> None:
    assert _meta()["cloud_uploads"] is True
    env.delenv("ENGINE_CLOUD_CUSTOMER_DOCUMENTS")
    assert _meta()["cloud_uploads"] is False


def test_meta_still_needs_the_service_token(env: pytest.MonkeyPatch) -> None:
    c = TestClient(create_app(Settings(Environment.TEST, TOKEN, "INFO")))
    assert c.get("/v1/meta").status_code == 401
