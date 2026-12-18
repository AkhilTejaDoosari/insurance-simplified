"""beta.1 plan 2, lane J: a cell's value is the text its readers spell as printed. When
readers ground the same words but one drops a printed mark ("$65 Copay visit" for the
printed "$65 Copay / visit"), the fact keeps the printed one - the judge and the user see
the "/" that makes it a per-visit copay. Synthetic ruled table (no real documents)."""

import io

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.engine import reconcile
from app.reconcile.layout import read_layouts
from app.reconcile.verify import Candidate, Status, verify

H = 792.0
X = [40.0, 200.0, 360.0]  # label | network
Y = [80.0, 110.0, 140.0]  # header row, one data row
HEADER = "Network Provider"
PRINTED = "$65 Copay / visit; deductible does not apply"


def _pdf() -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for y in Y:
        c.line(X[0], H - y, X[-1], H - y)
    for x in X:
        c.line(x, H - Y[0], x, H - Y[-1])
    c.drawString(X[1] + 5, H - (Y[0] + 18), HEADER)
    c.drawString(X[0] + 5, H - (Y[1] + 18), "Specialist visit")
    c.setFontSize(7)
    c.drawString(X[1] + 5, H - (Y[1] + 18), PRINTED)
    c.showPage()
    c.save()
    return buf.getvalue()


def _cand(reader: str, value: str) -> Candidate:
    return Candidate(reader, 1, (), "Specialist visit", (HEADER,), value)


def test_the_located_words_keep_their_printed_marks() -> None:
    layout = read_layouts(_pdf())[0]
    v = verify(_cand("text:model", "$65 Copay visit; deductible does not apply"), layout)
    assert v.status is Status.VERIFIED, v.reasons
    assert v.value is not None
    assert v.value.printed == PRINTED


def test_the_fact_keeps_the_text_spelled_as_printed() -> None:
    dropped = _cand("text:model", "$65 Copay visit; deductible does not apply")
    printed = _cand("parser", PRINTED)
    result = reconcile(_pdf(), {}, candidates=[dropped, printed])
    [fact] = result.facts
    assert fact.value == PRINTED
    assert fact.proposed_by == {"text:model", "parser"}  # both still proposed it


def test_no_reader_spelling_it_as_printed_keeps_the_first_text() -> None:
    dropped = _cand("text:model", "$65 Copay visit; deductible does not apply")
    result = reconcile(_pdf(), {}, candidates=[dropped])
    [fact] = result.facts
    assert fact.value == "$65 Copay visit; deductible does not apply"


# Owner 2026-12-18 (decision 3): regression tests for the punctuation-loss pattern. The
# reader must keep the printed mark; the judge is not loosened to make up for a lost one.

from app.recovery.semantic import printed_basis  # noqa: E402
from app.schemas.facts import Basis  # noqa: E402


def test_the_kept_slash_prints_the_per_visit_basis_and_the_dropped_one_does_not() -> None:
    assert printed_basis("$65 Copay / visit") is Basis.PER_VISIT
    assert printed_basis("$65 Copay visit") is None  # what the lost "/" left: no basis


def test_a_slash_before_day_is_kept_and_read_as_per_day() -> None:
    layout = read_layouts(_pdf_with("$30 Copay / day"))[0]
    v = verify(_cand("text:model", "$30 Copay day"), layout)
    assert v.status is Status.VERIFIED, v.reasons
    assert v.value is not None
    assert v.value.printed == "$30 Copay / day"
    assert printed_basis(v.value.printed) is Basis.PER_DAY


def test_an_ampersand_between_two_words_is_kept() -> None:
    printed = "50% coinsurance & balance billing may apply"
    result = reconcile(
        _pdf_with(printed),
        {},
        candidates=[
            _cand("text:model", "50% coinsurance balance billing may apply"),
            _cand("parser", printed),
        ],
    )
    [fact] = result.facts
    assert fact.value == printed


def test_a_mark_at_the_end_of_a_line_is_not_moved_between_words() -> None:
    # "/" printed after the last word of the line: nothing is put back, so the text the
    # reader gave decides the value (never an invented mark).
    layout = read_layouts(_pdf_with("$65 Copay /"))[0]
    v = verify(_cand("text:model", "$65 Copay"), layout)
    assert v.value is not None
    assert "/" not in v.value.printed


def _pdf_with(printed: str) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for y in Y:
        c.line(X[0], H - y, X[-1], H - y)
    for x in X:
        c.line(x, H - Y[0], x, H - Y[-1])
    c.drawString(X[1] + 5, H - (Y[0] + 18), HEADER)
    c.drawString(X[0] + 5, H - (Y[1] + 18), "Specialist visit")
    c.setFontSize(7)
    c.drawString(X[1] + 5, H - (Y[1] + 18), printed)
    c.showPage()
    c.save()
    return buf.getvalue()


def test_only_the_value_text_comes_from_the_reader_that_kept_the_mark() -> None:
    # b3 measurement (2026-12-18): taking the whole candidate of the reader that kept the
    # mark also took its row label and boxes, and a row lost its limitation cell. The cell's
    # first reader still decides everything but the value's spelling.
    first = Candidate("text:model", 1, (), "Specialist visit", (HEADER,), "$65 Copay visit")
    kept = Candidate("parser", 1, (), "Specialist", (HEADER,), "$65 Copay / visit")
    result = reconcile(_pdf_with("$65 Copay / visit"), {}, candidates=[first, kept])
    [fact] = result.facts
    assert fact.value == "$65 Copay / visit"
    assert fact.label == "Specialist visit"
