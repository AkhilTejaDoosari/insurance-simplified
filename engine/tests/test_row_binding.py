"""A value is read beside its own row's printed label, never beside another row's
(accuracy batch, 2026-12-28). Invented words in the geometry of the federal form."""

import io

from reportlab.lib.pagesizes import letter
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas

from app.reconcile.layout import PageLayout, read_layouts
from app.reconcile.verify import Candidate, Status, verify

H = 792.0


def _page(
    rows: list[tuple[str, str]], *, link: str = "", size: int = 9, header_link: bool = False
) -> PageLayout:
    """group | label | Network Provider, one 40 pt row each from y=60. ``link``: the first
    word of a two-line label underlined past its end, over the space printed after it."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica", 9)
    bottom = 60 + 40 * len(rows)
    for y in (20, *range(60, bottom + 1, 40)):
        c.line(140 if 60 < y < bottom else 20, H - y, 600, H - y)
    for x in (20, 140, 300, 600):
        c.line(x, H - 20, x, H - bottom)
    c.drawString(25, H - 38, "Common Event")
    if header_link:  # a 12 pt header whose underline is drawn inside the letters' own box
        c.setFont("Helvetica", 12)
        c.drawString(310, H - 38, "Network Provider")
        c.rect(
            310, H - 37.6, stringWidth("Network Provider", "Helvetica", 12), 0.6, fill=1, stroke=0
        )
        c.drawString(310, H - 51, "(You will pay the least)")
        c.setFont("Helvetica", 9)
    else:
        c.drawString(310, H - 38, "Network Provider")
    c.drawString(25, H - 78, "Gadget clinic")
    for i, (label, value) in enumerate(rows):
        y = 78 + 40 * i
        for j, line in enumerate(label.split("\n")):
            c.setFont("Helvetica", size)
            c.drawString(150, H - (y + 13 * j), line)
            if link and line.startswith(link):
                end = 150 + stringWidth(f"{link} ", "Helvetica", size)
                c.rect(150, H - (y + 13 * j) - 1.6, end - 150, 0.5, fill=1, stroke=0)
        c.drawString(310, H - y, value)
    c.showPage()
    c.save()
    return read_layouts(buf.getvalue())[0]


def _status(page: PageLayout, label: str, value: str) -> Status:
    candidate = Candidate("text", 1, ("Gadget clinic",), label, ("Network Provider",), value)
    return verify(candidate, page).status


def test_a_link_underline_over_the_space_after_the_word_is_no_row_border() -> None:
    page = _page([("Widget visit", "$25 copay"), ("Preventive\nwidget care", "No charge")],
                 link="Preventive", size=12)  # fmt: skip
    assert _status(page, "Preventive widget care", "No charge") is Status.VERIFIED


def test_a_named_row_that_is_not_printed_never_borrows_its_groups_place() -> None:
    page = _page([("Widget visit", "$25 copay"), ("Gizmo visit", "No charge")])
    assert _status(page, "Widget visit", "$25 copay") is Status.VERIFIED
    assert _status(page, "Sprocket visit", "$25 copay") is not Status.VERIFIED


def test_a_longer_label_holding_the_same_words_is_another_row() -> None:
    page = _page([("Widget fees", "$25 copay"), ("Inpatient widget fees", "$90 copay")])
    assert _status(page, "Widget fees", "$25 copay") is Status.VERIFIED
    assert _status(page, "Widget fees", "$90 copay") is not Status.VERIFIED


def test_an_underline_inside_the_headers_letters_does_not_split_the_header() -> None:
    """Live test 2026-12-29 (D-168): the underline of "Network Provider" was read as a cell
    border, so "(You will pay the least)" was another cell and every price was dropped."""
    page = _page([("Widget visit", "$25 copay")], header_link=True)
    word = next(w for w in page.words if w.text == "Network")
    assert not page.h_rule_between(word.box.cx, word.box.top, word.box.bottom + 12)
    header = ("Network Provider (You will pay the least)",)
    candidate = Candidate("text", 1, ("Gadget clinic",), "Widget visit", header, "$25 copay")
    assert verify(candidate, page).status is Status.VERIFIED
