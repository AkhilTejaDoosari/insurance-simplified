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


# ----------------------- #42/#54 not-covered readings go to the judge as "not covered"


def _not_covered_item(header: str = "") -> Any:
    from app.recovery.semantic import JudgeItem  # noqa: PLC0415

    code = interpret("Not covered", label="5. Bubble wrap", header=header)
    assert code.passed and code.interpretations[0].negated
    return JudgeItem("5. Bubble wrap", header, "Not covered", (), tuple(code.interpretations))


def test_a_not_covered_reading_is_shown_to_the_judge_as_not_covered() -> None:
    import json  # noqa: PLC0415

    from app.recovery.semantic import judge_request, judged_as_not_covered  # noqa: PLC0415

    item = _not_covered_item()
    assert judged_as_not_covered(item)
    (reading,) = json.loads(judge_request([item]))["facts"][0]["readings"]
    assert reading["kind"] == "not_covered" and reading["negation"] is True
    assert reading["basis"] == "not_applicable" and reading["network_tier"] == "not_applicable"
    assert reading["number"] is None


def test_a_network_a_column_proved_stays_and_covered_readings_are_unchanged() -> None:
    import json  # noqa: PLC0415

    from app.recovery.semantic import JudgeItem, judge_request, judged_as_not_covered  # noqa: PLC0415

    (reading,) = json.loads(judge_request([_not_covered_item("Out-of-Network")]))["facts"][0][
        "readings"
    ]
    assert reading["kind"] == "not_covered" and reading["network_tier"] == "out_of_network"
    # a covered amount: the judge-1 presentation, untouched
    code = interpret("$45 copay/visit", label="Specialist visit", header="In-Network")
    item = JudgeItem(
        "Specialist visit", "In-Network", "$45 copay/visit", (), tuple(code.interpretations)
    )
    assert not judged_as_not_covered(item)
    (amount,) = json.loads(judge_request([item]))["facts"][0]["readings"]
    assert (amount["kind"], amount["basis"], amount["network_tier"]) == (
        "amount",
        "per_visit",
        "in_network",
    )


class _RecordingJudge:
    model = "fake-claude"

    def __init__(self, confirm: bool) -> None:
        self.calls: list[tuple[str, str]] = []
        self.confirm = confirm

    def complete_json(self, system: str, user: str, *_: Any) -> Any:
        from app.providers.base import ModelReply, Usage  # noqa: PLC0415
        from tests.test_key2_extract import _confirm_all  # noqa: PLC0415

        self.calls.append((system, user))
        data = _confirm_all(user)
        if not self.confirm:
            for v in data["verdicts"]:
                v["fields"]["negation"] = "reject"
        return ModelReply("anthropic", self.model, data, Usage(10, 10), 0.0)


def _old_key_verdict(cache: Any, item: Any) -> None:
    """A confirming verdict saved for this exact fact under the OLD prompt (judge-1)."""
    import hashlib  # noqa: PLC0415

    from app.recovery.cache import Cache  # noqa: PLC0415
    from app.recovery.semantic import JUDGE_PROMPT_VERSION, judge_request  # noqa: PLC0415
    from tests.test_key2_extract import _confirm_all  # noqa: PLC0415

    key = Cache.key(
        "a" * 64,
        "judge-fact",
        "anthropic",
        "fake-claude",
        prompt=JUDGE_PROMPT_VERSION,
        fact=hashlib.sha256(judge_request([item]).encode()).hexdigest(),
    )
    cache.put(key, _confirm_all(judge_request([item]))["verdicts"][0])


def _judge_once(tmp_path: Any, item: Any, judge: _RecordingJudge) -> Any:
    from app.recovery.budget import Ledger  # noqa: PLC0415
    from app.recovery.cache import Cache  # noqa: PLC0415
    from app.recovery.pipeline import Engines, RecoveryPipeline  # noqa: PLC0415

    cache = Cache(tmp_path)
    _old_key_verdict(cache, item)
    pipe = RecoveryPipeline(Engines(primary=None), cache=cache)  # type: ignore[arg-type]
    got, missed = pipe._judge(
        "a" * 64, judge, [item], Ledger(), provider="anthropic", family="anthropic-claude"
    )
    assert missed == []
    return got[0]


