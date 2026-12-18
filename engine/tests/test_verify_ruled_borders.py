"""Three drawn-border proofs for ruled tables (lane L5, beta.1 plan 2). Made-up words in
the geometry of three SBC templates; each test fails without its rule.

A. a column rule that steps 2.2 pt sideways where it crosses the header row's bottom
   line (63e72b0c p2-p3): the header still heads the value's column when each edge of
   its strip can be followed down to the value's strip as one drawn edge (A1), and the
   stepped rule is not a column split under the header (A2);
C. a 3 pt filled bar between two rows (89c61550 p3-p5) is a row border when the
   column rules stop at its top and start again at its bottom at both of its ends;
D. a table's top border drawn 0.5 pt under the last line of the paragraph above it
   (Highmark, 9cda3657 p1) is a border, not that line's underline, when both of its
   ends meet a column rule.
"""

import io
from collections.abc import Sequence

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.layout import PageLayout, read_layouts
from app.reconcile.verify import Candidate, Status, locate, verify

H = 792.0
Seg = tuple[float, float, float]  # (at, a, b): y, x0..x1 for horizontals; x, top..bottom
Bar = tuple[float, float, float, float]  # x0, top, x1, bottom (filled)
Words = Sequence[tuple[float, float, str]]  # x, baseline y, text


def _pdf(
    pages: Sequence[tuple[Sequence[Seg], Sequence[Seg], Sequence[Bar], Words]],
) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for h_rules, v_rules, bars, words in pages:
        c.setFont("Helvetica", 9)
        c.setFillColorRGB(0.44, 0.68, 0.85)
        for x0, top, x1, bottom in bars:
            c.rect(x0, H - bottom, x1 - x0, bottom - top, fill=1, stroke=0)
        c.setFillColorRGB(0, 0, 0)
        for y, a, b in h_rules:
            c.line(a, H - y, b, H - y)
        for x, a, b in v_rules:
            c.line(x, H - a, x, H - b)
        for x, y, s in words:
            c.drawString(x, H - y, s)
        c.showPage()
    c.save()
    return buf.getvalue()


def _hs_at(page: PageLayout, y: float, tol: float = 1.0) -> list[tuple[float, float]]:
    return [(r.a, r.b) for r in page.h_rules if abs(r.at - y) <= tol]


# --- A. a column rule that steps sideways at the header row's bottom line ----------------


def _jog_page(*, step: float, gap: float = 0.0, oon_x: float = 430) -> bytes:
    """label | Network | Out-of-Network. The rule between the two network columns is drawn
    at x=420 down to the header row's bottom line (y=50) and at 420+step below it,
    starting ``gap`` points under that line."""
    hr = [(20, 20, 600), (50, 20, 600), (80, 20, 600), (110, 20, 600)]
    vr: list[Seg] = [(20, 20, 110), (200, 20, 110), (600, 20, 110), (420, 20, 50)]
    vr.append((420 + step, 50 + gap, 110))
    words = [
        (25, 38, "Common Event"),
        (210, 38, "Network Provider"),
        (oon_x, 38, "Out-of-Network Provider"),
        (25, 68, "Gadget visit"),
        (210, 68, "$15 copay"),
        (430, 68, "Not covered"),
        (25, 98, "Widget visit"),
        (210, 98, "$25 copay"),
        (430, 98, "40% coinsurance"),
    ]
    return _pdf([(hr, vr, [], words)])


def _cand(label: str, header: str, value: str, page: int = 1) -> Candidate:
    return Candidate("text", page, (), label, (header,), value)


def test_a_column_rule_stepping_at_the_header_line_keeps_both_columns_proven() -> None:
    (page,) = read_layouts(_jog_page(step=2.2))
    for label, header, value in (
        ("Gadget visit", "Network Provider", "$15 copay"),
        ("Gadget visit", "Out-of-Network Provider", "Not covered"),
        ("Widget visit", "Network Provider", "$25 copay"),
        ("Widget visit", "Out-of-Network Provider", "40% coinsurance"),
    ):
        v = verify(_cand(label, header, value), page)
        assert v.status is Status.VERIFIED, (header, value, v.reasons)


