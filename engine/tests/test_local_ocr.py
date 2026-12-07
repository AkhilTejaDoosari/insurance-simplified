"""Local OCR of scanned pages (app.recovery.ocr): the same checks on OCR words, and doubtful
OCR words never verify anything. Synthetic PDFs only (tests.test_reconcile._pdf, text
written here), rasterised in the test: no real document, no network, no model."""

import dataclasses
import io
from pathlib import Path
from typing import Any

import pypdfium2 as pdfium
import pytest
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.parsing import ocr
from app.parsing.ocr import (
    DOUBT_MARK,
    WORD_GAP_PT,
    OcrPage,
    OcrRule,
    OcrWord,
    _spaced,
    read_pages,
)
from app.reconcile.layout import (
    MIN_OCR_CONFIDENCE,
    UNREADABLE,
    PageLayout,
    ocr_layout,
    read_layouts,
)
from app.reconcile.verify import locate
from app.recovery.engines import PdfplumberTables
from app.recovery.identity import scanned_pages
from app.recovery.ocr import OCR_DOUBT, OcrRead, SandboxOcr, hold_doubtful
from app.recovery.pipeline import Engines, RecoveryPipeline, RecoveryResult
from app.schemas.common import Market
from app.schemas.document import Document, Page, ParserInfo
from tests.test_reconcile import _doc, _pdf
from tests.test_recovery import GOOD_SPECIALIST, NET, OPEN, FakeReader, _auth
from tests.test_semantic import FakeJudge


@pytest.fixture(autouse=True)
def _prices(monkeypatch: pytest.MonkeyPatch) -> None:
    for provider in ("NVIDIA", "ANTHROPIC"):
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_OUT", "0")


def _scan(pdf: bytes, dpi: int = 300) -> bytes:
    """Every page of ``pdf`` as an image only (no text layer): a scan."""
    src = pdfium.PdfDocument(pdf)
    out = pdfium.PdfDocument.new()
    for page in src:
        w, h = page.get_size()
        pil = page.render(scale=dpi / 72).to_pil().convert("L")
        jpeg = io.BytesIO()
        pil.save(jpeg, "JPEG", quality=90)
        jpeg.seek(0)
        new = out.new_page(w, h)
        img = pdfium.PdfImage.new(out)
        img.load_jpeg(jpeg, inline=False)
        img.set_matrix(pdfium.PdfMatrix().scale(w, h))
        new.insert_obj(img)
        new.gen_content()
    buf = io.BytesIO()
    out.save(buf)
    return buf.getvalue()


def _ocr_page_from(layout: PageLayout, confidence: dict[str, float] | None = None) -> OcrPage:
    """What a perfect OCR of the synthetic page returns; ``confidence`` lowers words."""
    low = confidence or {}
    return OcrPage(
        number=layout.number,
        width=layout.width,
        height=layout.height,
        words=tuple(
            OcrWord(w.text, (w.box.x0, w.box.top, w.box.x1, w.box.bottom), low.get(w.text, 0.99))
            for w in layout.words
        ),
        h_rules=tuple(OcrRule(r.at, r.a, r.b) for r in layout.h_rules),
        v_rules=tuple(OcrRule(r.at, r.a, r.b) for r in layout.v_rules),
    )


class FakeOcr:
    """Returns the synthetic page's own words as OCR (with chosen confidences), and the
    printed PDF as the readers' text twin."""

    name, version = "fake-ocr", "1"

    def __init__(self, confidence: dict[str, float] | None = None, fail: bool = False) -> None:
        self.confidence, self.fail = confidence, fail
        self.calls: list[list[int]] = []

    def read(self, pdf: bytes, pages: list[int]) -> OcrRead | None:
        self.calls.append(pages)
        if self.fail:
            return None
        (layout,) = read_layouts(_pdf())
        return OcrRead([_ocr_page_from(layout, self.confidence)], _pdf())


def _run(pdf: bytes, ocr: Any, reader: Any = None) -> RecoveryResult:
    reader = reader or FakeReader(_doc("opendataloader", [GOOD_SPECIALIST]))
    return RecoveryPipeline(Engines(reader, judge=FakeJudge(), ocr=ocr), policy=OPEN).run(
        pdf, _auth(pdf)
    )


def _specialist(result: RecoveryResult) -> Any:
    """The in-network specialist fact ("$45 copay/visit"), if the run produced it."""
    return next(
        (f for f in result.facts if f.fact.label == "Specialist visit" and "$45" in f.fact.value),
        None,
    )