def test_a_verdict_saved_for_the_old_prompt_is_never_reused_for_a_not_covered_reading(
    tmp_path: Any,
) -> None:
    from app.recovery.semantic import JUDGE_NOT_COVERED_SYSTEM  # noqa: PLC0415

    judge = _RecordingJudge(confirm=False)
    verdict = _judge_once(tmp_path, _not_covered_item(), judge)
    assert len(judge.calls) == 1  # asked again, under the new prompt
    assert judge.calls[0][0] == JUDGE_NOT_COVERED_SYSTEM
    assert not verdict.confirmed  # the judge's own (new) verdict, not the saved confirm


def test_a_covered_fact_keeps_its_saved_verdict_under_the_unchanged_prompt(
    tmp_path: Any,
) -> None:
    from app.recovery.semantic import JudgeItem  # noqa: PLC0415

    code = interpret("$45 copay/visit", label="Specialist visit", header="In-Network")
    item = JudgeItem(
        "Specialist visit", "In-Network", "$45 copay/visit", (), tuple(code.interpretations)
    )
    judge = _RecordingJudge(confirm=False)
    verdict = _judge_once(tmp_path, item, judge)
    assert judge.calls == [] and verdict.confirmed  # judge-1 itself did not change


def test_exclusion_items_go_to_the_judge_under_the_not_covered_prompt_only() -> None:
    import json  # noqa: PLC0415

    from app.recovery.semantic import JUDGE_NOT_COVERED_SYSTEM  # noqa: PLC0415
    from tests.test_p4_judge_budget import _Gpt, _Judge, _list_page  # noqa: PLC0415

    systems: list[tuple[str, str]] = []

    class _Sys(_Judge):
        def complete_json(self, system: str, user: str, name: str, *a: Any) -> Any:
            if name == "judge":
                systems.append((system, user))
            return super().complete_json(system, user, name, *a)

    from app.api.extract import extract_pdf  # noqa: PLC0415
    from app.parsing.base import sha256  # noqa: PLC0415
    from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass  # noqa: PLC0415

    pdf = _list_page()
    both = frozenset({"anthropic", "openai"})
    auth = CloudAuthorization(sha256(pdf), DocumentClass.PUBLIC_CORPUS, both, "t")
    x = extract_pdf(
        pdf,
        "p",
        auth,
        text_model=_Sys([]),
        gpt_model=_Gpt([]),
        policy=CloudPolicy(enabled_providers=both, retention_reviewed=both),
    )
    asked = {
        f["printed"]["row_or_question"]: (system, f["readings"])
        for system, user in systems
        for f in json.loads(user)["facts"]
    }
    for label in ("1. Kite repairs", "5. Bubble wrap"):
        system, readings = asked[label]
        assert system == JUDGE_NOT_COVERED_SYSTEM
        assert [r["kind"] for r in readings] == ["not_covered"]
    states = {f.benefit_label: f for f in x.facts}
    kite = states["1. Kite repairs"]
    assert kite.state == "not_covered"
    assert kite.provenance.judge_check is not None
    assert kite.provenance.judge_check.checker_version == "judge-2-not-covered"


# ------------------ #41 the SBC "does NOT cover" box: not-covered facts by printed words


def _form_box(not_cover: Sequence[str], other: Sequence[str]) -> bytes:
    from tests.test_p4_sbc_lists import HEDGED, OTHER, _sbc_page  # noqa: PLC0415

    return _sbc_page(
        heading=HEDGED,
        not_cover=[(w,) for w in not_cover],
        starts=[(0,)] * len(not_cover),
        other=[(w,) for w in other],
        other_heading=OTHER,
    )


def _words_of(x: Any) -> list[str]:
    out = []
    for f in x.facts:
        out += [
            f.benefit_label,
            f.category_key or "",
            *(f.semantics.conditions if f.semantics else []),
        ]
    out += [p.text for p in x.printed.values()]
    return out


def test_winfertility_never_becomes_infertility_and_weight_loss_is_its_printed_words() -> None:
    import re  # noqa: PLC0415

    from tests.test_p4_judge_budget import _run  # noqa: PLC0415

    x, _ = _run(
        _form_box(
            ("Weight loss programs", "Long-term care", "Cosmetic surgery"),
            ("WINFertility: Lifetime Maximum", "Bariatric surgery", ""),
        )
    )
    facts = {f.benefit_label: f for f in x.facts}
    weight = facts["Weight loss programs"]  # labelled with its printed words only
    assert weight.state == "not_covered" and weight.evidence[0].page == 1
    assert facts["Long-term care"].state == "not_covered"
    # the "Other Covered Services" item: printed words only, never a cover reading, and no
    # word that is not printed - "infertility" is not inferred from "WINFertility"
    win = next(f for label, f in facts.items() if label.startswith("WINFertility"))
    assert win.state == "couldnt_confirm"
    assert not [w for w in _words_of(x) if re.search(r"\binfertility\b", w, re.I)]
    assert not [f for f in x.facts if f.state == "not_covered" and "ertility" in f.benefit_label]


