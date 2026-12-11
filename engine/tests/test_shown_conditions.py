"""M1 hidden conditions: a verified fact shown without a condition its printed words lack."""

from typing import Any

from evaluation.shown_conditions import SURFACES, carried, materiality, web_counts


def test_carried_ignores_spacing_and_punctuation() -> None:
    assert carried("60 days/benefit period", "Covers 60 days / benefit period.")
    assert not carried("60 days/benefit period", "0% coinsurance")
    assert carried("", "anything")


# Material vs not material (owner 2026-12-11). Made-up wording and providers.
_SHOWN = {
    "column": "In-Network Provider (You will pay the least)",
    "label": "Specialist visit",
    "value": "$40 per visit",
}


def test_limits_and_changes_are_material() -> None:
    for condition, rule in [
        ("limited to 20 visits per Policy Year", "number"),
        ("Calendar Year Maximum per therapy type", "limit"),
        ("Prior authorization required", "authorization"),
        ("Services must be preauthorized by MadeUpCall.", "authorization"),
        ("Cost sharing waived at a non-MadeUp provider with a MadeUp referral.", "authorization"),
        ("after a waiting period", "waiting"),
        ("for dependent children", "person"),
        ("Cosmetic surgery is not covered", "exclusion"),
        ("Copay waived if admitted as an inpatient.", "exclusion"),
        (
            "Even though you pay these, they don't count toward the out-of-pocket limit.",
            "exclusion",
        ),
        ("Subject to deductible and coinsurance", "deductible"),
        ("Additional copayments or coinsurance may apply.", "deductible"),
        ("Out-of-network care not covered", "exclusion"),
        ("Out-of-network coverage applies in emergencies", "network"),
    ]:
        assert materiality(condition, **_SHOWN) == (True, rule), condition


def test_notes_that_only_add_or_explain_are_not_material() -> None:
    for condition in [
        "Includes retail clinics.",
        "Includes medical services for MH/SA diagnoses.",
        "Virtual visits (Telehealth) benefits available.",
        "Maternity care may include tests and services described elsewhere in the SBC (i.e., x).",
        "You can see the specialist you choose without a referral.",
        "You can see the specialist you choose without permission from this plan.",
        "You don't have to meet deductibles for specific services.",
    ]:
        assert materiality(condition, **_SHOWN) == (False, "informational"), condition


def test_one_material_sentence_makes_the_condition_material() -> None:
    assert materiality("Includes residential treatment. Pre-certification is required.") == (
        True,
        "authorization",
    )
    assert materiality("Includes retail clinics. Other Outpatient ----none----") == (
        True,
        "default",
    )


def test_repeats_and_formatting_are_not_material() -> None:
    assert materiality("In-Network Provider", **_SHOWN) == (False, "repeats_shown")
    assert materiality("Specialist visit", **_SHOWN) == (False, "repeats_shown")
    assert materiality("network provider", **{**_SHOWN, "column": "Preferred Network"}) == (
        False,
        "network_repeat",
    )
    assert materiality(" - ", **_SHOWN) == (False, "formatting")
    assert materiality("copay", **_SHOWN) == (False, "formatting")


def test_unknown_wording_is_material_by_default() -> None:
    assert materiality("Emergency transport by ground ambulance", **_SHOWN) == (True, "default")
    assert materiality("network provider", **{**_SHOWN, "column": "Standard"}) == (
        True,
        "default",
    )


def test_web_rows_count_material_only_per_surface() -> None:
    shown_nowhere = dict.fromkeys(SURFACES, False)
    rows: list[dict[str, Any]] = [
        {"run": "r", "type": "sbc", "label": "Specialist visit", "column": "", "value": "$40",
         "conditions": [{"text": "Prior authorization required", "shown": shown_nowhere}]},
        {"run": "r", "type": "sbc", "label": "Urgent care", "column": "", "value": "$50",
         "conditions": [{"text": "Includes retail clinics.", "shown": shown_nowhere}]},
        {"run": "r", "type": "sbc", "label": "Imaging", "column": "", "value": "$0",
         "conditions": [{"text": "Prior authorization required",
                         "shown": {**shown_nowhere, "card": True, "compare": True}}]},
        {"run": "r", "type": "sbc", "label": "Labs", "column": "", "value": "$0",
         "conditions": []},
    ]  # fmt: skip
    c = web_counts(rows)["r"]["sbc"]
    assert c["verified_after_read_back"] == 4
    assert c["facts_with_material"] == 2
    assert c["facts_with_only_not_material"] == 1
    assert (c["hidden_material_card"], c["hidden_material_chat"]) == (1, 2)
