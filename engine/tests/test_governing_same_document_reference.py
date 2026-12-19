"""Same-document references (owner, batch b4 step 2): a row that points elsewhere in the
same PDF ("refer to the … section", "see page N") is located by the printed target and
the target's text is attached for the judge; a target that is not printed, is printed
twice, or is named as part of another document stays ``cross_reference_unresolved``.
Outside material (a URL, a phone number, "your plan document") is unchanged. Synthetic
pages only (P1-01, fail closed)."""

import io

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.layout import PageLayout, read_layouts
from app.recovery.governing import Governing, resolve, units

H = 792.0
BODY = "Rental or purchase requires prior authorization."


def _pdf(pages: list[list[tuple[float, float, str]]]) -> list[PageLayout]:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for page in pages:
        for x, y, s in page:
            c.drawString(x, H - y, s)
        c.showPage()
    c.save()
    return read_layouts(buf.getvalue())


def _doc(*extra: list[tuple[float, float, str]]) -> list[PageLayout]:
    """Page 1: the row. Page 2: the Durable Medical Equipment and Definitions sections."""
    return _pdf(
        [
            [(50, 100, "Durable medical equipment"), (300, 100, "20% coinsurance")],
            [
                (50, 100, "Durable Medical Equipment"),
                (50, 120, BODY),
                (50, 200, "Definitions"),
                (50, 220, "Coinsurance: your share of the cost of a covered service."),
            ],
            *extra,
        ]
    )


def _resolve(texts: list[str], layouts: list[PageLayout]) -> Governing:
    return resolve(
        texts=texts,
        label="Durable medical equipment",
        all_units=units(layouts),
        n_pages=len(layouts),
        page=1,
    )


def test_refer_to_the_section_is_located_and_its_text_attached() -> None:
    g = _resolve(
        ["20% coinsurance", "Refer to the Durable Medical Equipment section for details."], _doc()
    )
    assert g.conditions_add == ["cross_reference_located"]
    assert g.conditions_remove == ["cross_reference_unresolved"]
    assert g.context == [(2, "Durable Medical Equipment"), (2, BODY)]


def test_see_page_n_inside_the_document_stays_held() -> None:
    # owner b5 ("see page N": tighten) changed this rule: a page number alone attaches no
    # printed text for the judge, so the reference is not found (was: located)
    g = _resolve(["20% coinsurance", "See page 2 for rental rules."], _doc())
    assert g.conditions_add == [] and g.conditions_remove == [] and g.context == []


def test_a_page_the_document_does_not_have_stays_unresolved() -> None:
    g = _resolve(["20% coinsurance", "See page 9 for rental rules."], _doc())
    assert g.conditions_add == [] and g.conditions_remove == []


def test_a_section_that_is_not_printed_stays_unresolved() -> None:
    g = _resolve(["20% coinsurance", "Refer to the Hospice section for details."], _doc())
    assert g.conditions_add == [] and g.conditions_remove == [] and g.context == []


def test_a_heading_that_only_contains_the_name_is_not_the_section() -> None:
    g = _resolve(["20% coinsurance", "See Medical Equipment section."], _doc())
    assert g.conditions_add == [] and g.conditions_remove == [] and g.context == []


def test_a_section_printed_twice_apart_is_ambiguous_and_stays_unresolved() -> None:
    again: list[tuple[float, float, str]] = [
        (50, 100, "Durable Medical Equipment"),
        (50, 120, "Repairs are covered."),
    ]
    layouts = _doc([(50, 100, "Some other printed text.")], again)  # pages 2 and 4
    g = _resolve(["20% coinsurance", "See Durable Medical Equipment section."], layouts)
    assert g.conditions_add == [] and g.conditions_remove == [] and g.context == []


def test_a_section_of_another_document_is_not_this_documents_heading() -> None:
    for ref in (
        "See the Definitions section of the Certificate for the specific requirements.",
        "Refer to the Definitions section in your benefit handbook.",
    ):
        g = _resolve(["20% coinsurance", ref], _doc())
        assert g.conditions_add == [] and g.conditions_remove == [] and g.context == [], ref


def test_one_located_reference_does_not_clear_another_that_is_not_found() -> None:
    g = _resolve(
        ["20% coinsurance", "See Durable Medical Equipment section. See Hospice section."],
        _doc(),
    )
    assert g.conditions_remove == []  # Hospice is not printed: the row stays held
    assert "cross_reference_located" not in g.conditions_add
    assert (2, BODY) in g.context  # the located text still reaches the judge


def test_a_printed_page_counter_does_not_locate_a_reference() -> None:
    g = _resolve(["20% coinsurance", "See Hospice section.", "Plan SBC Page 2 of 2"], _doc())
    assert g.conditions_remove == []


def test_a_page_counter_alone_is_not_held_as_a_reference() -> None:
    g = _resolve(["20% coinsurance", "Plan SBC Page 2 of 2"], _doc())
    assert g.conditions_remove == ["cross_reference_unresolved"]  # unchanged: points nowhere


def test_outside_material_is_unchanged() -> None:
    for ref in (
        "See www.example.com for the drug list.",
        "See the Exclusions section of your plan document.",
        "Refer to your plan document for more information.",
    ):
        g = _resolve(["20% coinsurance", ref], _doc())
        assert g.conditions_add == ["external_reference"], ref
        assert g.conditions_remove == ["cross_reference_unresolved"], ref
        assert g.context == [], ref


def test_two_references_in_one_sentence_with_one_missing_stay_unresolved() -> None:
    for ref in (
        "See Durable Medical Equipment section and the Hospice section.",
        "See Durable Medical Equipment section and your preventive schedule.",
        "See Durable Medical Equipment section and page 9.",
    ):
        g = _resolve(["20% coinsurance", ref], _doc())
        assert g.conditions_remove == [] and g.conditions_add == [], ref


def test_a_page_counter_beside_a_real_reference_stays_unresolved() -> None:
    for ref in ("For more information see below.", "Refer to the Hospice section."):
        g = _resolve(["20% coinsurance", f"Plan SBC Page 2 of 2 {ref}"], _doc())
        assert g.conditions_remove == [] and g.conditions_add == [], ref


def test_a_page_or_chart_of_another_document_is_not_located_here() -> None:
    for ref in (
        "See page 2 of your certificate.",
        "See page 2 in the member guide.",
        "See the Durable Medical Equipment section under your member booklet.",
        "See the Durable Medical Equipment section within the evidence packet.",
        "See the Durable Medical Equipment section of a separate rider.",
    ):
        g = _resolve(["20% coinsurance", ref], _doc())
        assert g.conditions_remove == [] and g.conditions_add == [], ref
        assert g.context == [], ref


def test_a_reference_that_names_this_document_is_still_located() -> None:
    ref = "See the Durable Medical Equipment section of this summary for rental rules."
    g = _resolve(["20% coinsurance", ref], _doc())
    assert g.conditions_add == ["cross_reference_located"]
    # owner b5: the page form of it attaches no text and stays held (was: located)
    g = _resolve(["20% coinsurance", "See page 2 of this summary for rental rules."], _doc())
    assert g.conditions_add == [] and g.conditions_remove == []


def test_a_section_under_your_benefit_booklet_is_outside_material_never_located() -> None:
    g = _resolve(
        [
            "20% coinsurance",
            "See the Durable Medical Equipment section under your benefit booklet.",
        ],
        _doc(),
    )
    assert g.conditions_add == ["external_reference"]  # unchanged: a benefit booklet
    assert g.context == []