# ------------------------------------------------------------------ layout


def test_a_doubtful_ocr_word_is_unreadable_and_never_matches() -> None:
    blank = PageLayout(1, 612, 792, [], image_cover=1.0)
    page = OcrPage(
        1,
        612,
        792,
        (
            OcrWord("Deductible", (40, 100, 90, 110), 0.99),
            OcrWord("$500", (200, 100, 225, 110), MIN_OCR_CONFIDENCE - 0.01),
            OcrWord("", (230, 100, 260, 110), 0.0),  # ink no text was read in
        ),
    )
    layout = ocr_layout(blank, page, "fake-ocr 1")
    assert layout.ocr == "fake-ocr 1"
    assert [w.text for w in layout.words] == ["Deductible", UNREADABLE, UNREADABLE]
    assert [w.doubtful for w in layout.words] == [False, True, True]
    assert locate(layout, "Deductible")
    assert locate(layout, "$500") == []  # a guessed value is never found on the page
    assert scanned_pages([layout]) == [1]  # still a scanned page, now with OCR words


def test_native_text_pages_never_go_to_ocr() -> None:
    ocr = FakeOcr()
    pdf = _pdf()
    result = _run(pdf, ocr)
    assert ocr.calls == []
    assert [w.text for w in result.layouts[0].words] == [w.text for w in read_layouts(pdf)[0].words]
    assert not result.layouts[0].ocr
    assert _specialist(result).presentable_as_verified  # unchanged


def test_two_ocr_words_stay_two_words_in_the_text_twin() -> None:
    # "deductibles" and "for" read 1 point apart: the twin keeps a reader's word gap
    a, b, c = _spaced([(36, 339, 92, 348), (93, 339, 110, 348), (36, 360, 92, 369)])
    assert b[0] - a[2] >= WORD_GAP_PT and a[0] == 36 and a[2] > 36 + 28
    assert b == (93, 339, 110, 348) and c == (36, 360, 92, 369)  # other line untouched


# ------------------------------------------------------------------ pipeline (fake OCR)


def test_a_scanned_page_is_verified_by_the_same_checks_on_its_ocr_words() -> None:
    scan = _scan(_pdf())
    assert read_layouts(scan)[0].words == []  # no text layer at all
    ocr = FakeOcr()
    result = _run(scan, ocr)
    assert ocr.calls == [[1]]
    assert result.layouts[0].ocr == "fake-ocr 1"
    fact = _specialist(result)
    assert fact is not None and fact.fact.value == "$45 copay/visit"
    assert fact.semantic_confirmed and fact.presentable_as_verified


@pytest.mark.parametrize("word", ["copay/visit", "Specialist", "Network"])
def test_a_doubtful_word_in_the_value_label_or_header_is_never_verified(word: str) -> None:
    result = _run(_scan(_pdf()), FakeOcr({word: MIN_OCR_CONFIDENCE - 0.05}))
    fact = _specialist(result)
    assert fact is None or not fact.presentable_as_verified


def test_a_value_on_an_ocr_page_is_held_when_its_cell_holds_a_doubtful_word() -> None:
    # the value is read with confidence, but "(You will pay the least)" sits in the header
    # cell's strip only; a doubtful word inside the value's own cell holds the fact
    (layout,) = read_layouts(_pdf())
    value = next(w for w in layout.words if w.text == "$45")
    stray = OcrWord(
        "x", (value.box.x1 + 30, value.box.top, value.box.x1 + 36, value.box.bottom), 0.1
    )
    page = _ocr_page_from(layout)
    page = OcrPage(
        page.number, page.width, page.height, (*page.words, stray), page.h_rules, page.v_rules
    )

    class StrayOcr(FakeOcr):
        def read(self, pdf: bytes, pages: list[int]) -> OcrRead | None:
            return OcrRead([page], _pdf())

    fact = _specialist(_run(_scan(_pdf()), StrayOcr()))
    assert fact is not None and OCR_DOUBT in fact.open_conditions
    assert not fact.presentable_as_verified


