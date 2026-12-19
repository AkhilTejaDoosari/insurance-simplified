"""A "Why This Matters" cell is never a column header for another cell (b5 Y52).

An SBC "Important Questions" table prints three columns: the question, its answer and
the "Why This Matters" explanation. A reader that folds the first data row into the
header row claims, for every later row, the header path ("Why This Matters:", <the first
row's explanation sentence>), the answer cell as the row label and the row's own
explanation as the value. Key 1 accepted that binding: the claimed innermost header is
printed above the value in the same ruled strip and names one column. The explanation
then became a verified value with a sentence for its column, and escaped the governing
column handling (``restrictions.is_governing_text`` reads the innermost header only).

Rule: on a ruled page, a claimed header element whose column, in the same table, is
headed by a governing column ("Why This Matters", "Limitations, Exceptions ...") and is
not that heading itself is that column's text, never a header. Made-up words in the
shape of the SBC table; the test fails with the rule off.
"""

import io
from collections.abc import Sequence

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.layout import read_layouts
from app.reconcile.verify import Candidate, Status, verify

H = 792.0
XS = (50.0, 200.0, 330.0, 570.0)  # question | answer | why this matters
YS = (60.0, 82.0, 130.0, 190.0, 250.0)  # header row, then three question rows

FIRST_WHY = (
    "Generally, you must pay all of the costs up to the",
    "deductible amount before this plan begins to pay.",
)
SECOND_WHY = (
    "This plan covers some items and services even if",
    "you have not yet met the $500 deductible.",
)
THIRD_WHY = ("You do not have to meet deductibles for", "specific services.")


def _questions_pdf(*, why_header: str = "Why This Matters:") -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica", 9)
    for y in YS:
        c.line(XS[0], H - y, XS[-1], H - y)
    for x in XS:
        c.line(x, H - YS[0], x, H - YS[-1])
    words: list[tuple[float, float, str]] = [
        (55, 74, "Important Questions"),
        (205, 74, "Answers"),
        (335, 74, why_header),
        (55, 96, "What is the overall"),
        (55, 108, "deductible?"),
        (205, 96, "$500 person"),
        (335, 96, FIRST_WHY[0]),
        (335, 108, FIRST_WHY[1]),
        (55, 144, "Are there services covered"),
        (55, 156, "before you meet your deductible?"),
        (205, 144, "Yes. Preventive care and"),
        (205, 156, "primary care visits."),
        (335, 144, SECOND_WHY[0]),
        (335, 156, SECOND_WHY[1]),
        (55, 204, "Are there other deductibles"),
        (55, 216, "for specific services?"),
        (205, 204, "No."),
        (335, 204, THIRD_WHY[0]),
        (335, 216, THIRD_WHY[1]),
    ]
    for x, y, s in words:
        c.drawString(x, H - y, s)
    c.showPage()
    c.save()
    return buf.getvalue()


def _folded(group: str, label: str, value: Sequence[str], header: str) -> Candidate:
    """The reader's binding: the first row's explanation folded into the header path."""
    return Candidate(
        "opendataloader",
        1,
        (group,),
        label,
        (header, " ".join(FIRST_WHY)),
        " ".join(value),
    )


def test_why_this_matters_cell_is_never_a_column_header() -> None:
    (page,) = read_layouts(_questions_pdf())
    for group, label, value in (
        ("Are there other deductibles for specific services?", "No.", THIRD_WHY),
        (
            "Are there services covered before you meet your deductible?",
            "Yes. Preventive care and primary care visits.",
            SECOND_WHY,
        ),
    ):
        v = verify(_folded(group, label, value, "Why This Matters:"), page)
        assert v.status is not Status.VERIFIED, (label, v.reasons)
        assert "header_is_governing_column_text" in v.reasons


def test_limitations_column_text_is_never_a_column_header() -> None:
    # the same shape under the other governing heading
    (page,) = read_layouts(_questions_pdf(why_header="Limitations & Exceptions"))
    v = verify(
        _folded("Are there other deductibles for specific services?", "No.", THIRD_WHY, "x"),
        page,
    )
    assert v.status is not Status.VERIFIED
    assert "header_is_governing_column_text" in v.reasons


def test_governing_cell_under_its_own_heading_still_verifies() -> None:
    # the governing cell itself, read under its printed heading: key 1 still proves it
    # (it becomes the row's governing text downstream, never a value)
    (page,) = read_layouts(_questions_pdf())
    c = Candidate(
        "opendataloader",
        1,
        (),
        "Are there other deductibles for specific services?",
        ("Why This Matters:",),
        " ".join(THIRD_WHY),
    )
    v = verify(c, page)
    assert v.status is Status.VERIFIED, v.reasons
    assert v.header_text == "Why This Matters:"


def test_answer_under_answers_heading_still_verifies() -> None:
    (page,) = read_layouts(_questions_pdf())
    c = Candidate(
        "opendataloader",
        1,
        (),
        "Are there other deductibles for specific services?",
        ("Answers",),
        "No.",
    )
    v = verify(c, page)
    assert v.status is Status.VERIFIED, v.reasons


def test_data_cell_under_a_plain_heading_is_unaffected() -> None:
    # a column whose heading is not a governing column: this rule does not apply (the
    # other key-1 rules decide)
    (page,) = read_layouts(_questions_pdf(why_header="Coverage Detail"))
    plain = verify(
        _folded("Are there other deductibles for specific services?", "No.", THIRD_WHY, "x"),
        page,
    )
    assert "header_is_governing_column_text" not in plain.reasons
