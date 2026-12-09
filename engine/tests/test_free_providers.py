"""Test-only free providers (D-045): Gemini (Google) as the brochure reader, gpt-oss on Groq
as the judge, Nemotron as the backup judge. Public validation documents only - a document
a user uploaded never reaches Google or Groq, whatever is approved. Free limits: a 429 is
waited out briefly; a daily cap stops at once. Fakes only - no model is called."""

import io
import json
import urllib.error
from email.message import Message
from typing import Any

import pytest

from app.api.extract import extract_pdf
from app.parsing.base import sha256
from app.providers import google, groq, http
from app.providers.base import ModelReply, Usage
from app.providers.http import ProviderError
from app.recovery.policy import (
    PUBLIC_DOCUMENTS_ONLY,
    CloudAuthorization,
    CloudPolicy,
    DocumentClass,
)
from app.recovery.semantic import JudgeVerdict, confirmed, interpret, model_family
from tests.test_claude_text_recovery import PROPOSALS
from tests.test_key2_extract import PDF, _confirm_all

FREE = frozenset({"google", "groq", "nvidia"})
POLICY = CloudPolicy(enabled_providers=FREE, retention_reviewed=FREE)
EVERYTHING_APPROVED = CloudPolicy(
    enabled_providers=FREE,
    retention_reviewed=FREE,
    customer_documents_approved=True,
    development_only=frozenset(),
)


def public(pdf: bytes) -> CloudAuthorization:
    return CloudAuthorization(sha256(pdf), DocumentClass.PUBLIC_CORPUS, FREE, "owner")


def customer(pdf: bytes) -> CloudAuthorization:
    return CloudAuthorization(sha256(pdf), DocumentClass.CUSTOMER, FREE, "consent")


class FakeGemini:
    model = "gemini-3.8-flash"

    def __init__(self) -> None:
        self.calls: dict[str, int] = {}

    def complete_json(self, system: str, user: str, name: str, *_: Any) -> ModelReply:
        self.calls[name] = self.calls.get(name, 0) + 1
        assert name != "judge", "the reader never judges here"
        if name == "plain_words":
            items = json.loads(user)["items"]
            data: Any = {"lines": [{"id": it["id"], "text": "You pay $250 first."} for it in items]}
        else:
            data = PROPOSALS
        return ModelReply("google", self.model, data, Usage(1_000, 200), 0.01)


class FakeJudge:
    def __init__(self, model: str, provider: str, refuse: str = "") -> None:
        self.model, self.provider, self.refuse, self.calls = model, provider, refuse, 0

    def complete_json(self, system: str, user: str, name: str, *_: Any) -> ModelReply:
        assert name == "judge"
        self.calls += 1
        if self.refuse:
            raise ProviderError(self.provider, 429, self.refuse)
        return ModelReply(self.provider, self.model, _confirm_all(user), Usage(800, 100), 0.01)


@pytest.fixture(autouse=True)
def free_prices(monkeypatch: pytest.MonkeyPatch) -> None:
    for p in ("GOOGLE", "GROQ", "NVIDIA"):
        monkeypatch.setenv(f"ENGINE_PRICE_{p}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{p}_OUT", "0")


# ------------------------------------------------------------------ privacy boundary


@pytest.mark.parametrize("provider", sorted(PUBLIC_DOCUMENTS_ONLY))
def test_a_users_document_never_goes_to_a_public_only_provider(provider: str) -> None:
    # every switch on: enabled, retention reviewed, customer documents approved, no
    # development-only list - still refused, by code
    assert (
        EVERYTHING_APPROVED.refusal(provider, sha256(PDF), customer(PDF))
        == "public_documents_only_provider"
    )
    assert EVERYTHING_APPROVED.refusal(provider, sha256(PDF), public(PDF)) is None


