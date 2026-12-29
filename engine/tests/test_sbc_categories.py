"""SBC form rows -> categories (owner, 2026-12-05): a known SBC question or a known event
question + a known row name maps by the form's closed table, in SBC documents only.

Made-up facts; the labels are the uniform SBC form's printed wordings."""

import pytest

from app.api.extract import categorise
from app.categories.sbc import sbc_row
from app.schemas.comparison import CompareDocument
from app.schemas.document import ParserInfo
from app.schemas.extraction import DocumentClassification, DocumentKind, Extraction, KindRule
from app.schemas.facts import Fact
from tests.test_p5_compare import SHA, _ev, doc, row_of, run, verified

OFFICE = "If you visit a health care provider’s office or clinic"  # noqa: RUF001 - printed
ATTENTION = "If you need immediate medical attention"
PREGNANT = "If you are pregnant"
DRUGS = (
    "If you need drugs to treat your illness or condition More information about "
    "prescription drug coverage is available at http://www.examp le.com/drug list/"
)


def _row(label: str, heading: str | None = None) -> str | None:
    hit = sbc_row(label, heading)
    return hit.key if hit else "UNKNOWN"


@pytest.mark.parametrize(
    ("label", "heading", "key"),
    [
        ("What is the overall deductible?", None, "ded"),
        ("What is the out-of-pocket limit for this plan?", None, "oop"),
        ("What is the out-ofpocket limit for this plan?", None, "oop"),
        ("What is the out-of- pocket limit for this plan?", None, "oop"),
        ("What is the out–of–pocket limit for this plan?", None, "oop"),  # noqa: RUF001
        (f"{ATTENTION} Emergency room care", ATTENTION, "er"),
        (f"{ATTENTION} Urgent care", ATTENTION, "urgent"),
        (f"{ATTENTION} Emergency medical transportation", ATTENTION, "ambulance"),
        (f"{OFFICE} Primary care visit to treat an injury or illness", OFFICE, "doc"),
        (f"{OFFICE} Primary care visit to treat an injury or illness.", OFFICE, "doc"),
        (f"{OFFICE} Specialist visit", OFFICE, "spec"),
        (f"{DRUGS} Generic drugs", DRUGS, "rx"),
        (f"{DRUGS} Generic drugs (Tier 1)", DRUGS, "rx"),
        (f"{DRUGS.replace('condition', 'condition†')} Generic drugs", None, "UNKNOWN"),
        # the event question printed without the reader's heading
        (f"{ATTENTION} Emergency room care", None, "er"),
        ("If you have a hospital stay† Emergency room care", None, "er"),
        ("Emergency medical transportation", None, "ambulance"),
    ],
)
def test_known_sbc_rows_map_to_their_category(label: str, heading: str | None, key: str) -> None:
    assert _row(label, heading) == key


@pytest.mark.parametrize(
    ("label", "heading", "key"),
    [
        # known rows that are not the target: no category
        ("What is not included in the out-of-pocket limit?", None, None),
        ("What is not included in the out–of–pocket limit?", None, None),  # noqa: RUF001
        ("Do you need a referral to see a specialist?", None, None),
        (
            "What is the out-of-pocket limit for this plan? Per family:",
            "What is the out-of-pocket limit for this plan?",
            None,
        ),
        (f"{DRUGS} Preferred brand drugs", DRUGS, None),
        (f"{DRUGS} Non-preferred brand drugs (Tier 3)", DRUGS, None),
        (f"{DRUGS} Specialty drugs", DRUGS, None),
        (f"{PREGNANT} Office visits", PREGNANT, None),
        ("Office visits", None, None),
        # not a known form row: the general rule applies
        (f"{DRUGS} Generic drugs", None, "UNKNOWN"),  # the address is proven only by a heading
        (f"{ATTENTION} Emergency room care and more", ATTENTION, "UNKNOWN"),
        ("Some heading Emergency room care", "Some heading", "UNKNOWN"),
        ("Emergency room care at a partner hospital", None, "UNKNOWN"),
        ("Dental care (Adult)", None, "UNKNOWN"),
    ],
)
def test_other_rows_get_no_form_category(label: str, heading: str | None, key: str | None) -> None:
    assert _row(label, heading) == key


