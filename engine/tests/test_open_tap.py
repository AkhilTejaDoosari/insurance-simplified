"""Open the tap (owner 2026-12-09): every page goes to a reader; table pages to the table
reader with their image, plain pages to the text model. Synthetic PDF, fake models."""

import io
from typing import Any

import pytest
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.api.extract import extract_pdf
from app.parsing.base import sha256
from app.reconcile.layout import read_layouts
from app.recovery.budget import Price, price_from_env
from app.recovery.pipeline import RecoveryPipeline
from app.recovery.policy import CloudAuthorization, DocumentClass
from tests.test_claude_text_recovery import ALLOW
from tests.test_text_page_images import Reader

H = letter[1]


def _pdf(title: str = "") -> bytes:
    """Page 1: prose, no table. Page 2: a ruled table with a header row."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    if title:
        c.setFont("Helvetica", 7)
        c.drawString(36, H - 30, title)
    c.setFont("Helvetica", 10)
    for i, line in enumerate(
        (
            "This plan helps pay for covered medical care while you study abroad.",
            "Read every section carefully and keep this brochure with your papers.",
            "Claims must be filed within ninety days of the date of service.",
        )
    ):
        c.drawString(60, H - 100 - 16 * i, line)
    c.showPage()
    for y in (100, 130, 160, 190):
        c.line(40, H - y, 500, H - y)
    for x in (40, 240, 500):
        c.line(x, H - 100, x, H - 190)
    for y, a, b in (
        (115, "Benefit", "Plan pays"),
        (145, "Deductible per policy year", "$500 per year"),
        (175, "Coinsurance after deductible", "20% of covered charges"),
    ):
        c.drawString(44, H - y, a)
        c.drawString(244, H - y, b)
    c.showPage()
    c.save()
    return buf.getvalue()


PDF = _pdf()
AUTH = CloudAuthorization(
    sha256(PDF), DocumentClass.CUSTOMER, frozenset({"anthropic"}), "caller_consent"
)


class Sonnet(Reader):
    model = "claude-sonnet-5-5"


@pytest.fixture(autouse=True)
def env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_IN", "0.10")
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_OUT", "0.50")
    monkeypatch.delenv("ENGINE_DOCUMENT_COST_CAP_USD", raising=False)
    monkeypatch.setenv("ENGINE_TEXT_PAGE_IMAGES", "1")
    monkeypatch.setenv("ENGINE_READ_ALL_PAGES", "1")


def _read(sonnet: Reader | None = None, pdf: bytes = PDF) -> tuple[Reader, dict[str, set[int]]]:
    haiku, ledgers = Reader(), list[Any]()
    auth = (
        AUTH
        if pdf is PDF
        else CloudAuthorization(
            sha256(pdf), DocumentClass.CUSTOMER, frozenset({"anthropic"}), "caller_consent"
        )
    )
    extract_pdf(
        pdf,
        "plan-a",
        auth,
        text_model=haiku,
        policy=ALLOW,
        table_text=sonnet,
        on_ledger=ledgers.append,
    )
    pages: dict[str, set[int]] = {}
    for e in ledgers[0].entries:
        if e.stage == "text" and e.status == "ok":
            pages.setdefault(e.version, set()).update(e.pages)
    return haiku, pages


def test_the_fixture_has_one_plain_and_one_table_page() -> None:
    assert [(lay.ruled, len(lay.words) >= 10) for lay in read_layouts(PDF)] == [
        (False, True),
        (True, True),
    ]


def test_table_pages_go_to_the_table_reader_with_images_plain_pages_to_the_text_model() -> None:
    sonnet = Sonnet()
    haiku, pages = _read(sonnet)
    assert pages == {"claude-haiku-5-5": {1}, "claude-sonnet-5-5": {2}}
    assert sonnet.calls and all(len(images) == 1 for _, images in sonnet.calls)
    assert haiku.calls and all(not images for _, images in haiku.calls)


def test_without_a_table_reader_every_page_goes_to_the_text_model() -> None:
    _, pages = _read()
    assert pages == {"claude-haiku-5-5": {1, 2}}


def test_off_the_table_reader_is_never_called(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ENGINE_READ_ALL_PAGES")
    sonnet = Sonnet()
    _read(sonnet)
    assert not sonnet.calls


def test_a_model_price_overrides_its_provider_price(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_CLAUDE_SONNET_5_5_IN", "2")
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_CLAUDE_SONNET_5_5_OUT", "10")
    assert price_from_env("anthropic", "claude-sonnet-5-5") == Price(2.0, 10.0)
    assert price_from_env("anthropic", "claude-haiku-5-5") == Price(0.10, 0.50)
    assert price_from_env("anthropic") == Price(0.10, 0.50)


def test_the_table_reader_is_charged_at_its_own_price(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_CLAUDE_SONNET_5_5_IN", "2")
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_CLAUDE_SONNET_5_5_OUT", "10")
    ledgers: list[Any] = []
    extract_pdf(
        PDF,
        "plan-a",
        AUTH,
        text_model=Reader(),
        policy=ALLOW,
        table_text=Sonnet(),
        on_ledger=ledgers.append,
    )
    cost = {e.version: e.cost_usd for e in ledgers[0].entries if e.stage == "text"}
    # Usage(6_000, 1_500) at $2/$10 vs Usage(4_000, 1_500) at $0.10/$0.50 per MTok
    assert cost["claude-sonnet-5-5"] == pytest.approx(6_000 * 2e-6 + 1_500 * 10e-6)
    assert cost["claude-haiku-5-5"] == pytest.approx(4_000 * 0.1e-6 + 1_500 * 0.5e-6)


def test_a_c_section_is_not_a_cross_reference() -> None:
    from app.recovery.restrictions import CROSS_REFERENCE  # noqa: PLC0415

    assert not CROSS_REFERENCE.search("Includes C-section and vaginal delivery")
    assert CROSS_REFERENCE.search("See the Excluded Services section")
    assert CROSS_REFERENCE.search("Benefits are listed in section 4")


def test_an_sbc_keeps_the_main_path_the_tap_is_for_brochures() -> None:
    """Owner 2026-12-10: the open tap lowered SBC coverage; an SBC is read as on main
    (gap pages only, no table reader), whatever the tap settings."""
    sbc = _pdf("Summary of Benefits and Coverage: What this Plan Covers & What You Pay for")
    sonnet = Sonnet()
    _, pages = _read(sonnet, sbc)
    assert not sonnet.calls
    assert "claude-sonnet-5-5" not in pages


def test_an_sbc_runs_with_mains_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    """No page images, no every-page read for an SBC; a brochure keeps both."""
    seen: list[Any] = []

    def spy(*args: Any, **kwargs: Any) -> Any:
        seen.append(kwargs["limits"])
        return RecoveryPipeline(*args, **kwargs)

    monkeypatch.setattr("app.api.extract.RecoveryPipeline", spy)
    _read(
        Sonnet(), _pdf("Summary of Benefits and Coverage: What this Plan Covers & What You Pay for")
    )
    _read(Sonnet())
    sbc, brochure = seen
    assert (sbc.text_page_images, sbc.read_all_pages) == (False, False)
    assert (brochure.text_page_images, brochure.read_all_pages) == (True, True)
