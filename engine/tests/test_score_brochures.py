"""The brochure scorer (P3): every outcome on synthetic key lines and made-up facts.

No real document text: labels, amounts and plan names are invented."""

from decimal import Decimal
from pathlib import Path
from typing import Any

from app.schemas.document import ParserInfo
from app.schemas.extraction import Extraction, Printed
from app.schemas.facts import (
    Basis,
    FactScope,
    FactState,
    FactValue,
    NetworkTier,
    Qualifiers,
    ValueKind,
)
from app.schemas.plans import PlanLevel
from evaluation.score_brochures import (
    KeyLine,
    Shown,
    load_keys,
    score_document,
    score_shown,
    scorecard,
    shown_facts,
    table,
)
from tests import factories as fx


def key(**over: Any) -> KeyLine:
    base: dict[str, Any] = {
        "doc": "abc123",
        "page": 2,
        "section": "Benefits",
        "row_label": "Widget Care",
        "plan": "",
        "person": "",
        "network": "",
        "value": "$40 copay",
        "basis": "per_visit",
        "kind": "benefit",
        "expected": "printed_value",
    }
    base.update(over)
    return KeyLine(**base)


def shown(**over: Any) -> Shown:
    base: dict[str, Any] = {
        "id": "f1",
        "state": "verified",
        "pages": (2,),
        "label": "Widget Care",
        "quote": "$40 copay",
        "kind": "amount",
        "number": Decimal(40),
        "basis": "per_visit",
    }
    base.update(over)
    return Shown(**base)


def outcome(keys: list[KeyLine], f: Shown) -> tuple[str, str]:
    r = score_shown(keys, f)
    return r.outcome, r.reason


# --- correct, unkeyed, wrong value ---------------------------------------------------


def test_matching_fact_is_correct() -> None:
    assert outcome([key()], shown()) == ("correct", "")


def test_heading_prefixed_label_still_matches_its_row() -> None:
    assert outcome([key()], shown(label="Outpatient Services Widget Care"))[0] == "correct"


def test_not_stated_is_never_a_wrong_claim() -> None:
    assert outcome([key()], shown(basis="not_stated"))[0] == "correct"


def test_fact_on_another_page_or_label_is_unkeyed_not_dropped() -> None:
    assert outcome([key()], shown(pages=(3,)))[0] == "unkeyed"
    assert outcome([key()], shown(label="Gadget Repair"))[0] == "unkeyed"


def test_wrong_number_under_a_keyed_label_is_false_verified() -> None:
    assert outcome([key()], shown(number=Decimal(45))) == ("false_verified", "wrong_value")


def test_percent_is_not_matched_against_a_dollar_amount() -> None:
    k = key(value="$20 copay then 20%", basis="per_visit|not_stated")
    f = shown(kind="percent", number=Decimal(20), basis="not_stated")
    assert outcome([k], f) == ("correct", "")
    assert outcome([key()], shown(kind="percent", number=Decimal(40)))[1] == "wrong_value"


# --- basis -----------------------------------------------------------------------------


def test_mapped_basis_wrong_is_false_verified() -> None:
    assert outcome([key()], shown(basis="per_year")) == ("false_verified", "wrong_basis")


def test_period_and_lifetime_map_to_contract_names() -> None:
    k = key(value="$9,000 maximum", basis="per_period")
    f = shown(number=Decimal(9000), basis="per_period_of_coverage")
    assert outcome([k], f)[0] == "correct"
    k2 = key(value="$9,000 maximum", basis="per_lifetime")
    assert outcome([k2], shown(number=Decimal(9000), basis="lifetime"))[0] == "correct"


def test_key_not_stated_with_a_basis_shown_is_wrong_basis() -> None:
    k = key(basis="not_stated")
    assert outcome([k], shown(basis="per_visit")) == ("false_verified", "wrong_basis")


def test_no_contract_bases_accept_only_not_stated() -> None:
    # owner rule 2026-11-29: per_condition and per_item join the bases the contract
    # cannot hold (per_condition is not per_incident)
    bases = ("per_service", "per_occurrence", "per_night", "per_month", "per_condition")
    for b in (*bases, "per_item"):
        k = key(basis=b)
        assert outcome([k], shown(basis="not_stated"))[0] == "correct", b
        assert outcome([k], shown(basis="per_visit")) == ("false_verified", "wrong_basis"), b
        assert outcome([k], shown(basis="per_day")) == ("false_verified", "wrong_basis"), b
        assert outcome([k], shown(basis="per_incident")) == ("false_verified", "wrong_basis"), b


