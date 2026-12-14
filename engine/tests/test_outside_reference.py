"""Yellow, "depends on another document" (owner 2026-12-12, beta.1 plan 2 lane X).

A table value held ONLY because the words printed with it send the reader to another
document - ``external_reference``, or ``cross_reference_unresolved`` whose target the code
proves is not in this PDF - and that passed everything else a verified value needs (key 1,
the code reading, the judge by the same 2-of-3 votes) is couldn't confirm with its value,
the page where the reference is printed and the printed reference words in
``found_not_confirmed`` (reason ``outside_reference``). Never verified; anything else open,
or a reference the code cannot prove is outside, keeps it a plain couldn't confirm.
Synthetic pages and invented plans only.
"""

import io
from collections.abc import Sequence
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import pytest
from pydantic import ValidationError
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.reconcile.engine import Fact as EngineFact
from app.reconcile.layout import PageLayout, read_layouts
from app.recovery.governing import outside_reference, units
from app.recovery.pipeline import Engines, RecoveryPipeline, _outcome_fixed
from app.recovery.restrictions import OpenCondition, VerifiedFact, link
from app.schemas.document import ParserInfo, TextSpan
from app.schemas.facts import (
    Basis,
    CheckResult,
    Evidence,
    Fact,
    FactState,
    FactValue,
    FoundNotConfirmed,
    FoundReason,
    Provenance,
    ValueKind,
)
from tests.test_present import _contract
from tests.test_reconcile import NETWORK, _doc
from tests.test_recovery import OPEN, FakeReader, _auth
from tests.test_semantic import FakeJudge

H = 792.0
Printed = tuple[float, float, str]  # x, y from the top, text
EXT = OpenCondition.EXTERNAL
XREF = OpenCondition.CROSS_REFERENCE
GOV = OpenCondition.GOVERNING_UNVERIFIED


@pytest.fixture(autouse=True)
def _prices(monkeypatch: pytest.MonkeyPatch) -> None:
    for provider in ("NVIDIA", "ANTHROPIC"):
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_OUT", "0")


def _layouts(pages: Sequence[Sequence[Printed]]) -> list[PageLayout]:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for page in pages:
        for x, y, s in page:
            c.drawString(x, H - y, s)
        c.showPage()
    c.save()
    return read_layouts(buf.getvalue())


PREVENTIVE = "Please refer to your preventive schedule for additional information."
DOC: list[list[Printed]] = [
    [
        (50, 100, "Preventive care/screening/immunization"),
        (300, 100, "No charge"),
        (50, 140, "Specialist visit"),
        (300, 140, "$45 copay/visit"),
    ],
    [(50, 100, "Some other printed text on page 2 of the form.")],
]


def _outside(texts: list[tuple[int, str]], extra: Sequence[Printed] = ()) -> Any:
    layouts = _layouts([[*DOC[0], *extra], DOC[1]])
    return outside_reference(texts, units(layouts))


# ------------------------------------------------------------------ the proof (governing)


def test_a_web_address_or_phone_number_is_outside_the_document() -> None:
    got = _outside([(1, "No charge"), (1, "See www.example.com or call 1-800-555-0100.")])
    assert got == (1, ("See www.example.com or call 1-800-555-0100.",))


def test_a_named_document_the_pdf_never_prints_is_outside() -> None:
    got = _outside([(1, "No charge"), (1, f"Deductible does not apply. {PREVENTIVE}")])
    assert got == (1, (PREVENTIVE,))  # only the sentence that sends the reader elsewhere


def test_the_name_printed_inside_another_reference_is_still_only_referred_to() -> None:
    other = [(50, 300, "Refer to the Women's Health Preventive Schedule for more.")]
    assert _outside([(1, PREVENTIVE)], other) == (1, (PREVENTIVE,))


def test_check_your_policy_is_a_reference_not_a_printing_of_the_policy() -> None:
    ref = "Refer to the policy for more information about Online Doctor Visits."
    form = [(50, 300, "Check your policy or plan document for more information.")]
    assert _outside([(1, ref)], form) == (1, (ref,))
    about = [(50, 300, "The policy pays benefits as listed in it.")]
    assert _outside([(1, ref)], about) is None


def test_a_printed_page_counter_is_not_a_reference() -> None:
    note = "Prior authorization may be required, for more details see www.example.com/pa."
    footer = "XYZPLAN99 Gold QR Page 3 of 7"
    assert _outside([(1, f"{note} {footer}")]) == (1, (note,))
    assert _outside([(1, f"{footer}")]) is None  # no reference at all
    assert _outside([(1, "See page 3 of 7 for details.")]) is None  # still a page of this PDF


def test_a_named_document_this_pdf_prints_elsewhere_is_not_proven_outside() -> None:
    heading = [(50, 300, "Preventive Schedule")]
    assert _outside([(1, PREVENTIVE)], heading) is None
    prose = [(50, 300, "The preventive schedule lists the screenings we cover.")]
    assert _outside([(1, PREVENTIVE)], prose) is None


