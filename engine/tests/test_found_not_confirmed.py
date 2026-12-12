"""Yellow, "found, not fully confirmed" (owner 2026-12-12, beta.1 lane L1).

A table value whose ONLY open condition is its row's unproven governing cell
(``governing_text_unverified``) and that passed everything else a verified value needs (key
1, the code reading, the judge by the same votes) is couldn't confirm with its value, the
reason and the printed limitation words in ``found_not_confirmed``. It is never verified,
and anything else that is open keeps it a plain couldn't confirm.
"""

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import pytest
from pydantic import ValidationError

from app.reconcile.engine import Fact as EngineFact
from app.reconcile.layout import Box, read_layouts
from app.reconcile.verify import Candidate, Occurrence, Status, Verdict
from app.recovery.pipeline import _outcome_fixed
from app.recovery.restrictions import OpenCondition, link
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
    HeldBecause,
    Provenance,
    ValueKind,
)
from tests.test_present import _contract, _facts
from tests.test_recovery import NET
from tests.test_semantic import FakeJudge

LIM = "Limitations, Exceptions, & Other Important Information"


@pytest.fixture(autouse=True)
def _prices(monkeypatch: pytest.MonkeyPatch) -> None:
    for provider in ("NVIDIA", "ANTHROPIC"):
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_OUT", "0")


GOV = OpenCondition.GOVERNING_UNVERIFIED


def _fact(label: str, header: str, value: str) -> EngineFact:
    return EngineFact(1, label, (), header, 1, value, (0, 0, 10, 10), True)


def _proposed(label: str, value: str, *, exact: bool = True) -> Verdict:
    """A reader's limitation cell for ``label`` the verifier did not prove for the row,
    its words located word for word on the page (``exact``) or not."""
    box = Box(300, 0, 400, 10)
    where = Occurrence(box, value, box, exact, True)
    return Verdict(
        Candidate("opendataloader", 1, (), label, (NET, LIM), value),
        Status.REJECTED,
        ("header_not_above_value_column",),
        value=where,
    )


# ------------------------------------------------------------------ link (restrictions)


def test_a_proposed_limitation_printed_on_the_page_is_carried_not_attached() -> None:
    (vf,) = link(
        [_fact("Specialist visit", NET, "$45 copay/visit")],
        verdicts=[_proposed("Specialist visit", "Prior authorization required.")],
    )
    assert vf.open_conditions == [GOV]
    assert vf.proposed_limitation == "Prior authorization required."
    assert vf.restrictions == []  # never attached as a proven restriction


def test_no_limitation_is_quoted_unless_located_exactly_and_unambiguous() -> None:
    (loose,) = link(
        [_fact("Specialist visit", NET, "$45 copay/visit")],
        verdicts=[_proposed("Specialist visit", "Prior authorization", exact=False)],
    )
    assert loose.open_conditions == [GOV] and loose.proposed_limitation == ""
    (two,) = link(
        [_fact("Specialist visit", NET, "$45 copay/visit")],
        verdicts=[
            _proposed("Specialist visit", "Prior authorization required."),
            _proposed("Specialist visit", "Referral required."),
        ],
    )
    assert two.open_conditions == [GOV] and two.proposed_limitation == ""
    (other_row,) = link(
        [_fact("Specialist visit", NET, "$45 copay/visit")],
        verdicts=[_proposed("Urgent care", "Prior authorization required.")],
    )
    assert other_row.open_conditions == [GOV] and other_row.proposed_limitation == ""


def test_found_not_confirmed_needs_the_judge_and_governing_as_the_only_open_condition() -> None:
    (vf,) = link(
        [_fact("Specialist visit", NET, "$45 copay/visit")],
        verdicts=[_proposed("Specialist visit", "Prior authorization required.")],
    )
    assert not vf.found_not_confirmed  # key 2 not confirmed
    vf.semantic_confirmed = True
    assert vf.found_not_confirmed and not vf.presentable_as_verified  # never verified
    vf.open_conditions.append(OpenCondition.CROSS_REFERENCE)
    assert not vf.found_not_confirmed
    vf.open_conditions[:] = ["hidden_text", GOV]  # a hold added after the judge
    assert not vf.found_not_confirmed


def test_only_a_governing_only_fact_goes_to_the_judge_among_open_ones() -> None:
    (vf,) = link(
        [_fact("Specialist visit", NET, "$45 copay/visit")],
        verdicts=[_proposed("Specialist visit", "Prior authorization required.")],
    )
    assert not _outcome_fixed(vf)  # its verdict decides yellow
    vf.open_conditions.append(OpenCondition.CROSS_REFERENCE)
    assert _outcome_fixed(vf)
    (plain,) = link([_fact("Specialist visit", NET, "$45 copay/visit")])
    assert plain.open_conditions == [] and not _outcome_fixed(plain)


# ------------------------------------------------------------------ the pipeline


def _governing_run(judge: FakeJudge | None) -> tuple[Any, bytes, Any]:
    """The test table, plus a reader's limitation cell for the specialist row that is not
    printed on the page: the page has a governing column, the row's cell is unproven."""
    result, pdf = _facts(
        judge,
        [
            ("Specialist visit", NET, "$45 copay/visit"),
            ("Specialist visit", LIM, "Prior authorization required."),
        ],
    )
    fact = next(
        f for f in result.facts if f.fact.label == "Specialist visit" and f.fact.header == NET
    )
    return result, pdf, fact


