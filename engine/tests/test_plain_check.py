"""D-093 (owner charter 2026-12-09): a shown plain line is the D-062 template, kept only
when a judge confirms it keeps the printed words' meaning; anything else is never shown."""

import json
from pathlib import Path
from typing import Any

import pytest

from app.recovery.plain import (
    PLAIN_CHECK_DIFFERS,
    PLAIN_CHECK_SYSTEM,
    PlainCheckItem,
    explain_line,
    parse_plain_check,
    plain_check_request,
    template_line,
)
from app.schemas.facts import FactValue

CASES = json.loads((Path(__file__).parent / "fixtures" / "plain_lines.json").read_text())["cases"]


@pytest.mark.parametrize("case", CASES, ids=[c["line"] or "covered" for c in CASES])
def test_the_engine_builds_the_web_s_line(case: dict[str, Any]) -> None:
    value = FactValue.model_validate(case["value"])
    assert template_line(case["label"], case["columns"], value, case["quote"]) == case["line"]


def test_no_value_no_line() -> None:
    assert template_line("Deductible", [], None, "$250") == ""


ITEMS = [PlainCheckItem("A", ("", "", ""), "$1", "For A, the document states $1.")] * 2


def _check(i: int, faithful: bool = True, differs: str = "none") -> dict[str, Any]:
    return {"id": i, "faithful": faithful, "differs": differs}


def test_only_a_clear_yes_keeps_a_line() -> None:
    assert parse_plain_check({"checks": [_check(0), _check(1)]}, ITEMS) == [True, True]
    assert parse_plain_check({"checks": [_check(0), _check(1, False, "condition")]}, ITEMS) == [
        True,
        False,
    ]
    # faithful but naming a difference: a doubt, not shown
    assert parse_plain_check({"checks": [_check(0, True, "basis")]}, ITEMS) == [False, False]


@pytest.mark.parametrize(
    "data",
    [
        None,
        {"checks": "x"},
        {"checks": [], "extra": 1},
        {"checks": [_check(0), _check(0)]},  # answered twice
        {"checks": [{"id": 0, "faithful": "yes", "differs": "none"}]},
        {"checks": [{"id": 0, "faithful": True, "differs": "spelling"}]},
        {"checks": [{"id": 0, "faithful": True}]},
    ],
)
def test_any_doubt_fails_the_check(data: Any) -> None:
    assert parse_plain_check(data, ITEMS)[0] is False


def test_the_judge_sees_the_printed_words_columns_and_line_only() -> None:
    item = PlainCheckItem("Ded", ("In-Network", "", "Child"), "$250 per year", "For Ded ...")
    sent = json.loads(plain_check_request([item]))
    assert sent == {
        "items": [
            {
                "id": 0,
                "label": "Ded",
                "columns": ["In-Network", "Child"],
                "printed": "$250 per year",
                "line": "For Ded ...",
            }
        ]
    }
    assert "none" in PLAIN_CHECK_DIFFERS


# ---------------------------------------------------------------- D-095: lines explain


EXPLAIN = json.loads((Path(__file__).parent / "fixtures" / "explain_lines.json").read_text())[
    "cases"
]


@pytest.mark.parametrize("case", EXPLAIN, ids=[c["line"] or c["quote"] for c in EXPLAIN])
def test_the_engine_explains_as_the_web_rebuilds(case: dict[str, Any]) -> None:
    value = FactValue.model_validate(case["value"])
    line = explain_line(case["category"], case["columns"], value, case["quote"], case["conditions"])
    assert line == case["line"]


def test_the_check_names_who_pays_and_allows_general_definitions() -> None:
    assert "payer" in PLAIN_CHECK_DIFFERS
    assert "who pays" in PLAIN_CHECK_SYSTEM and "in general" in PLAIN_CHECK_SYSTEM


