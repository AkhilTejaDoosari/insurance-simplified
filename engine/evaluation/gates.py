"""V2 scorecard (P9) and V2.0 gate scorer (P10) over measured counts.

    uv run python -m evaluation.gates scorecard MEASURES.json [--out scorecard.md]
    uv run python -m evaluation.gates gates MEASURES.json

``MEASURES.json`` holds counts only (no document text), one block per document type plus
the operational block. It is written by hand or by a collector from the scorers' JSON
outputs (``score_brochures``, ``recovery_eval``, ``score_mentions``, the chat fixed set)::

    {
      "set": "validation" | "blind-a" | "blind-b",
      "code": "<git sha>", "keys": "<corpus sha>", "date": "YYYY-MM-DD",
      "types": {
        "sbc": {"documents": 17, "verified": 399, "false_verified": 0, "core_hit": 353,
                "core_total": 454, ...},
        "student": {...}, "travel": {...}
      },
      "chat": {"supported": 120, "supported_correct": 118, "supported_answered": 100,
               "unsupported": 40, "unsupported_refused": 40, "cited": 100, "stated": 100},
      "ops": {"p95_seconds": 70, "cost_per_document_usd": 0.03, "daily_upload_streak": 7,
              "layout_1366_ok": true}
    }

A key that is missing or ``null`` is **not measured**. The scorecard prints it as "not
measured"; the gate scorer counts it as a failed gate (a gate is never passed by default).
Gates are the V2.0 gates in ``docs/v2/scope.md`` ("V2.0 gates"), per claimed type, raw
counts. The scorecard prints whatever the numbers are (V2-preview publishes them as they
are); it never hides a type or a count.
"""

import argparse
import json
import sys
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from evaluation import mistake_cost

TYPES = ("sbc", "student", "travel")
TYPE_NAMES = {
    "sbc": "Benefits summaries (SBC)",
    "student": "Student plans",
    "travel": "Travel plans",
}

Counts = Mapping[str, Any]


@dataclass(frozen=True)
class Gate:
    key: str
    name: str
    check: Callable[[Counts], bool | None]  # None = not measured
    shown: Callable[[Counts], str]


def _num(c: Counts, k: str) -> float | None:
    v = c.get(k)
    if isinstance(v, bool) or not isinstance(v, int | float):
        return None
    return float(v)


def _zero(k: str) -> Callable[[Counts], bool | None]:
    def check(c: Counts) -> bool | None:
        v = _num(c, k)
        return None if v is None else v == 0

    return check


def _ratio(hit: str, total: str) -> Callable[[Counts], float | None]:
    def r(c: Counts) -> float | None:
        h, t = _num(c, hit), _num(c, total)
        if h is None or t is None or t <= 0 or h > t:
            return None
        return h / t

    return r


def _at_least(hit: str, total: str, floor: float) -> Callable[[Counts], bool | None]:
    ratio = _ratio(hit, total)

    def check(c: Counts) -> bool | None:
        r = ratio(c)
        return None if r is None else r >= floor

    return check


def _all_of(hit: str, total: str) -> Callable[[Counts], bool | None]:
    def check(c: Counts) -> bool | None:
        h, t = _num(c, hit), _num(c, total)
        if h is None or t is None or t <= 0 or h > t:
            return None
        return h == t

    return check


def _show_zero(k: str) -> Callable[[Counts], str]:
    return lambda c: "not measured" if _num(c, k) is None else f"{int(_num(c, k) or 0)}"


def _show_ratio(hit: str, total: str) -> Callable[[Counts], str]:
    def s(c: Counts) -> str:
        r = _ratio(hit, total)(c)
        if r is None:
            return "not measured"
        return f"{int(_num(c, hit) or 0)}/{int(_num(c, total) or 0)} ({r:.1%})"

    return s


def _precision_shown(c: Counts) -> str:
    fv, v = _num(c, "false_verified"), _num(c, "verified")
    if fv is None or v is None:
        return "not measured"
    return f"{int(fv)} wrong in {int(v)}"


ZERO_GATES = (
    ("citation_errors", "Citation accuracy (wrong cited pages)"),
    ("silent_plan_loss", "Silent plan loss (incl. levels)"),
    ("level_binding_errors", "Level-binding errors"),
    ("false_shared_merges", "False shared-value merges"),
    ("silent_benefit_loss", "Silent benefit loss"),
    ("false_not_mentioned", 'False "not mentioned"'),
    ("false_unique", 'False "unique"'),
    ("basis_errors", "Basis errors"),
    ("matching_errors", "Cross-document matching errors"),
    ("excluded_vs_not_mentioned", "Excluded vs not-mentioned confusions"),
    ("eligibility_errors", "Eligibility errors"),
    ("contact_errors", "Contact errors"),
    ("number_format_errors", "Currency/number-format errors"),
)