def test_a_printed_infertility_item_is_read_by_its_own_words() -> None:
    # a different printed word: the box that prints "Infertility treatment" gives that fact
    from tests.test_p4_judge_budget import _run  # noqa: PLC0415

    x, _ = _run(_form_box(("Infertility treatment", "Long-term care", "Weight loss"), ()))
    facts = {f.benefit_label: f for f in x.facts}
    assert facts["Infertility treatment"].state == "not_covered"
    assert "Weight loss programs" not in facts and facts["Weight loss"].state == "not_covered"


def test_a_box_whose_layout_is_not_proven_gives_no_not_covered_fact() -> None:
    from tests.test_p4_judge_budget import _run  # noqa: PLC0415
    from tests.test_p4_sbc_lists import HEDGED, _sbc_page  # noqa: PLC0415

    # no bullet glyphs: no list (never guessed from spacing)
    x, _ = _run(_sbc_page(heading=HEDGED, bullets=False))
    assert not [f for f in x.facts if f.state == "not_covered"]
    # the list runs to the page end: each column's last item may go on - held
    x, _ = _run(_sbc_page(heading=HEDGED, other=(), other_heading="", after=False))
    held = {f.benefit_label: f.state for f in x.facts}
    assert held["Bubble wrap"] == "couldnt_confirm"
    assert held["Rocket fuel for adult Fixers"] == "couldnt_confirm"
    assert held["Kite repairs"] == "not_covered"


# ------------- #43 a wrong proposal on a row already verified: logged, never displayed

VEXLO_LINE = "Vexlo Benefit $345 per Trimble"


def _proposal_run(*values: dict[str, Any]) -> Any:
    from tests.test_unconfirmed_proposals import PAGE, _check_control, _reader  # noqa: PLC0415
    from tests.test_wp6_plan_levels import _extract  # noqa: PLC0415

    x = _extract(PAGE, _reader(values=list(values)))
    _check_control(x)  # "Vexlo Benefit $345" verifies from its printed line
    return x


def test_a_wrong_proposal_on_a_verified_row_is_logged_not_displayed() -> None:
    from tests.test_unconfirmed_proposals import COULDNT, _no_model_words  # noqa: PLC0415

    wrong = {"page": 1, "label": "Vexlo Benefit", "value": "$812", "quote": "$812 per Snorvel"}
    x = _proposal_run(wrong)
    _no_model_words(x)
    # no "Couldn't confirm" on the verified line or its page ...
    assert not [i for i in x.open_items if i.state in COULDNT]
    # ... but it stays in the open items: logged, never silent
    assert [(i.page, i.state, i.line) for i in x.open_items] == [(1, "superseded", VEXLO_LINE)]


def test_a_wrong_proposal_on_a_row_not_verified_is_still_displayed() -> None:
    from tests.test_unconfirmed_proposals import QUANDRY_LINE  # noqa: PLC0415

    # a different row: its printed text does not verify, so the proposal is a check-page item
    wrong = {"page": 1, "label": "Quandry Fee", "value": "$812", "quote": "$812 per Snorvel"}
    x = _proposal_run(wrong)
    assert [(i.page, i.state, i.line) for i in x.open_items] == [(1, "rejected", QUANDRY_LINE)]


def test_both_kinds_together_keep_their_states() -> None:
    from tests.test_unconfirmed_proposals import QUANDRY_LINE  # noqa: PLC0415

    x = _proposal_run(
        {"page": 1, "label": "Vexlo Benefit", "value": "$812", "quote": "$812 per Snorvel"},
        {"page": 1, "label": "Quandry Fee", "value": "$812", "quote": "$812 per Snorvel"},
    )
    assert [(i.page, i.state, i.line) for i in x.open_items] == [
        (1, "rejected", QUANDRY_LINE),
        (1, "superseded", VEXLO_LINE),
    ]


# --------------- #56 a sub-line beside only the benefit's coverage-% column (D-042)

COINS_HEAD = [(59, 140, "Benefits"), (391, 140, "Coinsurance")]


