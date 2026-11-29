"""P4: a ruled table continued on the next page, whose first data row a reader took for
the header row. The column's header is the one the table prints at the top of the same
ruled strip on the previous page - when that is a heading (short, no sentence, no
amount). Made-up words in SBC-like geometry; each test fails with its rule off."""

import io
from collections.abc import Sequence

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.layout import read_layouts
from app.reconcile.verify import Candidate, Status, verify

H = 792.0
Rules = Sequence[tuple[float, float, float]]
Words = Sequence[tuple[float, float, str]]


def _pdf(pages: Sequence[tuple[Rules, Rules, Words]]) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica", 9)
    for h_rules, v_rules, words in pages:
        for y, a, b in h_rules:
            c.line(a, H - y, b, H - y)
        for x, a, b in v_rules:
            c.line(x, H - a, x, H - b)
        for x, y, s in words:
            c.drawString(x, H - y, s)
        c.showPage()
    c.save()
    return buf.getvalue()


V = [(50, 60, 700), (200, 60, 700), (350, 60, 700), (500, 60, 700)]


def _two_pages(head: str) -> bytes:
    first = (
        [(60, 50, 500), (90, 50, 500), (120, 50, 500), (700, 50, 500)],
        V,
        [
            (55, 75, "Service"),
            (205, 75, head),
            (355, 75, "Other Shop"),
            (55, 105, "Gizmo checks"),
            (205, 105, "Paid in full"),
            (355, 105, "Half paid"),
        ],
    )
    second = (
        [(60, 50, 500), (90, 50, 500), (120, 50, 500), (700, 50, 500)],
        V,
        [
            (55, 75, "Widget fixes"),
            (205, 75, "Fixed at the counter"),
            (355, 75, "Not covered"),
            (55, 105, "Rotor care"),
            (205, 105, "Fixed by post"),
            (355, 105, "Half paid"),
        ],
    )
    return _pdf([first, second])


def _verify(head: str) -> tuple[Status, tuple[str, ...], str | None]:
    first, second = read_layouts(_two_pages(head))
    # the reader took page 2's first data row ("Fixed at the counter") for the header row
    cand = Candidate(
        "opendataloader", 2, (), "Rotor care", ("Pay", "Fixed at the counter"), "Fixed by post"
    )
    v = verify(cand, second, previous=first)
    return v.status, v.reasons, v.header_text


def test_the_header_is_carried_from_the_previous_page() -> None:
    status, _, header = _verify("Gadget Shop")
    assert status is Status.VERIFIED
    assert header == "Gadget Shop"  # the previous page's header, never the data row


def test_a_strip_top_that_is_data_is_not_carried() -> None:
    # the previous page's top cell in that strip prints a sentence: data, not a heading
    status, reasons, _ = _verify("Paid once. Ask first")
    assert status is not Status.VERIFIED
    assert "header_is_first_row_of_continued_table" in reasons