def test_a_five_point_step_is_not_one_drawn_edge() -> None:
    (page,) = read_layouts(_jog_page(step=5.0))
    net = verify(_cand("Gadget visit", "Network Provider", "$15 copay"), page)
    assert net.status is not Status.VERIFIED
    assert "header_not_above_value_column" in net.reasons
    oon = verify(_cand("Gadget visit", "Out-of-Network Provider", "Not covered"), page)
    assert oon.status is not Status.VERIFIED


def test_a_stepped_rule_that_starts_far_below_the_line_is_not_the_same_edge() -> None:
    (page,) = read_layouts(_jog_page(step=2.2, gap=8.0))
    net = verify(_cand("Gadget visit", "Network Provider", "$15 copay"), page)
    assert net.status is not Status.VERIFIED
    assert "header_not_above_value_column" in net.reasons
    oon = verify(_cand("Gadget visit", "Out-of-Network Provider", "Not covered"), page)
    assert oon.status is not Status.VERIFIED


def test_header_words_reaching_outside_the_value_strip_are_refused() -> None:
    # the header's first word starts left of the stepped rule below it
    (page,) = read_layouts(_jog_page(step=2.2, oon_x=421))
    oon = verify(_cand("Gadget visit", "Out-of-Network Provider", "Not covered"), page)
    assert oon.status is not Status.VERIFIED
    assert "header_not_above_value_column" in oon.reasons


def _spanning_page(*, outer_step: float) -> bytes:
    """ "Pay Grid" spans both plan columns; the rule between them starts under it, in the
    middle of its cell. The outer rules step ``outer_step`` outwards at y=50."""
    s = outer_step
    hr = [(20, 20, 600), (35, 200, 600), (50, 20, 600), (80, 20, 600), (110, 20, 600)]
    vr = [(20, 20, 110), (200, 20, 50), (200 - s, 50, 110), (600, 20, 50), (600 + s, 50, 110)]
    vr.append((410, 35, 110))
    words = [
        (25, 31, "Common Event"),
        (360, 31, "Pay Grid"),
        (210, 46, "Inside Ring"),
        (420, 46, "Outside Ring"),
        (25, 68, "Gadget visit"),
        (210, 68, "15% share"),
        (420, 68, "35% share"),
    ]
    return _pdf([(hr, vr, [], words)])


def test_a_spanning_header_stays_spanning_with_or_without_jogging_outer_edges() -> None:
    for step in (0.0, 2.0):
        (page,) = read_layouts(_spanning_page(outer_step=step))
        v = verify(_cand("Gadget visit", "Pay Grid", "15% share"), page)
        assert v.status is not Status.VERIFIED, step
        assert "header_spans_several_columns" in v.reasons, (step, v.reasons)


# --- C. a 3 pt filled bar between rows ---------------------------------------------------


def _bar_page(*, thick: float = 3.0, through: str = "", pieces: bool = False) -> bytes:
    """label | Network. Rows 50-80 and 80+thick..113 separated by a filled bar. The column
    rules stop at the bar's top and start again at its bottom, unless named in ``through``
    ("right": the right rule runs through the bar; "all": every rule does)."""
    y0, y1 = 80.0, 80.0 + thick
    hr = [(20, 20, 400), (50, 20, 400), (113, 20, 400)]
    vr: list[Seg] = []
    for x, name in ((20, "left"), (200, "mid"), (400, "right")):
        if through in (name, "all"):
            vr.append((x, 20, 113))
        else:
            vr += [(x, 20, y0), (x, y1, 113)]
    if pieces:  # drawn per cell, with a square over each rule crossing (as 89c61550)
        bars = [(20, y0, 200, y1), (200, y0, 203, y1), (203, y0, 400, y1)]
    else:
        bars = [(20, y0, 400, y1)]
    words = [
        (25, 38, "Common Event"),
        (210, 38, "Network Provider"),
        (25, 68, "Gadget fee"),
        (210, 68, "$300/admission"),
        (25, 98, "Widget fee"),
        (210, 98, "No Charge"),
    ]
    return _pdf([(hr, vr, bars, words)])


def test_a_three_point_bar_closing_both_cells_is_a_row_border() -> None:
    for pieces in (False, True):
        (page,) = read_layouts(_bar_page(pieces=pieces))
        assert _hs_at(page, 81.5), pieces
        for label, value in (("Gadget fee", "$300/admission"), ("Widget fee", "No Charge")):
            v = verify(_cand(label, "Network Provider", value), page)
            assert v.status is Status.VERIFIED, (pieces, value, v.reasons)
            assert v.value is not None and v.value.cell_text == value


