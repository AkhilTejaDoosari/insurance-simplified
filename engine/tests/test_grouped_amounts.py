"""A cell that prints several statements ("Preferred Generic: ... Generic: ...") is read only
when each amount is named by its statement and its place in it. Anything else stays held."""

import pytest

from app.recovery.semantic import interpret
from app.schemas.facts import NetworkTier, PersonLevel

READ = {
    "$115 copay/outpatient facility visit, then 20% coinsurance; "
    "$15 copay/office visit, then 20% coinsurance": ["115", "20", "15", "20"],
    "Preferred Generic: $3 copayment (retail) / $9 copayment (home delivery); deductible does "
    "not apply. Generic: $25 copayment (retail) / $75 copayment (home delivery); deductible "
    "does not apply.": ["3", "9", "25", "75"],
    "Tier 1 $200/person or $400/family for Clinic Providers. Tier 2 $1,000/person or "
    "$2,000/family for other Providers.": ["200", "400", "1000", "2000"],
}
HELD = [
    "$15/visit then No Charge $40/visit then No Charge",
    "$5/$10/$15 copay per prescription (retail) $10 copay per prescription (mail order)",
    "Generic: $3 copay / $9 copay. Brand: $25 copay / $75 copay.",
    "Generic: $3 (retail) / $9 (mail). Generic: $25 (retail) / $75 (mail).",
    "$20 copay, then 20% coinsurance; $20 copay, then 40% coinsurance",
    "$5 at first. Generic: $3 (retail) / $9 (mail). Brand: $25 (retail) / $75 (mail).",
]


@pytest.mark.parametrize("cell", READ)
def test_every_amount_is_read_with_its_whole_statement(cell: str) -> None:
    check = interpret(cell, label="Service", header="Network Provider", term_rules=True)
    assert "several_amounts_unassigned" not in check.problems
    assert [str(r.number) for r in check.interpretations] == READ[cell]
    for r in check.interpretations:
        statement = r.conditions[-1]
        assert r.printed in statement and statement in cell


def test_a_reading_never_carries_the_other_statement() -> None:
    cell = next(c for c in READ if c.startswith("Tier 1"))
    check = interpret(
        cell, label="What is the overall deductible?", header="Answers", term_rules=True
    )
    first, last = check.interpretations[0], check.interpretations[-1]
    assert "Tier 2" not in first.conditions[-1] and "Tier 1" not in last.conditions[-1]
    assert first.person_level is PersonLevel.INDIVIDUAL
    assert last.person_level is PersonLevel.FAMILY


@pytest.mark.parametrize("cell", HELD)
def test_amounts_that_nothing_tells_apart_stay_held(cell: str) -> None:
    check = interpret(cell, label="Generic drugs", header="Network Provider", term_rules=True)
    assert "several_amounts_unassigned" in check.problems


def test_each_statement_gives_its_amounts_its_own_network() -> None:
    cell = (
        "Tier 1 $200/person or $400/family for Clinic Providers. Tier 2 $1,000/person or "
        "$2,000/family for In-Network Providers. Tier 3 $1,500/person or $3,000/family for "
        "Non-Network Providers."
    )
    check = interpret(
        cell, label="What is the overall deductible?", header="Answers", term_rules=True
    )
    assert not check.problems
    none, own, out = NetworkTier.UNSPECIFIED, NetworkTier.IN_NETWORK, NetworkTier.OUT_OF_NETWORK
    assert [r.network_tier for r in check.interpretations] == [none, none, own, own, out, out]