def test_a_page_without_text_proves_no_named_document_absent() -> None:
    layouts = _layouts([DOC[0], DOC[1]])
    all_units = units(layouts)
    assert outside_reference([(1, PREVENTIVE)], all_units, text_complete=False) is None
    web = "See www.example.com for details."  # outside material needs no absence proof
    assert outside_reference([(1, web)], all_units, text_complete=False) == (1, (web,))


@pytest.mark.parametrize(
    "text",
    [
        "*See Rehab Visits section.",  # a part of this document
        "See the chart starting on page 2 for how much you pay.",
        "See the Common Medical Events chart below.",
        "Refer to the SIDE JOURNEY Provision for Further Details",  # not a document
        "See Healthy Living Program for more information.",
        "For more information about limitations.",  # sends nowhere it names
        "Refer to the exclusions in this Evidence of Coverage.",  # this document itself
        "See www.example.com. *See Hospice section.",  # one outside, one not
    ],
)
def test_a_reference_not_proven_outside_is_none(text: str) -> None:
    assert _outside([(1, "$45 copay/visit"), (1, text)]) is None


def test_no_reference_or_references_on_two_pages_is_none() -> None:
    assert _outside([(1, "$45 copay/visit"), (1, "Prior authorization required.")]) is None
    two = [(1, "See www.example.com."), (2, "Call 1-800-555-0100 for details.")]
    assert _outside(two) is None


def test_a_footnote_on_a_later_page_names_its_own_page() -> None:
    got = _outside([(1, "$45 copay/visit*"), (2, "* See your plan document for limits.")])
    assert got == (2, ("* See your plan document for limits.",))


def test_words_longer_than_the_contract_allows_are_never_cut() -> None:
    long = "See www.example.com for " + "the full list of limits " * 50 + "."
    assert _outside([(1, long)]) is None


# ------------------------------------------------------------------ the yellow rule


def _vf(conditions: list[str], where: tuple[int, tuple[str, ...]] | None) -> VerifiedFact:
    vf = VerifiedFact(
        EngineFact(1, "Specialist visit", (), NETWORK[1], 1, "$45", (0, 0, 9, 9), True)
    )
    vf.open_conditions = list(conditions)
    vf.outside_reference = where
    vf.semantic_confirmed = True
    return vf


WHERE = (1, ("See your plan document.",))


@pytest.mark.parametrize("held", [[EXT], [XREF]])
def test_only_an_outside_reference_with_the_judge_is_this_yellow(held: list[str]) -> None:
    vf = _vf(held, WHERE)
    assert vf.found_reason == "outside_reference" and vf.found_not_confirmed
    assert not vf.presentable_as_verified  # never verified
    assert not _outcome_fixed(vf)  # the judge's verdict decides it
    vf.semantic_confirmed = False
    assert vf.found_reason is None and not vf.found_not_confirmed


@pytest.mark.parametrize(
    ("held", "where"),
    [
        ([EXT], None),  # the code could not prove the reference is outside
        ([XREF], None),
        ([EXT, GOV], WHERE),  # anything else open
        ([XREF, OpenCondition.FOOTNOTE], WHERE),
        ([EXT, "hidden_text"], WHERE),
        ([EXT, OpenCondition.HEADING], WHERE),
    ],
)
def test_anything_else_open_or_unproven_is_no_yellow(
    held: list[str], where: tuple[int, tuple[str, ...]] | None
) -> None:
    vf = _vf(held, where)
    assert vf.found_reason is None and not vf.found_not_confirmed
    assert _outcome_fixed(vf)  # never sent to the judge: nothing it says can change it


def test_the_governing_yellow_is_unchanged() -> None:
    vf = _vf([GOV], None)
    assert vf.found_reason == "governing_text_unverified" and vf.found_not_confirmed


def test_link_records_the_page_each_footnote_is_printed_on() -> None:
    layouts = _layouts(
        [[(50, 100, "Specialist visit"), (300, 100, "$45*")], [(50, 100, "*See www.example.com.")]]
    )
    (vf,) = link(
        [EngineFact(1, "Specialist visit", (), NETWORK[1], 1, "$45*", (300, 90, 330, 102), True)],
        layouts,
    )
    assert vf.footnotes == ["*See www.example.com."] and vf.footnote_pages == [2]


# ------------------------------------------------------------------ the pipeline


def _table_pdf(value_lines: list[str]) -> bytes:
    """test_reconcile's ruled table, the specialist cell printing ``value_lines``."""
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
    c.save()
    return buf.getvalue()


LINES = ["$45 copay/visit. See your plan", "document for more information."]
VALUE = " ".join(LINES)


def _run(judge: FakeJudge | None) -> tuple[Any, bytes, VerifiedFact]:
    pdf = _table_pdf(LINES)
    reader = FakeReader(_doc("opendataloader", [("Specialist visit", NETWORK[1], VALUE)]))
    result = RecoveryPipeline(Engines(reader, judge=judge), policy=OPEN).run(pdf, _auth(pdf))
    fact = next(f for f in result.facts if f.fact.label == "Specialist visit")
    return result, pdf, fact


