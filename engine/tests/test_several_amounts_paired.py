"""Several amounts split, each with its own printed person and network words (accuracy
procedure step 2.3, beta.1 lane L3).

A cell printing several amounts is read only when code proves, from the printed words,
which person level and which network each amount is for: every amount has its own person
word right after it (or right before it, the same way for every amount), the network
words open or close a group of amounts the same way throughout the cell, at a printed
boundary, and no two amounts get the same person and network. Anything else stays
``several_amounts_unassigned`` (D-083: "$50 per illness or injury" from a three-amount
cell). Invented words and amounts only.
"""

from decimal import Decimal

import pytest

from app.recovery.semantic import CodeCheck, interpret
from app.schemas.facts import NetworkTier, PersonLevel

IN, OUT, UNSET = NetworkTier.IN_NETWORK, NetworkTier.OUT_OF_NETWORK, NetworkTier.UNSPECIFIED
IND, FAM = PersonLevel.INDIVIDUAL, PersonLevel.FAMILY
DEDUCTIBLE = "What is the overall deductible?"
LIMIT = "What is the out-of-pocket limit for this plan?"


def _pairs(
    cell: str, label: str = DEDUCTIBLE, header: str = "Answers"
) -> tuple[CodeCheck, list[tuple[Decimal | None, PersonLevel, NetworkTier]]]:
    x = interpret(cell, label=label, header=header, term_rules=True)
    return x, [(r.number, r.person_level, r.network_tier) for r in x.interpretations]


def test_network_words_closing_each_sentence() -> None:
    x, got = _pairs(
        "$700 individual/$1,400 family harbor network. "
        "$2,100 individual/$4,200 family out-of-network."
    )
    assert x.passed, x.problems
    assert got == [
        (Decimal(700), IND, IN),
        (Decimal(1400), FAM, IN),
        (Decimal(2100), IND, OUT),
        (Decimal(4200), FAM, OUT),
    ]


def test_network_words_opening_each_clause() -> None:
    x, got = _pairs(
        "For network providers $800 individual / $1,600 family; "
        "for out-of-network providers $2,400 individual / $4,800 family.",
        label=LIMIT,
    )
    assert x.passed, x.problems
    assert got == [
        (Decimal(800), IND, IN),
        (Decimal(1600), FAM, IN),
        (Decimal(2400), IND, OUT),
        (Decimal(4800), FAM, OUT),
    ]


def test_network_lead_ins_with_a_colon() -> None:
    x, got = _pairs(
        "In-network: $300 employee or $600 family Out-of-network: $900 employee or $1,800 family"
    )
    assert x.passed, x.problems
    assert got == [
        (Decimal(300), IND, IN),
        (Decimal(600), FAM, IN),
        (Decimal(900), IND, OUT),
        (Decimal(1800), FAM, OUT),
    ]


def test_person_words_printed_before_their_amounts() -> None:
    # never "$1,100 family": the word right after "$1,100/" is the next amount's
    x, got = _pairs("In-Network deductible: Individual $1,100/Family $2,200", label=LIMIT)
    assert x.passed, x.problems
    assert got == [(Decimal(1100), IND, IN), (Decimal(2200), FAM, IN)]


def test_each_amount_keeps_its_own_basis_and_words() -> None:
    x = interpret(
        "$700 individual/$1,400 family harbor network. "
        "$2,100 individual/$4,200 family out-of-network.",
        label=DEDUCTIBLE,
        header="Answers",
        term_rules=True,
    )
    assert x.passed
    assert {r.basis.value for r in x.interpretations} == {"per_year"}
    assert [r.printed for r in x.interpretations] == ["$700", "$1,400", "$2,100", "$4,200"]


# every cell below is held by the rules before this change too; the pairing never
# releases them
@pytest.mark.parametrize(
    "cell",
    [
        # one person word for two amounts
        "$500 / $1,000 individual",
        # an amount with no person word
        "$500 individual $1,000 family $1,500",
        # a network word between the groups, read neither way at a printed boundary
        "In-network $500 individual / $1,000 family out-of-network $700 individual / $1,400 family",
        # the second group prints no network
        "$500 individual / $1,000 family in-network; $700 individual / $1,400 family",
        # network words with no printed boundary between the groups
        "$500 individual / $1,000 family in-network $700 individual / $1,400 family out-of-network",
        # the same person and network twice
        "$500 individual/$1,000 family harbor network. $700 individual/$1,400 family network.",
        # two person words for one amount
        "$500 individual family / $700 individual family",
    ],
)
def test_pairings_code_cannot_prove_stay_held(cell: str) -> None:
    x, _ = _pairs(cell)
    assert not x.passed and "several_amounts_unassigned" in x.problems


def test_a_network_column_and_network_words_in_the_cell_stay_held() -> None:
    x, _ = _pairs(
        "$500 individual/$1,000 family harbor network. "
        "$700 individual/$1,400 family out-of-network.",
        header="Out-of-Network Provider",
    )
    assert not x.passed and "several_amounts_unassigned" in x.problems


def test_percentages_are_never_paired_by_person_words() -> None:
    x, _ = _pairs(
        "20% individual / 30% family in-network. 40% individual / 50% family out-of-network."
    )
    assert not x.passed and "several_amounts_unassigned" in x.problems


def test_amounts_told_apart_by_other_words_are_read_as_before() -> None:
    # the existing rules are unchanged: person words after each amount, nothing else
    x, got = _pairs("$500 individual $1,000 family")
    assert x.passed
    assert got == [(Decimal(500), IND, UNSET), (Decimal(1000), FAM, UNSET)]


def test_a_paired_amount_never_carries_a_neighbours_person_word() -> None:
    # "/Family" printed after "$1,100" is the next amount's person word: it is never a
    # condition of the individual amount (the person and network travel as fields)
    x = interpret(
        "In-Network deductible: Individual $1,100/Family $2,200", label=LIMIT, term_rules=True
    )
    assert x.passed
    assert [r.conditions for r in x.interpretations] == [(), ()]


def test_paired_words_beyond_person_network_and_basis_stay_conditions() -> None:
    x = interpret(
        "$700 individual with referral/$1,400 family harbor network. "
        "$2,100 individual with referral/$4,200 family out-of-network.",
        label=DEDUCTIBLE,
        term_rules=True,
    )
    assert x.passed
    assert [r.network_tier for r in x.interpretations] == [IN, IN, OUT, OUT]
    # "with referral" and the network's own name ("harbor") are not person, network or
    # basis words: they stay conditions of their amount
    assert [r.conditions for r in x.interpretations] == [
        ("individual with referral",),
        ("family harbor network",),
        ("individual with referral",),
        (),
    ]
