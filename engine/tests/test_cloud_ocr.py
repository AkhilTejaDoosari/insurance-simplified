"""Cloud OCR of scanned pages with Google Document AI (D-089): off unless configured, only
page images are sent, a monthly page cap inside the free tier, and every check after the
words come back is the one local OCR gets. Synthetic PDFs only; Document AI is faked at
the provider edge (no network, no model)."""

import base64
import json
from pathlib import Path
from typing import Any

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from app.core.config import cloud_ocr, cloud_ocr_pages
from app.parsing import cloud_ocr as cloud_ocr_mod
from app.parsing.ocr import OcrPage, read_pages, rendition
from app.parsing.sandbox import OcrResult, ParseFailure, ocr_isolated
from app.providers import docai
from app.reconcile.layout import MIN_OCR_CONFIDENCE, PageLayout, read_layouts
from app.recovery import ocr as recovery_ocr
from app.recovery.budget import SpendLedger
from app.recovery.engines import PdfplumberTables
from app.recovery.ocr import OCR_DOUBT, CloudOcr, OcrRead, cloud_ocr_reader
from app.recovery.pipeline import Engines, RecoveryPipeline
from tests.test_local_ocr import _blank_reader, _scan, _specialist
from tests.test_reconcile import _pdf
from tests.test_recovery import OPEN, _auth
from tests.test_semantic import FakeJudge

PNG = b"\x89PNG\r\n\x1a\n"


@pytest.fixture(autouse=True)
def _prices(monkeypatch: pytest.MonkeyPatch) -> None:
    for provider in ("NVIDIA", "ANTHROPIC"):
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_OUT", "0")


def _key(tmp_path: Path) -> tuple[Path, rsa.RSAPrivateKey]:
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = private.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode()
    path = tmp_path / "sa.json"
    path.write_text(
        json.dumps(
            {
                "type": "service_account",
                "client_email": "ocr@example-project.iam.gserviceaccount.com",
                "private_key_id": "k1",
                "private_key": pem,
                "token_uri": "https://oauth2.googleapis.com/token",
            }
        )
    )
    return path, private


def _configure(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, cap: str = "1000") -> Path:
    creds, _ = _key(tmp_path)
    monkeypatch.setenv("ENGINE_CLOUD_OCR", "google")
    monkeypatch.setenv("ENGINE_DOCAI_PROJECT", "example-project")
    monkeypatch.setenv("ENGINE_DOCAI_PROCESSOR", "abc123")
    monkeypatch.setenv("ENGINE_DOCAI_CREDENTIALS", str(creds))
    monkeypatch.setenv("ENGINE_CLOUD_OCR_MONTHLY_PAGES", cap)
    monkeypatch.setenv("ENGINE_CLOUD_OCR_LEDGER", str(tmp_path / "pages.jsonl"))
    return creds


def _reply(layout: PageLayout, confidence: dict[str, float] | None = None) -> dict[str, Any]:
    """What a perfect Document AI read of the synthetic page returns (one token per word,
    normalized boxes); ``confidence`` lowers chosen words."""
    low = confidence or {}
    text, tokens = "", []
    for w in layout.words:
        start = len(text)
        text += w.text + " "
        anchor: dict[str, Any] = {"endIndex": str(start + len(w.text))}
        if start:  # proto3 JSON leaves a zero index out
            anchor["startIndex"] = str(start)
        x0, x1 = w.box.x0 / layout.width, w.box.x1 / layout.width
        top, bottom = w.box.top / layout.height, w.box.bottom / layout.height
        tokens.append(
            {
                "layout": {
                    "textAnchor": {"textSegments": [anchor]},
                    "confidence": low.get(w.text, 0.99),
                    "boundingPoly": {
                        "normalizedVertices": [
                            {"x": x0, "y": top},
                            {"x": x1, "y": top},
                            {"x": x1, "y": bottom},
                            {"x": x0, "y": bottom},
                        ]
                    },
                }
            }
        )
    return {"text": text, "pages": [{"pageNumber": 1, "tokens": tokens}]}