TYPE_GATES: tuple[Gate, ...] = (
    Gate(
        "verified_precision",
        "Verified precision 100%",
        _zero("false_verified"),
        _precision_shown,
    ),
    Gate(
        "core_recall",
        "Core recall >= 95%",
        _at_least("core_hit", "core_total", 0.95),
        _show_ratio("core_hit", "core_total"),
    ),
    *(Gate(k, n, _zero(k), _show_zero(k)) for k, n in ZERO_GATES),
    Gate(
        "match_score",
        "Match-score correctness 100%",
        _all_of("match_correct", "match_cases"),
        _show_ratio("match_correct", "match_cases"),
    ),
)

CHAT_GATES: tuple[Gate, ...] = (
    Gate(
        "supported_correct",
        "Supported-answer correctness 100%",
        _all_of("supported_correct", "supported_answered"),
        _show_ratio("supported_correct", "supported_answered"),
    ),
    Gate(
        "supported_rate",
        "Supported answer rate >= 95%",
        _at_least("supported_answered", "supported", 0.95),
        _show_ratio("supported_answered", "supported"),
    ),
    Gate(
        "unsupported_refusal",
        "Unsupported refusal 100%",
        _all_of("unsupported_refused", "unsupported"),
        _show_ratio("unsupported_refused", "unsupported"),
    ),
    Gate(
        "chat_citations",
        "Every stated answer cites a page",
        _all_of("cited", "stated"),
        _show_ratio("cited", "stated"),
    ),
)


def _ops_bool(k: str) -> Callable[[Counts], bool | None]:
    return lambda c: c.get(k) if isinstance(c.get(k), bool) else None


def _ops_max(k: str, ceiling: float) -> Callable[[Counts], bool | None]:
    def check(c: Counts) -> bool | None:
        v = _num(c, k)
        return None if v is None else v <= ceiling

    return check


def _ops_min(k: str, floor: float) -> Callable[[Counts], bool | None]:
    def check(c: Counts) -> bool | None:
        v = _num(c, k)
        return None if v is None else v >= floor

    return check


def _show(k: str, fmt: str = "{}") -> Callable[[Counts], str]:
    return lambda c: "not measured" if c.get(k) is None else fmt.format(c.get(k))


OPS_GATES: tuple[Gate, ...] = (
    Gate(
        "p95",
        "p95 <= 90 s for a 40-page document",
        _ops_max("p95_seconds", 90),
        _show("p95_seconds", "{} s"),
    ),
    Gate(
        "cost",
        "AI cost <= $0.05 per document",
        _ops_max("cost_per_document_usd", 0.05),
        _show("cost_per_document_usd", "${}"),
    ),
    Gate(
        "daily_upload",
        "Daily test upload passes 7 days running",
        _ops_min("daily_upload_streak", 7),
        _show("daily_upload_streak", "{} days"),
    ),
    Gate(
        "layout",
        "5 plans readable at 1366 px",
        _ops_bool("layout_1366_ok"),
        _show("layout_1366_ok"),
    ),
)


@dataclass(frozen=True)
class Outcome:
    scope: str
    gate: Gate
    passed: bool | None
    shown: str

    @property
    def verdict(self) -> str:
        return {True: "PASS", False: "FAIL", None: "NOT MEASURED"}[self.passed]


def evaluate(m: Mapping[str, Any]) -> list[Outcome]:
    out: list[Outcome] = []
    types = m.get("types") or {}
    for t in TYPES:
        c = types.get(t) or {}
        out += [Outcome(t, g, g.check(c), g.shown(c)) for g in TYPE_GATES]
    chat = m.get("chat") or {}
    out += [Outcome("chat", g, g.check(chat), g.shown(chat)) for g in CHAT_GATES]
    ops = m.get("ops") or {}
    out += [Outcome("ops", g, g.check(ops), g.shown(ops)) for g in OPS_GATES]
    return out


def gate_table(outcomes: list[Outcome]) -> str:
    rows = ["| Scope | Gate | Measured | Result |", "| --- | --- | --- | --- |"]
    rows += [f"| {o.scope} | {o.gate.name} | {o.shown} | {o.verdict} |" for o in outcomes]
    return "\n".join(rows)


def passed_types(outcomes: list[Outcome]) -> dict[str, bool]:
    """A type passes V2.0 only when its own gates, the chat gates and the ops gates all pass."""
    shared = all(o.passed is True for o in outcomes if o.scope in ("chat", "ops"))
    return {t: shared and all(o.passed is True for o in outcomes if o.scope == t) for t in TYPES}


