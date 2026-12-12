"""D-110 (owner 2026-12-12): every plain line is complete by construction - its network /
tier / pharmacy / plan column in front, and any printed price or condition it left out
appended in the printed words ("Also printed: ..."). Code adds printed words only. The web
rebuilds the same line (web plain-line.ts ``completeLine``, same cases)."""

import json
from pathlib import Path
from typing import Any

import pytest

from app.recovery.plain import PlainCheckItem, check_shown, complete_line

CASES = json.loads((Path(__file__).parent / "fixtures" / "complete_lines.json").read_text())[
    "cases"
]


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_the_engine_completes_the_line_as_the_web_rebuilds(case: dict[str, Any]) -> None:
    column, level, person = case["columns"]
    got = complete_line(case["line"], (column, level, person), case["quote"], case["conditions"])
    assert got == case["complete"]


@pytest.mark.parametrize("case", [c for c in CASES if c["complete"]], ids=lambda c: c["name"])
def test_a_completed_line_passes_the_code_gate(case: dict[str, Any]) -> None:
    columns = tuple(case["columns"])
    item = PlainCheckItem("Label", columns, case["quote"], case["complete"])
    assert check_shown(item) == ()


def test_code_adds_printed_words_only() -> None:
    for c in CASES:
        got = complete_line(c["line"], tuple(c["columns"]), c["quote"], c["conditions"])
        added = got.replace(c["line"], "", 1)
        for piece in ("Also printed: ", ": ", " · ", '"', "; ", "."):
            added = added.replace(piece, " ")
        printed = " ".join([*c["columns"], c["quote"], *c["conditions"]])
        for word in added.split():
            assert word in printed, (c["name"], word)