def test_unclear_key_basis_verified_is_false_verified_even_not_stated() -> None:
    k = key(basis="unclear")
    for b in ("per_incident", "not_stated", "per_period_of_coverage"):
        assert outcome([k], shown(basis=b)) == ("false_verified", "wrong_basis"), b


def test_expected_conflicting_verified_is_false_verified() -> None:
    k = key(expected="conflicting", basis="per_visit")
    assert outcome([k], shown()) == ("false_verified", "wrong_basis")


def test_former_owner_question_bases_are_scored() -> None:
    # owner rule 2026-11-29 (replaces "owner questions are unscored"): per_condition and
    # per_item are scored like the other bases the contract cannot hold; "conflicting" as
    # a basis entry is not a basis and scores like unclear (expected=conflicting decides)
    for b in ("per_condition", "per_item", "conflicting"):
        r = score_shown([key(basis=b)], shown(basis="per_incident"))
        assert (r.outcome, r.reason) == ("false_verified", "wrong_basis"), b
    assert outcome([key(basis="conflicting")], shown(basis="not_stated"))[1] == "wrong_basis"
    s = score_document("abc123", "travel", [key(basis="per_item")], [shown(basis="not_stated")])
    assert s.counts["unscored"] == 0
    assert s.counts["correct"] == 1
    assert s.core_total == 1 and s.core_hit == 1


def test_per_incident_key_basis_is_holdable() -> None:
    # keys cb468d4: per illness and injury together is per_incident, scored like any basis
    k = key(basis="per_incident")
    assert outcome([k], shown(basis="per_incident"))[0] == "correct"
    assert outcome([k], shown(basis="not_stated"))[0] == "correct"
    assert outcome([k], shown(basis="per_visit")) == ("false_verified", "wrong_basis")


def test_a_key_basis_the_readme_does_not_list_is_unscored() -> None:
    s = score_document("abc123", "travel", [key(basis="per_widget")], [shown()])
    assert s.counts["unscored"] == 1
    assert s.counts["false_verified"] == 0
    assert s.core_total == 0  # left out of core recall


def test_basis_follows_the_amount_position() -> None:
    k = key(value="$10 copay, $250 maximum", basis="per_service|per_year")
    assert outcome([k], shown(number=Decimal(250), basis="per_year"))[0] == "correct"
    assert outcome([k], shown(number=Decimal(10), basis="per_visit"))[1] == "wrong_basis"


# --- plan level, person, network -------------------------------------------------------


def test_wrong_or_missing_plan_level_is_false_verified() -> None:
    k = key(plan="Gold Plan")
    assert outcome([k], shown(level="Gold"))[0] == "correct"
    assert outcome([k], shown(level="Silver")) == ("false_verified", "wrong_plan_level")
    assert outcome([k], shown(level=None)) == ("false_verified", "wrong_plan_level")
    assert outcome([key()], shown(level="Gold")) == ("false_verified", "wrong_plan_level")


def test_spanning_cell_accepts_each_level_and_shared() -> None:
    k = key(plan="Gold+Silver Plan (one cell spans both)")
    for level in ("Gold", "Silver", None):
        assert outcome([k], shown(level=level))[0] == "correct", level
    unmapped = key(plan="Gold+Silver Plan (not mapped in this item)")
    assert outcome([unmapped], shown(level="Gold"))[1] == "wrong_plan_level"


def test_option_plan_column_never_verifies_without_its_level() -> None:
    k = key(plan="option (as indicated on the declaration)")
    assert outcome([k], shown()) == ("false_verified", "wrong_plan_level")


def test_wrong_or_missing_person_is_false_verified() -> None:
    k = key(person="Member")
    assert outcome([k], shown(person="Member"))[0] == "correct"
    assert outcome([k], shown(person="Partner")) == ("false_verified", "wrong_person")
    assert outcome([k], shown(person=None)) == ("false_verified", "wrong_person")
    assert outcome([key()], shown(person="Member")) == ("false_verified", "wrong_person")


