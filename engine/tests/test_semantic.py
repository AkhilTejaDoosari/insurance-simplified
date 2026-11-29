"""Key 2 (semantic confirmation): code reading + judge; the judge alone never confirms."""

from decimal import Decimal
from typing import Any

import pytest

from app.providers.base import ModelReply, Usage
from app.recovery.budget import RunLimits
from app.recovery.pipeline import Engines, RecoveryPipeline
from app.recovery.semantic import FIELDS, confirmed, interpret, parse_judge
from app.schemas.facts import Basis, NetworkTier, PersonLevel, ValueKind
from tests.test_reconcile import _doc, _pdf
from tests.test_recovery import NET, OPEN, FakeReader, _auth

# --------------------------------------------------------------- code reading


def test_amount_basis_and_tier_come_from_printed_words() -> None:
    c = interpret("$45 copay/visit", label="Specialist visit", header=NET)
    (r,) = c.interpretations
    assert c.passed
    assert (r.kind, r.number, r.basis, r.basis_source) == (
        ValueKind.AMOUNT,
        Decimal(45),
        Basis.PER_VISIT,
        "value",
    )
    assert r.network_tier is NetworkTier.IN_NETWORK


def test_out_of_network_header() -> None:
    (r,) = interpret("50% coinsurance", header="Out-of-Network Provider").interpretations
    assert r.network_tier is NetworkTier.OUT_OF_NETWORK
    # D-047: no copay/coinsurance term rule - coinsurance is not per illness or injury
    assert r.basis is Basis.NOT_STATED


def test_a_limitation_never_gives_a_copay_its_basis() -> None:
    c = interpret("$45 copay", governing=["Limited to 20 visits per year."], term_rules=True)
    (r,) = c.interpretations
    # the limitation's "per year" is never the copay's basis; since it may define one,
    # the basis is unclear (couldn't confirm), not "not stated"
    assert r.basis is Basis.UNCLEAR and r.basis_source == "governing:may_define"
    assert not c.passed


def test_annual_limits_take_their_basis_from_the_printed_label() -> None:
    c = interpret(
        "$500 individual $1,000 family", label="What is the overall deductible?", term_rules=True
    )
    assert c.passed
    assert [(r.number, r.person_level, r.basis) for r in c.interpretations] == [
        (Decimal(500), PersonLevel.INDIVIDUAL, Basis.PER_YEAR),
        (Decimal(1000), PersonLevel.FAMILY, Basis.PER_YEAR),
    ]


def test_compound_cell_is_read_per_printed_qualifier() -> None:
    c = interpret("$10 copayment/office visit; $15 copayment/hospital outpatient setting")
    assert c.passed
    assert [(r.number, r.conditions[-1]) for r in c.interpretations] == [
        (Decimal(10), "copayment/office visit"),
        (Decimal(15), "copayment/hospital outpatient setting"),
    ]


def test_amounts_nobody_can_tell_apart_are_not_read() -> None:
    c = interpret("$20 $40 copay")
    assert not c.passed and "several_amounts_unassigned" in c.problems


def test_unknown_basis_is_never_verified() -> None:
    # D-047: nothing printed - shown as not stated, never a guessed basis
    (r,) = interpret("$1,500", label="Something", header="Plan A").interpretations
    assert r.basis is Basis.NOT_STATED
    # two printed bases for one amount: unclear, never verified
    c = interpret("$1,500 per visit per day", label="Something", header="Plan A")
    assert not c.passed and c.problems == ["basis_unclear"]


def test_negation_and_conditions() -> None:
    (r,) = interpret("Not covered").interpretations
    assert r.kind is ValueKind.COVERED and r.negated
    (r,) = interpret("$50 copay/visit deductible does not apply").interpretations
    assert "deductible does not apply" in r.conditions


def test_prose_answer_is_text() -> None:
    c = interpret("No. You can see the specialist you choose.", prose=True)
    (r,) = c.interpretations
    assert c.passed and r.kind is ValueKind.TEXT and r.negated


# ----------------------------------------------------------------- judge parsing


def _verdict(i: int, ok: bool = True, complete: bool = True) -> dict[str, Any]:
    return {
        "id": i,
        "fields": {f: "confirm" if ok else "reject" for f in FIELDS},
        "meaning_complete": complete,
        "issues": [],
    }