SCORECARD_ROWS = (
    ("documents", "Documents"),
    ("verified", "Shown as Verified"),
    ("false_verified", "Wrong Verified values"),
    ("basis_errors", "Wrong basis"),
    ("not_covered", "Not covered (explicit exclusion)"),
    ("couldnt_confirm", "Couldn't confirm"),
    ("false_not_mentioned", 'False "not mentioned"'),
    ("false_unique", 'False "unique"'),
)


def scorecard(m: Mapping[str, Any]) -> str:
    types = m.get("types") or {}
    head = [
        "| | " + " | ".join(TYPE_NAMES[t] for t in TYPES) + " |",
        "| --- |" + " --- |" * len(TYPES),
    ]

    def cell(t: str, k: str) -> str:
        v = (types.get(t) or {}).get(k)
        return "not measured" if v is None else str(v)

    body = [
        f"| {name} | " + " | ".join(cell(t, k) for t in TYPES) + " |" for k, name in SCORECARD_ROWS
    ]
    mistakes = m.get("mistakes") or {}
    cost_row = [
        "| Mistake cost (wrong verified 100, wrong not covered 100, wrong basis 25,"
        " held back 1; ranks runs, never a gate) | "
        + " | ".join(mistake_cost.shown(mistakes.get(t)) for t in TYPES)
        + " |"
    ]
    recall = [
        "| Core recall (benefits stated and shown as Verified) | "
        + " | ".join(_show_ratio("core_hit", "core_total")(types.get(t) or {}) for t in TYPES)
        + " |"
    ]
    if any((types.get(t) or {}).get("core_hit_alt") is not None for t in TYPES):
        recall.append(
            "| Core recall, owner definition | "
            + " | ".join(
                _show_ratio("core_hit_alt", "core_total_alt")(types.get(t) or {}) for t in TYPES
            )
            + " |"
        )
    chat = m.get("chat") or {}
    correct = _show_ratio("supported_correct", "supported_answered")(chat)
    answered = _show_ratio("supported_answered", "supported")(chat)
    refused = _show_ratio("unsupported_refused", "unsupported")(chat)
    chat_rows = [
        f"- Supported questions answered correctly: {correct}",
        f"- Supported questions answered at all: {answered}",
        f"- Unsupported questions refused: {refused}",
    ]
    parts = (
        f"Set: {m.get('set', '?')}",
        f"code {m.get('code', '?')}",
        f"keys {m.get('keys', '?')}",
    )
    meta = " · ".join((*parts, str(m.get("date", "?"))))
    return "\n".join(
        [
            "# Insurance Simplified — validation scorecard",
            "",
            meta,
            "",
            "Counts are raw numbers per document type, as measured; nothing is rounded"
            " up or left out.",
            "",
            *head,
            *body,
            *recall,
            *cost_row,
            "",
            "## Chat (fixed question set, written before the run)",
            "",
            *chat_rows,
            "",
        ]
    )


# Counts the brochure scorer keeps in a Counter: absent means 0 (it measured them).
BROCHURE_COUNTED = ("verified", "false_verified", "wrong_basis", "couldnt_confirm", "not_covered")