def test_the_judge_now_decides_a_value_that_depends_on_another_document() -> None:
    judge = FakeJudge()
    _result, _pdf, fact = _run(judge)
    assert fact.open_conditions == [EXT], fact.open_conditions
    assert fact.outside_reference == (1, ("See your plan document for more information.",))
    assert fact.semantic_confirmed and fact.found_reason == "outside_reference"
    assert not fact.presentable_as_verified
    assert any("$45 copay/visit" in r for r in judge.requests)


def test_without_a_judge_it_stays_plain_couldnt_confirm() -> None:
    result, pdf, fact = _run(None)
    assert fact.semantic_reasons == ["judge_not_run"] and fact.found_reason is None
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.state is FactState.COULDNT_CONFIRM and c.found_not_confirmed is None


def test_a_judge_rejection_keeps_it_plain_couldnt_confirm() -> None:
    result, pdf, fact = _run(FakeJudge(ok=False))
    assert fact.found_reason is None
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.found_not_confirmed is None


# ------------------------------------------------------------------ the contract fact


def test_the_contract_fact_carries_the_value_the_page_and_the_printed_reference() -> None:
    result, pdf, fact = _run(FakeJudge())
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.state is FactState.COULDNT_CONFIRM and c.value is None and c.check_page == 1
    found = c.found_not_confirmed
    assert found is not None and found.reason is FoundReason.OUTSIDE_REFERENCE
    assert found.value.number == 45 and found.limitation_text is None
    assert found.reference_page == 1
    assert found.reference_words == ["See your plan document for more information."]
    assert c.provenance.judge_check is not None and c.provenance.judge_check.passed
    # printed in the value's own cell here: the printed words shown with it hold them
    assert fact.fact.value == VALUE


@pytest.mark.parametrize(
    "spoil",
    [
        lambda f: setattr(f, "semantic_confirmed", False),
        lambda f: setattr(f, "outside_reference", None),
        lambda f: f.open_conditions.append(OpenCondition.FOOTNOTE),
        lambda f: f.open_conditions.append("hidden_text"),
        lambda f: f.open_conditions.append("instructions_in_document"),
    ],
)
def test_anything_else_keeps_the_contract_fact_plain(spoil: Any) -> None:
    result, pdf, fact = _run(FakeJudge())
    spoil(fact)
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.state is FactState.COULDNT_CONFIRM and c.found_not_confirmed is None
    assert c.value is None


# ------------------------------------------------------------------ contract validators


def _found(**change: Any) -> dict[str, Any]:
    data: dict[str, Any] = {
        "reason": FoundReason.OUTSIDE_REFERENCE,
        "value": FactValue(
            kind=ValueKind.AMOUNT, number=Decimal(45), currency="USD", basis=Basis.PER_VISIT
        ),
        "reference_page": 2,
        "reference_words": ["See your plan document."],
    }
    data.update(change)
    return data


def _yellow(found: dict[str, Any], **change: Any) -> Fact:
    ok = CheckResult(passed=True, checker="code", checker_version="1")
    judge = CheckResult(passed=True, checker="j", checker_version="1", model_family="google")
    data: dict[str, Any] = {
        "id": "f-1",
        "plan_id": "p",
        "benefit_label": "Specialist visit",
        "state": FactState.COULDNT_CONFIRM,
        "evidence": [
            Evidence(document_sha256="a" * 64, page=1, value_span=TextSpan(page=1, start=0, end=4))
        ],
        "provenance": Provenance(
            parser=ParserInfo(name="p", version="1"),
            extractor_model_family="anthropic",
            structural_check=ok,
            judge_check=judge,
            created_at=datetime.now(UTC),
        ),
        "check_page": 1,
        "found_not_confirmed": FoundNotConfirmed(**found),
    }
    data.update(change)
    return Fact(**data)


def test_the_contract_accepts_an_outside_reference_yellow() -> None:
    f = _yellow(_found())
    assert f.found_not_confirmed is not None and f.found_not_confirmed.reference_page == 2


@pytest.mark.parametrize(
    "change",
    [
        {"reference_page": None},  # where to check is required
        {"reference_page": 0},
        {"reference_words": []},  # the printed words are required
        {"reference_words": [""]},
        {"reference_words": ["x" * 1001]},
        {"limitation_text": "Prior authorization required."},  # not this kind's words
    ],
)
def test_the_contract_refuses_an_outside_reference_yellow_that_breaks_a_rule(
    change: dict[str, Any],
) -> None:
    with pytest.raises(ValidationError):
        FoundNotConfirmed(**_found(**change))


def test_a_governing_yellow_never_carries_reference_words() -> None:
    with pytest.raises(ValidationError):
        FoundNotConfirmed(**_found(reason=FoundReason.GOVERNING_TEXT_UNVERIFIED))
    plain = _found(reason=FoundReason.GOVERNING_TEXT_UNVERIFIED, reference_page=None,
                   reference_words=[])  # fmt: skip
    assert FoundNotConfirmed(**plain).reference_page is None


@pytest.mark.parametrize("state", [FactState.VERIFIED])
def test_an_outside_reference_yellow_is_never_verified(state: FactState) -> None:
    with pytest.raises(ValidationError):
        _yellow(_found(), state=state)
