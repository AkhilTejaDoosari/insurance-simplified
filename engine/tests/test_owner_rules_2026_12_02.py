"""Owner answers of 2026-12-02 (PROGRESS §4 #41-#43, #46, #54-#56, #62-#65), lane A6.

Made-up words in the geometry of the public validation documents; each new rule has a
positive test, a negative test (a different word or number still fails) and fails with
its protection turned off (mutation checks, scratch worktree)."""

from collections.abc import Sequence
from decimal import Decimal
from typing import Any

import pytest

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
    assert reading.number == 400
    assert reading.basis is Basis.PER_INCIDENT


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


# ------------------------------------------- #46 the engine spend cap is per UTC day


def _day_ledger(tmp_path: Any, day: list[str], cap: float = 1.0) -> Any:
    from app.recovery.budget import SpendLedger  # noqa: PLC0415

    return SpendLedger(tmp_path / "spend.jsonl", cap, daily=True, today=lambda: day[0])


def test_yesterdays_spend_does_not_count_today(tmp_path: Any) -> None:
    from app.recovery.budget import BudgetExceededError  # noqa: PLC0415

    day = ["2026-12-01"]
    ledger = _day_ledger(tmp_path, day)
    ledger.settle(ledger.reserve(0.9, "a"), 0.8)
    try:
        ledger.reserve(0.3, "b")  # 0.8 + 0.3 > 1.0 on the same day: refused
        raise AssertionError("same day must be refused")
    except BudgetExceededError:
        pass
    day[0] = "2026-12-02"
    assert ledger.committed_usd() == 0
    ledger.reserve(0.3, "c")  # a new UTC day: the cap is free again
    assert ledger.committed_usd() == 0.3


def test_todays_spend_still_counts_and_a_settlement_keeps_its_reservation_day(
    tmp_path: Any,
) -> None:
    from app.recovery.budget import BudgetExceededError  # noqa: PLC0415

    day = ["2026-12-02"]
    ledger = _day_ledger(tmp_path, day)
    rid = ledger.reserve(0.6, "a")
    day[0] = "2026-12-03"
    ledger.settle(rid, 0.5)  # settled the next day: counts on the reservation's day
    assert ledger.committed_usd() == 0
    day[0] = "2026-12-02"
    assert ledger.committed_usd() == 0.5
    try:
        ledger.reserve(0.6, "b")
        raise AssertionError("today's committed spend must still count")
    except BudgetExceededError:
        pass


def test_rows_without_a_day_count_every_day(tmp_path: Any) -> None:
    from app.recovery.budget import BudgetExceededError, SpendLedger  # noqa: PLC0415

    old = SpendLedger(tmp_path / "spend.jsonl", 1.0)  # written before the cap was daily
    old.settle(old.reserve(0.9, "old"), 0.9)
    day = ["2026-12-09"]
    ledger = _day_ledger(tmp_path, day)
    assert ledger.committed_usd() == 0.9  # fail closed: never freed by a new day
    try:
        ledger.reserve(0.2, "new")
        raise AssertionError("undated spend must count")
    except BudgetExceededError:
        pass


def test_the_engine_spend_ledger_is_daily_and_evaluation_ledgers_stay_cumulative(
    tmp_path: Any, monkeypatch: Any
) -> None:
    from app.api.extract import claude_token_ledger, spend_ledger  # noqa: PLC0415
    from app.recovery.budget import SpendLedger  # noqa: PLC0415

    monkeypatch.setenv("ENGINE_SPEND_CAP_USD", "2")
    monkeypatch.setenv("ENGINE_SPEND_LEDGER", str(tmp_path / "spend.jsonl"))
    spend, why = spend_ledger()
    assert why == "" and spend is not None and spend.daily
    monkeypatch.setenv("ENGINE_CLAUDE_TOKEN_CAP", "1000")
    monkeypatch.setenv("ENGINE_CLAUDE_TOKEN_LEDGER", str(tmp_path / "tokens.jsonl"))
    tokens, why = claude_token_ledger()
    assert why == "" and tokens is not None and not tokens.daily
    assert not SpendLedger(tmp_path / "eval.jsonl", 1.0).daily
    # no cap: still no model call at all (fail closed, unchanged)
    monkeypatch.delenv("ENGINE_SPEND_CAP_USD")
    assert spend_ledger() == (None, "spend_cap_not_set")


# ------------------------------------- #55 numbered lead-ins tell amounts apart (D-048 r4)

TIERS = "Tier 1: $10 Copayment Tier 2: $20 Copayment Tier 3: $30 Copayment"


def test_distinct_numbered_lead_ins_tell_amounts_apart() -> None:
    x = interpret(TIERS, label="Prescription Drug Coverage")
    assert x.passed, x.problems
    got = [(r.number, [c for c in r.conditions if c.startswith("Tier")]) for r in x.interpretations]
    assert got == [(Decimal(10), ["Tier 1"]), (Decimal(20), ["Tier 2"]), (Decimal(30), ["Tier 3"])]
    # the same amount under two tiers stays two readings, each with its own lead-in
    same = interpret("Tier 1: $0 Copayment Tier 2: $0 Copayment", label="Drugs")
    assert same.passed and [r.conditions[0] for r in same.interpretations] == ["Tier 1", "Tier 2"]


@pytest.mark.parametrize(
    "cell",
    [
        "Tier 1: $10 Copayment Tier 1: $20 Copayment",  # the same lead-in twice
        "Tier 1: $10 Copayment Grade 2: $20 Copayment",  # not one series
        "$10 Copayment Tier 2: $20 Copayment",  # the first amount has no lead-in
        "Plan 1: $10 Copayment Plan 2: $20 Copayment",  # a plan: proven columns only (WP6)
        "Level 1: $10 Copayment Level 2: $20 Copayment",
        "Illness: $500 Injury: $1,000",  # not numbered
    ],
)
def test_lead_ins_that_are_not_one_distinct_series_still_hold(cell: str) -> None:
    x = interpret(cell, label="Prescription Drug Coverage")
    assert not x.passed and "several_amounts_unassigned" in x.problems


def test_a_tier_fact_needs_the_judge() -> None:
    # the code reading passes; without a judge the facts stay couldn't confirm
    from app.recovery.semantic import confirmed  # noqa: PLC0415

    x = interpret(TIERS, label="Prescription Drug Coverage")
    assert confirmed(x, None, {"primary"}) == (False, ("judge_not_run",))


TIER_PAGE = [
    *HEAD,
    (57, 140, "Prescription Drug Coverage"),
    (300, 140, TIERS),
]


def test_tier_amounts_verify_as_separate_facts_with_their_lead_in() -> None:
    from tests.test_wp6_plan_levels import _extract  # noqa: PLC0415

    x = _extract(_page(TIER_PAGE), _lines(("Prescription Drug Coverage", TIERS, TIERS)))
    facts = [f for f in x.facts if f.benefit_label == "Prescription Drug Coverage"]
    got = sorted(
        (int(f.value.number or 0), [c for c in f.semantics.conditions if c.startswith("Tier")])
        for f in facts
        if f.state == "verified" and f.value is not None and f.semantics is not None
    )
    assert got == [(10, ["Tier 1"]), (20, ["Tier 2"]), (30, ["Tier 3"])]
