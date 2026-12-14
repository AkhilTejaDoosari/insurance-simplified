"""Score yellow ("found, not fully confirmed") values against the keys, per document type
(owner 2026-12-12, beta.1 lane L1). Offline: saved runs only, no model call.

    uv run python -m evaluation.yellow RUN_DIR [RUN_DIR ...] \\
        --type PREFIX=sbc|student|travel ... [--sbc-keys sbc_cells.tsv] \\
        [--brochure-keys brochure_cells.tsv] [--web-yellow FILE] [--out FILE]

A RUN_DIR is an ``image_arms`` run with ``--save-extractions --save-diagnostics``. A yellow
value is a contract fact with ``found_not_confirmed`` (``app.schemas.facts``). Scored with
the SAME frozen matchers as GREEN (imported, never changed):

* SBC: ``score_keys.judge`` over the checked table fact the yellow was made from (its
  diagnostics row, found by page and value box), exactly as GREEN scores a fact shown
  verified (``missing_reasons.sbc_lines``). Wrong = ``wrong_value`` + ``wrong_column``.
* student / travel: ``score_brochures.score_shown`` over the yellow fact read as if it were
  shown with its value (``shown_facts``); wrong = ``false_verified``. GREEN and GREEN+YELLOW
  are the frozen core lines (``score_document``) without and with the yellow values.

``--web-yellow``: the yellows the web still shows after its read-back gate
(``web/scripts/yellow/run.ts`` rows, ``{"run", "doc", "id"}``); only those count.

Each kind is also counted alone (``by_reason``; lane X, owner 2026-12-12): GREEN plus only
that reason's yellows, so ``governing_text_unverified`` reproduces L1's numbers and
``outside_reference`` ("depends on another document") stands on its own. The top-level
numbers count every kind together, as before.

Reported per run and type: GREEN, YELLOW-correct (key lines correct only through a yellow),
GREEN+YELLOW, wrong yellow, unkeyed yellow, and the yellow reason's precision (correct /
(correct + wrong) over yellow values that meet a key) with the two-sided 95 % Clopper-Pearson
lower bound. ``distinct`` pools the runs by distinct value (doc, page, label, printed words),
so one value seen in three runs counts once. ``--out`` writes one row per yellow value
(derived document data: keep it under ``.local/``).
"""

import argparse
import json
import math
import sys
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.schemas.extraction import Extraction
from app.schemas.facts import Fact, FactState, FoundReason
from evaluation import score_keys
from evaluation.score_brochures import KeyLine, load_keys, score_document, score_shown, shown_facts

TYPES = ("sbc", "student", "travel")


def clopper_pearson_lower(x: int, n: int, alpha: float = 0.05) -> float:
    """The two-sided (1 - alpha) Clopper-Pearson lower bound for x successes in n trials:
    the p at which P(X >= x | n, p) = alpha / 2 (0 when x = 0)."""
    if n <= 0 or x <= 0:
        return 0.0
    if x == n:
        return float((alpha / 2) ** (1 / n))

    def tail(p: float) -> float:  # P(X >= x)
        return sum(math.comb(n, k) * p**k * (1 - p) ** (n - k) for k in range(x, n + 1))

    lo, hi = 0.0, 1.0
    for _ in range(100):
        mid = (lo + hi) / 2
        if tail(mid) < alpha / 2:
            lo = mid
        else:
            hi = mid
    return lo


@dataclass
class Tally:
    green: int = 0
    shown: int = 0  # GREEN + YELLOW key lines
    keyed: int = 0
    yellow: int = 0  # yellow values (SBC: cells; brochures: facts)
    correct: int = 0
    wrong: int = 0
    unkeyed: int = 0
    rows: list[dict[str, Any]] = field(default_factory=list)

    def report(self) -> dict[str, Any]:
        met = self.correct + self.wrong
        return {
            "keyed": self.keyed,
            "green": self.green,
            "yellow_correct": self.shown - self.green,
            "green_plus_yellow": self.shown,
            "yellow_values": self.yellow,
            "yellow_values_correct": self.correct,
            "wrong_yellow": self.wrong,
            "unkeyed_yellow": self.unkeyed,
            "precision": round(self.correct / met, 4) if met else None,
            "lower_bound_95": round(clopper_pearson_lower(self.correct, met), 4) if met else None,
        }


