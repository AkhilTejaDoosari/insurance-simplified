"""Three header traps found in the draft-key audit (2026-12-10), each one a value shown
as verified under a column that is not its own. Made-up words in brochure-like geometry;
each test fails with its rule off.

1. a header printed on the previous page, carried to a page that prints its own header
   row ("Policy Caps" for a "Insured Member" table);
2. a data cell repeated across its row taken for a column header (the plan names sit in
   an unruled band above; "the same coverage area" printed under both plans was shown as
   the column of a plan's maximum; owner-approved rule 2, D-101);
3. a two-column list read as label | value: a column of names, no value in any cell,
   none repeated (a covered sport "paired" with an excluded one).
"""

import io
from collections.abc import Sequence

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.layout import read_layouts
from app.reconcile.verify import Candidate, Status, verify
from app.recovery.clauses import ClauseCandidate, verify_clause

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


def _rows(ys: Sequence[float], a: float = 50, b: float = 500) -> list[tuple[float, float, float]]:
    return [(y, a, b) for y in ys]


# --- 1. the previous page's header on a page with its own header row ----------------

V2 = [(50, 60, 700), (275, 60, 700), (500, 60, 700)]


def _own_header_parts() -> tuple[tuple[Rules, Rules, Words], tuple[Rules, Rules, Words]]:
    first = (
        _rows([60, 90, 120, 150, 700]),
        V2,
        [
            (55, 75, "Medical expenses"),
            (280, 75, "Policy Caps"),
            (55, 105, "Gizmo checks"),
            (280, 105, "$500 per year"),
            (55, 135, "Rotor care"),
            (280, 135, "$250 per year"),
        ],
    )
    second = (
        _rows([60, 90, 120, 150, 700]),
        V2,
        [
            (55, 75, "MEDICAL EXPENSES"),
            (280, 75, "Insured Member"),
            (55, 105, "Maternity care"),
            (280, 105, "Usual Charges"),
            (55, 135, "Widget therapy"),
            (280, 135, "Usual Charges"),
        ],
    )
    return first, second


def _own_header_pages() -> bytes:
    return _pdf(list(_own_header_parts()))


def test_a_page_with_its_own_header_row_takes_no_header_from_the_page_before() -> None:
    first, second = read_layouts(_own_header_pages())
    carried = Candidate(
        "opendataloader", 2, (), "Maternity care", ("Policy Caps",), "Usual Charges"
    )
    v = verify(carried, second, previous=first)
    assert v.status is not Status.VERIFIED
    assert "page_prints_its_own_header" in v.reasons
    own = Candidate("opendataloader", 2, (), "Maternity care", ("Insured Member",), "Usual Charges")
    assert verify(own, second, previous=first).status is Status.VERIFIED


def _boxed_table_pages() -> bytes:
    """Page 2 starts a new table: a full-width box row, then its own header row."""
    first, _ = _own_header_parts()
    second = (
        [(40, 50, 500), (60, 50, 500), (64, 50, 500), *_rows([90, 120, 150, 700])],
        [(50, 40, 700), (275, 64, 700), (500, 40, 700)],
        [
            (55, 54, "The benefits below are subject to the maximums in Table 1."),
            (55, 79, "MEDICAL EXPENSES"),
            (280, 79, "Insured Member"),
            (55, 105, "Maternity care"),
            (280, 105, "Usual Charges"),
            (55, 135, "Widget therapy"),
            (280, 135, "Usual Charges"),
        ],
    )
    return _pdf([first, second])


def test_a_table_that_starts_on_this_page_shows_its_own_header() -> None:
    """The reader claims this page's own header; the verifier must not swap in the
    previous page's ("Policy Caps" shown for a "Insured Member" column, 62b9c24f
    p13: a new table under a full-width box row, taken for a continued one)."""
    first, second = read_layouts(_boxed_table_pages())
    own = Candidate("opendataloader", 2, (), "Maternity care", ("Insured Member",), "Usual Charges")
    v = verify(own, second, previous=first)
    assert v.status is Status.VERIFIED
    assert (v.header_text, v.header_page) == ("Insured Member", 2)


# --- 2. a data cell repeated across its row is never a column header --------------------

V3 = [(50, 90, 700), (200, 90, 700), (350, 90, 700), (500, 90, 700)]


