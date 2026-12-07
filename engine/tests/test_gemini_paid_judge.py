"""#44 (owner order 2026-12-07): uploads are read by Claude Haiku 5.5 and judged by a PAID
Gemini 3.8 Flash account, both with pinned model ids and a set thinking level.

The paid account is its own provider (``gemini_paid``): the free tier (``google``) stays
public-documents-only in code. Gemini is of neither proposer family (Claude, local
readers), so it judges every fact and Claude never judges anything; GPT is not used."""

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.api import extract as api
from app.api.extract import CONSENT_PROVIDERS, extract_pdf, model_access, upload_judge
from app.core.config import Environment, Settings
from app.main import create_app
from app.parsing.base import sha256
from app.providers import anthropic, gemini_paid
from app.providers.base import ModelReply, Usage
from app.recovery.policy import (
    PUBLIC_DOCUMENTS_ONLY,
    CloudAuthorization,
    CloudPolicy,
    DocumentClass,
)
from tests.test_key2_extract import PDF, FakeClaude, _confirm_all

TOKEN = "test-token"  # noqa: S105 - test-only value
PAID = gemini_paid.PROVIDER
POLICY = CloudPolicy(
    enabled_providers=frozenset({"anthropic", PAID}),
    retention_reviewed=frozenset({"anthropic", PAID}),
    customer_documents_approved=True,
)
CONSENT = CloudAuthorization(
    sha256(PDF), DocumentClass.CUSTOMER, frozenset({"anthropic", PAID}), "caller_consent"
)


class FakeGemini:
    model = "gemini-3.8-flash"

    def __init__(self) -> None:
        self.calls = 0

    def complete_json(self, system: str, user: str, name: str, *_: Any) -> ModelReply:
        assert name == "judge"
        self.calls += 1
        return ModelReply(PAID, self.model, _confirm_all(user), Usage(1_000, 200), 0.01)


@pytest.fixture(autouse=True)
def prices(monkeypatch: pytest.MonkeyPatch) -> None:
    for k, v in {
        "ENGINE_PRICE_ANTHROPIC_IN": "0.10",
        "ENGINE_PRICE_ANTHROPIC_OUT": "0.50",
        "ENGINE_PRICE_GEMINI_PAID_IN": "0.30",
        "ENGINE_PRICE_GEMINI_PAID_OUT": "2.50",
    }.items():
        monkeypatch.setenv(k, v)
    monkeypatch.delenv("ENGINE_DOCUMENT_COST_CAP_USD", raising=False)


def test_the_paid_account_is_not_the_free_tier() -> None:
    assert PAID not in PUBLIC_DOCUMENTS_ONLY and "google" in PUBLIC_DOCUMENTS_ONLY
    assert PAID in CONSENT_PROVIDERS and "google" not in CONSENT_PROVIDERS
    assert POLICY.customer_documents_allowed(PAID)


def test_gemini_judges_every_value_and_claude_never_judges() -> None:
    claude, gemini = FakeClaude(), FakeGemini()
    x = extract_pdf(PDF, "plan-a", CONSENT, text_model=claude, judge=(gemini, PAID), policy=POLICY)
    verified = [f for f in x.facts if f.state == "verified"]
    assert verified and gemini.calls >= 1
    assert claude.by_stage.get("judge", 0) == 0
    for f in verified:
        judge = f.provenance.judge_check
        assert judge is not None and judge.model_family == "google-gemini"
    stages = {(u.provider, u.stage) for u in x.model_usage}
    assert {("anthropic", "text"), (PAID, "judge")} <= stages
    assert x.model_cost_usd is not None


def test_without_the_policy_gemini_sees_nothing_and_nothing_is_verified() -> None:
    gemini = FakeGemini()
    claude_only = CloudPolicy(
        enabled_providers=frozenset({"anthropic"}),
        retention_reviewed=frozenset({"anthropic"}),
        customer_documents_approved=True,
    )
    x = extract_pdf(
        PDF, "plan-a", CONSENT, text_model=FakeClaude(), judge=(gemini, PAID), policy=claude_only
    )
    assert gemini.calls == 0
    assert not [f for f in x.facts if f.state == "verified"]
    assert x.checks_incomplete