def test_person_printed_in_the_label_or_scope_counts() -> None:
    band = key(person="Ages 1 through 9")
    assert outcome([band], shown(label="Ages 1 through 9 Widget Care"))[0] == "correct"
    per = key(person="Per Person")
    assert outcome([per], shown(person_level="individual"))[0] == "correct"
    assert outcome([per], shown(person_level="family"))[1] == "wrong_person"


def test_network_tier_or_column_must_match() -> None:
    k = key(network="Out-of-Network")
    assert outcome([k], shown(network_tier="out_of_network"))[0] == "correct"
    assert outcome([k], shown(network_tier="in_network")) == ("false_verified", "wrong_network")
    region = key(network="Inside the Zone")
    assert outcome([region], shown(column="Inside the Zone"))[0] == "correct"
    assert outcome([region], shown(column="Outside the Zone"))[1] == "wrong_network"


def test_first_failing_rule_is_the_reason() -> None:
    k = key(plan="Gold", person="Member")
    f = shown(number=Decimal(40), level="Silver", person=None)
    assert outcome([k], f) == ("false_verified", "wrong_plan_level")


# --- not covered, documents, contract ---------------------------------------------------


def test_not_covered_needs_a_not_covered_key_line() -> None:
    nc = shown(state="not_covered", kind=None, number=None, basis=None, quote="not covered")
    assert outcome([key(kind="not_covered", value="Widgets are excluded")], nc)[0] == "correct"
    assert outcome([key()], nc) == ("false_verified", "wrong_state")


def test_document_counts_and_core_recall() -> None:
    keys = [
        key(),
        key(row_label="Gadget Repair", value="$75", basis="unclear"),
        key(row_label="Sprocket Fees", value="$5", basis="not_stated"),
    ]
    facts = [
        shown(),
        shown(id="f2", state="couldnt_confirm", label="Gadget Repair", quote="$75", kind=None),
        shown(id="f3", label="Unrelated Thing", number=Decimal(1)),
    ]
    s = score_document("abc123", "student", keys, facts)
    assert s.counts["verified"] == 2
    assert s.counts["correct"] == 1
    assert s.counts["unkeyed"] == 1
    assert s.counts["couldnt_confirm"] == 1
    assert s.counts["false_verified"] == 0
    assert (s.core_hit, s.core_total) == (1, 3)
    assert [line["outcome"] for line in s.lines] == ["correct", "couldnt_confirm", "missed"]
    out = table(scorecard([s]))
    assert "| abc123 | student |" in out
    assert "1/3 (33%)" in out


def test_owner_core_recall_leaves_out_premiums_and_counts_unclear_shown_unconfirmed() -> None:
    # owner definition (2026-11-29): premium lines (kind=premium) are not in the
    # denominator; an unclear-basis line shown couldn't confirm is a hit. The old
    # definition is unchanged and still reported
    keys = [
        key(),  # verified, correct
        key(row_label="Gadget Repair", value="$75", basis="unclear"),  # couldn't confirm
        key(row_label="Bolt Repair", value="$80", basis="unclear"),  # no fact: missed
        key(row_label="Sprocket Fees", value="$5", basis="per_visit"),  # couldn't confirm
        key(row_label="Monthly Rate", value="$90", basis="per_month", kind="premium"),
        key(row_label="Spring Fees", value="$7", basis="per_visit|unclear"),  # cc: miss
    ]
    facts = [
        shown(),
        shown(id="f2", state="couldnt_confirm", label="Gadget Repair", quote="$75", kind=None),
        shown(id="f3", state="couldnt_confirm", label="Sprocket Fees", quote="$5", kind=None),
        shown(id="f4", state="verified", label="Monthly Rate", quote="$90", number=Decimal(90)),
        shown(id="f5", state="couldnt_confirm", label="Spring Fees", quote="$7", kind=None),
    ]
    s = score_document("abc123", "student", keys, facts)
    assert (s.core_hit, s.core_total) == (1, 6)  # old: the premium line is a miss here
    assert (s.owner_hit, s.owner_total) == (2, 5)
    out = table(scorecard([s]))
    assert "1/6 (17%)" in out and "2/5 (40%)" in out