def test_judge_output_is_parsed_strictly() -> None:
    good = parse_judge({"verdicts": [_verdict(0), _verdict(1, ok=False)]}, 2, "fam", "m")
    assert [v.confirmed for v in good] == [True, False]
    assert parse_judge({"verdicts": [_verdict(0)]}, 2, "f", "m")[1].reasons == (
        "judge_output_off_schema",
    )  # a missing id is a rejection
    dup = parse_judge({"verdicts": [_verdict(0), _verdict(0)]}, 1, "f", "m")
    assert not dup[0].confirmed  # two verdicts for one fact: neither counts
    extra = parse_judge({"verdicts": [{**_verdict(0), "value": "$50"}]}, 1, "f", "m")
    assert not extra[0].confirmed  # the judge cannot add a value
    incomplete = parse_judge({"verdicts": [_verdict(0, complete=False)]}, 1, "f", "m")
    assert incomplete[0].reasons == ("judge_meaning_incomplete",)


def test_the_judge_alone_never_confirms() -> None:
    (yes,) = parse_judge({"verdicts": [_verdict(0)]}, 1, "anthropic-claude", "m")
    failed_code = interpret("$1,500 per visit per day", label="x", header="y")
    assert confirmed(failed_code, yes, set()) == (False, ("basis_unclear",))
    passed_code = interpret("$45 copay/visit", header=NET)
    assert confirmed(passed_code, None, set()) == (False, ("judge_not_run",))
    assert confirmed(passed_code, yes, {"text:nemotron"})[0]  # other family
    assert confirmed(passed_code, yes, {"visual:claude"}) == (
        False,
        ("judge_same_family_as_proposer",),
    )


# ---------------------------------------------------------------------- pipeline


class FakeJudge:
    model = "fake-claude"

    def __init__(self, ok: bool = True) -> None:
        self.ok = ok
        self.requests: list[str] = []

    def complete_json(self, system: str, user: str, *_: Any) -> ModelReply:
        import json  # noqa: PLC0415

        self.requests.append(user)
        n = len(json.loads(user)["facts"])
        data = {"verdicts": [_verdict(i, ok=self.ok) for i in range(n)]}
        return ModelReply("anthropic", self.model, data, Usage(100, 50), 0.01)


@pytest.fixture(autouse=True)
def _prices(monkeypatch: pytest.MonkeyPatch) -> None:
    for provider in ("NVIDIA", "ANTHROPIC"):
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_OUT", "0")


def _run(judge: FakeJudge | None, limits: RunLimits | None = None) -> Any:
    pdf = _pdf()
    reader = FakeReader(_doc("opendataloader", [("Specialist visit", NET, "$45 copay/visit")]))
    return RecoveryPipeline(Engines(reader, judge=judge), limits=limits, policy=OPEN).run(
        pdf, _auth(pdf)
    )


def test_confirmed_fact_becomes_presentable_only_with_both_keys() -> None:
    judge = FakeJudge()
    result = _run(judge)
    fact = next(f for f in result.facts if f.fact.label == "Specialist visit")
    assert fact.semantic_confirmed and fact.semantic_reasons == []
    assert fact.presentable_as_verified == (not fact.open_conditions)
    sent = judge.requests[0]
    assert "$45 copay/visit" in sent and "%PDF" not in sent  # printed text only


def test_judge_rejection_leaves_the_fact_unconfirmed() -> None:
    fact = next(f for f in _run(FakeJudge(ok=False)).facts if f.fact.label == "Specialist visit")
    assert not fact.semantic_confirmed and "judge_rejected:value" in fact.semantic_reasons


def test_no_judge_means_no_confirmation() -> None:
    fact = next(f for f in _run(None).facts if f.fact.label == "Specialist visit")
    assert not fact.semantic_confirmed and fact.semantic_reasons == ["judge_not_run"]


