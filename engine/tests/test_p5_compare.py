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

from app.categories.dictionary import match_synonym
from app.compare import after_heading, compare, group_headings, name_tokens, same_label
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


def test_a_section_heading_the_reader_proved_is_not_part_of_the_benefit() -> None:
    # "Widget Services" is the table's group row printed above one row only, so no
    # heading shared by several names reveals it; the reader's own heading does
    a = doc("a", [verified("a", "Gadget Rescue")])
    b_fact = verified(
        "b",
        "Coinsurance — Widget Services Gadget Rescue and Return",
        group_heading="Widget Services",
    )
    out = run(a, doc("b", [b_fact]))
    assert len(out.rows) == 1 and out.rows[0].section is Section.IN_ALL
    assert out.rows[0].details["b"][0].id == b_fact.id
    # control: the same label without a proven heading stays a separate benefit
    bare = b_fact.model_copy(update={"group_heading": None})
    assert len(run(a, doc("b", [bare])).rows) == 2
    # the benefit's category comes from the row name, not from words of its heading
    shares = doc("a", [verified("a", "Coinsurance", "20")])
    oop = verified(
        "b",
        "Coinsurance for Widget Expenses Out of Pocket Maximum",
        group_heading="Coinsurance for Widget Expenses",
    )
    out = run(shares, doc("b", [verified("b", "Coinsurance", "30"), oop]))
    assert row_of(out, "b", oop.benefit_label).category_key == "oop"
    assert [f.benefit_label for f in row_of(out, "b", "Coinsurance").details["b"]] == [
        "Coinsurance"
    ]
    # a heading the name does not start with strips nothing
    assert after_heading("Gadget Rescue and Return", "Widget Services") == ""
    assert after_heading("Widget Services", "Widget Services") == ""
    assert after_heading("Widget Services: Gadget Rescue", "Widget Services") == "Gadget Rescue"


def test_dictionary_synonyms_join_other_wordings_of_one_benefit() -> None:
    # entries in the synonym dictionary only (no fuzzy or model matching): made-up labels
    for label, key in [
        ("Lost Checked Luggage (per trip)", "luggage"),
        ("Lost Luggage", "luggage"),
        ("Emergency Local Ambulance - per Injury", "ambulance"),
        ("Ambulance Services", "ambulance"),
        ("Urgent Care Clinic (In-Network)", "urgent"),
    ]:
        hit = match_synonym(label)
        assert hit is not None and hit.key == key, label
    for label in ("Lost Passport", "Air Ambulance Transfer", "Luggage Delay"):
        assert match_synonym(label) is None, label
    a = doc(
        "a",
        [
            verified("a", "Lost Checked Luggage"),
            verified("a", "Emergency Local Ambulance"),
            verified("a", "Urgent Care Clinic — Copayment:"),
        ],
    )
    b = doc(
        "b",
        [verified("b", "Lost Luggage"), verified("b", "Ambulance"), verified("b", "Urgent Care")],
    )
    out = run(a, b)
    assert len(out.rows) == 3 and all(r.section is Section.IN_ALL for r in out.rows)
    assert {r.category_key for r in out.rows} == {"luggage", "ambulance", "urgent"}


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
    # a value read but not verified (couldn't confirm) is never compared either
    read = unconfirmed("b", "Deductible").model_copy(
        update={
            "value": FactValue(
                kind=ValueKind.AMOUNT, number=Decimal(900), currency="USD", basis=Basis.PER_INCIDENT
            )
        }
    )
    assert run(a, doc("b", [read])).rows[0].markers == []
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


def _words(doc_name: str, text: str, tier: NetworkTier = NetworkTier.UNSPECIFIED) -> Fact:
    f = verified(doc_name, "Out-of-pocket maximum", tier=tier)
    value = FactValue(kind=ValueKind.TEXT, text=text, basis=Basis.NOT_STATED)
    return f.model_copy(update={"value": value})


@pytest.mark.parametrize(
    ("one", "other", "same"),
    [
        ("$3,000 person / $6,000 family.", "$3,000 person / $6,000 family", True),
        ("$3,000 person; $6,000 family", "$3,000 person, $6,000  family", True),
        ("Out-of-network: 40%", "Out of network 40%", True),
        ("$3,000 person", "$3,500 person", False),
        ("$2.5", "$25", False),
        ("$1,500", "$15,00", False),
        ("80/20", "8020", False),
        ("40%", "40", False),
        ("covered", "not covered", False),
    ],
)
def test_punctuation_alone_is_not_a_difference(one: str, other: str, same: bool) -> None:
    row = run(doc("a", [_words("a", one)]), doc("b", [_words("b", other)])).rows[0]
    assert (RowMarker.DIFFERS not in row.markers) is same


def test_an_out_of_network_fact_never_stands_in_for_the_in_network_one() -> None:
    out = verified("a", "Emergency Room", "400", tier=NetworkTier.OUT_OF_NETWORK)
    unsure = unconfirmed("a", "Emergency Room")
    b = doc("b", [verified("b", "Emergency Room", "200", tier=NetworkTier.IN_NETWORK)])
    # not confirmed in network: that stays the cell; the out-of-network fact is in details
    row = run(doc("a", [out, unsure]), b).rows[0]
    cell, details = next(iter(row.cells.values())), next(iter(row.details.values()))
    assert cell.id == unsure.id
    assert {f.id for f in details} == {out.id, unsure.id}
    # confirmed in network: the cell, although the out-of-network fact is printed first
    inn = verified("a", "Emergency Room", "100", tier=NetworkTier.IN_NETWORK)
    assert next(iter(run(doc("a", [out, inn]), b).rows[0].cells.values())).id == inn.id
    # the only fact stays the cell; its tier says what it is
    only = next(iter(run(doc("a", [out]), b).rows[0].cells.values()))
    assert only.id == out.id and only.qualifiers.network_tier is NetworkTier.OUT_OF_NETWORK
