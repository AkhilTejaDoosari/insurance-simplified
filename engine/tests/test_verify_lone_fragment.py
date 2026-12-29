"""The lone-fragment rule (owner-approved 2026-12-11, D-102 §7): the tail of a sentence
carried over a page break into one cell of the row under the header row is never a
column header. Made-up words in the geometry of 85c5ad0d p3 (an SBC page whose
network column starts with "amount.", the end of the previous page's last cell)."""

import io
from dataclasses import replace

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.layout import read_layouts
from app.reconcile.verify import Candidate, Status, column_header, verify

H = 792.0
# columns: event | service | network | out-of-network | notes
X = (20, 145, 290, 405, 530, 770)


def _page(fragment: str, *, second_cell: str = "") -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica", 9)
    hr = [(20, X[0], X[-1]), (36, X[2], X[4]), (66, X[0], X[-1]), (84, X[0], X[-1])]
    hr += [(y, X[0], X[-1]) for y in (112, 140, 168)]
    for y, a, b in hr:
        c.line(a, H - y, b, H - y)
    for x in X:
        c.line(x, H - 20, x, H - 168)
    c.line(X[3], H - 36, X[3], H - 168)  # the two plan columns split under "Pay Grid"
    words = [
        (25, 40, "Medical Moment"),
        (150, 40, "Things You Need"),
        (330, 30, "Pay Grid"),
        (295, 48, "Inside Ring"),
        (295, 60, "(you pay less)"),
        (410, 48, "Outside Ring"),
        (410, 60, "(you pay more)"),
        (535, 40, "Notes"),
        (295, 78, fragment),
        (150, 102, "Gadget fee"),
        (295, 102, "15% share"),
        (410, 102, "35% share"),
        (150, 130, "Widget fee"),
        (295, 130, "15% share"),
        (410, 130, "35% share"),
    ]
    if second_cell:
        words.append((410, 78, second_cell))
    for x, y, s in words:
        c.drawString(x, H - y, s)
    c.showPage()
    c.save()
    return buf.getvalue()


def _candidate(head: str) -> Candidate:
    return Candidate(
        "opendataloader", 1, (), "Gadget fee", ("Pay Grid", "Inside Ring (you pay less)", head),
        "15% share",
    )  # fmt: skip


def test_a_carried_sentence_tail_under_the_header_is_never_a_column_header() -> None:
    (page,) = read_layouts(_page("amount."))
    v = verify(_candidate("amount."), page)
    assert v.status is not Status.VERIFIED
    assert "header_is_a_lone_fragment" in v.reasons
    # the column's own header still proves the same value
    real = Candidate(
        "text", 1, (), "Gadget fee", ("Pay Grid", "Inside Ring (you pay less)"), "15% share"
    )
    assert verify(real, page).status is Status.VERIFIED


def test_a_lower_case_tail_without_a_full_stop_is_a_fragment_too() -> None:
    (page,) = read_layouts(_page("the allowed amount"))
    v = verify(_candidate("the allowed amount"), page)
    assert v.status is not Status.VERIFIED
    assert "header_is_a_lone_fragment" in v.reasons


def test_a_row_with_text_in_another_cell_is_not_a_lone_fragment() -> None:
    # a second filled cell in the row: the rule does not fire (other rules may)
    (page,) = read_layouts(_page("amount.", second_cell="amount."))
    v = verify(_candidate("amount."), page)
    assert "header_is_a_lone_fragment" not in v.reasons


def test_a_lone_cell_named_like_a_column_is_not_a_fragment() -> None:
    # alone in its row but shaped like a column name: the rule does not fire
    (page,) = read_layouts(_page("Tier One"))
    v = verify(_candidate("Tier One"), page)
    assert "header_is_a_lone_fragment" not in v.reasons
    assert v.status is Status.VERIFIED


def test_a_cell_carried_from_the_page_before_never_names_the_column() -> None:
    """D-169 (live test 2026-12-29): the row above holds words in two columns, so it is no lone
    fragment, and "(retail fee)" was shown as the name of the network column."""
    (page,) = read_layouts(_page("(retail fee)", second_cell="see page 2."))
    v = verify(_candidate("(retail fee)"), page)
    assert v.status is Status.VERIFIED
    assert v.header is not None and column_header(v.header) == "Inside Ring (you pay less)"
    # the value of another column is still refused under it
    other = replace(_candidate("(retail fee)"), value="35% share")
    assert verify(other, page).status is not Status.VERIFIED


def test_a_column_name_repeated_in_the_cell_below_is_looked_up_once() -> None:
    """The cell under the header repeats the column's own name and ends a sentence: the name
    above it is that same name, so looking it up again would never end."""
    (page,) = read_layouts(_page("Inside Ring (you pay less).", second_cell="see page 2."))
    own = replace(_candidate(""), header_path=("Pay Grid", "Inside Ring (you pay less)"))
    assert verify(own, page).status is Status.VERIFIED
    other = replace(own, value="35% share")  # the other column's value: refused, not an error
    assert verify(other, page).status is not Status.VERIFIED
    # the same when the reader named the carried cell itself
    carried = replace(
        own, header_path=("Pay Grid", "Inside Ring (you pay less)."), value="35% share"
    )
    assert verify(carried, page).status is not Status.VERIFIED
