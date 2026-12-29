"""b4 step 5 (owner 2026-12-19): "set a basis only where the printed words prove it; D-047
count limits stay out." Invented cells and pages only (no real documents).

1. A setting word between the "/" (or "per") and the basis noun does not hide the basis
   the amount's own words print: "$200 copayment/inpatient stay" is per stay (per
   admission), "$115 copay/outpatient facility visit" is per visit. Before, the code read
   them "not stated" while the page prints the basis (a false "basis not stated").
   Only the amount's own words (its statement, column header and row label) are read so;
   governing text is read as before.
2. Guards: count limits and "annual" describing a visit in the row's limitation cell keep
   the amount unclear (D-047 rule 2, D-130: P1/P1w rejected); a basis the contract has no
   value for stays unclear (P2); two different bases stay unclear; no basis noun, no basis.
3. A "/" printed at the end of a cell's line, before the cell's next word on the next line
   ("$800 Copay /" + "visit"), is part of the located words as printed, so the reader that
   kept it decides the value's spelling (D-129, the wrapped case).
"""

import io

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.engine import reconcile
from app.reconcile.layout import read_layouts
from app.reconcile.verify import Candidate, Status, verify
from app.recovery.semantic import interpret
from app.schemas.facts import Basis

# ------------------------------------------------------- 1. setting words before the noun


def test_a_setting_word_before_stay_does_not_hide_the_per_stay_basis() -> None:
    x = interpret("$200 copayment/inpatient stay", label="Facility fee (e.g., hospital room)")
    [r] = x.interpretations
    assert r.basis is Basis.PER_ADMISSION
    assert r.basis_source == "value"
    assert "basis_unclear" not in x.problems
    y = interpret("$250 per hospital admission", label="Inpatient services")
    assert y.interpretations[0].basis is Basis.PER_ADMISSION


def test_setting_words_before_visit_do_not_hide_the_per_visit_basis() -> None:
    x = interpret(
        "$115 copay/outpatient facility visit, then 20% coinsurance",
        label="Diagnostic test",
    )
    assert x.interpretations[0].basis is Basis.PER_VISIT
    y = interpret("$75 per ER visit", label="Emergency room care")
    assert y.interpretations[0].basis is Basis.PER_VISIT


def test_the_column_header_and_row_label_are_read_the_same_way() -> None:
    x = interpret("$300", label="Hospital", header="Copay per inpatient stay")
    assert x.interpretations[0].basis is Basis.PER_ADMISSION


def test_no_basis_noun_after_the_setting_words_is_still_not_stated() -> None:
    x = interpret("$15 copayment/hospital outpatient setting", label="Imaging")
    assert x.interpretations[0].basis is Basis.NOT_STATED


def test_two_different_bases_in_the_own_words_stay_unclear() -> None:
    one = interpret("$200 per inpatient stay or per day", label="Facility fee")
    assert one.interpretations[0].basis is Basis.UNCLEAR


def test_a_setting_word_does_not_turn_a_supply_or_a_count_into_a_basis() -> None:
    supply = interpret("$75 Copay / 30-day supply", label="Preferred brand drugs")
    assert supply.interpretations[0].basis is Basis.NOT_STATED
    year = interpret("$40 per hospital year", label="Facility fee")
    assert year.interpretations[0].basis is not Basis.PER_ADMISSION


# ------------------------------------------------------- 2. guards: count limits stay out


def test_a_count_limit_in_the_limitation_cell_is_never_the_basis() -> None:
    # D-164 (owner, 2026-12-29): a plain count no longer holds the amount; a count of
    # copayments still does
    for governing in (
        "Coverage for up to 15 visits per person per calendar year to a network provider.",
        "60 days/year for Inpatient physical medicine.",
        "Not subject to 15-visit per person annual limit in-network.",
    ):
        x = interpret(
            "20% coinsurance",
            label="Primary care visit to treat an injury or illness",
            governing=[governing],
            term_rules=True,
        )
        assert x.interpretations[0].basis is Basis.NOT_STATED, governing
        assert not x.problems
    held = interpret(
        "20% coinsurance", governing=["Limit on 5 copayments per stay."], term_rules=True
    )
    assert "basis_unclear" in held.problems