def test_a_doubt_mark_in_a_group_label_holds_the_fact() -> None:
    """The readers print a doubtful word as DOUBT_MARK in the text twin; a label the
    layout boxes do not cover (a group label) still keeps the fact from verified."""
    result = _run(_scan(_pdf()), FakeOcr())
    vf = _specialist(result)
    assert vf.presentable_as_verified and not hold_doubtful([vf], [], {1: result.layouts[0]})
    vf.fact = dataclasses.replace(vf.fact, group_labels=(f"{DOUBT_MARK} you visit a doctor",))
    assert hold_doubtful([vf], [], {1: result.layouts[0]}) == 1
    assert OCR_DOUBT in vf.open_conditions and not vf.presentable_as_verified
    native = _run(_pdf(), FakeOcr())  # printed pages: never touched
    vf = _specialist(native)
    vf.fact = dataclasses.replace(vf.fact, group_labels=(f"{DOUBT_MARK} you visit a doctor",))
    assert hold_doubtful([vf], [], {1: native.layouts[0]}) == 0


def test_ocr_that_fails_leaves_the_scanned_page_unread() -> None:
    result = _run(_scan(_pdf()), FakeOcr(fail=True))
    assert result.layouts[0].words == [] and not result.layouts[0].ocr
    assert _specialist(result) is None
    assert any(e.stage == "ocr" and e.status == "failed" for e in result.ledger.entries)


# ------------------------------------------------------------------ the real engine


def _blank_reader() -> FakeReader:
    page = Page(number=1, width=612, height=792, readable=False, text="")
    return FakeReader(
        Document(
            sha256="0" * 64,
            market=Market.US,
            currency="USD",
            language="en",
            parser=ParserInfo(name="opendataloader", version="test"),
            pages=[page],
        )
    )


def test_local_ocr_reads_the_scanned_synthetic_table() -> None:
    (page,) = read_pages(_scan(_pdf()), [1])
    sure = {w.text for w in page.words if w.confidence >= MIN_OCR_CONFIDENCE}
    assert {"Specialist", "$45", "copay/visit", "Urgent", "$90"} <= sure
    assert len(page.h_rules) >= 3 and len(page.v_rules) >= 2  # the drawn table grid


def test_light_print_on_a_dark_bar_is_read_and_the_bar_kept() -> None:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFillGray(0.3)
    c.rect(40, 700, 400, 20, stroke=0, fill=1)
    c.setFillGray(1.0)
    c.drawString(50, 706, "Common Medical Event")
    c.setFillGray(0.0)
    c.drawString(50, 680, "Specialist visit")
    c.save()
    (page,) = read_pages(_scan(buf.getvalue()), [1])
    sure = {w.text for w in page.words if w.confidence >= MIN_OCR_CONFIDENCE}
    assert {"Common", "Medical", "Event", "Specialist", "visit"} <= sure
    assert len(page.bands) == 1
    x0, top, x1, bottom = page.bands[0]
    assert abs(x0 - 40) < 2 and abs(x1 - 440) < 2 and abs(top - 72) < 2 and abs(bottom - 92) < 2


def test_a_scanned_table_is_verified_end_to_end_through_local_ocr() -> None:
    """Sandboxed OCR, pdfplumber on the text twin, the verifier on the OCR words, the
    code reading and a judge: the scanned value comes out verified, read by OCR."""
    scan = _scan(_pdf())
    result = RecoveryPipeline(
        Engines(
            _blank_reader(), pdfplumber=PdfplumberTables(), judge=FakeJudge(), ocr=SandboxOcr()
        ),
        policy=OPEN,
    ).run(scan, _auth(scan))
    assert result.layouts[0].ocr.startswith("rapidocr ")
    fact = _specialist(result)
    assert fact is not None and fact.fact.header.endswith(NET)
    assert fact.fact.value == "$45 copay/visit" and fact.presentable_as_verified


def test_onnxruntime_telemetry_is_off_in_the_image_and_before_ocr_loads() -> None:
    """onnxruntime >= 1.29 sends 1DS telemetry on Linux unless ORT_DISABLE_TELEMETRY is
    set: the engine image sets it, and the OCR reader sets it before onnxruntime loads."""
    dockerfile = (Path(__file__).resolve().parents[1] / "Dockerfile").read_text()
    assert "ENV ORT_DISABLE_TELEMETRY=1" in dockerfile
    source = Path(ocr.__file__).read_text()
    init = source[source.index("def __init__(self) -> None:") :]
    assert init.index('os.environ["ORT_DISABLE_TELEMETRY"] = "1"') < init.index(
        "from rapidocr import"
    )