def test_public_only_cannot_be_configured_away(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_CLOUD_PROVIDERS", "google,groq")
    monkeypatch.setenv("ENGINE_CLOUD_RETENTION_REVIEWED", "google,groq")
    monkeypatch.setenv("ENGINE_CLOUD_CUSTOMER_DOCUMENTS", "approved")
    monkeypatch.setenv("ENGINE_CLOUD_DEVELOPMENT_ONLY", "")
    policy = CloudPolicy.from_env()
    for provider in ("google", "groq"):
        assert policy.refusal(provider, sha256(PDF), customer(PDF)) == (
            "public_documents_only_provider"
        )


def test_customer_upload_sends_nothing_to_gemini_or_groq() -> None:
    gemini, judge = FakeGemini(), FakeJudge("openai/gpt-oss-120b", "groq")
    x = extract_pdf(
        PDF,
        "p",
        customer(PDF),
        text_model=gemini,
        text_provider="google",
        judge=(judge, "groq"),
        policy=EVERYTHING_APPROVED,
    )
    assert gemini.calls == {} and judge.calls == 0
    assert "verified" not in {f.state for f in x.facts}
    assert "public_documents_only_provider" in x.checks_incomplete_reasons


# ------------------------------------------------------------------ families


def test_families_come_from_the_model_names() -> None:
    assert model_family("gemini-3.8-flash") == "google-gemini"
    assert model_family("models/gemini-3.8-flash") == "google-gemini"
    assert model_family("openai/gpt-oss-120b") == "openai-gpt"
    assert model_family("nvidia/nemotron-3-ultra-550b-a55b") == "nvidia-nemotron"


def test_a_judge_of_unknown_family_never_confirms_a_models_fact() -> None:
    ok = interpret("$250", label="Deductible", header="", governing=[])
    assert ok.passed
    verdict = JudgeVerdict(True, "unknown", "mystery-model", ())
    assert confirmed(ok, verdict, {"text:gemini-3.8-flash"}) == (False, ("judge_family_unknown",))
    # the local readers' facts have no model family: any judge is another family
    assert confirmed(ok, verdict, {"opendataloader"})[0]


# ------------------------------------------------------------------ the measurement path


def test_gemini_reads_groq_judges_on_a_public_document() -> None:
    gemini, judge = FakeGemini(), FakeJudge("openai/gpt-oss-120b", "groq")
    x = extract_pdf(
        PDF,
        "p",
        public(PDF),
        text_model=gemini,
        text_provider="google",
        judge=(judge, "groq"),
        policy=POLICY,
    )
    verified = [f for f in x.facts if f.state == "verified"]
    assert verified and judge.calls >= 1
    assert {
        f.provenance.judge_check.model_family for f in verified if f.provenance.judge_check
    } == {"openai-gpt"}
    assert {u.provider for u in x.model_usage} >= {"google", "groq"}


def test_backup_judge_takes_over_after_a_daily_cap() -> None:
    gemini = FakeGemini()
    capped = FakeJudge("openai/gpt-oss-120b", "groq", refuse="daily_cap")
    backup = FakeJudge("nvidia/nemotron-3-ultra-550b-a55b", "nvidia")
    x = extract_pdf(
        PDF,
        "p",
        public(PDF),
        text_model=gemini,
        text_provider="google",
        judge=(capped, "groq"),
        backup_judge=(backup, "nvidia"),
        policy=POLICY,
    )
    assert capped.calls == 1  # stopped at the cap: never called again for this document
    assert backup.calls >= 1
    verified = [f for f in x.facts if f.state == "verified"]
    assert verified
    assert {
        f.provenance.judge_check.model_family for f in verified if f.provenance.judge_check
    } == {"nvidia-nemotron"}
    assert "daily_cap" in x.checks_incomplete_reasons  # the run says what happened


def test_without_a_backup_a_daily_cap_leaves_lines_unconfirmed() -> None:
    capped = FakeJudge("openai/gpt-oss-120b", "groq", refuse="daily_cap")
    x = extract_pdf(
        PDF,
        "p",
        public(PDF),
        text_model=FakeGemini(),
        text_provider="google",
        judge=(capped, "groq"),
        policy=POLICY,
    )
    assert x.facts and "verified" not in {f.state for f in x.facts}
    assert capped.calls == 1


# ------------------------------------------------------------------ free-tier limits


def _http_429(headers: dict[str, str], body: bytes = b"") -> urllib.error.HTTPError:
    msg = Message()
    for k, v in headers.items():
        msg[k] = v
    return urllib.error.HTTPError("https://x", 429, "limit", msg, io.BytesIO(body))


class _Res(io.BytesIO):
    status = 200

    def __enter__(self) -> "_Res":
        return self

    def __exit__(self, *_: object) -> None:
        return None


def _serve(monkeypatch: pytest.MonkeyPatch, errors: list[urllib.error.HTTPError]) -> list[float]:
    calls = {"n": 0}
    sleeps: list[float] = []

    def fake_urlopen(req: Any, timeout: float) -> _Res:
        calls["n"] += 1
        if errors:
            raise errors.pop(0)
        return _Res(b'{"ok": true}')

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen)
    monkeypatch.setattr("time.sleep", sleeps.append)
    return sleeps


