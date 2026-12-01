"""WP6 rest: the plan family's printed name and the document's kind, proven from the page.

* Family name: an SBC's name is the header the federal form prints between its title and
  its first paragraph (left of "Coverage for:"); any other document's name is its cover
  title (the largest print on its first page), only when the same words are printed again
  elsewhere in the document. Otherwise the family gets the neutral name "Plan in this
  document", labelled not from the document - never a guessed name.
* Kind: SBC (the form's title), certificate or ID card (a short document titled so),
  international student plan (a visa class, visa holders or international students on the
  first page), travel medical plan (travel, trips, abroad), marketing brochure (a cover
  title and nothing else), else unknown. Scanned pages (an image, no text layer) are
  detected separately.

Pages use made-up words; each test fails with its rule turned off.
"""

import io
from collections.abc import Sequence

import pytest
from PIL import Image
from pydantic import ValidationError
from reportlab.lib.pagesizes import letter
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from app.api.extract import extract_pdf
from app.reconcile.layout import Box, read_layouts
from app.recovery.identity import NEUTRAL_FAMILY_NAME, classify, family_name, scanned_pages
from app.recovery.present import page_text
from app.schemas.document import ParserInfo, TextSpan
from app.schemas.extraction import (
    DocumentClassification,
    DocumentKind,
    Extraction,
    KindRule,
)
from app.schemas.facts import Evidence
from app.schemas.plans import DocumentFamily, FamilyNameRule, NameSource

H = letter[1]
Word = tuple[float, float, str, float]  # x, baseline y (top-down), text, font size
IMAGE = "<image>"  # a full-page picture (a scanned page)


def _doc(*pages: Sequence[Word]) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for words in pages:
        for x, y, s, size in words:
            if s == IMAGE:
                pic = ImageReader(Image.new("RGB", (20, 20), "gray"))
                c.drawImage(pic, 0, 0, width=letter[0], height=H)
                continue
            c.setFont("Helvetica", size)
            c.drawString(x, H - y, s)
        c.showPage()
    c.save()
    return buf.getvalue()


def _body(y0: float, *lines: str) -> list[Word]:
    return [(50, y0 + 14 * i, line, 9) for i, line in enumerate(lines)]


SBC_TITLE: list[Word] = [
    (36, 30, "Summary of Benefits and Coverage: What this Plan Covers & What You Pay for", 7),
    (300, 30, "Covered Services", 7),
    (420, 30, "Coverage Period: 01/01/2030 - 12/31/2030", 7),
]
SBC_PARAGRAPH = _body(
    90,
    "The Summary of Benefits and Coverage (SBC) document will help you choose a health plan.",
    "Important Questions Answers Why This Matters:",
    "What is the overall deductible? $900 per person each year.",
)


def _sbc(*header: Word, extra: Sequence[Word] = ()) -> bytes:
    return _doc([*SBC_TITLE, *header, *SBC_PARAGRAPH, *extra], _body(40, *["Lorem ipsum."] * 12))


def _printed(pdf: bytes, page: int, span: TextSpan) -> str:
    layout = read_layouts(pdf)[page - 1]
    return page_text(layout)[span.start : span.end]


# ------------------------------------------------------------------ 1. family name


def test_an_sbc_name_is_its_header_left_of_coverage_for() -> None:
    pdf = _sbc(
        (36, 50, "Acme Mutual: Bluebird Silver 1000", 9),
        (400, 50, "Coverage for: Individual | Plan Type: PPO", 9),
    )
    name = family_name(read_layouts(pdf))
    assert name is not None
    assert (name.text, name.rule, name.page) == (
        "Acme Mutual: Bluebird Silver 1000",
        FamilyNameRule.SBC_HEADER,
        1,
    )


def test_an_sbc_name_on_two_header_lines_keeps_both_and_never_the_coverage_for_words() -> None:
    pdf = _sbc(
        (36, 50, "Acme Mutual", 9),
        (400, 50, "Coverage for: Individual + Family | Plan Type: HMO", 9),
        (36, 64, "Acme Bluebird Gold 250", 9),
    )
    name = family_name(read_layouts(pdf))
    assert name is not None
    assert name.text == "Acme Mutual Acme Bluebird Gold 250"
    assert len(name.rows) == 2


def test_an_sbc_name_keeps_the_signs_it_prints() -> None:
    # "+" and "&" have no comparison form (the verifier never reads them) but are printed
    pdf = _sbc(
        (36, 50, "Quillon Silver Zero + Vision & Fitness", 9),
        (400, 50, "Coverage for: Individual | Plan Type: HMO", 9),
    )
    name = family_name(read_layouts(pdf))
    assert name is not None
    assert name.text == "Quillon Silver Zero + Vision & Fitness"


