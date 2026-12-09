"""D-090 item 2: the mistake cost ranks runs that keep 0 false verified; it is computed
from the frozen scorers' existing counts and is never a gate."""

import json
from pathlib import Path

from evaluation import compare_runs, gates, mistake_cost


def test_the_weights_are_the_owners() -> None:
    # owner 2026-12-08 (D-090): a change here needs the owner's approval first
    assert mistake_cost.weights() == {
        "wrong_verified": 100,
        "wrong_not_covered": 100,
        "wrong_basis": 25,
        "held_back": 1,
    }


def test_a_brochure_mistake_is_weighed_once() -> None:
    # score_brochures' false_verified already holds the wrong "not covered" (wrong_state)
    # and the wrong basis: each counts once, at its own weight
    b = {"false_verified": 5, "wrong_state": 1, "wrong_basis": 2, "core_old": [90, 100]}
    parts = mistake_cost.from_brochures(b)
    assert parts == {
        "wrong_verified": 2,
        "wrong_not_covered": 1,
        "wrong_basis": 2,
        "held_back": 10,
    }
    c = mistake_cost.cost(parts, documents=4)
    assert c["cost"] == 2 * 100 + 1 * 100 + 2 * 25 + 10 * 1 == 360
    assert c["per_document"] == 90.0 and c["not_measured"] == []


def test_an_absent_brochure_count_was_measured_zero() -> None:
    c = mistake_cost.cost(mistake_cost.from_brochures({"core_old": [3, 3]}))
    assert c["cost"] == 0 and c["not_measured"] == []


def test_sbc_basis_is_not_measured_without_its_scorer_and_never_counted_as_zero() -> None:
    sbc = {
        "documents": 2,
        "keys": 50,
        "correct_keys_with_clauses": 45,
        "presentable_correct_keys": 45,
        "false_verified_with_clauses": 1,
    }
    c = mistake_cost.cost(mistake_cost.from_sbc(sbc), 2)
    assert c["cost"] == 100 + 5 and c["not_measured"] == ["wrong_basis"]
    assert "not measured: wrong basis" in mistake_cost.shown(c)
    with_basis = mistake_cost.cost(mistake_cost.from_sbc(sbc, {"false_verified_wrong_basis": 2}), 2)
    assert with_basis["cost"] == 155 and with_basis["not_measured"] == []


def test_one_wrong_verified_outweighs_99_held_back_values() -> None:
    wrong = mistake_cost.cost(
        mistake_cost.from_brochures({"false_verified": 1, "core_old": [100, 100]})
    )
    held = mistake_cost.cost(mistake_cost.from_brochures({"core_old": [1, 100]}))
    assert wrong["cost"] > held["cost"]


def test_a_low_mistake_cost_never_passes_the_false_verified_gate() -> None:
    brochures = {
        "all student": {
            "verified": 50,
            "false_verified": 1,
            "core_old": [99, 100],
            "core_owner": [99, 100],
        }
    }
    m = gates.collect(brochures=brochures)
    assert m["mistakes"]["student"]["cost"] == 101
    out = gates.evaluate(m)
    precision = next(o for o in out if o.scope == "student" and o.gate.key == "verified_precision")
    assert precision.passed is False


def test_the_scorecard_and_compare_runs_show_it(tmp_path: Path, capsys: object) -> None:
    sbc = {
        "documents": 2,
        "keys": 50,
        "correct_keys_with_clauses": 45,
        "presentable_correct_keys": 45,
        "false_verified_with_clauses": 0,
    }
    text = gates.scorecard(gates.collect(sbc=sbc, sbc_basis={"false_verified_wrong_basis": 0}))
    assert "| Mistake cost (wrong verified 100" in text
    assert "5 (2.5 a document) | not measured | not measured |" in text
    (tmp_path / "run.json").write_text(json.dumps(sbc))
    assert compare_runs.main([str(tmp_path), "run"]) == 0
    out = capsys.readouterr().out  # type: ignore[attr-defined]
    assert "mistake cost" in out and "5 (2.5 a document) - not measured: wrong basis" in out
