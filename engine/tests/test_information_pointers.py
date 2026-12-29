"""A sentence that only says where to read more states no condition, so on an SBC it does
not hold the value. Anything that names a condition, points into this document, or leaves
a condition unsaid still does."""

import pytest

from app.recovery.governing import resolve

RELEASED = [
    "Refer to the policy for more information about Virtual Care Services.",
    "Please refer to your preventive schedule for additional information.",
    "See a list of covered preventive services at https://www.healthcare.gov/coverage/x/.",
    "For more details, see www.example.org.",
    "†Prior authorization may be required, for more details see www.example.com/list.",
    "You may have to pay for services that aren't preventive. "
    "Refer to the policy for more information about Virtual Care Services.",
]
HELD = [
    "See your plan document for more information on limitations and excluded services.",
    "See your plan document for more information on pre-certification limitations.",
    "Refer to your Evidence of Coverage for additional options that may have a charge.",
    "Refer to your Evidence of Coverage",
    "Please refer to your preventive schedule for more.",
    "Refer to the policy section for more information.",
    "See the chart on page 4 for more information.",
    "Coverage is limited, see your policy for more information.",
    "Limits apply. Refer to the policy for more information.",
    "For more information, see www.example.com for limits that apply.",
    "To determine if a drug is covered, log into your account at https://www.example.com/.",
    "Refer to the policy for more information. *See Therapy Services section.",
    "Refer to the policy for more information. Call 1-800-555-0100.",
]


def _conditions(text: str, *, pointers: bool) -> tuple[list[str], list[str]]:
    g = resolve(
        texts=["$5 copay/visit", text],
        label="Primary care visit",
        all_units=[],
        n_pages=6,
        page=2,
        pointers=pointers,
    )
    return g.conditions_add, g.conditions_remove


@pytest.mark.parametrize("text", RELEASED)
def test_a_pointer_to_more_information_holds_nothing(text: str) -> None:
    assert _conditions(text, pointers=True) == ([], ["cross_reference_unresolved"])


@pytest.mark.parametrize("text", RELEASED)
def test_outside_an_sbc_the_same_sentence_still_holds(text: str) -> None:
    add, remove = _conditions(text, pointers=False)
    assert add == ["external_reference"] or (add == [] and remove == [])


@pytest.mark.parametrize("text", HELD)
def test_a_reference_that_carries_a_condition_still_holds(text: str) -> None:
    add, remove = _conditions(text, pointers=True)
    assert add == ["external_reference"] or (add == [] and remove == [])
