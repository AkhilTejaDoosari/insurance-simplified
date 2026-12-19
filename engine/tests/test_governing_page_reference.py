"""A same-document reference counts as found only when the referenced text is attached to
the fact and reaches the judge (owner, batch b5, "see page N": tighten). A bare page
number ("see page 3", "see the chart starting on page 2") names no printed text beyond the
page, so nothing is attached and the value stays held (``cross_reference_unresolved``);
attaching an arbitrary block of that page would not be proof. A section or a named chart
the code finds keeps its rule: its printed text is attached and is in the judge's
request. Synthetic pages only (P1-01, fail closed)."""

import io
import json
from typing import Any

import pytest
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.layout import PageLayout, read_layouts
from app.recovery.governing import Governing, resolve, units
from app.recovery.pipeline import Engines, RecoveryPipeline
from app.recovery.restrictions import OpenCondition, VerifiedFact
from tests.test_reconcile import NETWORK, _doc
from tests.test_recovery import OPEN, FakeReader, _auth
from tests.test_semantic import FakeJudge

H = 792.0
XREF = OpenCondition.CROSS_REFERENCE
HEADING = "Specialist Rules"
BODY = "A referral is required before the first specialist visit."


@pytest.fixture(autouse=True)
def _prices(monkeypatch: pytest.MonkeyPatch) -> None:
    for provider in ("NVIDIA", "ANTHROPIC"):
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_OUT", "0")


# ------------------------------------------------------------------ the locator


def _layouts(pages: list[list[tuple[float, float, str]]]) -> list[PageLayout]:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for page in pages:
        for x, y, s in page:
            c.drawString(x, H - y, s)
        c.showPage()
    c.save()
    return read_layouts(buf.getvalue())


def _three_pages() -> list[PageLayout]:
    """Page 1: the row. Page 2: a heading and its rule. Page 3: other printed text."""
    return _layouts(
        [
            [(50, 100, "Specialist visit"), (300, 100, "$45 copay/visit")],
            [(50, 100, HEADING), (50, 120, BODY)],
            [(50, 100, "Some other printed text on the third page of the form.")],
        ]
    )


def _resolve(ref: str, layouts: list[PageLayout]) -> Governing:
    return resolve(
        texts=["$45 copay/visit", ref],
        label="Specialist visit",
        all_units=units(layouts),
        n_pages=len(layouts),
        page=1,
    )


@pytest.mark.parametrize(
    "ref",
    [
        "See page 3 for rental rules.",
        "See page 2.",
        "See the chart starting on page 2 for how much you pay.",
        "See page 2 of this summary for rental rules.",  # names this document, still no text
    ],
)
def test_a_bare_page_reference_attaches_nothing_and_stays_held(ref: str) -> None:
    g = _resolve(ref, _three_pages())
    assert g.conditions_add == [] and g.conditions_remove == [] and g.context == [], ref


def test_a_named_chart_not_found_on_its_stated_page_stays_held() -> None:
    g = _resolve("See the Hospice Rules chart starting on page 3.", _three_pages())
    assert g.conditions_add == [] and g.conditions_remove == [] and g.context == []


def test_a_named_chart_found_is_located_with_its_text_attached() -> None:
    g = _resolve(f"See the {HEADING} chart starting on page 2.", _three_pages())
    assert g.conditions_add == ["cross_reference_located"]
    assert g.context == [(2, HEADING), (2, BODY)]


def test_a_located_section_beside_a_bare_page_stays_held() -> None:
    g = _resolve(f"See the {HEADING} section. See page 3.", _three_pages())
    assert g.conditions_remove == [] and "cross_reference_located" not in g.conditions_add
    assert (2, BODY) in g.context  # the located text still reaches the judge


# ------------------------------------------------------------------ the judge's request


def _table_pdf(value_lines: list[str]) -> bytes:
    """test_reconcile's ruled table (the specialist cell printing ``value_lines``), then a
    second page with the heading and its rule."""
    x, y = [40.0, 200.0, 330.0, 460.0], [80.0, 100.0, 140.0, 200.0, 230.0]
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for at in y:
        c.line(x[1] if at == y[0] else x[0], H - at, x[3], H - at)
    for at in x:
        c.line(at, H - (y[0] if at in (x[1], x[3]) else y[1]), at, H - y[-1])
    c.drawString(x[1] + 40, H - (y[0] + 14), "What You Will Pay")
    c.drawString(x[1] + 5, H - (y[1] + 14), "Network Provider")
    c.drawString(x[1] + 5, H - (y[1] + 28), "(You will pay the least)")
    c.drawString(x[2] + 5, H - (y[1] + 14), "Out-of-Network Provider")
    c.drawString(x[0] + 5, H - (y[2] + 14), "Specialist visit")
    c.setFont("Helvetica", 7)
    for i, line in enumerate(value_lines):
        c.drawString(x[1] + 4, H - (y[2] + 12 + 9 * i), line)
    c.setFont("Helvetica", 12)
    c.drawString(x[2] + 5, H - (y[2] + 14), "50% coinsurance")
    c.drawString(x[0] + 5, H - (y[3] + 14), "Urgent care")
    c.drawString(x[1] + 5, H - (y[3] + 14), "$90 copay/visit")
    c.showPage()
    c.drawString(50, H - 100, HEADING)
    c.drawString(50, H - 120, BODY)
    c.showPage()
    c.save()
    return buf.getvalue()


def _run(value_lines: list[str]) -> tuple[VerifiedFact, list[dict[str, Any]]]:
    pdf = _table_pdf(value_lines)
    value = " ".join(value_lines)
    reader = FakeReader(_doc("opendataloader", [("Specialist visit", NETWORK[1], value)]))
    judge = FakeJudge()
    result = RecoveryPipeline(Engines(reader, judge=judge), policy=OPEN).run(pdf, _auth(pdf))
    fact = next(f for f in result.facts if f.fact.label == "Specialist visit")
    asked = [
        it["printed"]
        for r in judge.requests
        for it in json.loads(r)["facts"]
        if it["printed"]["value"] == value
    ]
    return fact, asked


def test_a_bare_see_page_value_is_held_and_page_text_never_reaches_the_judge() -> None:
    fact, asked = _run(["$45 copay/visit.", "See page 2 for referral rules."])
    assert XREF in fact.open_conditions, fact.open_conditions
    assert not fact.presentable_as_verified
    assert all(BODY not in json.dumps(p) for p in asked)


def test_a_found_section_is_located_and_its_text_is_in_the_judge_request() -> None:
    fact, asked = _run(["$45 copay/visit. See the", f"{HEADING} section."])
    assert XREF not in fact.open_conditions, fact.open_conditions
    assert BODY in fact.context
    assert asked and all(BODY in p["governing_text_same_row_or_footnote"] for p in asked)


def test_a_found_named_chart_is_located_and_its_text_is_in_the_judge_request() -> None:
    fact, asked = _run(["$45 copay/visit. See the", f"{HEADING} chart below."])
    assert XREF not in fact.open_conditions, fact.open_conditions
    assert asked and all(HEADING in p["governing_text_same_row_or_footnote"] for p in asked)
