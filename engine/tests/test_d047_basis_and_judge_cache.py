"""D-047 (owner, 2026-11-28): the SBC term rules hold on SBC documents only; an amount with
no printed basis is "not stated" (never a guessed basis); "per trip" is its own basis; the
judge's replies are saved per fact, so a fact already judged is never asked again."""

import json
from pathlib import Path
from typing import Any

import pytest

from app.providers.base import ModelReply, Usage
from app.recovery.budget import RunLimits
from app.recovery.cache import Cache
from app.recovery.pipeline import Engines, RecoveryPipeline
from app.recovery.semantic import interpret
from app.schemas.facts import Basis
from tests.test_owner_rules_2026_11_28 import _page
from tests.test_reconcile import _doc, _pdf
from tests.test_recovery import NET, OPEN, OUT, FakeReader, _auth
from tests.test_semantic import _verdict


@pytest.fixture(autouse=True)
def _free(monkeypatch: pytest.MonkeyPatch) -> None:
    for k in ("NVIDIA", "ANTHROPIC"):
        monkeypatch.setenv(f"ENGINE_PRICE_{k}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{k}_OUT", "0")


class CountingJudge:
    model = "fake-claude"

    def __init__(self) -> None:
        self.facts_asked: list[int] = []

    def complete_json(self, system: str, user: str, *_: Any) -> ModelReply:
        n = len(json.loads(user)["facts"])
        self.facts_asked.append(n)
        data = {"verdicts": [_verdict(i) for i in range(n)]}
        return ModelReply("anthropic", self.model, data, Usage(10, 10), 0.0)


PDF = _pdf()  # built once: the cache is keyed by the document's bytes


def _run(rows: list[tuple[str, str, str]], judge: CountingJudge, cache: Cache) -> Any:
    pdf = PDF
    reader = FakeReader(_doc("opendataloader", rows))
    reader.version = f"fake-{len(rows)}-{rows[-1][1][:3]}"  # reader output is cached too
    engines = Engines(reader, judge=judge)
    return RecoveryPipeline(engines, policy=OPEN, cache=cache, limits=RunLimits()).run(
        pdf, _auth(pdf)
    )


def test_a_fact_already_judged_is_never_asked_again(tmp_path: Path) -> None:
    cache = Cache(tmp_path)
    first = CountingJudge()
    _run([("Specialist visit", NET, "$45 copay/visit")], first, cache)
    assert first.facts_asked == [1]
    # the document now yields one more fact: only that one goes to the judge (a reply saved
    # per batch would have asked both again, since the batch changed)
    second = CountingJudge()
    result = _run(
        [
            ("Specialist visit", NET, "$45 copay/visit"),
            ("Specialist visit", OUT, "50% coinsurance"),
        ],
        second,
        cache,
    )
    assert second.facts_asked == [1]
    assert all(f.judge is not None and f.judge.confirmed for f in result.facts)
    # and a third run asks nobody
    third = CountingJudge()
    _run(
        [
            ("Specialist visit", NET, "$45 copay/visit"),
            ("Specialist visit", OUT, "50% coinsurance"),
        ],
        third,
        cache,
    )
    assert third.facts_asked == []


def test_a_changed_reading_is_judged_again(tmp_path: Path) -> None:
    cache = Cache(tmp_path)
    _run([("Specialist visit", NET, "$45 copay/visit")], CountingJudge(), cache)
    again = CountingJudge()
    # another reading of the document: the same row read under the other column - a new
    # fact for the judge; the one already judged is not asked again
    _run([("Specialist visit", OUT, "50% coinsurance")], again, cache)
    assert again.facts_asked == [1]


# ------------------------------------------------- SBC term rules on SBCs only


def _deductible_page(title: str) -> bytes:
    return _page(
        [(108, 54, 558), (137, 54, 558), (166, 54, 558)],
        [(54, 108, 166), (221, 108, 166), (401, 108, 166), (558, 108, 166)],
        [
            (104, 70, title),
            (280, 126, "In-Network"),
            (437, 126, "Out-of-Network"),
            (88, 155, "Overall Deductible"),
            (298, 155, "$500"),
            (467, 155, "$1,000"),
        ],
    )


@pytest.mark.parametrize(
    ("title", "expected"),
    [
        ("Summary of Benefits and Coverage: What this Plan Covers", Basis.PER_YEAR),
        ("Student Health Plan - Schedule of Benefits", Basis.NOT_STATED),
    ],
)
def test_the_sbc_deductible_rule_holds_on_sbc_documents_only(title: str, expected: Basis) -> None:
    pdf = _deductible_page(title)
    rows = [
        ("Overall Deductible", "In-Network", "$500"),
        ("Overall Deductible", "Out-of-Network", "$1,000"),
    ]
    result = RecoveryPipeline(Engines(FakeReader(_doc("opendataloader", rows))), policy=OPEN).run(
        pdf, _auth(pdf)
    )
    facts = [f for f in result.facts if f.fact.label == "Overall Deductible"]
    assert len(facts) == 2
    assert {r.basis for f in facts for r in f.readings} == {expected}


def test_no_copay_term_rule_anywhere() -> None:
    # per incident means per illness or injury: a copay or coinsurance is not (D-047)
    for printed in ("$30 copay", "20% coinsurance", "$200 copayment"):
        for rules in (False, True):
            (r,) = interpret(printed, label="Primary care visit", term_rules=rules).interpretations
            assert r.basis is Basis.NOT_STATED, printed


# ------------------------------------------------- not stated vs unclear


def test_not_stated_only_when_nothing_near_the_amount_prints_a_basis() -> None:
    (r,) = interpret("Up to $300 not subject to deductible", label="Dental").interpretations
    assert r.basis is Basis.NOT_STATED
    # governing text that prints a basis may define this amount's: unclear, not "not stated"
    c = interpret("Up to $300", label="Dental", governing=["Benefits are per policy year."])
    assert not c.passed and c.interpretations[0].basis is Basis.UNCLEAR


def test_no_charge_takes_the_same_basis_rule() -> None:
    (r,) = interpret("No charge", label="Preventive care").interpretations
    assert r.number == 0 and r.basis is Basis.NOT_STATED
    c = interpret("No charge", label="Preventive care", governing=["Limited to 1 visit per year."])
    assert not c.passed and "basis_unclear" in c.problems


def test_printed_per_trip_and_prescription() -> None:
    (r,) = interpret("$15 copayment/trip", label="Ambulance").interpretations
    assert r.basis is Basis.PER_TRIP
    # a prescription is not an illness or injury, and the contract has no per-prescription
    c = interpret("$10 copay per prescription", label="Generic drugs")
    assert not c.passed and c.interpretations[0].basis is Basis.UNCLEAR
