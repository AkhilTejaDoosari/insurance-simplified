"""P5: the comparison - every benefit in exactly one section, "differs" and "different
basis" markers, and a search before any cell says "not mentioned in this document".

Made-up documents, labels and amounts; each test fails with its rule turned off.
"""

import re
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.compare import compare, group_headings, name_tokens, same_label
from app.core.config import Environment, Settings
from app.main import create_app
from app.schemas.comparison import (
    CompareDocument,
    ComparePlan,
    CompareRequest,
    RowMarker,
    Section,
)
from app.schemas.document import ParserInfo, TextSpan
from app.schemas.extraction import (
    DocumentClassification,
    DocumentKind,
    Extraction,
    KindRule,
)
from app.schemas.facts import (
    Basis,
    Evidence,
    Fact,
    FactScope,
    FactState,
    FactValue,
    NetworkTier,
    Qualifiers,
    ValueKind,
    YearKind,
)
from app.schemas.plans import PlanLevel
from tests.factories import provenance

PARSER = ParserInfo(name="t", version="0")
SHA = {"a": "a" * 64, "b": "b" * 64, "c": "c" * 64}


def _ev(doc: str, page: int = 1) -> Evidence:
    return Evidence(
        document_sha256=SHA[doc], page=page, value_span=TextSpan(page=page, start=0, end=4)
    )


def verified(
    doc: str,
    label: str,
    n: str = "250",
    basis: Basis = Basis.NOT_STATED,
    tier: NetworkTier = NetworkTier.UNSPECIFIED,
    **extra: Any,
) -> Fact:
    ident = re.sub(r"[^A-Za-z0-9]+", "-", f"{doc}-{label}-{n}-{basis}-{tier}")
    return Fact(
        id=ident[:120],
        plan_id=doc,
        benefit_label=label,
        state=FactState.VERIFIED,
        value=FactValue(
            kind=ValueKind.AMOUNT,
            number=Decimal(n),
            currency="USD",
            basis=basis,
            year_kind=YearKind.POLICY if basis is Basis.PER_YEAR else None,
        ),
        qualifiers=Qualifiers(network_tier=tier, **extra.pop("qualifiers", {})),
        evidence=extra.pop("evidence", [_ev(doc)]),
        provenance=provenance(),
        **extra,
    )


def unconfirmed(doc: str, label: str, page: int = 1) -> Fact:
    return Fact(
        id=re.sub(r"[^A-Za-z0-9]+", "-", f"{doc}-{label}-cc")[:120],
        plan_id=doc,
        benefit_label=label,
        state=FactState.COULDNT_CONFIRM,
        check_page=page,
        provenance=provenance(),
    )


def doc(
    name: str,
    facts: list[Fact],
    *,
    pages: list[str] | None = None,
    search: dict[str, int | None] | None = None,
    scanned: list[int] | None = None,
    levels: list[PlanLevel] | None = None,
) -> CompareDocument:
    pages = pages or ["Lorem ipsum."]
    cls = None
    if scanned:
        cls = DocumentClassification(
            kind=DocumentKind.UNKNOWN, rule=KindRule.NO_RULE, scanned_pages=scanned
        )
    x = Extraction(
        document_sha256=SHA[name],
        pages=len(pages),
        parser=PARSER,
        facts=facts,
        category_search=search or {},
        document_class=cls,
        plan_levels=levels or [],
    )
    return CompareDocument(extraction=x, pages=pages)


def run(*docs: CompareDocument) -> Any:
    plans = [
        ComparePlan(
            plan_id=d.extraction.document_sha256[0], document_sha256=d.extraction.document_sha256
        )
        for d in docs
    ]
    return compare(CompareRequest(documents=list(docs), plans=plans))


def row_of(c: Any, plan: str, label: str) -> Any:
    return next(r for r in c.rows if any(f.benefit_label == label for f in r.details.get(plan, [])))


def test_every_benefit_lands_in_exactly_one_section() -> None:
    a = doc(
        "a", [verified("a", "Ambulance"), verified("a", "Laboratory"), verified("a", "Hospice")]
    )
    b = doc("b", [verified("b", "Ambulance"), verified("b", "Laboratory")])
    c = doc("c", [verified("c", "Ambulance")])
    out = run(a, b, c)
    sections = {r.label: r.section for r in out.rows}
    assert sections == {
        "Ambulance": Section.IN_ALL,
        "Laboratory": Section.IN_SOME,
        "Hospice": Section.ONLY_ONE,
    }
    lab = row_of(out, "a", "Laboratory")
    nm = lab.cells["c"]
    assert nm.state is FactState.NOT_MENTIONED and nm.searched_document
    assert nm.mentioned_by_plan_ids == ["a", "b"]


