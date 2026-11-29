"""The engine's spend cap (owner, 2026-11-29): ENGINE_SPEND_CAP_USD unset or invalid
refuses every model call before any provider is contacted; ``0`` admits only providers
priced 0 (the free test providers, D-045); a positive cap admits paid calls, each
reserved against it. A refusal is reported in ``checks_incomplete_reasons`` so the
caller can say the checks are unavailable. Fakes only - no model is called."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.api import extract as api
from app.api.extract import extract_pdf
from app.core.config import Environment, Settings
from app.main import create_app
from app.providers.base import ModelReply, Usage
from app.recovery.budget import spend_cap
from tests.test_key2_extract import _confirm_all
from tests.test_provider_refusal import ALLOW, TABLE, auth


class Counting:
    """Claude that only judges (confirms everything); counts every call it receives."""

    model = "claude-opus-5-5"

    def __init__(self) -> None:
        self.calls = 0

    def complete_json(self, system: str, user: str, name: str, *_: Any) -> ModelReply:
        self.calls += 1
        data: Any = (
            _confirm_all(user)
            if name == "judge"
            else {"lines": []}
            if name == "plain_words"
            else {"facts": [], "clauses": [], "values": []}
        )
        return ModelReply("anthropic", self.model, data, Usage(100, 50), 0.0)


def _price(monkeypatch: pytest.MonkeyPatch, inp: str, out: str) -> None:
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_IN", inp)
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_OUT", out)


def _read(model: Counting) -> Any:
    return extract_pdf(TABLE, "p", auth(TABLE), text_model=model, policy=ALLOW)


def test_no_cap_set_refuses_every_model_call(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ENGINE_SPEND_CAP_USD", raising=False)
    _price(monkeypatch, "0", "0")  # even a free provider
    model = Counting()
    x = _read(model)
    assert model.calls == 0  # never contacted
    assert x.facts and {f.state for f in x.facts} == {"couldnt_confirm"}
    assert x.checks_incomplete and "spend_cap_not_set" in x.checks_incomplete_reasons
    assert spend_cap() == (None, "spend_cap_not_set")


@pytest.mark.parametrize("raw", ["abc", "-1", "nan", "inf", "5 USD"])
def test_an_invalid_cap_refuses_every_model_call(raw: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_SPEND_CAP_USD", raw)
    _price(monkeypatch, "0", "0")
    model = Counting()
    x = _read(model)
    assert model.calls == 0
    assert "spend_cap_invalid" in x.checks_incomplete_reasons
    assert api.spend_ledger() == (None, "spend_cap_invalid")


def test_a_zero_cap_admits_only_providers_priced_zero(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_SPEND_CAP_USD", "0")
    assert api.spend_ledger() == (None, "")  # no ledger needed: nothing may cost money
    _price(monkeypatch, "4", "20")  # a paid provider
    paid = Counting()
    x = _read(paid)
    assert paid.calls == 0
    assert "spend_cap_zero_paid_call" in x.checks_incomplete_reasons
    # an unknown price is not a zero price
    monkeypatch.delenv("ENGINE_PRICE_ANTHROPIC_IN")
    unknown = Counting()
    _read(unknown)
    assert unknown.calls == 0
    # the free test providers run
    _price(monkeypatch, "0", "0")
    free = Counting()
    x = _read(free)
    assert free.calls > 0 and "verified" in {f.state for f in x.facts}


def test_a_positive_cap_admits_paid_calls(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> None:
    monkeypatch.setenv("ENGINE_SPEND_CAP_USD", "5")
    monkeypatch.setenv("ENGINE_SPEND_LEDGER", str(tmp_path / "spend.jsonl"))
    _price(monkeypatch, "4", "20")
    spend, why = api.spend_ledger()
    assert spend is not None and why == ""
    model = Counting()
    x = extract_pdf(TABLE, "p", auth(TABLE), text_model=model, policy=ALLOW, spend=spend)
    assert model.calls > 0 and "verified" in {f.state for f in x.facts}
    assert spend.committed_usd() > 0  # every call reserved against the cap


def test_the_endpoint_reports_a_missing_cap_and_contacts_no_provider(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("ENGINE_SPEND_CAP_USD", raising=False)
    monkeypatch.setenv("ENGINE_CLOUD_PROVIDERS", "anthropic,openai")
    monkeypatch.setenv("ENGINE_CLOUD_RETENTION_REVIEWED", "anthropic,openai,kodekey")
    monkeypatch.setenv("ENGINE_CLOUD_CUSTOMER_DOCUMENTS", "approved")
    monkeypatch.delenv("ENGINE_CLAUDE_TOKEN_CAP", raising=False)
    _price(monkeypatch, "4", "20")
    model = Counting()
    monkeypatch.setattr(api, "claude_text_model", lambda: model)
    monkeypatch.setattr(api, "gpt_judge_model", lambda: model)
    client = TestClient(create_app(Settings(Environment.TEST, "test-token", "INFO")))
    res = client.post(
        "/v1/extract?plan_id=p1",
        content=TABLE,
        headers={
            "authorization": "Bearer test-token",
            "content-type": "application/pdf",
            "x-engine-cloud-consent": "anthropic, openai",
        },
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert model.calls == 0
    assert body["checks_incomplete"] is True
    assert body["checks_incomplete_reasons"] == ["spend_cap_not_set"]
    assert {f["state"] for f in body["facts"]} == {"couldnt_confirm"}
