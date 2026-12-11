"""Procedure 0.4: every missed keyed value gets one reason, the earliest stage first."""

from typing import Any

from evaluation.missing_reasons import missed_reason, read_pages
from evaluation.score_brochures import KeyLine

KEY = KeyLine("aaaaaaaa", 2, "", "Deductible", "", "", "In-Network", "$250", "per_year",
              "benefit", "printed_value", 2)  # fmt: skip
PAGE = "Deductible In-Network $250 per year"


def diag(**kw: Any) -> dict[str, Any]:
    return {"facts": [], "clauses": [], "candidates": [], "superseded": [], **kw}


def fact(label: str = "Deductible", value: str = "$250", **kw: Any) -> dict[str, Any]:
    return {"page": 2, "label": label, "value": value, "semantic_reasons": [],
            "presentable": False, "open_conditions": [], "binding_reason": "", **kw}  # fmt: skip


def cand(status: str, reasons: list[str], reader: str = "text:claude") -> dict[str, Any]:
    return {"page": 2, "label": "Deductible", "value": "$250", "status": status,
            "reasons": reasons, "reader": reader}  # fmt: skip


def test_reading_reasons() -> None:
    assert missed_reason(KEY, diag(), "Deductible In-Network") == (
        "not read", "value_not_in_text_layer")  # fmt: skip
    assert missed_reason(KEY, diag(), PAGE, read={1}) == ("not read", "page_not_read")
    assert missed_reason(KEY, diag(), PAGE, read={2}) == ("not proposed", "printed_not_proposed")


def test_binding_reasons() -> None:
    d = diag(candidates=[cand("rejected", ["header_not_above_value_column"])])
    assert missed_reason(KEY, d, PAGE) == ("column unproven", "header_not_above_value_column")
    d = diag(facts=[fact(label="Out-of-pocket maximum")])
    assert missed_reason(KEY, d, PAGE) == ("wrong match", "value_under_another_label")
    d = diag(candidates=[cand("rejected", ["value_not_in_the_labelled_row"])])
    assert missed_reason(KEY, d, PAGE)[0] == "wrong match"


def test_verification_reasons_earliest_stage_wins() -> None:
    both = fact(semantic_reasons=["judge_rejected", "several_amounts_unassigned"])
    assert missed_reason(KEY, diag(facts=[both]), PAGE)[0] == "several amounts"
    code = fact(semantic_reasons=["judge_meaning_incomplete", "basis_unclear"])
    assert missed_reason(KEY, diag(facts=[code]), PAGE) == ("verification hold", "basis_unclear")
    judge = fact(semantic_reasons=["judge_rejected:basis"])
    assert missed_reason(KEY, diag(facts=[judge]), PAGE) == ("judge rejected", "judge_rejected")
    level = fact(binding_reason="level_heading_not_carried")
    assert missed_reason(KEY, diag(facts=[level]), PAGE)[0] == "column unproven"


def test_grouping() -> None:
    assert missed_reason(KEY, diag(candidates=[cand("verified", [])]), PAGE) == (
        "grouping", "proven_proposal_not_kept")  # fmt: skip
    assert missed_reason(KEY, diag(facts=[fact(presentable=True)]), PAGE)[0] == "grouping"


def test_read_pages() -> None:
    calls = [{"stage": "text", "status": "ok", "pages": [3]},
             {"stage": "text", "status": "invalid_output", "pages": [4]}]  # fmt: skip
    d = diag(candidates=[cand("verified", [], reader="pdfplumber")])
    assert read_pages(d, calls) == {2, 3}


def test_a_replay_uses_the_saved_replies_of_the_judge_the_run_names() -> None:
    from evaluation.image_arms import _setup  # noqa: PLC0415

    _, (judge, name), missing = _setup(True, "gemini_paid")
    assert (name, getattr(judge, "provider", ""), missing) == ("gemini_paid", "gemini_paid", "")


def test_an_open_condition_is_the_reason_never_judge_not_run() -> None:
    # F6 (audit 2026-12-11): a fact with an open condition is never judged on purpose
    xref = fact(semantic_reasons=["judge_not_run"], open_conditions=["cross_reference_unresolved"])
    assert missed_reason(KEY, diag(facts=[xref]), PAGE) == (
        "verification hold", "cross_reference_unresolved")  # fmt: skip
    col = fact(semantic_reasons=["judge_not_run"], open_conditions=["column_unproven"])
    assert missed_reason(KEY, diag(facts=[col]), PAGE) == ("column unproven", "column_unproven")
    # a real code hold still comes first; judge_not_run with no open condition stays
    both = fact(semantic_reasons=["basis_unclear", "judge_not_run"],
                open_conditions=["external_reference"])  # fmt: skip
    assert missed_reason(KEY, diag(facts=[both]), PAGE) == ("verification hold", "basis_unclear")
    alone = fact(semantic_reasons=["judge_not_run"])
    assert missed_reason(KEY, diag(facts=[alone]), PAGE) == ("verification hold", "judge_not_run")


LEAD = "are expressly excluded from coverage under this insurance"
EXCL = KeyLine("aaaaaaaa", 14, "", "Made-up activities", "", "", "", LEAD, "", "benefit",
               "printed_value", 3)  # fmt: skip


def test_an_exclusion_key_matches_its_list_item_through_the_lead_in() -> None:
    # F10 (audit 2026-12-11): the key's value is the list's lead-in, which the item never
    # prints; the item is proven and held by a code rule, so the line is held, not "not read"
    item = {**fact(label="Made-up activities", value="Made-up activities of any kind",
                   semantic_reasons=["benefit_summary_may_cover"]),
            "page": 14, "asked": {"printed": {"governing_text_same_row_or_footnote": [
                f"All charges for the following {LEAD}:"]}}}  # fmt: skip
    page = f"All charges for the following {LEAD}: Made-up activities of any kind"
    assert missed_reason(EXCL, diag(clauses=[item]), page, read=set()) == (
        "verification hold", "benefit_summary_may_cover")  # fmt: skip
    assert read_pages(diag(clauses=[item]), []) == {14}
    # a table fact is never matched through governing lines
    table = {**item, "semantic_reasons": []}
    assert missed_reason(EXCL, diag(facts=[table]), page, read={14})[0] != "verification hold"


def test_a_list_item_is_matched_by_its_printed_number_and_whole_words() -> None:
    key = KeyLine("aaaaaaaa", 15, "Exclusions", "7.b. not presented for payment", "", "", "",
                  LEAD, "", "benefit", "printed_value", 4)  # fmt: skip
    printed = {"value": "Charges for any made-up supply",
               "governing_text_same_row_or_footnote": [LEAD]}  # fmt: skip
    item = {**fact(label="7.b. Charges for any made-up supply", value="Charges for any made-up",
                   semantic_reasons=["benefit_summary_may_cover"]),
            "page": 15, "asked": {"printed": printed}}  # fmt: skip
    assert missed_reason(key, diag(clauses=[item]), LEAD, read={15}) == (
        "verification hold", "benefit_summary_may_cover")  # fmt: skip
    other = {**item, "label": "7.c. Charges for another made-up supply"}
    assert missed_reason(key, diag(clauses=[other]), LEAD, read={15})[0] == "not proposed"
