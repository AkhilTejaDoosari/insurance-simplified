"""Why the judge or a code hold kept a keyed SBC value from being shown (owner 2026-12-09,
SBC >= 80 % step 2): for every keyed value labelled "judge rejected" or "verification hold"
by ``evaluation.missing_reasons``, which judge ran, what it was asked (the printed text and
the code's readings), what it answered, and how that compares with the answer key.

    uv run python -m evaluation.sbc_holds RUN_DIR [RUN_DIR ...] --sbc-keys sbc_cells.tsv \\
        [--out FILE]

RUN_DIR: an ``image_arms`` run with ``--save-diagnostics`` (and the judge input in it).
Reads saved files only: no model call. The cause of one line:

* a code hold names its first open condition (``open:governing_text_unverified``, ...) or
  its first code reason (``code:basis_unclear``, ...): the judge was never asked;
* a judge refusal names the fields it rejected (``judge:rejects basis``) or
  ``judge:meaning incomplete``, and how the key reads the same field: ``key agrees with the
  reading`` (the judge refused what the key says is printed), ``key differs`` (the reading
  is wrong; the judge was right), or ``key has restrictions the reading lacks``.

Prints the split of causes per run; ``--out`` writes every line with the judge's input
and answer (derived data: keep it under ``.local/``).
"""

import argparse
import csv
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

from app.reconcile.layout import norm
from evaluation.missing_reasons import held_fact, missed_reason
from evaluation.score_brochures import KeyLine

HELD = ("judge rejected", "verification hold")


def _numbers(text: str) -> set[str]:
    return {m.replace(",", "") for m in re.findall(r"\d[\d,]*(?:\.\d+)?", text or "")}


def compare(key: dict[str, str], fact: dict[str, Any]) -> str:  # noqa: PLR0911 - a cause each
    """How the key reads what the judge refused (one cause)."""
    judge = fact.get("judge") or {}
    reasons = judge.get("reasons", [])
    rejected = sorted({r.split(":", 1)[1] for r in reasons if r.startswith("judge_rejected:")})
    incomplete = "judge_meaning_incomplete" in reasons
    readings = fact.get("asked", {}).get("readings", [])
    conds = " ".join(c for r in readings for c in r.get("conditions", []))
    restr = key.get("restrictions", "").strip()
    if incomplete and not rejected:
        if restr and not set(norm(restr).split()) <= set(norm(conds).split()):
            return "judge:meaning incomplete / key has restrictions the reading lacks"
        return "judge:meaning incomplete / key has no restriction the reading lacks"
    if not rejected:
        return "judge:refused, no field named"
    field = rejected[0]
    what = f"judge:rejects {'+'.join(rejected)}"
    if field == "value":
        same = bool(_numbers(key["value"]) & {str(r.get("number") or "") for r in readings})
        return f"{what} / key {'agrees with' if same else 'differs from'} the reading"
    if field == "basis":
        kb = (key.get("basis") or "").split("|")[0].strip() or "not_stated"
        rb = str(readings[0].get("basis", "")) if readings else ""
        agree = kb == rb or (kb == "not_stated" and rb in ("not_stated", "", "not_applicable"))
        return f"{what} / key basis {kb}, reading {rb or '-'}: {'agree' if agree else 'differ'}"
    if field == "conditions":
        if restr and not set(norm(restr).split()) <= set(norm(conds).split()):
            return f"{what} / key has restrictions the reading lacks"
        return f"{what} / key has no restriction the reading lacks"
    return what


def cause(key: dict[str, str], fact: dict[str, Any], reason: str, detail: str) -> str:
    if reason == "verification hold":
        if fact.get("open_conditions"):
            return "open:" + str(fact["open_conditions"][0]).split(":")[0]
        return "code:" + detail
    return compare(key, fact)


def lines(run: Path, keys: list[dict[str, str]]) -> list[dict[str, Any]]:
    out = []
    docs = json.loads((run / "run.json").read_text())["documents"]
    sbc = {d["sha"][:8] for d in docs if d.get("type") == "sbc"}
    for path in sorted((run / "diagnostics").glob("*.json")):
        doc = path.stem[:8]
        if doc not in sbc:
            continue
        diag = json.loads(path.read_text())
        for k in (k for k in keys if path.stem.startswith(k["doc"])):
            line = KeyLine(doc, int(k["page"]), "", k["row_label"], "", "", k["column"],
                           k["value"], "", "", "printed_value", 0)  # fmt: skip
            f = held_fact(line, diag)
            if f is None or f.get("presentable"):
                continue
            reason, detail = missed_reason(line, diag, "", None)
            if reason not in HELD:
                continue
            out.append({
                "doc": doc, "page": line.page, "key": k, "reason": reason, "detail": detail,
                "cause": cause(k, f, reason, detail), "judge_model": f.get("judge_model"),
                "asked": f.get("asked"), "judge": f.get("judge"),
                "open_conditions": f.get("open_conditions"),
                "semantic_reasons": f.get("semantic_reasons"),
            })  # fmt: skip
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("runs", type=Path, nargs="+")
    ap.add_argument("--sbc-keys", type=Path, required=True)
    ap.add_argument("--out", type=Path)
    a = ap.parse_args(argv)
    with a.sbc_keys.open(newline="") as fh:
        keys = list(csv.DictReader(fh, delimiter="\t"))
    report: dict[str, Any] = {}
    rows: dict[str, list[dict[str, Any]]] = {}
    for run in a.runs:
        rows[run.name] = got = lines(run, keys)
        report[run.name] = {
            "held": len(got),
            "by_reason": dict(Counter(r["reason"] for r in got)),
            "judges": dict(Counter(str(r["judge_model"]) for r in got)),
            "causes": dict(Counter(r["cause"] for r in got).most_common()),
        }
    print(json.dumps(report, indent=1))
    if a.out:
        a.out.write_text(json.dumps(rows, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