def test_a_printed_name_is_couldnt_confirm_with_its_page_never_not_mentioned() -> None:
    a = doc("a", [verified("a", "Hospice Care")])
    b = doc("b", [], pages=["Nothing here.", "Hospice care is limited to 30 days."])
    cell = run(a, b).rows[0].cells["b"]
    assert cell.state is FactState.COULDNT_CONFIRM and cell.check_page == 2
    # the dictionary search the extraction recorded counts too
    a2 = doc("a", [verified("a", "Deductible")])
    b2 = doc("b", [], search={"ded": 3}, pages=["x", "y", "z"])
    assert run(a2, b2).rows[0].cells["b"].check_page == 3
    # an unread (scanned) page is never searched: couldn't confirm there
    b3 = doc("b", [], pages=["x", ""], scanned=[2])
    cell3 = run(a, b3).rows[0].cells["b"]
    assert cell3.state is FactState.COULDNT_CONFIRM and cell3.check_page == 2


def test_the_same_benefit_in_other_words_is_one_row() -> None:
    a = doc(
        "a",
        [
            verified("a", "Emergency Room Co-payment"),
            verified(
                "a", "If you need help recovering or have other special health Home health care"
            ),
            verified("a", "Intensive Care Unit"),
        ],
    )
    b = doc(
        "b",
        [
            verified("b", "Hospital Emergency Room: International"),
            verified(
                "b",
                "If you need help recovering or have other special health needs Home health care",
            ),
            verified("b", "Coinsurance — Inpatient or Outpatient Services Intensive Care"),
            verified("b", "Coinsurance — Inpatient or Outpatient Services Surgery"),
        ],
    )
    out = run(a, b)
    assert row_of(out, "a", "Emergency Room Co-payment").section is Section.IN_ALL
    assert row_of(out, "a", "Intensive Care Unit").section is Section.IN_ALL
    home = row_of(
        out, "b", "If you need help recovering or have other special health needs Home health care"
    )
    assert home.section is Section.IN_ALL


def test_different_benefits_stay_separate() -> None:
    assert not same_label(
        name_tokens("Rehabilitation services"), name_tokens("Habilitation services")
    )
    a = doc("a", [verified("a", "Bedside Visit"), verified("a", "Emergency Reunion")])
    b = doc("b", [verified("b", "Bedside Visit"), verified("b", "Emergency Reunion")])
    out = run(a, b)
    assert len(out.rows) == 2 and all(r.section is Section.IN_ALL for r in out.rows)
    # a group heading's rows are different benefits, inside one document and across
    c = doc(
        "a",
        [
            verified("a", "If you have outpatient surgery Facility fee"),
            verified("a", "If you have a hospital stay Facility fee"),
        ],
    )
    d = doc("b", [verified("b", "If you have a hospital stay Facility fee")])
    out2 = run(c, d)
    assert len(out2.rows) == 2
    assert (
        row_of(out2, "a", "If you have outpatient surgery Facility fee").section is Section.ONLY_ONE
    )
    assert group_headings(["Inpatient Services Surgery", "Inpatient Services Laboratory"]) == {
        "Inpatient Services Surgery": "Surgery",
        "Inpatient Services Laboratory": "Laboratory",
    }


def test_different_basis_is_marked_and_never_same() -> None:
    a = doc("a", [verified("a", "Deductible", "250", Basis.PER_YEAR)])
    b = doc("b", [verified("b", "Deductible", "250", Basis.PER_INCIDENT)])
    row = run(a, b).rows[0]
    assert RowMarker.DIFFERENT_BASIS in row.markers and RowMarker.DIFFERS in row.markers
    # same number, same basis: no marker; a basis not printed is never compared
    same = run(a, doc("b", [verified("b", "Deductible", "250", Basis.PER_YEAR)])).rows[0]
    assert same.markers == []
    unstated = run(a, doc("b", [verified("b", "Deductible", "250", Basis.NOT_STATED)])).rows[0]
    assert RowMarker.DIFFERENT_BASIS not in unstated.markers
    # only verified values are compared
    cc = run(a, doc("b", [unconfirmed("b", "Deductible")])).rows[0]
    assert cc.markers == []
    # compared per network tier
    a2 = doc(
        "a",
        [
            verified("a", "Deductible", "250", Basis.PER_YEAR, NetworkTier.IN_NETWORK),
            verified("a", "Deductible", "500", Basis.PER_INCIDENT, NetworkTier.OUT_OF_NETWORK),
        ],
    )
    b2 = doc("b", [verified("b", "Deductible", "250", Basis.PER_YEAR, NetworkTier.IN_NETWORK)])
    assert run(a2, b2).rows[0].markers == []