def collect(
    *,
    brochures: Mapping[str, Any] | None = None,
    sbc: Mapping[str, Any] | None = None,
    sbc_basis: Mapping[str, Any] | None = None,
    mentions: Mapping[str, Mapping[str, Any]] | None = None,
    chat: Mapping[str, Any] | None = None,
    meta: Mapping[str, Any] | None = None,
    contacts: Mapping[str, Any] | None = None,
    grouping: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Measures from the scorers' JSON outputs. Only what a scorer measured is filled in;
    every other gate stays not measured.

    - ``brochures``: the JSON ``score_brochures`` prints (``"all student"``, ``"all travel"``).
    - ``sbc``: ``recovery_eval --out``; ``sbc_basis``: the JSON ``score_basis`` prints.
    - ``mentions``: per type, the JSON ``score_mentions`` prints.
    - ``chat``: the chat fixed-set summary (keys as in the module docstring).
    - ``contacts``: the JSON ``score_contacts`` prints (per type ``contact_errors``).
    - ``grouping``: the JSON ``score_grouping`` prints (per type ``matching_errors`` and
      ``false_unique``; a false unique it finds adds to the one ``score_mentions`` found).
    """
    types: dict[str, dict[str, Any]] = {}
    mistakes: dict[str, dict[str, Any]] = {}  # D-090 item 2: ranks runs, never a gate
    for t in ("student", "travel"):
        b = (brochures or {}).get(f"all {t}")
        if not b:
            continue
        mistakes[t] = mistake_cost.cost(
            mistake_cost.from_brochures(b), _int_or_none(b, "documents")
        )
        c: dict[str, Any] = {k: int(b.get(k, 0)) for k in BROCHURE_COUNTED}
        c["basis_errors"] = c.pop("wrong_basis")
        c["core_hit"], c["core_total"] = b["core_old"]
        c["core_hit_alt"], c["core_total_alt"] = b["core_owner"]
        types[t] = c
    if sbc:
        types["sbc"] = {
            "documents": sbc.get("documents"),
            # shown as fully verified, not every key the code proved (D-097)
            "verified": sbc.get("presentable_correct_keys"),
            "false_verified": sbc.get("false_verified_with_clauses"),
            "core_hit": sbc.get("presentable_correct_keys"),
            "core_total": sbc.get("keys"),
        }
        if sbc_basis and "false_verified_wrong_basis" in sbc_basis:
            types["sbc"]["basis_errors"] = sbc_basis["false_verified_wrong_basis"]
        mistakes["sbc"] = mistake_cost.cost(
            mistake_cost.from_sbc(sbc, sbc_basis), _int_or_none(sbc, "documents")
        )
    for t, mm in (mentions or {}).items():
        for k in ("false_not_mentioned", "false_unique"):
            if k in mm:
                types.setdefault(t, {})[k] = mm[k]
    for t, cc in ((contacts or {}).get("types") or {}).items():
        if "contact_errors" in cc:
            types.setdefault(t, {})["contact_errors"] = cc["contact_errors"]
    for t, g in ((grouping or {}).get("types") or {}).items():
        tt = types.setdefault(t, {})
        if "matching_errors" in g:
            tt["matching_errors"] = g["matching_errors"]
        if "false_unique" in g:
            tt["false_unique"] = int(tt.get("false_unique") or 0) + int(g["false_unique"])
    return {
        **(meta or {}),
        "types": types,
        "chat": dict(chat or {}),
        "ops": {},
        "mistakes": mistakes,
    }


def _int_or_none(c: Mapping[str, Any], k: str) -> int | None:
    v = c.get(k)
    return None if isinstance(v, bool) or not isinstance(v, int) else v


def _load(p: Path | None) -> Any:
    if p is None:
        return None
    text = p.read_text()
    return json.loads(text[text.index("{") :])  # tolerate a table printed before the JSON


def main(argv: list[str]) -> int:
    if argv[:1] == ["collect"]:
        cp = argparse.ArgumentParser()
        cp.add_argument("command")
        cp.add_argument("--brochures", type=Path)
        cp.add_argument("--sbc", type=Path)
        cp.add_argument("--sbc-basis", type=Path)
        cp.add_argument("--mentions-sbc", type=Path)
        cp.add_argument("--mentions-brochures", type=Path, help="applied to student and travel")
        cp.add_argument("--chat", type=Path)
        cp.add_argument("--contacts", type=Path, help="score_contacts output")
        cp.add_argument("--grouping", type=Path, help="score_grouping output")
        cp.add_argument("--set", default="validation")
        cp.add_argument("--code", default="")
        cp.add_argument("--keys", default="")
        cp.add_argument("--date", default="")
        cp.add_argument("--out", type=Path, required=True)
        a = cp.parse_args(argv)
        mentions: dict[str, Any] = {}
        if a.mentions_sbc:
            mentions["sbc"] = _load(a.mentions_sbc)
        if a.mentions_brochures:
            mb = _load(a.mentions_brochures)
            mentions["student"] = mb
            mentions["travel"] = mb
        m = collect(
            brochures=_load(a.brochures),
            sbc=_load(a.sbc),
            sbc_basis=_load(a.sbc_basis),
            mentions=mentions,
            chat=_load(a.chat),
            contacts=_load(a.contacts),
            grouping=_load(a.grouping),
            meta={"set": a.set, "code": a.code, "keys": a.keys, "date": a.date},
        )
        a.out.write_text(json.dumps(m, indent=1) + "\n")
        print(f"wrote {a.out}")
        return 0
    ap = argparse.ArgumentParser()
    ap.add_argument("command", choices=("scorecard", "gates"))
    ap.add_argument("measures", type=Path)
    ap.add_argument("--out", type=Path)
    args = ap.parse_args(argv)
    m = json.loads(args.measures.read_text())
    if args.command == "scorecard":
        text = scorecard(m)
        code = 0
    else:
        outcomes = evaluate(m)
        verdicts = passed_types(outcomes)
        text = (
            gate_table(outcomes)
            + "\n\n"
            + "\n".join(
                f"- {TYPE_NAMES[t]}: {'PASSES V2.0' if ok else 'does not pass'}"
                for t, ok in verdicts.items()
            )
        )
        code = 0 if all(verdicts.values()) else 1
    if args.out:
        args.out.write_text(text + "\n")
    print(text)
    return code


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