def test_without_a_price_gemini_is_not_called(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ENGINE_PRICE_GEMINI_PAID_IN")
    gemini = FakeGemini()
    x = extract_pdf(
        PDF, "plan-a", CONSENT, text_model=FakeClaude(), judge=(gemini, PAID), policy=POLICY
    )
    assert gemini.calls == 0
    assert not [f for f in x.facts if f.state == "verified"]


def _clear(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    for name in (
        "ENGINE_GEMINI_PAID_API_KEY",
        "ENGINE_GEMINI_PAID_MODEL",
        "ENGINE_GEMINI_PAID_THINKING",
        "ENGINE_OPENAI_API_KEY",
        "ENGINE_CLAUDE_TOKEN_CAP",
        "ENGINE_CLAUDE_TOKEN_LEDGER",
        "ENGINE_CLOUD_DEVELOPMENT_ONLY",
        "GEMINI_API_KEY",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("ENGINE_ANTHROPIC_API_KEY", "a")
    monkeypatch.setenv("ENGINE_SPEND_CAP_USD", "5")
    monkeypatch.setenv("ENGINE_SPEND_LEDGER", str(tmp_path / "spend.jsonl"))


def test_model_access_picks_gemini_when_configured_and_drops_gpt(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _clear(monkeypatch, tmp_path)
    monkeypatch.setenv("ENGINE_OPENAI_API_KEY", "o")
    access = model_access("0" * 64, CONSENT_PROVIDERS)
    assert access.judge is None and access.gpt_model is not None  # no paid Gemini key yet
    monkeypatch.setenv("ENGINE_GEMINI_PAID_API_KEY", "g")
    access = model_access("0" * 64, CONSENT_PROVIDERS)
    assert access.judge is not None and access.judge[1] == PAID
    assert access.judge[0].model == "gemini-3.8-flash"
    assert access.gpt_model is None
    # a consent that does not name it never gets it
    access = model_access("0" * 64, frozenset({"anthropic", "openai"}))
    assert access.judge is None


def test_the_free_key_never_configures_the_paid_judge(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ENGINE_GEMINI_PAID_API_KEY", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "free")
    assert gemini_paid.GeminiPaidConfig.from_env() is None


def test_gemini_request_pins_model_and_thinking(monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[tuple[str, dict[str, Any]]] = []

    def fake_post(provider: str, url: str, headers: Any, body: Any, **_: Any) -> dict[str, Any]:
        sent.append((url, body))
        return {"choices": [{"message": {"content": '{"ok": true}'}}], "usage": {}}

    monkeypatch.setattr("app.providers.compat.post_json", fake_post)
    monkeypatch.setenv("ENGINE_GEMINI_PAID_API_KEY", "g")
    monkeypatch.delenv("ENGINE_GEMINI_PAID_THINKING", raising=False)
    monkeypatch.delenv("ENGINE_GEMINI_PAID_MODEL", raising=False)
    config = gemini_paid.GeminiPaidConfig.from_env()
    assert config is not None
    client = gemini_paid.GeminiPaidClient(config)
    assert client.complete_json("s", "u", "judge", {"type": "object"}, 100).data == {"ok": True}
    ((url, body),) = sent
    assert url.startswith("https://generativelanguage.googleapis.com/v1beta/openai/")
    assert body["model"] == "gemini-3.8-flash"
    assert body["reasoning_effort"] == "low"
    monkeypatch.setenv("ENGINE_GEMINI_PAID_THINKING", "lots")
    assert gemini_paid.GeminiPaidConfig.from_env() is None  # unknown level: no judge


def test_claude_request_carries_the_effort(monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[dict[str, Any]] = []

    def fake_post(provider: str, url: str, headers: Any, body: Any, **_: Any) -> dict[str, Any]:
        sent.append(body)
        return {
            "model": body["model"],
            "stop_reason": "end_turn",
            "content": [{"type": "text", "text": '{"ok": true}'}],
            "usage": {"input_tokens": 1, "output_tokens": 1},
        }

    monkeypatch.setattr(anthropic, "post_json", fake_post)
    monkeypatch.setenv("ENGINE_ANTHROPIC_API_KEY", "a")
    monkeypatch.setenv("ENGINE_ANTHROPIC_MODEL", "claude-haiku-5-5")
    monkeypatch.setenv("ENGINE_ANTHROPIC_EFFORT", "low")
    monkeypatch.delenv("ENGINE_ANTHROPIC_BASE_URL", raising=False)
    config = anthropic.AnthropicConfig.from_env()
    assert config is not None
    anthropic.AnthropicClient(config).complete_json("s", "u", "n", {"type": "object"}, 50)
    (body,) = sent
    assert body["model"] == "claude-haiku-5-5"
    assert body["output_config"]["effort"] == "low"
    monkeypatch.delenv("ENGINE_ANTHROPIC_EFFORT")
    config = anthropic.AnthropicConfig.from_env()
    assert config is not None and config.effort == ""
    anthropic.AnthropicClient(config).complete_json("s", "u", "n", {"type": "object"}, 50)
    assert "effort" not in sent[-1]["output_config"]
    monkeypatch.setenv("ENGINE_ANTHROPIC_EFFORT", "turbo")
    assert anthropic.AnthropicConfig.from_env() is None


def test_consent_header_accepts_the_paid_gemini(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[frozenset[str]] = []

    def fake(pdf: bytes, plan_id: str, auth: Any, **_: Any) -> Any:
        seen.append(auth.providers)
        raise RuntimeError("stop here")

    monkeypatch.setattr(api, "extract_pdf", fake)
    client = TestClient(create_app(Settings(Environment.TEST, TOKEN, "INFO")))
    headers = {"authorization": f"Bearer {TOKEN}", "content-type": "application/pdf"}
    for value in ("anthropic, gemini_paid", "anthropic, gemini_paid, openai", "gemini_paid"):
        client.post(
            "/v1/extract?plan_id=p1",
            content=PDF,
            headers={**headers, "x-engine-cloud-consent": value},
        )
    assert seen == [
        frozenset({"anthropic", PAID}),
        frozenset({"anthropic", PAID, "openai"}),
    ]  # never without Claude


def test_meta_names_the_judge(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    _clear(monkeypatch, tmp_path)
    monkeypatch.setenv("ENGINE_CLOUD_PROVIDERS", f"anthropic,{PAID},openai")
    monkeypatch.setenv("ENGINE_CLOUD_RETENTION_REVIEWED", f"anthropic,{PAID},openai")
    monkeypatch.setenv("ENGINE_CLOUD_CUSTOMER_DOCUMENTS", "approved")
    monkeypatch.setenv("ENGINE_PRICE_OPENAI_IN", "5")
    monkeypatch.setenv("ENGINE_PRICE_OPENAI_OUT", "30")
    c = TestClient(create_app(Settings(Environment.TEST, TOKEN, "INFO")))

    def meta() -> dict[str, Any]:
        body: dict[str, Any] = c.get(
            "/v1/meta", headers={"authorization": f"Bearer {TOKEN}"}
        ).json()
        return body

    assert meta()["cloud_uploads"] is True and meta()["upload_judge"] is None
    monkeypatch.setenv("ENGINE_OPENAI_API_KEY", "o")
    assert meta()["upload_judge"] == "openai"
    monkeypatch.setenv("ENGINE_GEMINI_PAID_API_KEY", "g")
    assert upload_judge() == PAID and meta()["upload_judge"] == PAID
    monkeypatch.setenv("ENGINE_CLOUD_RETENTION_REVIEWED", "anthropic,openai")
    assert meta()["upload_judge"] == "openai"  # Gemini's terms not reviewed: not used
    monkeypatch.delenv("ENGINE_CLOUD_CUSTOMER_DOCUMENTS")
    assert meta()["cloud_uploads"] is False and meta()["upload_judge"] is None
