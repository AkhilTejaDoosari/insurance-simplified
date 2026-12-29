"""D-170: two groups of a table print a row of the same name and the same price. Each reading
is proven on the row of the group it names, so neither row is lost. Made-up words."""

import io

import pytest
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.layout import PageLayout, read_layouts
from app.reconcile.verify import Candidate, Status, verify

H = 792.0
X = (20, 145, 290, 450)  # group | service | network


@pytest.fixture(scope="module")
def page() -> PageLayout:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica", 9)
    for y in (20, 50, 110, 170):  # the header row and one box per group
        c.line(X[0], H - y, X[-1], H - y)
    for y in (80, 140):  # the rows of a group: no rule in the group's own column
        c.line(X[1], H - y, X[-1], H - y)
    for x in X:
        c.line(x, H - 20, x, H - 170)
    for x, y, s in [
        (25, 40, "Moment"),
        (150, 40, "Service"),
        (295, 40, "Inside Ring"),
        (25, 82, "Day repair"),
        (150, 68, "Room fee"),
        (295, 68, "$10"),
        (150, 98, "Helper fee"),
        (295, 98, "20% share"),
        (25, 142, "Night repair"),
        (150, 128, "Room fee"),
        (295, 128, "$30"),
        (150, 158, "Helper fee"),
        (295, 158, "20% share"),
    ]:
        c.drawString(x, H - y, s)
    c.showPage()
    c.save()
    return read_layouts(buf.getvalue())[0]


def _top(page: PageLayout, group: str) -> float:
    groups = (group,) if group else ()
    v = verify(Candidate("text", 1, groups, "Helper fee", ("Inside Ring",), "20% share"), page)
    assert v.status is Status.VERIFIED and v.value is not None and v.label is not None
    assert abs(v.value.box.top - v.label.box.top) < 2  # value and label of one row
    return v.value.box.top


def test_each_reading_is_proven_on_the_row_of_its_own_group(page: PageLayout) -> None:
    assert _top(page, "Day repair") < 110 < _top(page, "Night repair")


def test_without_a_known_group_the_first_row_is_read_as_before(page: PageLayout) -> None:
    assert _top(page, "") < 110
    assert _top(page, "Group not on the page") < 110