def test_annual_describing_a_visit_keeps_the_amount_unclear() -> None:
    x = interpret(
        "No charge",
        label="Preventive care/screening/immunization",
        governing=["Annual well visits are limited to one per calendar year."],
        term_rules=True,
    )
    assert x.interpretations[0].basis is Basis.UNCLEAR


def test_a_basis_the_contract_has_no_value_for_stays_unclear() -> None:
    for value in ("$13 copay/prescription retail", "$60 copay/test for blood work"):
        x = interpret(value, label="Generic drugs")
        assert x.interpretations[0].basis is Basis.UNCLEAR, value


# ------------------------------------------------------- 3. a "/" at the end of a line

H = 792.0
X = [40.0, 200.0, 300.0, 420.0]  # label | network | out-of-network
Y = [80.0, 110.0, 150.0]
HEADERS = ("Network Provider", "Out-of-Network")


def _wrapped_pdf(first: str, second: str, neighbour: str = "") -> bytes:
    """A ruled table whose out-of-network cell prints ``first`` and, on the next line,
    ``second``; the network cell prints ``neighbour``."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for y in Y:
        c.line(X[0], H - y, X[-1], H - y)
    for x in X:
        c.line(x, H - Y[0], x, H - Y[-1])
    c.drawString(X[1] + 5, H - (Y[0] + 18), HEADERS[0])
    c.drawString(X[2] + 5, H - (Y[0] + 18), HEADERS[1])
    c.drawString(X[0] + 5, H - (Y[1] + 14), "Emergency room care")
    c.setFontSize(8)
    if neighbour:
        c.drawString(X[1] + 5, H - (Y[1] + 14), neighbour)
    c.drawString(X[2] + 5, H - (Y[1] + 14), first)
    c.drawString(X[2] + 5, H - (Y[1] + 25), second)
    c.showPage()
    c.save()
    return buf.getvalue()


def _cand(reader: str, value: str) -> Candidate:
    return Candidate(reader, 1, (), "Emergency room care", (HEADERS[1],), value)


def test_a_slash_at_a_line_end_before_the_next_line_is_kept() -> None:
    layout = read_layouts(_wrapped_pdf("$800 Copay /", "visit"))[0]
    v = verify(_cand("text:model", "$800 Copay visit"), layout)
    assert v.status is Status.VERIFIED, v.reasons
    assert v.value is not None
    assert v.value.printed == "$800 Copay / visit"


def test_a_slash_at_the_start_of_the_next_line_is_kept() -> None:
    layout = read_layouts(_wrapped_pdf("$800 Copay", "/ visit"))[0]
    v = verify(_cand("text:model", "$800 Copay visit"), layout)
    assert v.value is not None
    assert v.value.printed == "$800 Copay / visit"


def test_the_wrapped_cell_keeps_the_reader_spelling_with_the_slash() -> None:
    dropped = _cand("text:model", "$800 Copay visit")
    kept = _cand("parser", "$800 Copay / visit")
    result = reconcile(_wrapped_pdf("$800 Copay /", "visit"), {}, candidates=[dropped, kept])
    [fact] = result.facts
    assert fact.value == "$800 Copay / visit"
    assert interpret(fact.value, label="Emergency room care").interpretations[0].basis is (
        Basis.PER_VISIT
    )


def test_a_mark_in_another_cell_is_never_put_back() -> None:
    # the network cell's "/" is on the same line but in another column: not this cell's
    layout = read_layouts(_wrapped_pdf("$800 Copay", "visit", neighbour="$50 /"))[0]
    v = verify(_cand("text:model", "$800 Copay visit"), layout)
    assert v.value is not None
    assert v.value.printed == "$800 Copay visit"


def test_no_reader_spelling_the_wrapped_slash_keeps_the_first_text() -> None:
    dropped = _cand("text:model", "$800 Copay visit")
    result = reconcile(_wrapped_pdf("$800 Copay /", "visit"), {}, candidates=[dropped])
    [fact] = result.facts
    assert fact.value == "$800 Copay visit"  # never an invented mark
