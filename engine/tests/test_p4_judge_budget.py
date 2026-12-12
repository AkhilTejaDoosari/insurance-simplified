"""P4 (#42): the judge is asked only about facts whose outcome it can change.

A fact is shown verified or not covered only with both keys and **no open condition**
(``presentable_as_verified``). A fact the code reading fails (D-046 conditional negation,
an item stating its own rule ...) or a fact that keeps an open condition (an unresolved
cross-reference, an unproven column ...) is couldn't confirm whatever a judge says, so it
is never sent: a free judge's daily cap is spent only on facts it can decide. Skipping
never makes a fact shown - the skipped facts stay couldn't confirm, as before.
One exception (beta.1 L1, D-116): a table fact whose only open condition is
governing_text_unverified is still judged, because the judge's yes can make it the yellow
"found, not fully confirmed" - never verified (test_found_not_confirmed.py).

Made-up words in the geometry of a two-column numbered exclusion list.
"""

import json
from typing import Any

from app.api.extract import extract_pdf
from app.parsing.base import sha256
from app.providers.base import ModelReply, Usage
from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass
from app.schemas.extraction import Extraction
from tests.test_key2_extract import _confirm_all
from tests.test_owner_rules_2026_11_29 import _free, _page

__all__ = ["_free"]  # the autouse fixture: no priced model in these tests

LEAD = "All charges for any of the following are excluded from coverage under this plan:"


class _Judge:
    """Proposes nothing, confirms everything it is asked to judge, and records it."""

    model = "claude-opus-5-5"

    def __init__(self, seen: list[str]) -> None:
        self.seen = seen

    def complete_json(self, system: str, user: str, name: str, *_: Any) -> ModelReply:
        if name == "judge":
            self.seen.append(user)
            data: Any = _confirm_all(user)
        elif name == "plain_words":
            data = {"lines": [{"id": i["id"], "text": "x"} for i in json.loads(user)["items"]]}
        else:
            data = {"facts": [], "clauses": [], "values": []}
        return ModelReply("anthropic", self.model, data, Usage(10, 10), 0.0)


class _Gpt(_Judge):
    model = "gpt-5.5"


def _list_page() -> bytes:
    words = LEAD.split()
    cut = len(words) // 2
    return _page(
        [
            (50, 80, "Widget Plan Exclusions"),
            (50, 110, " ".join(words[:cut])),
            (50, 121, " ".join(words[cut:])),
            (50, 140, "1. Kite repairs"),
            (50, 160, "2. Gizmo polish, except when ordered by a Fixer"),
            (50, 180, "3. Toy storage fees as listed in Section 9"),
            (50, 200, "4. Snacks are covered only when ordered by a Fixer"),
            (50, 220, "5. Bubble wrap"),
            (301, 740, "14"),
        ]
    )


def _run(pdf: bytes) -> tuple[Extraction, list[str]]:
    """The extraction, and the row label of every fact the judges were asked about."""
    seen: list[str] = []
    both = frozenset({"anthropic", "openai"})
    auth = CloudAuthorization(sha256(pdf), DocumentClass.PUBLIC_CORPUS, both, "t")
    x = extract_pdf(
        pdf,
        "p",
        auth,
        text_model=_Judge(seen),
        gpt_model=_Gpt(seen),
        policy=CloudPolicy(enabled_providers=both, retention_reviewed=both),
    )
    asked = [f["printed"]["row_or_question"] for r in seen for f in json.loads(r)["facts"]]
    return x, asked


def _by_label(x: Extraction) -> dict[str, Any]:
    return {f.benefit_label: f for f in x.facts}


def test_items_the_judge_can_decide_are_judged() -> None:
    x, sent = _run(_list_page())
    facts = _by_label(x)
    assert "1. Kite repairs" in sent and "5. Bubble wrap" in sent
    assert facts["1. Kite repairs"].state == "not_covered"
    assert facts["5. Bubble wrap"].state == "not_covered"


def test_items_the_code_reading_holds_are_never_sent_and_stay_unconfirmed() -> None:
    x, sent = _run(_list_page())
    facts = _by_label(x)
    assert not [s for s in sent if "Gizmo polish" in s]  # D-046: a condition in the item
    assert not [s for s in sent if "Snacks are covered" in s]  # the item states its own rule
    assert facts["2. Gizmo polish, except when ordered by a Fixer"].state == "couldnt_confirm"
    assert facts["4. Snacks are covered only when ordered by a Fixer"].state == "couldnt_confirm"


def test_an_item_with_an_open_condition_is_never_sent_and_stays_unconfirmed() -> None:
    x, sent = _run(_list_page())
    item = _by_label(x)["3. Toy storage fees as listed in Section 9"]
    assert not [s for s in sent if "Toy storage" in s]  # its cross-reference stays open
    assert item.state == "couldnt_confirm"
    assert item.provenance.judge_check is None