def test_an_sbc_header_with_no_name_has_no_printed_name() -> None:
    pdf = _sbc((400, 50, "Coverage for: Individual | Plan Type: PPO", 9))
    assert family_name(read_layouts(pdf)) is None


FILLER = ["Lorem ipsum dolor sit amet, consectetur adipiscing elit."] * 3


def _cover(title: Sequence[Word], *body: str, more: Sequence[str] = ()) -> bytes:
    return _doc(
        [*title, *_body(400, *body, *FILLER)], _body(40, *more, *["Lorem ipsum dolor."] * 12)
    )


def test_a_cover_title_printed_again_in_the_document_is_the_family_name() -> None:
    pdf = _cover(
        [(60, 80, "Zephyr Roamer", 30)],
        "Who may enrol in the plan?",
        more=["The Zephyr Roamer plan pays for care away from home."],
    )
    name = family_name(read_layouts(pdf))
    assert name is not None
    assert (name.text, name.rule, name.page) == ("Zephyr Roamer", FamilyNameRule.COVER_TITLE, 1)


def test_a_cover_title_printed_nowhere_else_is_not_taken_as_the_name() -> None:
    # a slogan in large print is not a plan name: the name must be printed again
    pdf = _cover([(60, 80, "Care that travels", 30)], "Who may enrol in the plan?")
    assert family_name(read_layouts(pdf)) is None


def test_a_letter_spaced_two_line_title_reads_as_its_words() -> None:
    title = [
        *((60 + 45 * i, 80, ch, 40) for i, ch in enumerate("QUILL")),
        *((60 + 40 * i, 122, ch, 32) for i, ch in enumerate("PASS")),
    ]
    pdf = _cover(title, "Short-term cover.", more=["WHY QUILL PASS?"])
    name = family_name(read_layouts(pdf))
    assert name is not None
    assert name.text == "QUILL PASS"
    assert len(name.rows) == 2


def test_a_line_under_the_title_joins_it_only_when_printed_again_with_it() -> None:
    title = [(60, 80, "Zephyr Roamer", 30), (60, 104, "2030 - 2031", 20)]
    pdf = _cover(title, "Who may enrol?", more=["2030-2031 Zephyr Roamer summary"])
    name = family_name(read_layouts(pdf))
    assert name is not None
    assert name.text == "Zephyr Roamer"


def test_plain_text_with_no_display_title_has_no_name() -> None:
    pdf = _doc(_body(40, "Zephyr Roamer", "The Zephyr Roamer plan pays for care."))
    assert family_name(read_layouts(pdf)) is None


# ------------------------------------------------------------------ 2. document kind


def _kind(pdf: bytes) -> tuple[DocumentKind, KindRule, str]:
    k = classify(read_layouts(pdf))
    layout = read_layouts(pdf)[k.page - 1] if k.page else None
    words = " ".join(w.text for w in layout.words if _inside(w.box, k.rows)) if layout else ""
    return k.kind, k.rule, words


def _inside(box: Box, rows: Sequence[tuple[float, float, float, float]]) -> bool:
    cx, cy = box.cx, (box.top + box.bottom) / 2
    return any(x0 - 1 <= cx <= x1 + 1 and t - 1 <= cy <= b + 1 for x0, t, x1, b in rows)


def test_the_sbc_form_title_makes_an_sbc() -> None:
    pdf = _sbc((36, 50, "Acme: J1 Visa Plan for international students", 9))
    kind, rule, words = _kind(pdf)
    assert (kind, rule) == (DocumentKind.SBC, KindRule.SBC_FORM_TITLE)
    assert words.startswith("Summary of Benefits and Coverage")


def test_a_short_document_titled_id_card_is_a_certificate_or_id_card() -> None:
    pdf = _doc([(60, 60, "Member ID Card", 20), *_body(120, "F-1 visa holders: show this card.")])
    kind, rule, words = _kind(pdf)
    assert (kind, rule) == (DocumentKind.CERTIFICATE_OR_ID_CARD, KindRule.CERTIFICATE_TITLE)
    assert words == "Member ID Card"


def test_a_long_document_titled_certificate_is_read_as_its_plan() -> None:
    pages = [
        [(60, 60, "Certificate of Insurance", 20), *_body(120, "For F-1 visa holders.")],
        _body(40, "Lorem ipsum."),
        _body(40, "Lorem ipsum."),
    ]
    kind, _, _ = _kind(_doc(*pages))
    assert kind is DocumentKind.INTERNATIONAL_STUDENT


