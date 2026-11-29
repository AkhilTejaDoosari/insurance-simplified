"""Basis check against the SBC answer keys (owner, 2026-11-28): a value whose basis is
wrong counts as false verified.

    uv run python -m evaluation.score_basis --keys K --pdfs P --readers R [--out FILE]

The frozen matcher (``evaluation.score_keys.judge``) pairs each verified fact with its key,
unchanged. This module then reads the key's ``basis`` column - one basis per printed
amount, in printed order, "|"-separated (``?`` = not scored, flagged for review) - maps
it through the keys README table (``evaluation.score_brochures.TO_CONTRACT``) and
compares every amount the fact's code reading gives:

* ``correct``: the same basis;
* ``not_stated``: the engine says the basis is not printed - never a wrong claim;
* ``wrong_basis``: any other basis - **false verified**;
* ``unscored`` (key ``?``) and ``unmatched`` (no key amount with that number).

Key bases the contract cannot hold (``per_service`` = per prescription / test / service,
``per_occurrence``, ``per_night``, ``per_month``, ``per_condition``, ``per_item``): the
engine is right only when it shows couldn't confirm (such a fact never reaches this
check) or ``not_stated``; any other basis is wrong (owner rule, 2026-11-29). A key
``unclear`` (or ``conflicting``) is right only as couldn't confirm: any basis on a fact
whose code reading passed is wrong.

Only facts whose code reading passed are scored: the others are never shown as verified.
Replayed readers, no model. Prints aggregates; ``--out`` adds the wrong-basis list (doc
prefix, page, label, printed amount, both bases) - derived document data, keep it
outside git.
"""

import argparse
import csv
import json
import re
import sys
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path
from typing import Any

from app.recovery.engines import DocumentReader, PageReader
from app.recovery.pipeline import Engines, RecoveryPipeline
from evaluation.score_brochures import CONFLICTING, NO_CONTRACT, TO_CONTRACT, UNCLEAR
from evaluation.score_keys import Key, judge, load_keys

AMOUNT = re.compile(r"\$\s?(\d[\d,]*(?:\.\d+)?)|(\d+(?:\.\d+)?)\s?%|\b(no charge)\b", re.I)
CODE_OK = {"judge_not_run"}  # reasons that leave the code reading passed


def key_amounts(value: str) -> list[Decimal]:
    out = []
    for m in AMOUNT.finditer(value):
        raw = m.group(1) or m.group(2)
        out.append(Decimal(raw.replace(",", "")) if raw else Decimal(0))
    return out


def load_bases(path: Path) -> dict[tuple[str, int, str, str, str], list[str]]:
    with path.open(newline="") as f:
        return {
            (r["doc"], int(r["page"]), r["row_label"], r["column"], r["value"]): (
                r.get("basis") or ""
            ).split("|")
            for r in csv.DictReader(f, delimiter="\t")
            if r.get("basis")
        }


def basis_outcome(want: str, got: str) -> str:
    """One amount: 'correct' | 'not_stated' | 'unscored' | 'wrong_basis' (module docstring).
    ``want``: the key's basis entry; ``got``: the basis of a code reading that passed."""
    if want == "?":
        return "unscored"
    if want in (UNCLEAR, CONFLICTING):
        return "wrong_basis"  # only couldn't confirm is right
    if want in NO_CONTRACT:
        return "not_stated" if got == "not_stated" else "wrong_basis"
    if got == TO_CONTRACT.get(want, want):
        return "correct"
    return "not_stated" if got == "not_stated" else "wrong_basis"


def _code_passed(reasons: list[str], confirmed: bool) -> bool:
    return confirmed or set(reasons) <= CODE_OK


def _score_readings(
    key: Key,
    bases: list[str],
    readings: list[Any],
    tally: Counter[str],
    wrong: list[dict[str, Any]],
) -> None:
    amounts = key_amounts(key.value)
    used: set[int] = set()
    for r in readings:
        if r.number is None or str(r.kind) not in ("amount", "percent"):
            continue
        idx = next(
            (i for i, a in enumerate(amounts) if i not in used and a == Decimal(r.number)), None
        )
        if idx is None or idx >= len(bases):
            tally["unmatched"] += 1
            continue
        used.add(idx)
        want, got = bases[idx], str(r.basis)
        outcome = basis_outcome(want, got)
        if outcome != "wrong_basis":
            tally[outcome] += 1
        else:
            tally["wrong_basis"] += 1
            wrong.append(
                {
                    "doc": key.doc,
                    "page": key.page,
                    "label": key.row_label,
                    "column": key.column,
                    "printed": r.printed,
                    "engine": got,
                    "key": want,
                }
            )


def score_basis(results: dict[str, Any], keys: list[Key], keys_path: Path) -> dict[str, Any]:
    bases = load_bases(keys_path)
    by_doc: dict[str, list[Key]] = defaultdict(list)
    for k in keys:
        by_doc[k.doc].append(k)
    tally: Counter[str] = Counter()
    wrong: list[dict[str, Any]] = []
    for doc, doc_keys in by_doc.items():
        res = next((r for sha, r in results.items() if sha.startswith(doc)), None)
        if res is None:
            continue
        items: list[tuple[Any, str, tuple[str, ...], tuple[str, ...], str, int]] = []
        for vf in res.facts:
            f = vf.fact
            items.append((vf, f.label, f.group_labels, (f.header,), f.value, f.page))
        for c in res.clauses:
            e = c.evidence
            items.append((c, e.anchor, (), (e.column,), e.text, e.pages[0]))
        for fact, label, groups, header, value, page in items:
            if not _code_passed(list(fact.semantic_reasons), bool(fact.semantic_confirmed)):
                continue
            verdict, key = judge(
                [k for k in doc_keys if k.page == page], label, groups, header, value
            )
            if verdict != "correct" or key is None:
                continue
            kb = bases.get((key.doc, key.page, key.row_label, key.column, key.value))
            if kb is None:
                tally["key_without_basis"] += 1
                continue
            _score_readings(key, kb, list(fact.readings), tally, wrong)
    return {
        "amounts": dict(tally),
        "false_verified_wrong_basis": tally["wrong_basis"],
        "wrong": wrong,
    }


def main(argv: list[str]) -> int:
    from evaluation.recovery_eval import ReplayReader  # noqa: PLC0415 - heavy import

    ap = argparse.ArgumentParser()
    ap.add_argument("--keys", type=Path, required=True)
    ap.add_argument("--pdfs", type=Path, required=True)
    ap.add_argument("--readers", type=Path, required=True)
    ap.add_argument("--out", type=Path)
    args = ap.parse_args(argv)
    keys = load_keys(args.keys)
    shas = sorted({p.stem for p in (args.readers / "opendataloader").glob("*.json")})
    shas = [s for s in shas if any(s.startswith(k.doc) for k in keys)]
    results = {}
    for sha in shas:
        primary: DocumentReader = ReplayReader(args.readers, "opendataloader")
        docling: PageReader = ReplayReader(args.readers, "docling")
        engines = Engines(primary, docling=docling)
        results[sha] = RecoveryPipeline(engines).run((args.pdfs / f"{sha}.pdf").read_bytes())
    out = score_basis(results, keys, args.keys)
    print(json.dumps({k: v for k, v in out.items() if k != "wrong"}, indent=1))
    if args.out:
        args.out.write_text(json.dumps(out, indent=1))
    return 1 if out["false_verified_wrong_basis"] else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