def _evac(
    *extra: tuple[float, float, str], head: Sequence[tuple[float, float, str]] = COINS_HEAD
) -> Any:
    words = [
        *head,
        *extra,
        (59, 618, "Gizmo Evacuation"),
        (67, 629, "Maximum limit: $1,000,000"),
        (401, 629, "100%"),
        (67, 640, "Approved in advance by the company"),
    ]
    return _facts(words, ("Maximum limit:", "$1,000,000"))["Gizmo Evacuation — Maximum limit:"]


def test_a_sub_line_with_only_the_coverage_percent_beside_it_is_single_column() -> None:
    fact = _evac()
    assert fact.state == "verified" and fact.value is not None
    assert fact.value.number == 1_000_000
    # cells of the same column printed between the heading and the line keep the proof
    fact = _evac((401, 300, "100%"), (401, 450, "80%"))
    assert fact.state == "verified"


def test_a_percent_not_proven_to_be_the_coverage_column_still_holds() -> None:
    # no "Coinsurance" heading over that column
    assert _evac(head=[(59, 140, "Benefits"), (391, 140, "Notes")]).state == "couldnt_confirm"
    # another word printed in that column between the heading and the line
    assert _evac((360, 400, "Injury to third person:")).state == "couldnt_confirm"
    # "Coinsurance" inside a sentence is not a column heading
    sentence = [(59, 140, "Benefits"), (300, 140, "Not subject to Deductible and Coinsurance")]
    assert _evac(head=sentence).state == "couldnt_confirm"


def test_anything_but_one_coverage_percent_beside_the_line_still_holds() -> None:
    words = [
        *COINS_HEAD,
        (59, 618, "Gizmo Evacuation"),
        (67, 629, "Maximum limit: $1,000,000"),
        (401, 629, "$500"),  # an amount, not a percentage: a second value column
        (59, 700, "Zephyr Evacuation"),
        (67, 711, "Maximum limit: $2,000"),
        (401, 711, "100%"),
        (440, 711, "80%"),  # two cells beside it
    ]
    facts = _facts(words, ("Maximum limit:", "$1,000,000"), ("Maximum limit:", "$2,000"))
    assert facts["Gizmo Evacuation — Maximum limit:"].state == "couldnt_confirm"
    assert facts["Zephyr Evacuation — Maximum limit:"].state == "couldnt_confirm"


# ------------- #63 a sibling "Subject to ..." line in the proven block is a condition

SUBJECT = "Subject to deductible and coinsurance"


def _block(*lines: tuple[float, float, str]) -> list[tuple[float, float, str]]:
    # f649df p8 geometry: the benefit name at x=59, its lines at x=67, "100%" at x=401
    return [*HEAD, (59, 439, "Gizmo Treatment"), *lines]


def _limit(words: Sequence[tuple[float, float, str]], label: str = "Limit:") -> Any:
    return _facts(words, (label, "$300"))[f"Gizmo Treatment — {label}"]


def test_a_sibling_subject_to_line_in_the_limits_block_is_its_condition() -> None:
    above = _block(
        (67, 450, SUBJECT),
        (401, 455.4, "100%"),
        (67, 461, "Limit: $300"),
        (67, 472, "(Unexpected pain due to a mishap)"),
    )
    # another sub-line between them, and the line printed below the limit (still siblings)
    between = _block(
        (67, 450, "Subject to Coinsurance"),
        (67, 461, "Deductible per mishap: $50"),
        (67, 472, "Limit: $300"),
    )
    below = _block((67, 450, "Limit: $300"), (67, 461, SUBJECT))
    for words, printed in ((above, SUBJECT), (between, "Subject to Coinsurance"), (below, SUBJECT)):
        fact = _limit(words)
        assert fact.state == "verified" and fact.value is not None, fact.state
        assert fact.value.number == 300
        assert fact.semantics.conditions == [printed]