@pytest.mark.parametrize(
    "line,words",
    [
        ("Cover for F-1 and J-1 visa holders and dependents.", "F-1 and J-1 visa"),
        ("Open to all international students on campus.", "international students"),
        ("Insurance for F and J Visa Holders", "F and J Visa"),
    ],
)
def test_a_visa_class_or_international_students_on_page_one_is_a_student_plan(
    line: str, words: str
) -> None:
    pdf = _doc([(60, 60, "Quillon Scholar", 28), *_body(120, line, "Trips home are covered.")])
    kind, rule, got = _kind(pdf)
    assert (kind, rule) == (DocumentKind.INTERNATIONAL_STUDENT, KindRule.STUDENT_WORDS)
    assert words in got


@pytest.mark.parametrize(
    "line", ["Cover while you travel overseas.", "Study abroad cover.", "It covers multiple trips."]
)
def test_travel_words_on_page_one_make_a_travel_medical_plan(line: str) -> None:
    pdf = _doc([(60, 60, "Zephyr Roamer", 28), *_body(120, line, "A visa letter is free.")])
    kind, rule, _ = _kind(pdf)
    assert (kind, rule) == (DocumentKind.TRAVEL_MEDICAL, KindRule.TRAVEL_WORDS)


def test_a_cover_title_with_no_plan_words_is_a_marketing_brochure() -> None:
    pdf = _doc([(60, 60, "Bright Futures", 28), *_body(120, "Good care for good people.")])
    kind, rule, words = _kind(pdf)
    assert (kind, rule) == (DocumentKind.MARKETING_BROCHURE, KindRule.COVER_TITLE)
    assert words == "Bright Futures"


def test_plain_text_with_nothing_to_go_on_is_unknown() -> None:
    k = classify(read_layouts(_doc(_body(40, "Good care for good people.", "Lorem ipsum."))))
    assert (k.kind, k.rule, k.rows) == (DocumentKind.UNKNOWN, KindRule.NO_RULE, ())


def test_image_pages_are_scanned_and_a_blank_page_is_not() -> None:
    pdf = _doc([(0, 0, IMAGE, 9)], [], _body(40, *["Lorem ipsum dolor sit."] * 12))
    assert scanned_pages(read_layouts(pdf)) == [1]
    whole = _doc([(0, 0, IMAGE, 9)], [(0, 0, IMAGE, 9)])
    k = classify(read_layouts(whole))
    assert scanned_pages(read_layouts(whole)) == [1, 2]
    assert (k.kind, k.rule) == (DocumentKind.UNKNOWN, KindRule.NO_TEXT_LAYER)


# ------------------------------------------------------------------ 3. on the contract


def test_extraction_carries_the_family_with_printed_evidence_and_the_kind() -> None:
    pdf = _sbc(
        (36, 50, "Acme Mutual: Bluebird Silver 1000", 9),
        (400, 50, "Coverage for: Individual | Plan Type: PPO", 9),
    )
    x = extract_pdf(pdf, "p")
    fam, kind = x.plan_family, x.document_class
    assert fam is not None and kind is not None
    assert (fam.name, fam.name_source, fam.rule) == (
        "Acme Mutual: Bluebird Silver 1000",
        NameSource.DOCUMENT,
        FamilyNameRule.SBC_HEADER,
    )
    assert [_printed(pdf, e.page, e.value_span) for e in fam.evidence] == [fam.name]
    assert fam.level_ids == []
    assert kind.kind is DocumentKind.SBC and not kind.scanned and kind.scanned_pages == []
    assert _printed(pdf, 1, kind.evidence[0].value_span).startswith("Summary of Benefits")


def test_extraction_without_a_printed_name_says_so_and_never_invents_one() -> None:
    pdf = _doc(_body(40, "Good care for good people.", *["Lorem ipsum dolor."] * 12))
    x = extract_pdf(pdf, "p")
    assert x.plan_family is not None and x.document_class is not None
    assert (x.plan_family.name, x.plan_family.name_source, x.plan_family.evidence) == (
        NEUTRAL_FAMILY_NAME,
        NameSource.NOT_FROM_DOCUMENT,
        [],
    )
    assert x.document_class.kind is DocumentKind.UNKNOWN


