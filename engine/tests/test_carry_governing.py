"""Procedure 3.2: a reading carries the governing lines printed for its row, word for word."""

from app.recovery.semantic import CodeCheck, carry_governing, interpret

ROW = ["Precertification required;  if you do not call, benefits are reduced by 50%."]


def test_the_rows_limitation_travels_with_every_reading_verbatim() -> None:
    code = interpret("$200 copayment plus 20% coinsurance", label="Facility fee",
                     header="In-Network", governing=ROW)  # fmt: skip
    carried = carry_governing(code, ROW)
    line = "Precertification required; if you do not call, benefits are reduced by 50%."
    assert carried.passed and len(carried.interpretations) == len(code.interpretations)
    assert all(line in r.conditions for r in carried.interpretations)
    # number, basis and network are the code's own: only the conditions grow
    for a, b in zip(code.interpretations, carried.interpretations, strict=True):
        assert (a.number, a.basis, a.network_tier) == (b.number, b.basis, b.network_tier)


def test_a_phrase_taken_from_the_line_is_kept_once_inside_it() -> None:
    row = ["Prior authorization required for out-of-network care."]
    code = interpret("$25 copay/visit", label="Specialist visit", header="In-Network",
                     governing=row)  # fmt: skip
    assert any(c.lower() == "prior authorization" for c in code.interpretations[0].conditions)
    conds = carry_governing(code, row).interpretations[0].conditions
    assert conds == ("Prior authorization required for out-of-network care.",)


def test_nothing_is_added_to_a_failed_reading_or_without_lines() -> None:
    failed = CodeCheck([], ["value_is_column_header"])
    assert carry_governing(failed, ROW) is failed
    code = interpret("$10 copay/visit", label="Primary care", header="In-Network")
    assert carry_governing(code, ["  "]) is code