def yellows(x: Extraction, kept: set[str] | None) -> list[Fact]:
    """The extraction's yellow facts (only those in ``kept``, when given)."""
    return [
        f
        for f in x.facts
        if f.state is FactState.COULDNT_CONFIRM
        and f.found_not_confirmed is not None
        and (kept is None or f.id in kept)
    ]


def _box(f: Fact) -> tuple[int, int, int, int, int] | None:
    e = f.evidence[0] if f.evidence else None
    if e is None or e.bbox is None:
        return None
    b = e.bbox
    return (e.page, round(b.x0), round(b.y0), round(b.x1), round(b.y1))


def sbc_document(
    t: Tally, doc: str, keys: list[score_keys.Key], diag: dict[str, Any], ys: list[Fact]
) -> None:
    """GREEN as ``missing_reasons.sbc_lines``; each yellow through its checked fact."""
    green: set[score_keys.Key] = set()
    for f in [*diag["facts"], *diag.get("clauses", [])]:
        if not f.get("presentable"):
            continue
        pk = [k for k in keys if k.page == f["page"]]
        verdict, key = score_keys.judge(
            pk, f["label"], tuple(f["groups"]), (f["header"],), f["value"]
        )
        if verdict == "correct" and key is not None:
            green.add(key)
    by_box = {
        (f["page"], *(round(v) for v in f["value_box"])): f
        for f in diag["facts"]
        if f.get("value_box") is not None
    }
    shown = set(green)
    cells: dict[tuple[int, int, int, int, int], Fact] = {}
    for y in ys:
        where = _box(y)
        if where is not None:
            cells.setdefault(where, y)
    for where, y in cells.items():
        f = by_box.get(where)
        if f is None:
            raise SystemExit(f"{doc}: yellow fact {y.id} has no checked fact at {where}")
        pk = [k for k in keys if k.page == f["page"]]
        verdict, key = score_keys.judge(
            pk, f["label"], tuple(f["groups"]), (f["header"],), f["value"]
        )
        t.yellow += 1
        if verdict == "correct" and key is not None:
            t.correct += 1
            shown.add(key)
        elif verdict in ("wrong_value", "wrong_column"):
            t.wrong += 1
        else:
            t.unkeyed += 1
        t.rows.append(_row(doc, "sbc", y, outcome=verdict, label=f["label"], value=f["value"]))
    t.keyed += len(keys)
    t.green += len(green)
    t.shown += len(shown)


def brochure_document(
    t: Tally, doc: str, *, doc_type: str, keys: list[KeyLine], x: Extraction, ys: list[Fact]
) -> None:
    """GREEN and GREEN+YELLOW as the frozen core lines; each yellow read as shown."""
    green = score_document(doc, doc_type, keys, shown_facts(x))
    ids = {y.id for y in ys}
    as_shown = [
        f.model_copy(update={"state": FactState.VERIFIED, "value": f.found_not_confirmed.value})
        if f.id in ids and f.found_not_confirmed is not None
        else f
        for f in x.facts
    ]
    both_x = x.model_copy(update={"facts": as_shown})
    both = score_document(doc, doc_type, keys, shown_facts(both_x))
    for s in shown_facts(both_x):
        if s.id not in ids:
            continue
        r = score_shown(keys, s)
        t.yellow += 1
        if r.outcome == "correct":
            t.correct += 1
        elif r.outcome == "false_verified":
            t.wrong += 1
        elif r.outcome == "unkeyed":
            t.unkeyed += 1
        y = next(f for f in ys if f.id == s.id)
        t.rows.append(_row(doc, doc_type, y, outcome=r.outcome, label=s.label, value=s.quote))
    t.keyed += green.core_total
    t.green += green.core_hit
    t.shown += both.core_hit


def _row(doc: str, typ: str, y: Fact, *, outcome: str, label: str, value: str) -> dict[str, Any]:
    found = y.found_not_confirmed
    return {
        "doc": doc,
        "type": typ,
        "id": y.id,
        "page": y.check_page,
        "label": label,
        "value": value,
        "outcome": outcome,
        "keyed": outcome != "unkeyed",
        "correct": outcome == "correct",
        "reason": str(found.reason) if found else "",
        "limitation": found.limitation_text if found else None,
        "reference_page": found.reference_page if found else None,
        "reference_words": list(found.reference_words) if found else [],
    }


