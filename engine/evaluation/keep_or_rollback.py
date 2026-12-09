"""Keep or roll back a change (D-090 item 3), on the validation set only - never a blind set.

    uv run python -m evaluation.keep_or_rollback noise RUN_DIR RUN_DIR RUN_DIR --out noise.json
    uv run python -m evaluation.keep_or_rollback decide --current RUN_DIR... \\
        --candidate RUN_DIR... --noise noise.json [--change prompts.text ...]

A RUN_DIR is an ``evaluation.image_arms`` output (``run.json`` with ``--sbc-keys`` and
``--brochure-keys`` scores and the ``config`` block). Its measures:

* ``false_verified``: wrong verified values (SBC with clauses + brochures), the hard gate;
* ``keyed_verified``: keyed values shown correctly (SBC keys + brochure core lines);
* ``mistake_cost``: D-090 item 2 (``evaluation.mistake_cost``);
* ``cost_per_document``: model dollars a document; ``p95_seconds``: wall seconds.

**noise**: the same version run 3 times with fresh model calls (every run must show 0
cached replies and the same configuration); a measure's noise is its spread, highest minus
lowest. **decide** (owner 2026-12-08): the candidate is kept only when

1. its configuration differs from the current one only in the ``--change`` keys (else the
   comparison is refused, exit 2), its runs are complete, and it shows 0 false verified;
2. its mistake cost is lower than the current one's by more than the noise;
3. keyed values verified drop by no more than the noise; cost a document rises by no more
   than $0.005; p95 seconds rise by no more than 10 %.

Owner charter 2026-12-09 (D-094):

* every candidate run must show **100 % faithful rewrites** (``faithful_rewrites`` in its
  run.json: plain lines shown and how many the line judge found faithful); a run that did
  not measure them cannot be kept (refused);
* ``--kind speed`` is D-092's path for a change that does not aim at accuracy (latency,
  cost): 0 false verified, mistake cost no worse than its noise, keyed values verified no
  lower than their noise, cost a document within $0.005, and p95 seconds better than its
  noise. ``--kind accuracy`` (default) is rule 2 above.

Current and candidate are the means of their runs. Exit 0 keep, 1 roll back, 2 refused.
"""

import argparse
import json
import math
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from evaluation import mistake_cost

MEASURES = ("false_verified", "keyed_verified", "mistake_cost", "cost_per_document", "p95_seconds")
COST_TOLERANCE_USD = 0.005  # owner 2026-12-08
P95_TOLERANCE = 0.10  # owner 2026-12-08
# config parts that may never differ between compared runs (frozen scorers, same documents)
FIXED = ("scorers", "corpus")
# config parts that always differ and say nothing about the reading
IGNORED = ("script", "argv", "git")


def _p95(values: Sequence[float]) -> float:
    ordered = sorted(values)
    return ordered[max(0, math.ceil(0.95 * len(ordered)) - 1)]


def summarize(run: Mapping[str, Any]) -> dict[str, Any]:
    """The measures of one ``image_arms`` run.json."""
    docs = run["documents"]
    sbc = (run.get("sbc_scores") or {}).get("recovery") or {}
    basis = (run.get("sbc_scores") or {}).get("basis") or {}
    brochures = (run.get("brochure_scores") or {}).get("all") or {}
    false_verified = int(sbc.get("false_verified_with_clauses", 0)) + int(
        brochures.get("false_verified", 0)
    )
    # SBC: keys shown as fully verified (the pipeline's presentable facts and clauses), not
    # every key the code proved before the semantic check and judge held it (D-097)
    keyed = int(sbc.get("presentable_correct_keys", 0)) + int(
        (brochures.get("core_old") or [0, 0])[0]
    )
    cost = 0
    if sbc:
        cost += mistake_cost.cost(mistake_cost.from_sbc(sbc, basis))["cost"]
    if brochures:
        cost += mistake_cost.cost(mistake_cost.from_brochures(brochures))["cost"]
    rewrites = run.get("faithful_rewrites") or {}
    usd = [d.get("model_cost_usd") for d in docs]
    calls = [c for d in docs for c in d.get("calls", [])]
    return {
        "documents": len(docs),
        "complete": bool(docs) and all(u is not None for u in usd) and bool(sbc or brochures),
        "cached_replies": sum(c["status"] == "cached" for c in calls),
        "model_calls": sum(c["status"] != "cached" for c in calls),
        "spend_usd": round(sum(u or 0.0 for u in usd), 4),
        "false_verified": false_verified,
        "keyed_verified": keyed,
        "mistake_cost": cost,
        "cost_per_document": round(sum(u or 0.0 for u in usd) / len(docs), 5) if docs else None,
        "p95_seconds": _p95([d["wall_seconds"] for d in docs]) if docs else None,
        # plain lines shown and how many the line judge found faithful (None: not measured)
        "rewrites_shown": rewrites.get("shown"),
        "rewrites_faithful": rewrites.get("faithful"),
    }