def test_the_judge_now_decides_a_governing_only_fact() -> None:
    judge = FakeJudge()
    _result, _pdf, fact = _governing_run(judge)
    assert fact.open_conditions == [GOV]
    assert fact.semantic_confirmed and fact.found_not_confirmed
    assert not fact.presentable_as_verified
    assert any("$45 copay/visit" in r for r in judge.requests)


def test_a_governing_only_fact_without_a_judge_stays_plain_couldnt_confirm() -> None:
    result, pdf, fact = _governing_run(None)
    assert fact.semantic_reasons == ["judge_not_run"] and not fact.found_not_confirmed
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.state is FactState.COULDNT_CONFIRM and c.found_not_confirmed is None


# ------------------------------------------------------------------ the contract fact


def test_a_yellow_fact_is_couldnt_confirm_with_its_value_reason_and_page() -> None:
    result, pdf, fact = _governing_run(FakeJudge())
    fact.proposed_limitation = "Prior authorization required."
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.state is FactState.COULDNT_CONFIRM and c.value is None and c.check_page == 1
    found = c.found_not_confirmed
    assert found is not None and found.reason is FoundReason.GOVERNING_TEXT_UNVERIFIED
    assert found.value.number == 45 and found.value.basis is Basis.PER_VISIT
    assert found.limitation_text == "Prior authorization required."
    assert c.provenance.judge_check is not None and c.provenance.judge_check.passed
    assert c.evidence and c.evidence[0].page == 1
    text = page_text_of(pdf)
    span = c.evidence[0].value_span
    assert text[span.start : span.end] == "$45 copay/visit"


def test_no_printed_limitation_means_none_never_invented() -> None:
    result, pdf, fact = _governing_run(FakeJudge())
    fact.proposed_limitation = ""
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.found_not_confirmed is not None and c.found_not_confirmed.limitation_text is None


@pytest.mark.parametrize(
    "spoil",
    [
        lambda f: setattr(f, "semantic_confirmed", False),  # the judge did not confirm
        lambda f: f.open_conditions.append(OpenCondition.CROSS_REFERENCE),
        lambda f: f.open_conditions.append("hidden_text"),
        lambda f: f.open_conditions.append("instructions_in_document"),
    ],
)
def test_anything_else_open_keeps_it_plain_couldnt_confirm(spoil: Any) -> None:
    result, pdf, fact = _governing_run(FakeJudge())
    spoil(fact)
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.state is FactState.COULDNT_CONFIRM and c.found_not_confirmed is None
    assert c.value is None


def test_an_unclear_basis_reading_is_never_yellow() -> None:
    import dataclasses  # noqa: PLC0415

    result, pdf, fact = _governing_run(FakeJudge())
    fact.readings = [dataclasses.replace(r, basis=Basis.UNCLEAR) for r in fact.readings]
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.found_not_confirmed is None


def page_text_of(pdf: bytes) -> str:
    from app.recovery.present import page_text  # noqa: PLC0415

    return page_text(read_layouts(pdf)[0])


# ------------------------------------------------------------------ contract validators


def _provenance(judged: bool = True, family: str | None = "anthropic") -> Provenance:
    ok = CheckResult(passed=True, checker="code", checker_version="1")
    judge = CheckResult(passed=True, checker="j", checker_version="1", model_family="google")
    return Provenance(
        parser=ParserInfo(name="p", version="1"),
        extractor_model_family=family,
        structural_check=ok,
        judge_check=judge if judged else None,
        created_at=datetime.now(UTC),
    )


def _yellow(**change: Any) -> Fact:
    evidence = Evidence(
        document_sha256="a" * 64, page=1, value_span=TextSpan(page=1, start=0, end=4)
    )
    data: dict[str, Any] = {
        "id": "f-1",
        "plan_id": "p",
        "benefit_label": "Specialist visit",
        "state": FactState.COULDNT_CONFIRM,
        "evidence": [evidence],
        "provenance": _provenance(),
        "check_page": 1,
        "found_not_confirmed": FoundNotConfirmed(
            reason=FoundReason.GOVERNING_TEXT_UNVERIFIED,
            value=FactValue(
                kind=ValueKind.AMOUNT, number=Decimal(45), currency="USD", basis=Basis.PER_VISIT
            ),
        ),
    }
    data.update(change)
    return Fact(**data)


def test_the_contract_accepts_a_yellow_couldnt_confirm() -> None:
    assert _yellow().found_not_confirmed is not None


@pytest.mark.parametrize(
    "change",
    [
        {"state": FactState.VERIFIED},  # never verified
        {"value": FactValue(kind=ValueKind.TEXT, text="x", basis=Basis.NOT_APPLICABLE)},
        {"evidence": []},
        {"held_because": [HeldBecause.HIDDEN_TEXT]},
        {"provenance": _provenance(judged=False)},  # both keys, as verified
        {"provenance": _provenance(family="google")},  # a judge of another family
    ],
)
def test_the_contract_refuses_a_yellow_that_breaks_a_rule(change: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        _yellow(**change)


def test_the_contract_refuses_an_unclear_basis_and_an_unknown_reason() -> None:
    unclear = FactValue(kind=ValueKind.AMOUNT, number=Decimal(1), currency="USD",
                        basis=Basis.UNCLEAR)  # fmt: skip
    found = FoundNotConfirmed(reason=FoundReason.GOVERNING_TEXT_UNVERIFIED, value=unclear)
    with pytest.raises(ValidationError):
        _yellow(found_not_confirmed=found)
    with pytest.raises(ValidationError):
        FoundNotConfirmed.model_validate(
            {"reason": "external_reference",
             "value": {"kind": "text", "text": "x", "basis": "not_applicable"}}
        )  # fmt: skip
