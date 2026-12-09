"""P9 scorecard and P10 V2.0 gate scorer: counts in, verdicts out; never passes by default."""

import json
from pathlib import Path
from typing import Any

from evaluation import gates

ZERO_KEYS = [k for k, _ in gates.ZERO_GATES]


def passing_type() -> dict[str, Any]:
    return {
        "documents": 5,
        "verified": 100,
        "false_verified": 0,
        "core_hit": 96,
        "core_total": 100,
        "match_correct": 10,
        "match_cases": 10,
        **dict.fromkeys(ZERO_KEYS, 0),
    }


def passing() -> dict[str, Any]:
    return {
        "set": "blind-a",
        "types": {t: passing_type() for t in gates.TYPES},
        "chat": {
            "supported": 100,
            "supported_answered": 96,
            "supported_correct": 96,
            "unsupported": 30,
            "unsupported_refused": 30,
            "stated": 96,
            "cited": 96,
        },
        "ops": {
            "p95_seconds": 80,
            "cost_per_document_usd": 0.04,
            "daily_upload_streak": 7,
            "layout_1366_ok": True,
        },
    }


def test_all_gates_pass_only_when_every_count_meets_its_gate() -> None:
    assert gates.passed_types(gates.evaluate(passing())) == dict.fromkeys(gates.TYPES, True)


def test_one_wrong_verified_fails_its_type_only() -> None:
    m = passing()
    m["types"]["travel"]["false_verified"] = 1
    v = gates.passed_types(gates.evaluate(m))
    assert v == {"sbc": True, "student": True, "travel": False}
    shown = next(
        o.shown
        for o in gates.evaluate(m)
        if o.scope == "travel" and o.gate.key == "verified_precision"
    )
    assert shown == "1 wrong in 100"


def test_missing_count_is_not_measured_and_fails() -> None:
    m = passing()
    del m["types"]["sbc"]["contact_errors"]
    out = gates.evaluate(m)
    o = next(o for o in out if o.scope == "sbc" and o.gate.key == "contact_errors")
    assert o.passed is None and o.verdict == "NOT MEASURED" and o.shown == "not measured"
    assert gates.passed_types(out)["sbc"] is False


def test_empty_measures_pass_nothing() -> None:
    out = gates.evaluate({})
    assert all(o.passed is None for o in out)
    assert gates.passed_types(out) == dict.fromkeys(gates.TYPES, False)


def test_recall_threshold_is_95_percent_inclusive() -> None:
    m = passing()
    m["types"]["sbc"].update(core_hit=95, core_total=100)
    assert gates.passed_types(gates.evaluate(m))["sbc"] is True
    m["types"]["sbc"].update(core_hit=94)
    assert gates.passed_types(gates.evaluate(m))["sbc"] is False


def test_impossible_ratio_is_not_measured() -> None:
    m = passing()
    m["types"]["sbc"].update(core_hit=120, core_total=100)
    o = next(o for o in gates.evaluate(m) if o.scope == "sbc" and o.gate.key == "core_recall")
    assert o.passed is None


def test_bool_is_not_a_count() -> None:
    m = passing()
    m["types"]["sbc"]["false_verified"] = False
    o = next(
        o for o in gates.evaluate(m) if o.scope == "sbc" and o.gate.key == "verified_precision"
    )
    assert o.passed is None


def test_chat_or_ops_failure_fails_every_type() -> None:
    m = passing()
    m["chat"]["unsupported_refused"] = 29
    assert gates.passed_types(gates.evaluate(m)) == dict.fromkeys(gates.TYPES, False)
    m = passing()
    m["ops"]["daily_upload_streak"] = 6
    assert gates.passed_types(gates.evaluate(m)) == dict.fromkeys(gates.TYPES, False)
    m = passing()
    m["ops"]["layout_1366_ok"] = "yes"
    assert gates.passed_types(gates.evaluate(m)) == dict.fromkeys(gates.TYPES, False)


def test_scorecard_prints_every_type_and_not_measured() -> None:
    m = {
        "set": "validation",
        "types": {"sbc": {"documents": 17, "verified": 399, "false_verified": 0}},
    }
    text = gates.scorecard(m)
    for name in gates.TYPE_NAMES.values():
        assert name in text
    assert "| Shown as Verified | 399 | not measured | not measured |" in text
    assert "| Wrong Verified values | 0 | not measured | not measured |" in text


def test_scorecard_shows_both_recall_definitions_when_given() -> None:
    m = passing()
    m["types"]["student"].update(core_hit_alt=31, core_total_alt=226)
    text = gates.scorecard(m)
    assert "| Core recall (benefits stated and shown as Verified) | 96/100 (96.0%)" in text
    assert (
        "| Core recall, owner definition | not measured | 31/226 (13.7%) | not measured |" in text
    )