def test_a_subject_to_line_outside_the_proven_block_is_not_attached() -> None:
    for words in (
        # under the next benefit name, printed right after the block
        _block((67, 450, "Limit: $300"), (59, 461, "Zephyr Return"), (67, 472, SUBJECT)),
        # after a gap: a new block
        _block((67, 450, "Limit: $300"), (67, 480, SUBJECT)),
        # printed at the benefit name's indentation: not a sibling line
        _block((67, 450, "Limit: $300"), (59, 461, SUBJECT)),
        # a line of another column, far right of the block
        _block((67, 450, "Limit: $300"), (300, 461, SUBJECT)),
    ):
        fact = _limit(words)
        assert fact.state == "verified", fact.state  # today's behaviour, unchanged
        assert fact.semantics.conditions == []
    # no less-indented benefit name above: no block is proven, even for a label that
    # names its benefit and a "Subject to" line printed right under it
    flush = [*HEAD, (59, 450, "Widget limit: $300"), (59, 461, SUBJECT)]
    fact = _facts(flush, ("Widget limit:", "$300"))["Widget limit:"]
    assert fact.state == "verified", fact.state
    assert fact.semantics.conditions == []


def test_a_subject_to_line_whose_extent_is_unproven_is_couldnt_confirm() -> None:
    for words in (
        # the next sibling line may continue it (a wrapped line): never shortened
        _block(
            (67, 450, "Subject to deductible and"),
            (67, 461, "coinsurance as shown"),
            (67, 472, "Limit: $300"),
        ),
        # it prints an amount of its own
        _block((67, 450, "Subject to a $50 deductible"), (67, 461, "Limit: $300")),
        # a line indented under it may continue it
        _block((67, 450, "Limit: $300"), (67, 461, SUBJECT), (75, 472, "of the plan")),
        # its line prints another column's words
        _block((67, 450, SUBJECT), (300, 450, "See schedule"), (67, 461, "Limit: $300")),
    ):
        fact = _limit(words)
        assert fact.state == "couldnt_confirm" and fact.value is None, fact.state
        assert fact.check_page == 1 or {e.page for e in fact.evidence} == {1}


# ---------- #64 a "beside" heading only on a page with one benefit list (D-071 risk)

COMBINED = "Combined Maximum Limit:"
# the value column's first line on the benefit name's own line (f649df p9 geometry)
LIABILITY = [
    (320, 300, "Gizmo Liability"),
    (470, 302.6, "Combined Maximum Limit: $25,000"),
    (328, 311, "Secondary to any other cover"),
]
# a second, independent list of benefit names (each with its indented lines) to the left
LEFT_LIST = [
    (59, 165, "Zephyr Return"),
    (67, 176, "Kites must be flown low"),
    (59, 240, "Zephyr Mishap Benefit"),
    (67, 251, "Refer to the provision for details"),
]


def test_a_beside_heading_on_a_page_with_more_than_one_benefit_list_is_couldnt_confirm() -> None:
    facts = _facts([*HEAD, *LEFT_LIST, *LIABILITY], (COMBINED, "$25,000"))
    fact = facts[COMBINED]
    assert fact.state == "couldnt_confirm" and fact.value is None, fact.state
    assert fact.check_page == 1 or {e.page for e in fact.evidence} == {1}
    assert not any(label.startswith("Gizmo Liability —") for label in facts)
    # one more benefit name in another column is already a second list
    one = [*HEAD, (59, 165, "Zephyr Return"), (67, 176, "Kites must be flown low"), *LIABILITY]
    assert _facts(one, (COMBINED, "$25,000"))[COMBINED].state == "couldnt_confirm"


def test_a_beside_heading_on_a_page_with_one_benefit_list_is_unchanged() -> None:
    for words in (
        [*HEAD, *LIABILITY],
        # the value column's own sub-labels ("...:") and their amounts are not a list
        [
            *HEAD,
            *LIABILITY,
            (470, 316, "Injury to third person:"),
            (480, 327, "Per Injury Deductible: $100"),
        ],
        # more names in the same list (the same column)
        [*HEAD, (320, 165, "Kite Return"), (328, 176, "Kites must be flown low"), *LIABILITY],
        # a paragraph in another column (its lines at one x, none indented) is not a list
        [
            *HEAD,
            *LIABILITY,
            (97, 728, "All benefits are paid in the currency of the plan and"),
            (97, 739, "are subject to its exclusions and limitations"),
        ],
    ):
        fact = _facts(words, (COMBINED, "$25,000"))[f"Gizmo Liability — {COMBINED}"]
        assert fact.state == "verified" and fact.value is not None, fact.state
        assert fact.value.number == 25000


def test_a_name_ending_in_a_colon_is_never_a_beside_heading() -> None:
    words = [*HEAD, (320, 300, "Gizmo Liability:"), *LIABILITY[1:]]
    assert _facts(words, (COMBINED, "$25,000"))[COMBINED].state == "couldnt_confirm"