def score_run(
    run: Path,
    types: dict[str, str],
    sbc: dict[str, list[score_keys.Key]],
    bro: dict[str, list[KeyLine]],
    kept: dict[str, set[str]] | None,
    *,
    reason: str | None = None,
) -> dict[str, Tally]:
    """Tallies per type; with ``reason``, only the yellows given for that reason."""
    out: dict[str, Tally] = defaultdict(Tally)
    for path in sorted((run / "extractions").glob("*.json")):
        sha = path.stem
        doc_type = next((v for p, v in types.items() if sha.startswith(p)), "")
        if doc_type not in TYPES:
            continue
        x = Extraction.model_validate_json(path.read_text())
        ys = yellows(x, None if kept is None else kept.get(sha, set()))
        if reason is not None:
            ys = [y for y in ys if y.found_not_confirmed and y.found_not_confirmed.reason == reason]
        if doc_type == "sbc":
            diag = json.loads((run / "diagnostics" / f"{sha}.json").read_text())
            keys = next((v for d, v in sbc.items() if sha.startswith(d)), [])
            sbc_document(out["sbc"], sha[:8], keys, diag, ys)
        else:
            bkeys = next((v for d, v in bro.items() if sha.startswith(d)), [])
            brochure_document(out[doc_type], sha[:6], doc_type=doc_type, keys=bkeys, x=x, ys=ys)
    return out


def distinct(rows: Sequence[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Precision per type over distinct yellow values across runs (a value seen in several
    runs counts once; one seen with two outcomes counts as wrong)."""
    seen: dict[tuple[str, ...], str] = {}
    for r in rows:
        k = (r["type"], r["doc"], str(r["page"]), r["label"], r["value"])
        old = seen.get(k)
        bad = ("wrong_value", "wrong_column", "false_verified")
        seen[k] = old if old in bad else r["outcome"]
    out: dict[str, dict[str, Any]] = {}
    for typ in TYPES:
        outs = [o for (t, *_), o in seen.items() if t == typ]
        ok = sum(o == "correct" for o in outs)
        wrong = sum(o in ("wrong_value", "wrong_column", "false_verified") for o in outs)
        if not outs:
            continue
        out[typ] = {
            "values": len(outs),
            "correct": ok,
            "wrong": wrong,
            "precision": round(ok / (ok + wrong), 4) if ok + wrong else None,
            "lower_bound_95": round(clopper_pearson_lower(ok, ok + wrong), 4)
            if ok + wrong
            else None,
        }
    return out


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", type=Path, nargs="+")
    ap.add_argument("--type", action="append", default=[], help="PREFIX=sbc|student|travel")
    ap.add_argument("--sbc-keys", type=Path)
    ap.add_argument("--brochure-keys", type=Path)
    ap.add_argument("--web-yellow", type=Path, help="rows of yellows kept by the web gate")
    ap.add_argument("--out", type=Path)
    args = ap.parse_args(argv)
    types = dict(t.split("=", 1) for t in args.type)
    sbc: dict[str, list[score_keys.Key]] = defaultdict(list)
    if args.sbc_keys:
        for k in score_keys.load_keys(args.sbc_keys):
            sbc[k.doc].append(k)
    bro: dict[str, list[KeyLine]] = defaultdict(list)
    if args.brochure_keys:
        for b in load_keys(args.brochure_keys):
            bro[b.doc].append(b)
    web: dict[str, dict[str, set[str]]] | None = None
    if args.web_yellow:
        web = defaultdict(lambda: defaultdict(set))
        for r in json.loads(args.web_yellow.read_text()):
            web[r["run"]][r["doc"]].add(r["id"])
    report: dict[str, Any] = {}
    rows: list[dict[str, Any]] = []
    for run in args.runs:
        kept = None if web is None else web.get(run.name, {})
        tallies = score_run(run, types, sbc, bro, kept)
        report[run.name] = {t: tallies[t].report() for t in TYPES if t in tallies}
        for reason in FoundReason:
            alone = score_run(run, types, sbc, bro, kept, reason=str(reason))
            for t in TYPES:
                if t in report[run.name] and t in alone:
                    by = report[run.name][t].setdefault("by_reason", {})
                    by[str(reason)] = alone[t].report()
        rows += [{"run": run.name, **r} for t in tallies.values() for r in t.rows]
    report["distinct"] = distinct(rows)
    report["distinct_by_reason"] = {
        str(reason): distinct([r for r in rows if r["reason"] == str(reason)])
        for reason in FoundReason
    }
    print(json.dumps(report, indent=1))
    if args.out:
        args.out.write_text(json.dumps(rows, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