def test_cli_gates_exit_code(tmp_path: Path) -> None:
    p = tmp_path / "m.json"
    p.write_text(json.dumps(passing()))
    assert gates.main(["gates", str(p)]) == 0
    m = passing()
    m["types"]["sbc"]["basis_errors"] = 2
    p.write_text(json.dumps(m))
    assert gates.main(["gates", str(p)]) == 1


def test_collect_maps_scorer_outputs_and_leaves_the_rest_unmeasured() -> None:
    brochures = {
        "all student": {
            "verified": 45,
            "couldnt_confirm": 168,
            "not_covered": 1,
            "core_old": [29, 298],
            "core_owner": [31, 226],
        },
        "all travel": {
            "verified": 27,
            "false_verified": 0,
            "core_old": [23, 234],
            "core_owner": [34, 234],
        },
    }
    sbc = {
        "documents": 17,
        "keys": 454,
        "correct_keys_with_clauses": 399,
        "presentable_correct_keys": 399,
        "false_verified_with_clauses": 0,
    }
    m = gates.collect(
        brochures=brochures,
        sbc=sbc,
        sbc_basis={"false_verified_wrong_basis": 0},
        mentions={"sbc": {"false_not_mentioned": 0, "false_unique": 0}},
        meta={"set": "validation"},
    )
    st = m["types"]["student"]
    assert st["false_verified"] == 0 and st["basis_errors"] == 0  # Counter: absent = measured 0
    assert (st["core_hit"], st["core_total"], st["core_hit_alt"], st["core_total_alt"]) == (
        29,
        298,
        31,
        226,
    )
    assert m["types"]["sbc"] == {
        "documents": 17,
        "verified": 399,
        "false_verified": 0,
        "core_hit": 399,
        "core_total": 454,
        "basis_errors": 0,
        "false_not_mentioned": 0,
        "false_unique": 0,
    }
    out = gates.evaluate(m)
    assert (
        next(o for o in out if o.scope == "sbc" and o.gate.key == "contact_errors").passed is None
    )
    assert gates.passed_types(out) == dict.fromkeys(gates.TYPES, False)


def test_cli_collect_reads_a_table_before_the_json(tmp_path: Path) -> None:
    b = tmp_path / "b.log"
    b.write_text(
        "| doc | type |\n| --- | --- |\n"
        + json.dumps({"all travel": {"verified": 3, "core_old": [3, 9], "core_owner": [3, 9]}})
    )
    out = tmp_path / "m.json"
    assert gates.main(["collect", "--brochures", str(b), "--out", str(out)]) == 0
    assert json.loads(out.read_text())["types"]["travel"]["verified"] == 3


def test_collect_takes_contact_and_grouping_errors_per_type() -> None:
    contacts = {
        "contact_errors": 1,
        "types": {"sbc": {"contact_errors": 0}, "travel": {"contact_errors": 1}},
    }
    grouping = {
        "grouping_errors": 3,
        "types": {
            "sbc": {"false_unique": 0, "matching_errors": 0},
            "student": {"false_unique": 2, "matching_errors": 1},
        },
    }
    m = gates.collect(
        mentions={"student": {"false_not_mentioned": 0, "false_unique": 1}},
        contacts=contacts,
        grouping=grouping,
    )
    assert m["types"]["sbc"] == {"contact_errors": 0, "false_unique": 0, "matching_errors": 0}
    assert m["types"]["travel"] == {"contact_errors": 1}
    # a false unique from either scorer counts: never hidden by the other's zero
    assert m["types"]["student"]["false_unique"] == 3
    assert m["types"]["student"]["matching_errors"] == 1
    out = gates.evaluate(m)
    shown = {(o.scope, o.gate.key): o.passed for o in out}
    assert shown[("sbc", "contact_errors")] is True
    assert shown[("travel", "contact_errors")] is False
    assert shown[("student", "matching_errors")] is False
    assert shown[("travel", "matching_errors")] is None  # not measured stays not measured


def test_cli_collect_reads_contact_and_grouping_outputs(tmp_path: Path) -> None:
    c = tmp_path / "c.json"
    c.write_text(json.dumps({"types": {"sbc": {"contact_errors": 0}}}))
    g = tmp_path / "g.json"
    g.write_text(json.dumps({"types": {"sbc": {"false_unique": 0, "matching_errors": 2}}}))
    out = tmp_path / "m.json"
    argv = ["collect", "--contacts", str(c), "--grouping", str(g), "--out", str(out)]
    assert gates.main(argv) == 0
    sbc = json.loads(out.read_text())["types"]["sbc"]
    assert sbc == {"contact_errors": 0, "false_unique": 0, "matching_errors": 2}