# ---------------------------------------------------------------- conditions in the check
#
# alpha.1 (PROGRESS "Milestones to V2.0"; AGENTS "Conditions travel with values"): the check
# item carries the fact's governing conditions (semantics.conditions, D-098), so the same
# judge call judges the line against the value AND its conditions. Material vs not
# material is the owner's rule of 2026-12-11; the fake judge below applies the evaluation's
# classifier (evaluation.shown_conditions) to the request alone, so these tests prove the
# judge is given what it needs and that its verdict decides what is kept.


def test_the_judge_sees_the_value_s_conditions() -> None:
    item = PlainCheckItem(
        "Chiropractic",
        ("In-Network", "", ""),
        "$25 per visit",
        "For Chiropractic (In-Network), the document states $25 per visit.",
        ("Limited to  10 visits per year.", "Limited to 10 visits per year.", " "),
    )
    sent = json.loads(plain_check_request([item]))["items"][0]
    assert sent["conditions"] == ["Limited to 10 visits per year."]  # spaced, once, no blank
    assert "conditions" in PLAIN_CHECK_SYSTEM and "condition" in PLAIN_CHECK_DIFFERS
    # what the judge sees changes with the conditions, so the cached verdict does too
    bare = PlainCheckItem(item.label, item.columns, item.quote, item.line)
    assert plain_check_request([item]) != plain_check_request([bare])


def test_the_check_prompt_changed_version() -> None:
    from app.recovery.plain import PLAIN_CHECK_PROMPT_VERSION  # noqa: PLC0415

    # plain-check-2 verdicts were given without the conditions: never reused; plain-check-3
    # verdicts were given without the owner's stricter rules (D-109): never reused either
    assert PLAIN_CHECK_PROMPT_VERSION == "plain-check-4"
    for words in ("limits or changes", "prior authorization", "waiting period", "only adds"):
        assert words in PLAIN_CHECK_SYSTEM


def _rule_judge(request: dict[str, Any]) -> dict[str, Any]:
    """A judge that applies the owner's materiality rule to what the request carries."""
    from evaluation.shown_conditions import carried, materiality  # noqa: PLC0415

    checks = []
    for it in request["items"]:
        missing = [
            k
            for k in it.get("conditions", [])
            if materiality(
                k, column=" ".join(it["columns"]), label=it["label"], value=it["printed"]
            )[0]
            and not carried(k, it["printed"])
            and not carried(k, it["line"])
        ]
        checks.append(
            {"id": it["id"], "faithful": not missing, "differs": "condition" if missing else "none"}
        )
    return {"checks": checks}


class _Pipeline:
    """The two plain-line calls of RecoveryPipeline, with the real request and parse."""

    def __init__(self) -> None:
        from types import SimpleNamespace  # noqa: PLC0415

        self.engines = SimpleNamespace(judge=object(), judge_provider="anthropic")
        self.sent: list[dict[str, Any]] = []

    def plain_words(self, *args: Any) -> list[str]:
        return [""] * len(args[3])  # the writer wrote nothing: the template is used

    def plain_check(self, *args: Any) -> list[bool]:
        items = args[3]
        request = json.loads(plain_check_request(items))
        self.sent.append(request)
        return parse_plain_check(_rule_judge(request), items)


def _lines(fact: Any, quote: str = "$25 per visit") -> tuple[dict[str, str], _Pipeline]:
    from app.api.extract import _plain_lines  # noqa: PLC0415
    from app.recovery.budget import Ledger  # noqa: PLC0415
    from app.schemas.extraction import Printed  # noqa: PLC0415

    pipeline = _Pipeline()
    shown = _plain_lines(
        pipeline,  # type: ignore[arg-type]
        "a" * 64,
        [fact],
        {fact.id: Printed(text=quote)},
        [],
        None,  # type: ignore[arg-type]
        Ledger(),
    )
    return shown, pipeline