class InProcessDocAi:
    """CloudOcr's reading, in this process, with Document AI faked at the client."""

    name, version = "docai", "documentai-enterprise-ocr-default"

    def __init__(self, confidence: dict[str, float] | None = None) -> None:
        (self.layout,) = read_layouts(_pdf())
        self.confidence = confidence
        self.images: list[bytes] = []

    def read(self, pdf: bytes, pages: list[int]) -> OcrRead | None:
        reader = cloud_ocr_mod.DocAiOcr()

        def fake(png: bytes) -> dict[str, Any]:
            self.images.append(png)
            return _reply(self.layout, self.confidence)

        reader.client.read_image = fake  # type: ignore[method-assign]
        read = reader.read_pages(pdf, pages)
        return OcrRead(read, reader.rendition(pdf, read, MIN_OCR_CONFIDENCE))


def _run_scanned(ocr: Any) -> Any:
    scan = _scan(_pdf())
    return RecoveryPipeline(
        Engines(_blank_reader(), pdfplumber=PdfplumberTables(), judge=FakeJudge(), ocr=ocr),
        policy=OPEN,
    ).run(scan, _auth(scan))


# ------------------------------------------------------------------ off unless configured


def test_cloud_ocr_is_off_by_default_and_nothing_is_built(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _configure(monkeypatch, tmp_path)
    monkeypatch.delenv("ENGINE_CLOUD_OCR")
    assert cloud_ocr() is None and cloud_ocr_reader() is None
    monkeypatch.setenv("ENGINE_CLOUD_OCR", "yes")  # only "google" turns it on
    assert cloud_ocr_reader() is None


@pytest.mark.parametrize(
    ("var", "value"),
    [
        ("ENGINE_DOCAI_PROJECT", ""),
        ("ENGINE_DOCAI_PROCESSOR", ""),
        ("ENGINE_DOCAI_PROCESSOR", "abc/../x"),
        ("ENGINE_DOCAI_LOCATION", "asia"),
        ("ENGINE_DOCAI_CREDENTIALS", "/nonexistent/sa.json"),
        ("ENGINE_CLOUD_OCR_MONTHLY_PAGES", ""),
        ("ENGINE_CLOUD_OCR_MONTHLY_PAGES", "1001"),
        ("ENGINE_CLOUD_OCR_MONTHLY_PAGES", "0"),
        ("ENGINE_CLOUD_OCR_MONTHLY_PAGES", "lots"),
        ("ENGINE_CLOUD_OCR_LEDGER", ""),
    ],
)
def test_any_missing_or_unsafe_setting_means_no_cloud_ocr(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, var: str, value: str
) -> None:
    _configure(monkeypatch, tmp_path)
    assert cloud_ocr_reader() is not None
    monkeypatch.setenv(var, value)
    assert cloud_ocr_reader() is None


def test_the_page_cap_can_never_exceed_the_free_tier(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_CLOUD_OCR_LEDGER", "x")
    monkeypatch.setenv("ENGINE_CLOUD_OCR_MONTHLY_PAGES", "1000")
    assert cloud_ocr_pages() == (1000, "x")
    monkeypatch.setenv("ENGINE_CLOUD_OCR_MONTHLY_PAGES", "5000")
    assert cloud_ocr_pages() == (None, "cloud_ocr_page_cap_above_free_tier")


def test_the_sandbox_docai_reader_without_configuration_reads_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("ENGINE_DOCAI_PROJECT", raising=False)
    result = ocr_isolated(_scan(_pdf()), [1], reader_name="docai")
    assert result.pages is None and result.failure is ParseFailure.READER_ERROR


# ------------------------------------------------------------------ the page ledger


def test_every_read_reserves_its_pages_and_the_cap_refuses_before_anything_is_sent(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    sent: list[list[int]] = []

    def fake_isolated(pdf: bytes, pages: list[int], reader_name: str = "") -> OcrResult:
        assert reader_name == "docai"
        sent.append(pages)
        return OcrResult(None, ParseFailure.READER_ERROR, "ProviderError")

    monkeypatch.setattr(recovery_ocr, "ocr_isolated", fake_isolated)
    ledger = SpendLedger(tmp_path / "pages.jsonl", 3.0, daily=True, today=lambda: "2026-12")
    reader = CloudOcr("v", ledger)
    assert reader.read(b"%PDF", [1, 2]) is None  # failed: pages stay unread
    assert sent == [[1, 2]] and ledger.committed_usd() == 2.0  # a sent page counts
    assert reader.read(b"%PDF", [3, 4]) is None
    assert sent == [[1, 2]] and reader.refusal == "cloud_ocr_monthly_pages_used"
    next_month = SpendLedger(tmp_path / "pages.jsonl", 3.0, daily=True, today=lambda: "2027-01")
    assert next_month.committed_usd() == 0.0


# ------------------------------------------------------------------ the provider edge


def test_only_the_page_image_is_sent_with_no_paid_add_ons_and_a_signed_token(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    creds, private = _key(tmp_path)
    calls: list[tuple[str, dict[str, str], dict[str, Any], bool]] = []

    def fake_post(
        provider: str,
        url: str,
        headers: dict[str, str],
        body: dict[str, Any],
        *,
        form: bool = False,
        **_: Any,
    ) -> dict[str, Any]:
        assert provider == "docai"
        calls.append((url, headers, body, form))
        if url.endswith("/token"):
            return {"access_token": "t0k", "expires_in": 3600}
        return {"document": {"text": "", "pages": [{"tokens": []}]}}

    monkeypatch.setattr(docai, "post_json", fake_post)
    client = docai.DocAiClient(docai.DocAiConfig("example-project", "eu", "abc123", creds))
    client.read_image(PNG + b"image")
    client.read_image(PNG + b"image2")
    token_calls = [c for c in calls if c[0].endswith("/token")]
    process = [c for c in calls if c[0].endswith(":process")]
    assert len(token_calls) == 1 and len(process) == 2  # the token is reused
    url, _, body, form = token_calls[0]
    assert url == "https://oauth2.googleapis.com/token" and form
    signing_input, _, signature = body["assertion"].rpartition(".")
    pad = "=" * (-len(signature) % 4)
    private.public_key().verify(
        base64.urlsafe_b64decode(signature + pad),
        signing_input.encode(),
        padding.PKCS1v15(),
        hashes.SHA256(),
    )
    url, headers, body, form = process[0]
    assert url == (
        "https://eu-documentai.googleapis.com/v1/projects/example-project"
        "/locations/eu/processors/abc123:process"
    )
    assert headers == {"authorization": "Bearer t0k"} and not form
    assert set(body) == {"skipHumanReview", "rawDocument", "fieldMask"}  # no processOptions
    assert body["rawDocument"]["mimeType"] == "image/png"
    assert base64.b64decode(body["rawDocument"]["content"]) == PNG + b"image"
    assert "pages.image" not in body["fieldMask"]
    assert client.pages_sent == 2


def test_document_ai_tokens_become_ocr_words_in_points() -> None:
    reply = {
        "text": "Specialist $45\n",
        "pages": [
            {
                "dimension": {"width": 1000, "height": 2000, "unit": "pixels"},
                "tokens": [
                    {
                        "layout": {
                            "textAnchor": {"textSegments": [{"endIndex": "10"}]},
                            "confidence": 0.97,
                            "boundingPoly": {
                                "normalizedVertices": [{"x": 0.1, "y": 0.5}, {"x": 0.3, "y": 0.52}]
                            },
                        }
                    },
                    {  # pixel vertices, no confidence: doubtful
                        "layout": {
                            "textAnchor": {
                                "textSegments": [{"startIndex": "11", "endIndex": "15"}]
                            },
                            "boundingPoly": {"vertices": [{"x": 500, "y": 1000}, {"x": 600}]},
                        }
                    },
                    {"layout": {"textAnchor": {"textSegments": [{"endIndex": "10"}]}}},  # no box
                ],
            }
        ],
    }
    got = list(docai.words(reply, 612.0, 792.0))
    assert got[0][0] == "Specialist" and got[0][2] == 0.97
    assert got[0][1] == pytest.approx((61.2, 396.0, 183.6, 411.84))
    assert got[1][0] == "$45" and got[1][2] == 0.0
    assert got[1][1] == pytest.approx((306.0, 0.0, 367.2, 396.0))
    assert len(got) == 2
    with pytest.raises(ValueError, match="2 pages"):
        list(docai.words({"pages": [{}, {}]}, 1, 1))


# ------------------------------------------------------------------ the same checks


def test_the_page_image_goes_to_the_service_and_unread_ink_stays_doubtful() -> None:
    seen: list[tuple[bytes, float, float]] = []

    def nothing(png: bytes, width: float, height: float) -> list[Any]:
        seen.append((png, width, height))
        return []

    (page,) = read_pages(_scan(_pdf()), [1], cloud=nothing)
    assert len(seen) == 1 and seen[0][0].startswith(PNG) and seen[0][1:] == (612.0, 792.0)
    # the service read nothing: every bit of ink is an unread, doubtful word
    assert page.words and all(w.text == "" and w.confidence == 0.0 for w in page.words)
    assert len(page.h_rules) >= 3 and len(page.v_rules) >= 2  # found locally, as before
    assert isinstance(rendition(_scan(_pdf()), [page], MIN_OCR_CONFIDENCE), bytes)
    assert OcrPage.from_json(page.to_json()) == page


def test_a_scanned_table_read_by_document_ai_is_verified_by_the_same_checks(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _configure(monkeypatch, tmp_path)
    ocr = InProcessDocAi()
    result = _run_scanned(ocr)
    assert len(ocr.images) == 1  # the one scanned page, as an image
    assert result.layouts[0].ocr == "docai documentai-enterprise-ocr-default"
    fact = _specialist(result)
    assert fact is not None and fact.fact.value == "$45 copay/visit"
    assert fact.presentable_as_verified


@pytest.mark.parametrize("word", ["copay/visit", "Specialist"])
def test_a_word_document_ai_is_unsure_of_is_never_verified(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, word: str
) -> None:
    _configure(monkeypatch, tmp_path)
    fact = _specialist(_run_scanned(InProcessDocAi({word: MIN_OCR_CONFIDENCE - 0.01})))
    assert fact is None or (not fact.presentable_as_verified and OCR_DOUBT in fact.open_conditions)


def test_native_pages_are_never_sent_to_document_ai(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _configure(monkeypatch, tmp_path)
    ocr = InProcessDocAi()
    pdf = _pdf()
    result = RecoveryPipeline(
        Engines(_blank_reader(), pdfplumber=PdfplumberTables(), judge=FakeJudge(), ocr=ocr),
        policy=OPEN,
    ).run(pdf, _auth(pdf))
    assert ocr.images == [] and not result.layouts[0].ocr


def test_extract_uses_document_ai_only_when_configured(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from app.api import extract  # noqa: PLC0415

    built: list[Any] = []

    class StopError(Exception):
        pass

    def capture(primary: Any, **kw: Any) -> Any:
        built.append(kw["ocr"])
        raise StopError

    monkeypatch.setattr(extract, "Engines", capture)
    with pytest.raises(StopError):
        extract.extract_pdf(_pdf(), "p")
    assert type(built[-1]).__name__ == "SandboxOcr"
    _configure(monkeypatch, tmp_path)
    with pytest.raises(StopError):
        extract.extract_pdf(_pdf(), "p")
    assert isinstance(built[-1], CloudOcr) and built[-1].name == "docai"
