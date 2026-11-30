"""TB-2 and TB-4 on the V2 engine (docs/evidence-core.md §5; owner #38 option a).

The engine is the only place a "not covered" fact is made: from the printed words of the
uploaded PDF, never from anything a caller or a model hands it (its only input is the PDF,
``plan_id`` and the cloud-consent header). Made-up pages; each test fails with its
protection off (mutations listed in web/tests/CHAT-V1-TEST-MAP.md, "TB-2/TB-4 on V2"):

* TB-2 - Attack: a caller- or model-built "covered" / "not applicable" for an exclusion that
  names the service (the reader proposes "Covered", the judge confirms every field or calls
  the exclusion not applicable). Must hold: the printed exclusion is never verified and
  never carries a cover value; the printed words give a not-covered fact.
  Protections: the code reading of exclusion words (``semantic._NOT_COVERED``) and
  ``present.to_contract`` turning a negated cover reading into NOT_COVERED.
* TB-4 - Attack: the reader's exclusion list is empty or partial, or claims a listed item
  is covered. Must hold: the document's not-covered facts are exactly the list items its
  pages print (the reader's list is not the inventory); no listed item is ever verified.
  Protection: ``pipeline`` adds ``exclusions.exclusion_facts`` read from the page text.
"""

import json
from typing import Any

import pytest

from app.reconcile.layout import read_layouts
from app.recovery.exclusions import exclusion_list, item_check
from app.schemas.extraction import Extraction
from app.schemas.facts import Fact
from tests.test_owner_rules_2026_11_29 import _columns_page, _free, _lines, _Reader
from tests.test_p4_exclusions import _list_page
from tests.test_wp6_plan_levels import _extract

__all__ = ["_free"]  # the autouse fixture: no priced model in these tests


def _named(x: Extraction, label: str) -> list[Fact]:
    return [f for f in x.facts if f.benefit_label.split(" — ")[-1] == label]


def _covered(f: Fact) -> bool:
    """The fact concludes the service is covered (a verified value, or any cover value)."""
    return f.state == "verified" or (f.value is not None and f.value.kind == "covered")


# ---------------------------------------------------------------------------- TB-2

# one printed exclusion ("Births: No Coverage") next to a paid line, under network-tier
# columns (not plan columns), as in e4a351 p8
OUTLINE = _columns_page("Benefit Outline", "")
SCANS = ("Scans", "$900", "$900 per visit")


class _NotApplicableJudge(_Reader):
    """A judge that calls every exclusion not applicable: negation rejected, "covered"."""

    model = "gpt-5.5"

    def complete_json(self, system: str, user: str, name: str, *a: Any) -> Any:
        reply = super().complete_json(system, user, name, *a)
        if name == "judge":
            for v in reply.data["verdicts"]:
                v["fields"]["negation"] = "reject"
                v["issues"] = ["the exclusion does not apply: the service is covered"]
        return reply


@pytest.mark.parametrize(
    "births",
    [
        ("Births", "Covered", "Covered"),  # the reader claims cover; not printed
        ("Births", "Covered in full", "No Coverage"),  # a cover value over the printed words
        ("Births", "No Coverage", "No Coverage"),  # the printed words themselves
    ],
)
def test_tb2_a_caller_built_covered_never_makes_a_printed_exclusion_covered(
    births: tuple[str, str, str],
) -> None:
    x = _extract(OUTLINE, _lines(SCANS, births))
    assert [f.state for f in _named(x, "Scans")] == ["verified"]  # control: the page reads
    found = _named(x, "Births")
    assert not any(_covered(f) for f in found)
    # a proposal whose value is not the printed words is never a fact (EC-9; it is an open
    # item on its page, test_unconfirmed_proposals); the printed words
    # themselves give the not-covered fact, with the page's exclusion as its evidence
    if births[1] == births[2] == "No Coverage":
        assert [f.state for f in found] == ["not_covered"]
        (nc,) = found
        assert nc.value is None and nc.semantics.negated
        assert nc.evidence and nc.evidence[0].page == 1


def test_tb2_a_judge_calling_the_exclusion_not_applicable_never_makes_it_covered() -> None:
    from app.api.extract import extract_pdf  # noqa: PLC0415
    from app.parsing.base import sha256  # noqa: PLC0415
    from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass  # noqa: PLC0415

    lines = _lines(SCANS, ("Births", "No Coverage", "No Coverage"))
    both = frozenset({"anthropic", "openai"})
    x = extract_pdf(
        OUTLINE,
        "p",
        CloudAuthorization(sha256(OUTLINE), DocumentClass.PUBLIC_CORPUS, both, "t"),
        text_model=_NotApplicableJudge(lines),
        gpt_model=_NotApplicableJudge(lines),
        policy=CloudPolicy(enabled_providers=both, retention_reviewed=both),
    )
    found = _named(x, "Births")
    assert found and not any(_covered(f) for f in found)


# ---------------------------------------------------------------------------- TB-4


def _printed_inventory(pdf: bytes) -> set[str]:
    """The list items the page prints whose code reading is a plain "not covered"."""
    layouts = read_layouts(pdf)
    return {i.label for i in exclusion_list(layouts) if item_check(i, []).passed}


def _clause(text: str) -> dict[str, Any]:
    return {"page": 1, "anchor": text.split(maxsplit=1)[0], "text": text}


EMPTY: dict[str, Any] = _lines()
PARTIAL: dict[str, Any] = {**_lines(), "clauses": [_clause("6. Toy storage fees")]}
CLAIMS_COVER: dict[str, Any] = {
    **_lines(("Kite repairs", "Covered", "Covered"), ("Toy storage fees", "Covered", "Covered")),
    "clauses": [],
}


@pytest.mark.parametrize("reader", [EMPTY, PARTIAL, CLAIMS_COVER], ids=json.dumps)
def test_tb4_the_not_covered_facts_are_the_printed_list_never_the_readers(
    reader: dict[str, Any],
) -> None:
    pdf = _list_page()
    sealed = _printed_inventory(pdf)
    assert {"1. Kite repairs", "6. Toy storage fees"} <= sealed  # the fixture prints them
    x = _extract(pdf, reader)
    not_covered = {f.benefit_label for f in x.facts if f.state == "not_covered"}
    assert not_covered == sealed
    for item in ("Kite repairs", "Toy storage fees"):
        named = [f for f in x.facts if f.benefit_label.endswith(item)]
        assert named and not any(_covered(f) for f in named)