def test_the_family_lists_the_documents_printed_levels() -> None:
    page = [
        (60, 60, "Zephyr Roamer", 28),
        *_body(110, "The Zephyr Roamer plan covers trips abroad."),
        (160, 200, "Standard Plan", 9),
        (360, 200, "Platinum Plan", 9),
        (57, 230, "Scans", 9),
        (160, 230, "$900 per visit", 9),
        (360, 230, "$1,200 per visit", 9),
    ]
    x = extract_pdf(_doc(page), "p")
    assert x.plan_family is not None and x.plan_family.name == "Zephyr Roamer"
    assert len(x.plan_levels) == 2
    assert x.plan_family.level_ids == [lvl.id for lvl in x.plan_levels]


SHA = "a" * 64
OTHER = "b" * 64


def _ev(sha: str = SHA) -> Evidence:
    return Evidence(document_sha256=sha, page=1, value_span=TextSpan(page=1, start=0, end=4))


def test_a_name_not_from_the_document_is_always_the_neutral_name() -> None:
    with pytest.raises(ValidationError, match="neutral"):
        DocumentFamily(
            id="fam-1",
            name="Acme Gold",
            name_source=NameSource.NOT_FROM_DOCUMENT,
            rule=FamilyNameRule.NONE,
        )
    with pytest.raises(ValidationError, match="evidence"):
        DocumentFamily(
            id="fam-1",
            name=NEUTRAL_FAMILY_NAME,
            name_source=NameSource.NOT_FROM_DOCUMENT,
            rule=FamilyNameRule.NONE,
            evidence=[_ev()],
        )


def test_a_name_from_the_document_needs_its_printed_words() -> None:
    with pytest.raises(ValidationError, match="evidence"):
        DocumentFamily(
            id="fam-1",
            name="Acme",
            name_source=NameSource.DOCUMENT,
            rule=FamilyNameRule.COVER_TITLE,
        )
    with pytest.raises(ValidationError, match="rule"):
        DocumentFamily(
            id="fam-1",
            name="Acme",
            name_source=NameSource.DOCUMENT,
            rule=FamilyNameRule.NONE,
            evidence=[_ev()],
        )


def test_a_kind_needs_the_printed_words_that_decided_it() -> None:
    with pytest.raises(ValidationError, match="evidence"):
        DocumentClassification(kind=DocumentKind.SBC, rule=KindRule.SBC_FORM_TITLE)
    with pytest.raises(ValidationError, match="rule"):
        DocumentClassification(kind=DocumentKind.SBC, rule=KindRule.TRAVEL_WORDS, evidence=[_ev()])
    with pytest.raises(ValidationError, match="scanned"):
        DocumentClassification(
            kind=DocumentKind.TRAVEL_MEDICAL,
            rule=KindRule.TRAVEL_WORDS,
            evidence=[_ev()],
            scanned=True,
            scanned_pages=[1],
        )


def _extraction(**kw: object) -> Extraction:
    return Extraction(
        document_sha256=SHA,
        pages=2,
        parser=ParserInfo(name="t", version="1"),
        facts=[],
        **kw,
    )


def test_the_extraction_rejects_a_family_or_kind_from_another_document() -> None:
    fam = DocumentFamily(
        id="fam-1",
        name="Acme",
        name_source=NameSource.DOCUMENT,
        rule=FamilyNameRule.COVER_TITLE,
        evidence=[_ev(OTHER)],
    )
    with pytest.raises(ValidationError, match="this document"):
        _extraction(plan_family=fam)
    kind = DocumentClassification(
        kind=DocumentKind.SBC, rule=KindRule.SBC_FORM_TITLE, evidence=[_ev(OTHER)]
    )
    with pytest.raises(ValidationError, match="this document"):
        _extraction(document_class=kind)


def test_the_extraction_rejects_a_family_that_drops_or_invents_a_level() -> None:
    fam = DocumentFamily(
        id="fam-1",
        name="Acme",
        name_source=NameSource.DOCUMENT,
        rule=FamilyNameRule.COVER_TITLE,
        evidence=[_ev()],
        level_ids=["lvl-x"],
    )
    with pytest.raises(ValidationError, match="levels"):
        _extraction(plan_family=fam)


def test_the_extraction_rejects_scanned_pages_that_do_not_add_up() -> None:
    kind = DocumentClassification(
        kind=DocumentKind.UNKNOWN, rule=KindRule.NO_TEXT_LAYER, scanned=True, scanned_pages=[1]
    )
    with pytest.raises(ValidationError, match="scanned"):
        _extraction(document_class=kind)
    bad = DocumentClassification(
        kind=DocumentKind.UNKNOWN, rule=KindRule.NO_RULE, scanned_pages=[3]
    )
    with pytest.raises(ValidationError, match="page"):
        _extraction(document_class=bad)
