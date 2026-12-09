"""SBC step 2: a held value's cause, read against its answer key."""

from typing import Any

from evaluation.sbc_holds import cause, compare

KEY = {"row_label": "Specialist visit", "column": "In-Network", "value": "$10 copay/visit",
       "restrictions": "", "basis": "per_visit"}  # fmt: skip


def fact(reasons: list[str], conditions: list[str] = (), **reading: Any) -> dict[str, Any]:  # type: ignore[assignment]
    r = {"number": "10", "basis": "per_visit", "conditions": list(conditions), **reading}
    return {"judge": {"reasons": reasons}, "asked": {"readings": [r]}, "open_conditions": []}


def test_meaning_incomplete_is_read_against_the_key_restrictions() -> None:
    f = fact(["judge_meaning_incomplete"])
    assert compare(KEY, f).endswith("key has no restriction the reading lacks")
    keyed = {**KEY, "restrictions": "Precertification required"}
    assert compare(keyed, f).endswith("key has restrictions the reading lacks")
    carried = fact(["judge_meaning_incomplete"], ["Precertification required"])
    assert compare(keyed, carried).endswith("key has no restriction the reading lacks")


def test_a_rejected_basis_or_value_says_whether_the_key_agrees() -> None:
    assert compare(KEY, fact(["judge_rejected:basis"])).endswith("agree")
    assert compare(KEY, fact(["judge_rejected:basis"], basis="per_day")).endswith("differ")
    assert "agrees with" in compare(KEY, fact(["judge_rejected:value"]))
    assert "differs from" in compare(KEY, fact(["judge_rejected:value"], number="20"))


def test_a_code_hold_names_its_open_condition_first() -> None:
    held = {**fact([]), "open_conditions": ["governing_text_unverified"]}
    assert cause(KEY, held, "verification hold", "judge_not_run") == (
        "open:governing_text_unverified")  # fmt: skip
    assert cause(KEY, fact([]), "verification hold", "basis_unclear") == "code:basis_unclear"