def test_values_that_differ_are_marked() -> None:
    a = doc("a", [verified("a", "Ambulance", "100")])
    b = doc("b", [verified("b", "Ambulance", "200")])
    assert run(a, b).rows[0].markers == [RowMarker.DIFFERS]


def test_each_plan_lists_every_fact_and_shows_its_first_verified() -> None:
    a = doc(
        "a",
        [
            unconfirmed("a", "Ambulance"),
            verified("a", "Ambulance", "100", tier=NetworkTier.IN_NETWORK),
            verified("a", "Ambulance", "300", tier=NetworkTier.OUT_OF_NETWORK),
        ],
    )
    row = run(a, doc("b", [verified("b", "Ambulance")])).rows[0]
    assert [f.state for f in row.details["a"]] == [
        FactState.VERIFIED,
        FactState.VERIFIED,
        FactState.COULDNT_CONFIRM,
    ]
    assert row.cells["a"] == row.details["a"][0]


def test_a_level_plan_states_the_shared_facts_and_its_own() -> None:
    lv = [
        PlanLevel(id=f"lvl-{n}", name=n, order=i, evidence=[_ev("a")])
        for i, n in enumerate(["Gold", "Silver"])
    ]
    gold = verified(
        "a",
        "Maternity",
        scope=FactScope.LEVEL_SPECIFIC,
        qualifiers={"plan_level_id": "lvl-Gold"},
        evidence=[
            Evidence(
                **{
                    **_ev("a").model_dump(),
                    "column_header_spans": [TextSpan(page=1, start=5, end=9)],
                }
            )
        ],
    )
    a = doc("a", [verified("a", "Ambulance"), gold], levels=lv)
    plans = [
        ComparePlan(plan_id="gold", document_sha256=SHA["a"], level_id="lvl-Gold"),
        ComparePlan(plan_id="silver", document_sha256=SHA["a"], level_id="lvl-Silver"),
    ]
    out = compare(CompareRequest(documents=[a], plans=plans))
    sections = {r.label: r.section for r in out.rows}
    assert sections["Ambulance"] is Section.IN_ALL
    maternity = next(r for r in out.rows if r.category_key == "mat")
    assert maternity.cells["gold"].state is FactState.VERIFIED
    # the document states it for another level: the user is sent there
    assert maternity.cells["silver"].state is FactState.COULDNT_CONFIRM


def test_the_request_names_only_selected_documents_and_their_levels() -> None:
    a = doc("a", [])
    with pytest.raises(ValidationError, match="not selected"):
        CompareRequest(documents=[a], plans=[ComparePlan(plan_id="p", document_sha256=SHA["b"])])
    lv = [PlanLevel(id="lvl-1", name="Gold", order=0, evidence=[_ev("b")])]
    b = doc("b", [], levels=lv)
    with pytest.raises(ValidationError, match="levels"):
        CompareRequest(documents=[b], plans=[ComparePlan(plan_id="p", document_sha256=SHA["b"])])
    with pytest.raises(ValidationError, match="one text per page"):
        CompareDocument(extraction=a.extraction, pages=["one", "two"])


def test_compare_route_needs_the_service_token() -> None:
    body = CompareRequest(
        documents=[doc("a", [verified("a", "Ambulance")])],
        plans=[ComparePlan(plan_id="a", document_sha256=SHA["a"])],
    ).model_dump(mode="json")
    app = create_app(Settings(Environment.TEST, "tok", "INFO"))
    c = TestClient(app)
    assert c.post("/v1/compare", json=body).status_code == 401
    ok = c.post("/v1/compare", json=body, headers={"Authorization": "Bearer tok"})
    assert ok.status_code == 200
    assert ok.json()["rows"][0]["section"] == "in_all"
