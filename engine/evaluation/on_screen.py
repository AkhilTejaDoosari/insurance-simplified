"""Keyed values a visitor sees as confirmed and correct (owner 2026-12-20, accuracy page).

    uv run python -m evaluation.on_screen RUN_DIR [RUN_DIR ...] --web-states FILE \\
        --type PREFIX=sbc|student|travel ... [--sbc-keys FILE] [--brochure-keys FILE]

``missing_reasons`` counts what the engine verifies (GREEN). The web can only lower a state
(several amounts in one cell, D-083; the read-back gate, D-104), so this counts the same key
lines with the same frozen matchers, keeping only facts the web still shows as confirmed
(``web/scripts/on-screen/run.ts``). Offline, no model call. A key line met only by a value
that maps to no extraction fact counts as not on screen, never as confirmed.
"""

import argparse
import json
import sys
from collections import defaultdict
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from app.reconcile.layout import norm
from app.schemas.extraction import Extraction
from evaluation import score_keys
from evaluation.score_brochures import KeyLine, load_keys, score_document, shown_facts

CONFIRMED = {"verified", "not_covered"}


def _place(page: int, box: Sequence[float]) -> tuple[int, ...]:
    return (page, *(round(v) for v in box))


def confirmed_on_screen(x: Extraction, states: dict[str, str]) -> Extraction:
    """The extraction with only the facts the web still shows as confirmed."""
    return x.model_copy(update={"facts": [f for f in x.facts if states.get(f.id, "") in CONFIRMED]})


def places(seen: Extraction) -> tuple[set[tuple[int, ...]], set[tuple[int, str]]]:
    """Where the confirmed facts are printed: value boxes, and (page, printed words)."""
    boxes: set[tuple[int, ...]] = set()
    words: set[tuple[int, str]] = set()
    for fact in seen.facts:
        for e in fact.evidence:
            if e.bbox is not None:
                boxes.add(_place(e.page, (e.bbox.x0, e.bbox.y0, e.bbox.x1, e.bbox.y1)))
            if printed := seen.printed.get(fact.id):
                words.add((e.page, norm(printed.text)))
    return boxes, words


def sbc_counts(
    keys: list[score_keys.Key],
    diag: dict[str, Any],
    boxes: set[tuple[int, ...]],
    words: set[tuple[int, str]],
) -> tuple[int, int]:
    """Key lines correct in the engine, and of those the ones confirmed on screen."""
    engine: set[score_keys.Key] = set()
    screen: set[score_keys.Key] = set()
    for f in [*diag["facts"], *diag.get("clauses", [])]:
        if not f.get("presentable"):
            continue
        on_page = [k for k in keys if k.page == f["page"]]
        verdict, key = score_keys.judge(
            on_page, f["label"], tuple(f["groups"]), (f["header"],), f["value"]
        )
        if verdict != "correct" or key is None:
            continue
        engine.add(key)
        box = f.get("value_box")
        if (
            _place(f["page"], box) in boxes
            if box is not None
            else (f["page"], norm(f["value"])) in words
        ):
            screen.add(key)
    return len(engine), len(screen)


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", nargs="+", type=Path)
    ap.add_argument("--web-states", required=True, type=Path)
    ap.add_argument("--type", action="append", default=[])
    ap.add_argument("--sbc-keys", type=Path)
    ap.add_argument("--brochure-keys", type=Path)
    a = ap.parse_args(argv)
    types = dict(t.split("=", 1) for t in a.type)
    web = json.loads(a.web_states.read_text())
    sbc: dict[str, list[score_keys.Key]] = defaultdict(list)
    for k in score_keys.load_keys(a.sbc_keys) if a.sbc_keys else []:
        sbc[k.doc].append(k)
    bro: dict[str, list[KeyLine]] = defaultdict(list)
    for b in load_keys(a.brochure_keys) if a.brochure_keys else []:
        bro[b.doc].append(b)
    report: dict[str, Any] = {}
    for run in a.runs:
        t: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        for path in sorted((run / "extractions").glob("*.json")):
            sha = path.stem
            typ = next((v for p, v in types.items() if sha.startswith(p)), "")
            if not typ:
                continue
            x = Extraction.model_validate_json(path.read_text())
            seen = confirmed_on_screen(x, web[run.name][sha])
            if typ == "sbc":
                keys = next((v for d, v in sbc.items() if sha.startswith(d)), [])
                diag = json.loads((run / "diagnostics" / f"{sha}.json").read_text())
                engine, screen = sbc_counts(keys, diag, *places(seen))
                keyed = len(keys)
            else:
                lines = next((v for d, v in bro.items() if sha.startswith(d)), [])
                full = score_document(sha[:6], typ, lines, shown_facts(x))
                shown = score_document(sha[:6], typ, lines, shown_facts(seen))
                engine, screen, keyed = full.core_hit, shown.core_hit, full.core_total
            t[typ]["keyed"] += keyed
            t[typ]["engine_correct"] += engine
            t[typ]["on_screen_correct"] += screen
        report[run.name] = {k: dict(v) for k, v in t.items()}
    print(json.dumps(report, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