def test_a_three_point_band_the_rules_run_through_is_not_a_border() -> None:
    (page,) = read_layouts(_bar_page(through="all"))
    assert not _hs_at(page, 81.5)
    v = verify(_cand("Gadget fee", "Network Provider", "$300/admission"), page)
    assert v.status is not Status.VERIFIED
    assert "candidate_is_not_the_whole_cell" in v.reasons


def test_a_bar_with_a_rule_running_through_one_end_is_not_a_border_there() -> None:
    (page,) = read_layouts(_bar_page(through="right"))
    assert not [ab for ab in _hs_at(page, 81.5) if ab[1] > 300]
    v = verify(_cand("Gadget fee", "Network Provider", "$300/admission"), page)
    assert v.status is not Status.VERIFIED


def test_a_four_point_bar_is_still_not_a_border() -> None:
    (page,) = read_layouts(_bar_page(thick=4.0))
    assert not _hs_at(page, 82.0, tol=2.0)
    v = verify(_cand("Gadget fee", "Network Provider", "$300/admission"), page)
    assert v.status is not Status.VERIFIED


# --- D. a table's top border under the paragraph above it ----------------------------------

X = (20, 150, 380, 590)


def _border_pdf(*, url_underline: bool = False, one_end: bool = False) -> bytes:
    """Page 1: a paragraph whose last line (bottom ~119.6) runs over the Answers column,
    the table's top border 1.1 pt under it (y=120), header row, one data row. Page 2: the
    table continues (no header row). Column rules start at the top border."""
    para = [
        (25, 105, "Some questions use words that are defined in the Glossary for you."),
        (
            25,
            117,
            "You can view the Glossary at the website named here or call the number named"
            " here to request a copy.",
        ),
    ]
    # the top border is drawn per cell (as 9cda3657): the Answers piece lies under the line
    hr1 = [(120, X[0], X[1]), (120, X[1], X[2]), (120, X[2], X[3])]
    hr1 += [(148, X[0], X[3]), (178, X[0], X[3])]
    vr1 = [(x, 120, 178) for x in X]
    words1 = [
        *para,
        (25, 137, "Important Questions"),
        (155, 137, "Answers"),
        (385, 137, "Why This Matters:"),
        (25, 167, "What is the overall deductible?"),
        (155, 167, "$500"),
        (385, 167, "Generally, you pay first."),
    ]
    if url_underline:
        hr1.append((60, 25, 158))  # under a link inside the paragraph, no rule at its ends
        words1.append((25, 58, "www.example.org/glossary-terms"))
    if one_end:
        # an underline from the Answers rule to the middle of the cell, under words
        hr1.append((92, 150, 280))
        words1.append((152, 90, "underlined words in this cell text"))
        vr1.append((150, 80, 100))
    hr2 = [(30, X[0], X[3]), (60, X[0], X[3]), (90, X[0], X[3])]
    vr2 = [(x, 30, 90) for x in X]
    words2 = [
        (25, 48, "Do I need a referral to see a"),
        (25, 57, "specialist?"),
        (155, 48, "No."),
        (385, 48, "You can see the specialist you choose."),
        (25, 78, "Are there services this plan"),
        (155, 78, "Yes."),
    ]
    return _pdf([(hr1, vr1, [], words1), (hr2, vr2, [], words2)])


def test_a_table_border_under_a_paragraph_line_is_a_border() -> None:
    first, second = read_layouts(_border_pdf())
    assert any(a <= X[1] + 1 and b >= X[2] - 1 for a, b in _hs_at(first, 120.0))
    (answers,) = locate(first, "Answers")
    assert answers.cell_text == "Answers"
    cand = _cand("Do I need a referral to see a specialist?", "Answers", "No.", page=2)
    v = verify(cand, second, first)
    assert v.status is Status.VERIFIED, v.reasons
    assert v.header_page == 1


def test_a_link_underline_without_rules_at_its_ends_is_still_dropped() -> None:
    first, _ = read_layouts(_border_pdf(url_underline=True))
    assert not _hs_at(first, 60.0)


def test_an_underline_meeting_a_rule_at_one_end_only_is_still_dropped() -> None:
    first, _ = read_layouts(_border_pdf(one_end=True))
    assert not _hs_at(first, 92.0)