@pytest.mark.parametrize(
    ("provider", "headers", "body"),
    [
        ("groq", {}, b'{"error":{"message":"Rate limit reached on tokens per day (TPD)"}}'),
        ("google", {}, b'[{"error":{"details":[{"quotaId":"GenerateRequestsPerDayPerProject"}]}}]'),
        ("groq", {"x-ratelimit-remaining-requests": "0"}, b"{}"),
        ("groq", {"retry-after": "900"}, b"{}"),  # longer than any wait we sit out
    ],
)
def test_a_daily_cap_stops_at_once(
    provider: str, headers: dict[str, str], body: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    sleeps = _serve(monkeypatch, [_http_429(headers, body)] * 3)
    failed: list[int] = []
    with pytest.raises(ProviderError) as err:
        http.post_json(provider, "https://x", {}, {}, timeout_s=1, failed_attempts=failed)
    assert err.value.status == 429 and err.value.reason in http.STOPPING_429
    assert failed == [429] and sleeps == []  # one attempt, no wait, no retry
    assert "TPD" not in str(err.value) and "quota" not in str(err.value)  # body never kept


@pytest.mark.parametrize(
    ("code", "body"),
    [
        (422, b'{"error":{"message":"ExceededBudget: over budget.","type":"budget_exceeded"}}'),
        (402, b"{}"),
        (429, b'{"error":{"code":"insufficient_quota"}}'),
    ],
)
def test_an_account_over_its_budget_stops_the_run(
    code: int, body: bytes, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A gateway or provider account out of money: one attempt, no retry, and an evaluation
    run stops (STOPPING_RUN) instead of scoring documents no model read."""
    err_ = urllib.error.HTTPError("https://x", code, "no", Message(), io.BytesIO(body))
    sleeps = _serve(monkeypatch, [err_] * 3)
    failed: list[int] = []
    with pytest.raises(ProviderError) as err:
        http.post_json("openai", "https://x", {}, {}, timeout_s=1, failed_attempts=failed)
    assert err.value.reason == "account_budget" and err.value.reason in http.STOPPING_RUN
    assert failed == [code] and sleeps == []
    assert "ExceededBudget" not in str(err.value)  # body never kept


def test_an_ordinary_client_error_is_not_a_budget_stop(monkeypatch: pytest.MonkeyPatch) -> None:
    err_ = urllib.error.HTTPError("https://x", 422, "no", Message(), io.BytesIO(b'{"error":"bad"}'))
    _serve(monkeypatch, [err_])
    with pytest.raises(ProviderError) as err:
        http.post_json("openai", "https://x", {}, {}, timeout_s=1)
    assert err.value.reason == "http_error" and err.value.reason not in http.STOPPING_RUN


def test_a_short_rate_limit_is_waited_out_then_retried(monkeypatch: pytest.MonkeyPatch) -> None:
    sleeps = _serve(monkeypatch, [_http_429({"retry-after": "7"}, b"{}")])
    failed: list[int] = []
    out = http.post_json("groq", "https://x", {}, {}, timeout_s=1, failed_attempts=failed)
    assert out == {"ok": True} and failed == [429] and sleeps == [7.0]


def test_retries_are_bounded(monkeypatch: pytest.MonkeyPatch) -> None:
    sleeps = _serve(monkeypatch, [_http_429({"retry-after": "5"}, b"{}") for _ in range(5)])
    with pytest.raises(ProviderError) as err:
        http.post_json("google", "https://x", {}, {}, timeout_s=1, max_attempts=2)
    assert err.value.failed_attempts == (429, 429) and len(sleeps) == 1


# ------------------------------------------------------------------ request shapes


def test_request_shapes(monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[tuple[str, dict[str, Any]]] = []

    def fake_post(provider: str, url: str, headers: Any, body: Any, **_: Any) -> dict[str, Any]:
        sent.append((url, body))
        return {"choices": [{"message": {"content": '{"ok": true}'}}], "usage": {}}

    monkeypatch.setattr("app.providers.compat.post_json", fake_post)
    schema = {"type": "object"}
    g = google.GoogleClient(google.GoogleConfig(api_key="k", min_interval_s=0))
    q = groq.GroqClient(groq.GroqConfig(api_key="k", min_interval_s=0))
    assert g.complete_json("s", "u", "n", schema, 100).data == {"ok": True}
    assert q.complete_json("s", "u", "n", schema, 100).data == {"ok": True}
    (g_url, g_body), (q_url, q_body) = sent
    assert g_url.startswith("https://generativelanguage.googleapis.com/v1beta/openai/")
    assert g_body["model"] == "gemini-3.8-flash" and g_body["max_tokens"] == 100
    assert q_url.startswith("https://api.groq.com/openai/v1/")
    assert q_body["model"] == "openai/gpt-oss-120b" and q_body["max_completion_tokens"] == 100
    assert q_body["response_format"]["type"] == "json_schema"


def test_keys_come_from_their_own_variables(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    assert google.GoogleConfig.from_env() is None and groq.GroqConfig.from_env() is None
    monkeypatch.setenv("GEMINI_API_KEY", "g")
    monkeypatch.setenv("GROQ_API_KEY", "q")
    g, q = google.GoogleConfig.from_env(), groq.GroqConfig.from_env()
    assert g is not None and g.model == "gemini-3.8-flash"
    assert q is not None and q.model == "openai/gpt-oss-120b"


def _http_400(body: bytes) -> urllib.error.HTTPError:
    return urllib.error.HTTPError("https://x", 400, "bad", Message(), io.BytesIO(body))


def test_output_the_endpoint_rejected_is_bad_output_not_a_refusal(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rejected = b'{"error":{"code":"json_validate_failed"}}'
    _serve(monkeypatch, [_http_400(rejected)])
    assert http.post_json("groq", "https://x", {}, {}, timeout_s=1, max_attempts=2) == {"ok": True}
    _serve(monkeypatch, [_http_400(rejected), _http_400(rejected)])
    with pytest.raises(ProviderError) as err:
        http.post_json("groq", "https://x", {}, {}, timeout_s=1, max_attempts=2)
    # not a refusal status: the provider stays available for the next batch
    assert err.value.reason == "output_off_schema" and err.value.status == 200
    _serve(monkeypatch, [_http_400(b'{"error":{"code":"invalid_api_key"}}')])
    with pytest.raises(ProviderError) as err:
        http.post_json("groq", "https://x", {}, {}, timeout_s=1, max_attempts=2)
    assert err.value.status == 400 and err.value.reason == "http_error"


def test_an_endpoint_still_overloaded_after_retries_is_not_called_again() -> None:
    class Overloaded(FakeGemini):
        def complete_json(self, system: str, user: str, name: str, *_: Any) -> ModelReply:
            self.calls[name] = self.calls.get(name, 0) + 1
            raise ProviderError("google", 503, "overloaded")

    gemini = Overloaded()
    x = extract_pdf(
        PDF,
        "p",
        public(PDF),
        text_model=gemini,
        text_provider="google",
        judge=(FakeJudge("openai/gpt-oss-120b", "groq"), "groq"),
        policy=POLICY,
    )
    assert sum(gemini.calls.values()) == 1  # one failed call, then skipped for the document
    assert "overloaded" in x.checks_incomplete_reasons


# ------------------------------------------------------------------ the fallback reader


class NoSavedReply:
    """Claude's saved replies when none was saved for the request (a miss, never a call)."""

    model = "claude-opus-5-5"

    def __init__(self) -> None:
        self.calls = 0

    def complete_json(self, *_: Any) -> ModelReply:
        self.calls += 1
        raise ProviderError("anthropic", 404, "not_in_saved_replies")


class SavedClaude(FakeGemini):
    model = "claude-opus-5-5"

    def complete_json(self, system: str, user: str, name: str, *a: Any) -> ModelReply:
        reply = super().complete_json(system, user, name, *a)
        return ModelReply("anthropic", self.model, reply.data, Usage(0, 0), 0.0)


WITH_CLAUDE = FREE | {"anthropic"}


@pytest.fixture
def saved_claude_free(monkeypatch: pytest.MonkeyPatch) -> None:
    # Claude's saved replies cost nothing (brochure_run prices them 0)
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_IN", "0")
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_OUT", "0")


def _with_fallback(claude: Any, gemini: FakeGemini, document: DocumentClass) -> Any:
    return extract_pdf(
        PDF,
        "p",
        CloudAuthorization(sha256(PDF), document, WITH_CLAUDE, "owner"),
        text_model=claude,
        text_provider="anthropic",
        judge=(FakeJudge("openai/gpt-oss-120b", "groq"), "groq"),
        fallback_text=(gemini, "google"),
        # everything approved, so only the public-documents-only rule can stop Gemini
        policy=CloudPolicy(
            enabled_providers=WITH_CLAUDE,
            retention_reviewed=WITH_CLAUDE,
            customer_documents_approved=True,
            development_only=frozenset(),
        ),
    )


@pytest.mark.usefixtures("saved_claude_free")
def test_gemini_reads_only_the_batches_no_saved_claude_reply_answers() -> None:
    claude, gemini = NoSavedReply(), FakeGemini()
    x = _with_fallback(claude, gemini, DocumentClass.PUBLIC_CORPUS)
    assert claude.calls >= 1 and gemini.calls.get("table_cells", 0) >= 1
    verified = [f for f in x.facts if f.state == "verified"]
    assert verified
    assert "google-gemini" in {f.provenance.extractor_model_family for f in verified}
    # a batch Claude's saved replies answer is never sent to Gemini
    answered = FakeGemini()
    _with_fallback(SavedClaude(), answered, DocumentClass.PUBLIC_CORPUS)
    assert answered.calls.get("table_cells", 0) == 0


@pytest.mark.usefixtures("saved_claude_free")
def test_the_fallback_reader_never_reads_a_users_document() -> None:
    claude, gemini = NoSavedReply(), FakeGemini()
    _with_fallback(claude, gemini, DocumentClass.CUSTOMER)
    assert claude.calls >= 1  # Claude was asked (and had no reply) ...
    assert gemini.calls == {}  # ... but a user's document never reaches Gemini


# ------------------------------------------------- paid Claude only for uncovered batches


class NoSavedGemini(FakeGemini):
    """Gemini's saved replies when none was saved (a miss, never a call)."""

    def complete_json(self, system: str, user: str, name: str, *_: Any) -> ModelReply:
        self.calls[name] = self.calls.get(name, 0) + 1
        raise ProviderError("google", 404, "not_in_saved_replies")


class LiveClaude(SavedClaude):
    """Live Claude through the gateway: counts what it is asked, by request kind."""

    def complete_json(self, system: str, user: str, name: str, *a: Any) -> ModelReply:
        reply = super().complete_json(system, user, name, *a)
        return ModelReply("anthropic", self.model, reply.data, Usage(1_000, 200), 0.0)


def _saved_then_live(claude: Any, gemini: FakeGemini, live: LiveClaude, tokens: Any) -> Any:
    return extract_pdf(
        PDF,
        "p",
        CloudAuthorization(sha256(PDF), DocumentClass.PUBLIC_CORPUS, WITH_CLAUDE, "owner"),
        text_model=claude,
        text_provider="anthropic",
        judge=(FakeJudge("openai/gpt-oss-120b", "groq"), "groq"),
        fallback_text=(gemini, "google"),
        last_text=(live, "anthropic"),
        tokens=tokens,
        policy=CloudPolicy(
            enabled_providers=WITH_CLAUDE,
            retention_reviewed=WITH_CLAUDE,
            development_only=frozenset(),
        ),
    )


@pytest.mark.usefixtures("saved_claude_free")
def test_live_claude_reads_only_the_batches_no_saved_reply_covers(tmp_path: Any) -> None:
    from app.recovery.budget import SpendLedger  # noqa: PLC0415

    # neither Claude's nor Gemini's saved replies answer: live Claude reads, on the ledger
    tokens = SpendLedger(tmp_path / "tokens.jsonl", 400_000)
    live = LiveClaude()
    x = _saved_then_live(NoSavedReply(), NoSavedGemini(), live, tokens)
    assert live.calls.get("table_cells", 0) >= 1
    assert set(live.calls) == {"table_cells"}  # page reads only: plain lines stay saved-only
    assert tokens.committed_usd() == 1_200 * live.calls["table_cells"]
    assert any(f.state == "verified" for f in x.facts)
    # a batch Gemini's saved replies answer is never sent to Claude
    live = LiveClaude()
    _saved_then_live(NoSavedReply(), FakeGemini(), live, None)
    assert live.calls == {}
    # nor one Claude's saved replies answer - and Gemini is not asked either
    live, gemini = LiveClaude(), FakeGemini()
    _saved_then_live(SavedClaude(), gemini, live, None)
    assert live.calls == {} and gemini.calls.get("table_cells", 0) == 0
