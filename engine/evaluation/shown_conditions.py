"""M1, hidden conditions (evidence-integrity audit 2026-12-11, boundary B3): verified facts
the web shows with a condition that neither their printed words nor their shown plain line
carries. Reported per type beside coverage; the frozen scorers are untouched.

    uv run python -m evaluation.shown_conditions RUN_DIR [RUN_DIR ...] --type PREFIX=student ...
        [--default-type sbc]

Reads each run's saved extractions only: no model call, no PDF. A fact counts when the web
shows it VERIFIED (``faithful_rewrites.web_keeps_verified``) and one of its
``semantics.conditions`` is not inside its printed words (``Extraction.printed``). Its
shown line is the engine-checked ``Extraction.plain`` line. A condition is carried when its
letters and digits appear, in order, inside the text (spacing and punctuation ignored).

Engine view only: the web's read-back (D-104) and the surfaces that do or don't render
conditions are measured apart (``web`` invariant, by surface).
"""

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

from app.schemas.extraction import Extraction
from app.schemas.facts import FactState
from evaluation.faithful_rewrites import web_keeps_verified


def _letters(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def carried(condition: str, text: str) -> bool:
    c = _letters(condition)
    return not c or c in _letters(text)


def count(x: Extraction) -> Counter[str]:
    """One extraction's counts: verified_shown, with_condition (a condition outside the
    printed words), line_carries / line_omits / no_line, hidden (= line_omits + no_line)."""
    c: Counter[str] = Counter()
    for f in x.facts:
        printed = (x.printed or {}).get(f.id)
        if f.state is not FactState.VERIFIED or printed is None or not f.evidence:
            continue
        if not web_keeps_verified(printed.text, f.value):
            continue
        c["verified_shown"] += 1
        outside = [k for k in f.semantics.conditions if not carried(k, printed.text)]
        if not outside:
            continue
        c["with_condition"] += 1
        line = (x.plain or {}).get(f.id)
        if not line:
            c["no_line"] += 1
        elif all(carried(k, line) for k in outside):
            c["line_carries"] += 1
        else:
            c["line_omits"] += 1
    c["hidden"] = c["no_line"] + c["line_omits"]
    return c


def run_counts(run: Path, types: dict[str, str], default: str = "") -> dict[str, Any]:
    by_type: dict[str, Counter[str]] = {}
    for path in sorted((run / "extractions").glob("*.json")):
        t = next((t for p, t in types.items() if path.stem.startswith(p)), default)
        x = Extraction.model_validate_json(path.read_text())
        by_type.setdefault(t, Counter()).update(count(x))
    return {t: dict(c) for t, c in sorted(by_type.items())}


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", type=Path, nargs="+")
    ap.add_argument("--type", action="append", default=[], help="PREFIX=sbc|student|travel")
    ap.add_argument("--default-type", default="", help="type of a document no prefix names")
    args = ap.parse_args(argv)
    types = dict(t.split("=", 1) for t in args.type)
    for run in args.runs:
        print(run.name, json.dumps(run_counts(run, types, args.default_type)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
