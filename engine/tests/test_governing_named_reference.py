"""A named chart/table/list in the same document ("See the Common Medical Events chart
below", the federal SBC form's wording) is located by its printed label, on synthetic
pages; ambiguous, missing or outside targets stay open (P1-01, fail closed)."""

import io

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.layout import PageLayout, read_layouts
from app.recovery.governing import Governing, resolve, units

H = 792.0
REF = "See the Common Medical Events chart below for your costs for services this plan covers."


def _pdf(pages: list[list[tuple[float, float, str]]]) -> list[PageLayout]:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for page in pages:
        for x, y, s in page:
            c.drawString(x, H - y, s)
        c.showPage()
    c.save()
    return read_layouts(buf.getvalue())


def _chart_doc(header_pages: tuple[int, ...] = (2, 3)) -> list[PageLayout]:
    """Page 1: questions and a prose sentence. The chart's header cell is printed on each
    page in ``header_pages``, with a second header cell beside it and one row below."""
    pages: list[list[tuple[float, float, str]]] = [
        [
            (50, 100, "What is the overall deductible?"),
            (300, 100, REF),
            (50, 200, "Wellness Program activities offered by your employer can lower"),
            (50, 212, "the costs in these examples when you take part in them."),
        ]
    ]
    for n in range(2, max(header_pages) + 1):
        page: list[tuple[float, float, str]] = [
            (50, 400, f"Some other printed text on page {n} of the form.")
        ]
        if n in header_pages:
            page += [
                (50, 100, "Common Medical Event"),
                (300, 100, "Services You May Need"),
                (50, 140, "If you visit a health care provider's office or clinic"),
            ]
        pages.append(page)
    return _pdf(pages)


def _resolve(text: str, layouts: list[PageLayout], page: int | None = 1) -> Governing:
    return resolve(
        texts=["$0", text],
        label="What is the overall deductible?",
        all_units=units(layouts),
        n_pages=len(layouts),
        page=page,
    )


def test_a_named_chart_below_is_located_with_its_header() -> None:
    g = _resolve(REF, _chart_doc())  # the header repeats on pages 2 and 3: one chart
    assert g.conditions_add == ["cross_reference_located"]
    assert g.conditions_remove == ["cross_reference_unresolved"]
    assert g.context[0] == (2, "Common Medical Event")


def test_a_named_chart_starting_on_its_page_is_located_and_on_another_page_is_not() -> None:
    layouts = _chart_doc()
    on2 = _resolve("See the Common Medical Events chart starting on page 2.", layouts, None)
    assert on2.context[0] == (2, "Common Medical Event")
    on3 = _resolve("See the Common Medical Events chart starting on page 3.", layouts, None)
    assert on3.context == []  # page 3 is a continuation, not where the chart starts
    # owner b5 ("see page N": tighten) changed this rule: the stated page alone is not the
    # chart, nothing is attached for the judge, so the reference stays held (was: located)
    assert on3.conditions_add == [] and on3.conditions_remove == []


def test_two_separate_matches_are_ambiguous_and_stay_unresolved() -> None:
    g = _resolve(REF, _chart_doc(header_pages=(2, 4)))  # page 3 between them: not one chart
    assert g.conditions_add == [] and g.conditions_remove == [] and g.context == []


def test_the_wrong_direction_or_an_unknown_page_stays_unresolved() -> None:
    layouts = _chart_doc()
    above = _resolve(REF.replace("below", "above"), layouts)
    assert above.conditions_remove == [] and above.context == []
    unknown = _resolve(REF, layouts, page=None)
    assert unknown.conditions_remove == [] and unknown.context == []


def test_a_name_printed_only_inside_a_sentence_is_not_a_target() -> None:
    g = _resolve("See the Wellness Program list below for details.", _chart_doc())
    assert g.conditions_add == [] and g.conditions_remove == [] and g.context == []


def test_a_name_not_printed_in_the_document_stays_unresolved() -> None:
    g = _resolve("Please refer to your preventive schedule for more.", _chart_doc())
    assert g.conditions_add == [] and g.conditions_remove == [] and g.context == []


def test_outside_material_is_unchanged_even_beside_a_located_chart() -> None:
    g = _resolve(REF + " Or call 1-800-555-0100.", _chart_doc())
    assert g.conditions_add == ["external_reference"]
    assert g.conditions_remove == ["cross_reference_unresolved"]
