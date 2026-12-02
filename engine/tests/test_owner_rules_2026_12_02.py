"""Owner answers of 2026-12-02 (PROGRESS §4 #41-#43, #46, #54-#56, #62-#65), lane A6.

Made-up words in the geometry of the public validation documents; each new rule has a
positive test, a negative test (a different word or number still fails) and fails with
its protection turned off (mutation checks, scratch worktree)."""

from collections.abc import Sequence
from typing import Any

from app.recovery.semantic import interpret, printed_basis, prints_owner_incident
from app.schemas.facts import Basis
from tests.test_owner_rules_2026_11_29 import _free, _lines, _page

__all__ = ["_free"]  # the autouse fixture: no priced model in these tests

HEAD = [(127, 87, "Benefit"), (382, 87, "Cover")]


def _facts(words: Sequence[tuple[float, float, str]], *lines: tuple[str, str]) -> dict[str, Any]:
    from tests.test_wp6_plan_levels import _extract  # noqa: PLC0415

    proposed = _lines(*((label, value, value) for label, value in lines))
    return {f.benefit_label: f for f in _extract(_page(words), proposed).facts}


# ------------------------------------------- #65 "per covered incident" is per incident


def test_per_covered_incident_reads_per_incident() -> None:
    for words in ("$400 per covered incident", "each Covered Incident", "/covered incident"):
        assert printed_basis(words) is Basis.PER_INCIDENT, words
        assert prints_owner_incident(words), words
    (reading,) = interpret("$400 per covered incident", label="Maximum limit:").interpretations
    assert (reading.number, reading.basis) == (400, Basis.PER_INCIDENT)


def test_other_words_between_still_do_not_read_per_incident() -> None:
    # a different word: "per covered accident" stays unclear (D-060/D-071); any other word
    # between the per-word and "incident" prints no basis the owner ruled
    assert printed_basis("per covered accident") is Basis.UNCLEAR
    for words in ("per insured incident", "per covered incidental", "per uncovered incident"):
        assert printed_basis(words) is not Basis.PER_INCIDENT, words
        assert not prints_owner_incident(words), words


INCIDENT_PAGE = [
    *HEAD,
    (59, 165, "Gizmo Mishap Benefit"),
    (67, 176, "Maximum limit: $400 per covered incident"),
    (59, 240, "Zephyr Mishap Benefit"),
    (67, 251, "Maximum limit: $300 per covered accident"),
]


def test_a_limit_per_covered_incident_verifies_per_incident_with_its_heading() -> None:
    facts = _facts(
        INCIDENT_PAGE,
        ("Maximum limit:", "$400 per covered incident"),
        ("Maximum limit:", "$300 per covered accident"),
    )
    gizmo = facts["Gizmo Mishap Benefit — Maximum limit:"]
    assert gizmo.state == "verified" and gizmo.value is not None
    assert (gizmo.value.number, str(gizmo.value.basis)) == (400, "per_incident")
    zephyr = facts["Zephyr Mishap Benefit — Maximum limit:"]
    assert zephyr.state == "couldnt_confirm" and zephyr.value is None


# ------------------------------------------- #62 "overnight" is not a period word (pinned)

OVERNIGHT_PAGE = [
    *HEAD,
    (59, 165, "Hospital Zephyr Indemnity"),
    (67, 176, "Overnight limit: $250"),
]


def test_overnight_is_not_per_night_basis_not_stated() -> None:
    # owner 2026-12-02 (#62): keep as built - "overnight" names no basis
    assert printed_basis("Overnight limit: $250") is None
    facts = _facts(OVERNIGHT_PAGE, ("Overnight limit:", "$250"))
    fact = facts["Hospital Zephyr Indemnity — Overnight limit:"]
    assert fact.state == "verified" and fact.value is not None
    assert (fact.value.number, str(fact.value.basis)) == (250, "not_stated")


def test_a_printed_period_word_next_to_overnight_still_gives_its_basis() -> None:
    # a different word: a printed "per day" is a basis, so the limit is per day, not "not
    # stated" - the pin above is about the word "overnight" only
    assert printed_basis("Overnight limit: $250 per day") is Basis.PER_DAY