def _repeated_cell_page() -> bytes:
    words = [
        (205, 75, "Learner Plan"),  # the plan names: an unruled band above the table
        (355, 75, "Mentor Plan"),
        (55, 105, "Area of cover"),
        (205, 105, "Everywhere but home"),
        (355, 105, "Everywhere but home"),
        (55, 135, "Limit per illness"),
        (205, 135, "$250,000"),
        (355, 135, "$500,000"),
        (55, 165, "Prior conditions"),
        (205, 165, "Learners: Yes"),
        (355, 165, "Mentors: No"),
    ]
    return _pdf([(_rows([90, 120, 150, 180, 700]), V3, words)])


def test_a_data_cell_repeated_across_its_row_never_becomes_a_column_header() -> None:
    (page,) = read_layouts(_repeated_cell_page())
    for label, value in (("Limit per illness", "$250,000"), ("Prior conditions", "Learners: Yes")):
        v = verify(Candidate("opendataloader", 1, (), label, ("Everywhere but home",), value), page)
        assert v.status is not Status.VERIFIED, (label, v.reasons)
        assert "header_repeats_in_its_row" in v.reasons


def test_a_header_printed_once_is_not_a_repeat_of_itself() -> None:
    """No vertical rules (the header has no column strip): the header must not count as
    its own repeat (f649df p5: "Coinsurance" printed once, refused by the first rule 2)."""
    words = [
        (55, 75, "Benefits"),
        (300, 75, "Share paid"),
        (55, 105, "Surgery"),
        (300, 105, "100%"),
        (55, 135, "Radiology"),
        (300, 135, "100%"),
    ]
    (page,) = read_layouts(_pdf([(_rows([60, 90, 120, 150]), [], words)]))
    v = verify(Candidate("text:model", 1, (), "Surgery", ("Share paid",), "100%"), page)
    assert "header_repeats_in_its_row" not in v.reasons, v.reasons


# --- 3. a two-column list is not label | value ------------------------------------------


def _list_page() -> bytes:
    sports = [
        ("Hiking low", "Rafting high"),
        ("Tennis", "Sky diving"),
        ("Rowing", "Base jumping"),
        ("Sailing", "Cave diving"),
    ]
    words = [(55, 75, "Covered Sports"), (280, 75, "Excluded Sports")]
    for i, (a, b) in enumerate(sports):
        words += [(55, 105 + 30 * i, a), (280, 105 + 30 * i, b)]
    return _pdf([(_rows([60, 90, 120, 150, 180, 210, 700]), V2, words)])


def test_a_column_of_names_with_no_value_is_a_list_not_a_value_column() -> None:
    (page,) = read_layouts(_list_page())
    cand = Candidate("opendataloader", 1, (), "Hiking low", ("Excluded Sports",), "Rafting high")
    v = verify(cand, page)
    assert v.status is not Status.VERIFIED
    assert "column_is_a_list" in v.reasons


def test_a_list_entry_is_not_a_clause_answer_either() -> None:
    """The clause path (anchor cell | answer cell) must not take a list for questions and
    answers: "Sky Diving" shown as the answer to "Scuba Diving" (5a113e43 p37, after the
    table verifier refused the pair as column_is_a_list)."""
    (page,) = read_layouts(_list_page())
    for structure in ("any", "table"):
        v = verify_clause(
            ClauseCandidate("opendataloader", 1, "Tennis", "Sky diving", structure), page
        )
        assert v.status is not Status.VERIFIED
        assert "column_is_a_list" in v.reasons


def test_a_column_of_distinct_sentences_still_answers_its_rows() -> None:
    """Not a list: answers that are sentences (one short answer, then the same answer
    with different provisos, 35fdbd4c p19) keep the clause path."""
    rows = [
        ("Cleft lip care", "Paid like any other illness"),
        (
            "Mammograms",
            "Paid like any other illness, except when it is billed as a Preventive Service",
        ),
        (
            "Hearing exams",
            "Paid like any other illness, except when it is billed as a Preventive Visit",
        ),
        (
            "Bone density",
            "Paid like any other illness, except when it is billed as a Preventive Scan",
        ),
    ]
    words = [(55, 75, "Benefit"), (280, 75, "Payment")]
    for i, (a, b) in enumerate(rows):
        words += [(55, 105 + 30 * i, a), (280, 105 + 30 * i, b)]
    (page,) = read_layouts(_pdf([(_rows([60, 90, 120, 150, 180, 210, 700]), V2, words)]))
    v = verify_clause(
        ClauseCandidate("opendataloader", 1, "Cleft lip care", "Paid like any other illness"),
        page,
    )
    assert v.status is Status.VERIFIED