def test_judge_calls_are_limited_and_reserved(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_OUT", "100")  # 4k tokens -> $0.40 > $0.05
    judge = FakeJudge()
    result = _run(judge)
    assert judge.requests == []
    assert "document_cost_cap_reservation" in [e.detail for e in result.ledger.entries]
    judge2 = FakeJudge()
    _run(judge2, RunLimits(max_judge_calls=0))
    assert judge2.requests == []


class FakeNemotronJudge(FakeJudge):
    model = "fake-nemotron"


def test_facts_claude_proposed_go_to_the_other_family_judge_only() -> None:
    from tests.test_recovery import FakeVisual, _gappy_primary  # noqa: PLC0415

    pdf = _pdf()
    visual = FakeVisual(
        {
            "facts": [
                {
                    "page": 1,
                    "group_label": "",
                    "row_label": "Specialist visit",
                    "column_header": NET,
                    "value": "$45 copay/visit",
                }
            ]
        }
    )
    claude, nemotron = FakeJudge(), FakeNemotronJudge()
    result = RecoveryPipeline(
        Engines(_gappy_primary(), visual_model=visual, judge=claude, alt_judge=nemotron),
        policy=OPEN,
    ).run(pdf, _auth(pdf))
    fact = next(f for f in result.facts if f.fact.label == "Specialist visit")
    assert any(p.startswith("visual:") for p in fact.fact.proposed_by)
    assert fact.semantic_confirmed and fact.judge.family == "nvidia-nemotron"
    assert all("$45 copay/visit" not in r for r in claude.requests)  # never self-judged
    assert any("$45 copay/visit" in r for r in nemotron.requests)


def test_without_an_other_family_judge_claude_facts_stay_unconfirmed() -> None:
    from tests.test_recovery import FakeVisual, _gappy_primary  # noqa: PLC0415

    pdf = _pdf()
    visual = FakeVisual(
        {
            "facts": [
                {
                    "page": 1,
                    "group_label": "",
                    "row_label": "Specialist visit",
                    "column_header": NET,
                    "value": "$45 copay/visit",
                }
            ]
        }
    )
    result = RecoveryPipeline(
        Engines(_gappy_primary(), visual_model=visual, judge=FakeJudge()), policy=OPEN
    ).run(pdf, _auth(pdf))
    fact = next(f for f in result.facts if f.fact.label == "Specialist visit")
    assert not fact.semantic_confirmed and fact.semantic_reasons == ["judge_not_run"]


def test_claude_probe_spends_no_tokens_and_reveals_no_key(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.providers import anthropic  # noqa: PLC0415

    seen: dict[str, Any] = {}

    def fake_get(provider: str, url: str, headers: dict[str, str], timeout: float) -> Any:
        seen["url"] = url
        return {"id": "claude-opus-5-5", "type": "model"}

    monkeypatch.setattr(anthropic, "get_json", fake_get)
    client = anthropic.AnthropicClient(anthropic.AnthropicConfig(api_key="sk-secret"))
    out = client.probe()
    assert out["model_available"] is True and seen["url"].endswith("/v1/models/claude-opus-5-5")
    assert "sk-secret" not in repr(out)


def test_a_later_stage_reuses_judge_replies_for_reader_found_facts(tmp_path: Any) -> None:
    """Judging the reader-found facts first (judge-only stage) and again after Nemotron
    added a fact must only pay for the batch holding the new fact."""
    from app.recovery.cache import Cache  # noqa: PLC0415
    from tests.test_recovery import (  # noqa: PLC0415
        GOOD_SPECIALIST,
        OUT,
        FakeText,
        _proposal,
    )

    def reader() -> FakeReader:  # every cell but the network specialist copay
        return FakeReader(
            _doc(
                "opendataloader",
                [
                    ("Specialist visit", OUT, "50% coinsurance"),
                    ("Urgent care", NET, "$90 copay/visit"),
                    ("Urgent care", OUT, "Not covered"),
                ],
            )
        )

    pdf = _pdf()
    limits = RunLimits(judge_facts_per_call=2, route_missed_amounts=True)
    first = FakeJudge()
    before = RecoveryPipeline(
        Engines(reader(), judge=first), limits=limits, cache=Cache(tmp_path), policy=OPEN
    ).run(pdf, _auth(pdf))
    second = FakeJudge()
    after = RecoveryPipeline(
        Engines(reader(), text_model=FakeText(_proposal(*GOOD_SPECIALIST)), judge=second),
        limits=limits,
        cache=Cache(tmp_path),
        policy=OPEN,
    ).run(pdf, _auth(pdf))
    assert len(before.facts) == 3 and len(after.facts) == 4 and len(first.requests) == 2
    assert len(second.requests) == 1  # the reader-found batches come from the cache
    assert "$45 copay/visit" in second.requests[0]