def test_emergency_transport_is_never_the_er_row() -> None:
    assert _row(f"{ATTENTION} Emergency medical transportation", ATTENTION) == "ambulance"
    assert _row(f"{OFFICE} Specialist visit", OFFICE) != _row(
        f"{OFFICE} Primary care visit to treat an injury or illness", OFFICE
    )


def _fact(label: str, heading: str | None = None) -> Fact:
    return verified("a", label, group_heading=heading)


SAME_LABELS = [
    _fact("What is the overall deductible?"),
    _fact("What is the out-of-pocket limit for this plan?"),
    _fact(f"{ATTENTION} Emergency room care", ATTENTION),
    _fact(f"{ATTENTION} Emergency medical transportation", ATTENTION),
    _fact(f"{OFFICE} Specialist visit", OFFICE),
    _fact(f"{DRUGS} Generic drugs (Tier 1)", DRUGS),
    _fact(f"{DRUGS} Preferred brand drugs (Tier 2)", DRUGS),
    _fact("Office visits"),
    _fact("Chiropractic care"),
]


def test_categorise_uses_the_form_in_an_sbc_only() -> None:
    sbc, _ = categorise(SAME_LABELS, {}, DocumentKind.SBC)
    other, _ = categorise(SAME_LABELS, {}, DocumentKind.INTERNATIONAL_STUDENT)
    unknown, _ = categorise(SAME_LABELS, {})
    assert [f.category_key for f in sbc] == [
        "ded",
        "oop",
        "er",
        "ambulance",
        "spec",
        "rx",
        None,
        None,
        "chiro",
    ]
    # the same labels in any other document: the general synonym rule, unchanged
    expected_other = [None, None, None, None, None, None, None, "doc", "chiro"]
    assert [f.category_key for f in other] == expected_other
    assert [f.category_key for f in unknown] == expected_other


def test_an_excluded_drugs_line_is_not_the_generic_drugs_row() -> None:
    """D-168: "Prescription drugs" in an SBC's list of excluded services made the row
    "Generic prescriptions" say "Not covered" while the drug table printed $10."""
    line = _fact("Prescription drugs")
    assert [f.category_key for f in categorise([line], {}, DocumentKind.SBC)[0]] == [None]
    assert [f.category_key for f in categorise([line], {})[0]] == ["rx"]


def _sbc(facts: list[Fact]) -> CompareDocument:
    d = doc("a", facts)
    cls = DocumentClassification(
        kind=DocumentKind.SBC, rule=KindRule.SBC_FORM_TITLE, evidence=[_ev("a")]
    )
    x = Extraction(
        document_sha256=SHA["a"],
        pages=1,
        parser=ParserInfo(name="t", version="0"),
        facts=facts,
        document_class=cls,
    )
    return d.model_copy(update={"extraction": x})


def test_compare_gives_a_known_sbc_row_the_form_category_only() -> None:
    label = f"{PREGNANT} Office visits"
    facts = [_fact(label, PREGNANT), _fact(f"{ATTENTION} Emergency room care", ATTENTION)]
    c = run(_sbc(facts))
    assert row_of(c, "a", label).category_key is None  # maternity, not a doctor visit
    assert row_of(c, "a", facts[1].benefit_label).category_key == "er"
    # outside an SBC the comparison's general rule is unchanged
    assert row_of(run(doc("a", facts)), "a", label).category_key == "doc"


def test_a_web_address_colon_does_not_join_drug_rows() -> None:
    generic, brand = f"{DRUGS} Generic drugs (Tier 1)", f"{DRUGS} Preferred brand drugs (Tier 2)"
    c = run(doc("a", [_fact(generic, DRUGS), _fact(brand, DRUGS)]))
    assert row_of(c, "a", generic).key != row_of(c, "a", brand).key
    assert row_of(c, "a", generic).category_key == "rx"
    assert row_of(c, "a", brand).category_key is None  # not merged into generic drugs