def _visit(category: str | None, label: str, conditions: list[str]) -> Any:
    from app.schemas.facts import Basis, Semantics  # noqa: PLC0415
    from tests.factories import amount, fact  # noqa: PLC0415

    return fact(
        benefit_label=label,
        category_key=category,
        value=amount("25", Basis.PER_VISIT),
        semantics=Semantics(conditions=conditions),
    )


LIMIT = "Limited to 10 visits per year"


def test_a_line_missing_a_material_condition_is_not_shown() -> None:
    # the judge still fails a line that leaves out a material condition ...
    # D-113 (owner 2026-12-12): the template quotes the printed value words
    bare = 'For Chiropractic, the document states "$25 per visit".'
    item = PlainCheckItem("Chiropractic", ("", "", ""), "$25 per visit", bare, (LIMIT,))
    assert parse_plain_check(_rule_judge(json.loads(plain_check_request([item]))), [item]) == [
        False
    ]
    # ... and since D-110 (owner 2026-12-12) code never sends one: the left-out condition is
    # appended in its printed words, so the completed line carries it and is shown
    shown, pipeline = _lines(_visit("chiro", "Chiropractic", [LIMIT]))
    sent = pipeline.sent[0]["items"][0]
    assert sent["conditions"] == [LIMIT]
    assert sent["line"] == f'{bare} Also printed: "{LIMIT}".'
    assert shown == {"f1": sent["line"]}


def test_a_line_carrying_its_material_condition_is_shown() -> None:
    # D-112 (owner 2026-12-12): conditions are never folded into the sentence; the code
    # sentence (D-095) carries them only in "Also printed", in the printed words
    shown, pipeline = _lines(_visit("spec", "Specialist visit", [LIMIT]), "$25 copay")
    assert pipeline.sent[0]["items"][0]["conditions"] == [LIMIT]
    assert shown == {
        # D-113: "$25 copay" prints no "per visit", so the sentence does not say it
        "f1": f'You pay $25 for a specialist visit. Also printed: "{LIMIT}".'
    }


def test_a_missing_note_that_only_explains_does_not_fail_the_line() -> None:
    shown, pipeline = _lines(_visit("chiro", "Chiropractic", ["Includes retail clinics."]))
    assert pipeline.sent[0]["items"][0]["conditions"] == ["Includes retail clinics."]
    # D-110: every stored condition the line leaves out is appended (the web's shown-claim
    # rule, a superset of the material ones); the judge keeps the line
    assert shown == {
        "f1": 'For Chiropractic, the document states "$25 per visit". Also printed: "Includes '
        'retail clinics.".'
    }


# ---------------------------------------------------------------- D-112: no model-written line


class _WritingPipeline(_Pipeline):
    """A writer that would answer: the engine must not ask it."""

    def __init__(self) -> None:
        super().__init__()
        self.written = 0

    def plain_words(self, *args: Any) -> list[str]:
        self.written += 1
        return ["Your chiropractic visits cost $25 each."] * len(args[3])


def test_the_engine_stores_only_a_line_the_web_rebuilds() -> None:
    # owner 2026-12-12 (D-112): the web shows a line only when it rebuilds the very same
    # line (explaining sentence or template, completed); a model-written line was stored in
    # its place and hid a template line the web would have shown. The writer is not asked.
    from app.api.extract import _plain_lines  # noqa: PLC0415
    from app.recovery.budget import Ledger  # noqa: PLC0415
    from app.schemas.extraction import Printed  # noqa: PLC0415

    pipeline = _WritingPipeline()
    fact = _visit("chiro", "Chiropractic", [])
    shown = _plain_lines(
        pipeline,  # type: ignore[arg-type]
        "a" * 64,
        [fact],
        {fact.id: Printed(text="$25 per visit")},
        [],
        None,  # type: ignore[arg-type]
        Ledger(),
    )
    assert pipeline.written == 0
    assert shown == {"f1": 'For Chiropractic, the document states "$25 per visit".'}  # D-113