def config_differences(a: Mapping[str, Any], b: Mapping[str, Any]) -> list[str]:
    """Dotted keys where two recorded configs differ (``prompts.text``,
    ``settings.ENGINE_ANTHROPIC_MODEL``, ``models_used``), ignoring the commit and argv."""
    out: list[str] = []
    for part in sorted(set(a) | set(b)):
        if part in IGNORED:
            continue
        x, y = a.get(part), b.get(part)
        if part == "models_used":  # which models ran, not how often
            x = sorted({(m["stage"], m["provider"], m["model"]) for m in x or []})
            y = sorted({(m["stage"], m["provider"], m["model"]) for m in y or []})
        if isinstance(x, dict) and isinstance(y, dict):
            out += [f"{part}.{k}" for k in sorted(set(x) | set(y)) if x.get(k) != y.get(k)]
        elif x != y:
            out.append(part)
    return out


def _load(run_dir: Path) -> dict[str, Any]:
    data: dict[str, Any] = json.loads((run_dir / "run.json").read_text())
    return data


def _mean(summaries: Sequence[Mapping[str, Any]], k: str) -> float:
    return sum(float(s[k]) for s in summaries) / len(summaries)


def noise(runs: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Spread per measure over runs of one version; refuses runs that are not fresh, not
    complete or not the same configuration."""
    summaries = [summarize(r) for r in runs]
    problems = []
    if len(runs) < 2:
        problems.append("noise needs at least 2 runs (the owner's rule: 3)")
    for i, s in enumerate(summaries, 1):
        if s["cached_replies"]:
            problems.append(f"run {i} reused {s['cached_replies']} cached replies")
        if not s["complete"]:
            problems.append(f"run {i} is not complete")
    for i, r in enumerate(runs[1:], 2):
        diff = config_differences(runs[0]["config"], r["config"])
        if diff:
            problems.append(f"run {i} config differs from run 1: {', '.join(diff)}")
    return {
        "runs": summaries,
        "noise": {
            k: round(max(s[k] for s in summaries) - min(s[k] for s in summaries), 5)
            for k in MEASURES
        }
        if summaries
        else {},
        "mean": {k: round(_mean(summaries, k), 5) for k in MEASURES} if summaries else {},
        "problems": problems,
    }


def _refusal(
    current: Sequence[Mapping[str, Any]],
    candidate: Sequence[Mapping[str, Any]],
    noise_file: Mapping[str, Any],
    change: Sequence[str],
    kind: str,
) -> list[str]:
    """Why the runs cannot be compared at all ([] when they can)."""
    if kind not in ("accuracy", "speed"):
        return [f"unknown kind {kind!r}"]
    if noise_file.get("problems"):
        return ["the noise measurement has problems: " + "; ".join(noise_file["problems"])]
    diff = set(config_differences(current[0]["config"], candidate[0]["config"]))
    fixed = sorted(d for d in diff if d.split(".")[0] in FIXED)
    unexplained = sorted(diff - set(change))
    if fixed or unexplained:
        return [f"configs differ beyond the change under test: {', '.join(fixed or unexplained)}"]
    if any(summarize(r)["rewrites_shown"] is None for r in candidate):
        return ["faithful rewrites not measured in a candidate run (must be 100 %)"]
    return []


def _shortfalls(
    cur: Sequence[Mapping[str, Any]],
    cand: Sequence[Mapping[str, Any]],
    n: Mapping[str, Any],
    kind: str,
) -> list[str]:
    """Why a comparable candidate is rolled back ([] when it is kept)."""
    reasons: list[str] = []
    fv = max(s["false_verified"] for s in cand)
    if fv:
        reasons.append(f"false verified {fv} (must be 0)")
    reasons += [
        f"faithful rewrites {s['rewrites_faithful']}/{s['rewrites_shown']} (must be 100 %)"
        for s in cand
        if s["rewrites_faithful"] != s["rewrites_shown"]
    ]
    c, d = {k: _mean(cur, k) for k in MEASURES}, {k: _mean(cand, k) for k in MEASURES}
    gain = c["mistake_cost"] - d["mistake_cost"]
    faster = c["p95_seconds"] - d["p95_seconds"]
    if kind == "accuracy" and gain <= n["mistake_cost"]:
        reasons.append(
            f"mistake cost improves by {gain:.1f}, not more than its noise {n['mistake_cost']}"
        )
    if kind == "speed" and -gain > n["mistake_cost"]:
        reasons.append(
            f"mistake cost worsens by {-gain:.1f}, more than its noise {n['mistake_cost']}"
        )
    if kind == "speed" and faster <= n["p95_seconds"]:
        reasons.append(
            f"p95 improves by {faster:.1f} s, not more than its noise {n['p95_seconds']}"
        )
    if c["keyed_verified"] - d["keyed_verified"] > n["keyed_verified"]:
        reasons.append(
            f"keyed values verified drop {c['keyed_verified'] - d['keyed_verified']:.1f}"
            f" > noise {n['keyed_verified']}"
        )
    if d["cost_per_document"] - c["cost_per_document"] > COST_TOLERANCE_USD:
        reasons.append(
            f"cost a document rises ${d['cost_per_document'] - c['cost_per_document']:.4f} > $0.005"
        )
    if d["p95_seconds"] > c["p95_seconds"] * (1 + P95_TOLERANCE):
        reasons.append(f"p95 seconds {d['p95_seconds']:.0f} > {c['p95_seconds']:.0f} + 10 %")
    return reasons


def decide(
    current: Sequence[Mapping[str, Any]],
    candidate: Sequence[Mapping[str, Any]],
    noise_file: Mapping[str, Any],
    change: Sequence[str] = (),
    kind: str = "accuracy",
) -> tuple[str, list[str]]:
    """('keep' | 'rollback' | 'refused', reasons). ``kind``: 'accuracy' or 'speed'."""
    refused = _refusal(current, candidate, noise_file, change, kind)
    if refused:
        return "refused", refused
    cur = [summarize(r) for r in current]
    cand = [summarize(r) for r in candidate]
    if not all(s["complete"] for s in cand):
        return "rollback", ["a candidate run is not complete"]
    n = noise_file["noise"]
    reasons = _shortfalls(cur, cand, n, kind)
    if reasons:
        return "rollback", reasons
    c, d = {k: _mean(cur, k) for k in MEASURES}, {k: _mean(cand, k) for k in MEASURES}
    first = (
        f"p95 {c['p95_seconds']:.0f} -> {d['p95_seconds']:.0f} s (noise {n['p95_seconds']}), "
        if kind == "speed"
        else ""
    )
    return "keep", [
        f"{first}mistake cost {c['mistake_cost']:.1f} -> {d['mistake_cost']:.1f}"
        f" (noise {n['mistake_cost']}), 0 false verified, 100 % faithful rewrites,"
        " every measure within its tolerance"
    ]


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="command", required=True)
    np_ = sub.add_parser("noise")
    np_.add_argument("runs", type=Path, nargs="+")
    np_.add_argument("--out", type=Path, required=True)
    dp = sub.add_parser("decide")
    dp.add_argument("--current", type=Path, nargs="+", required=True)
    dp.add_argument("--candidate", type=Path, nargs="+", required=True)
    dp.add_argument("--noise", type=Path, required=True)
    dp.add_argument("--change", nargs="*", default=[])
    dp.add_argument("--kind", choices=("accuracy", "speed"), default="accuracy")
    args = ap.parse_args(argv)
    if args.command == "noise":
        result = noise([_load(r) for r in args.runs])
        args.out.write_text(json.dumps(result, indent=1))
        print(json.dumps({k: result[k] for k in ("noise", "mean", "problems")}, indent=1))
        return 2 if result["problems"] else 0
    verdict, reasons = decide(
        [_load(r) for r in args.current],
        [_load(r) for r in args.candidate],
        json.loads(args.noise.read_text()),
        args.change,
        args.kind,
    )
    print(json.dumps({"verdict": verdict, "why": reasons}, indent=1))
    return {"keep": 0, "rollback": 1}.get(verdict, 2)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