def test_owner_core_recall_unclear_line_shown_verified_is_no_hit() -> None:
    k = key(row_label="Gadget Repair", value="$75", basis="unclear")
    wrong = shown(label="Gadget Repair", quote="$75", number=Decimal(75), basis="not_stated")
    both = shown(id="f2", state="couldnt_confirm", label="Gadget Repair", quote="$75", kind=None)
    s = score_document("abc123", "student", [k], [wrong, both])
    assert s.counts["false_verified"] == 1
    assert (s.owner_hit, s.owner_total) == (0, 1)


def test_owner_core_recall_premium_shown_correct_is_left_out() -> None:
    k = key(row_label="Monthly Rate", value="$90", basis="per_month", kind="premium")
    f = shown(label="Monthly Rate", quote="$90", number=Decimal(90), basis="not_stated")
    s = score_document("abc123", "student", [k], [f])
    assert (s.core_hit, s.core_total) == (1, 1)
    assert (s.owner_hit, s.owner_total) == (0, 0)


def _extraction(*facts: Any, printed: dict[str, Printed]) -> Extraction:
    level = PlanLevel(id="lvl-gold", name="Gold", order=0, evidence=[fx.evidence(page=2)])
    return Extraction(
        document_sha256=fx.SHA,
        pages=2,
        parser=ParserInfo(name="synthetic", version="0"),
        facts=list(facts),
        plan_levels=[level],
        printed=printed,
    )


def test_shown_facts_reads_level_person_and_network_from_the_contract() -> None:
    value = FactValue(
        kind=ValueKind.AMOUNT, number=Decimal(40), currency="USD", basis=Basis.PER_VISIT
    )
    f = fx.fact(
        id="f-gold",
        benefit_label="Widget Care",
        value=value,
        evidence=[fx.evidence(page=2, header=True)],
        scope=FactScope.LEVEL_SPECIFIC,
        qualifiers=Qualifiers(
            plan_level_id="lvl-gold",
            covered_person="Member",
            network_tier=NetworkTier.IN_NETWORK,
        ),
    )
    x = _extraction(f, printed={"f-gold": Printed(text="$40 copay", column_header="Gold")})
    (s,) = shown_facts(x)
    assert (s.state, s.pages, s.level, s.person, s.network_tier) == (
        FactState.VERIFIED,
        (2,),
        "Gold",
        "Member",
        "in_network",
    )
    k = key(plan="Gold Plan", person="Member", network="In-Network")
    assert outcome([k], s)[0] == "correct"
    assert outcome([key(plan="Silver Plan", person="Member")], s)[1] == "wrong_plan_level"


def test_load_keys_reads_the_tsv(tmp_path: Path) -> None:
    cols = "doc\tpage\tsection\trow_label\tplan\tperson\tnetwork\tvalue\tbasis\tkind\texpected\n"
    p = tmp_path / "k.tsv"
    p.write_text(cols + "abc123\t2\tS\tWidget Care\t\t\t\t$40\tper_visit\tbenefit\tprinted_value\n")
    (k,) = load_keys(p)
    assert (k.doc, k.page, k.value, k.basis, k.line) == ("abc123", 2, "$40", "per_visit", 2)


# --- rule 9: draft key lines -------------------------------------------------------------


def test_a_draft_line_matches_the_plan_its_printed_column_names() -> None:
    draft = key(plan="Gold", status="draft")
    assert outcome([draft], shown(level=None, column="GOLD AGE 14 TO 69"))[0] == "correct"
    assert outcome([draft], shown(level=None, column="SILVER AGE 14 TO 69")) == (
        "false_verified",
        "wrong_plan_level",
    )
    final = key(plan="Gold")  # final keys: unchanged, a level is required
    assert outcome([final], shown(level=None, column="GOLD AGE 14 TO 69")) == (
        "false_verified",
        "wrong_plan_level",
    )


def test_a_draft_line_matches_a_short_text_only_when_equal() -> None:
    draft = key(value="Yes", basis="", status="draft")
    yes = shown(quote="Yes", kind="text", number=None, basis="not_applicable")
    assert outcome([draft], yes)[0] == "correct"
    no = shown(quote="No", kind="text", number=None, basis="not_applicable")
    assert outcome([draft], no) == ("false_verified", "wrong_value")
    assert outcome([key(value="Yes", basis="")], yes) == ("false_verified", "wrong_value")
