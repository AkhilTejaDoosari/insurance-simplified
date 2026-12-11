"""Every keyed value the product does not show verified and correct, labelled with ONE
reason, per document type (owner 2026-12-09, accuracy procedure 0.4).

    uv run python -m evaluation.missing_reasons RUN_DIR --pdfs DIR [DIR ...] \\
        --type PREFIX=sbc|student|travel ... [--brochure-keys brochure_cells.tsv] \\
        [--sbc-keys sbc_cells.tsv] [--out FILE]

RUN_DIR is an ``image_arms`` run with ``--save-extractions --save-diagnostics``. Reads only
saved files and the PDFs' text layer: no model call.

Shown and correct comes from the frozen matchers: brochures from ``score_brochures``
(the ``Extraction``, its key lines that count toward core recall), SBCs from
``score_keys.judge`` over the table facts and clauses the pipeline presents as fully
verified (the frozen SBC scorer's ``presentable_correct_keys``).

The reasons follow the procedure's stages; when several apply, the earliest stage wins
(fix that first):

1. ``not read`` - the page's text layer does not print the key's value (scanned or image
   text, no reader saw it);
2. ``not proposed`` - the value is printed, but no reader proposed it;
3. ``wrong match`` - it was proposed under another row or label, or not as its whole cell;
4. ``column unproven`` - proposed, but its column (header, plan level, person) was not
   proven;
5. ``several amounts`` - its cell holds several amounts and this one was not tied to its
   own words;
6. ``verification hold`` - a code check held it (basis unclear, open conditions, judge not
   run, a negation with a condition, ...): procedure stage 3.1-3.2. Not one of the owner's
   seven names; reported apart so nothing is forced into a wrong bucket;
7. ``judge rejected`` - the judge rejected it or found its meaning incomplete;
8. ``grouping`` - proven, then not kept: merged into or superseded by another fact.

Prints the table per type; ``--out`` writes one row per key line (derived data: keep it
under ``.local/``).
"""

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Any

import pdfplumber

from app.reconcile.layout import norm
from app.schemas.extraction import Extraction
from evaluation import score_keys
from evaluation.score_brochures import (
    KeyLine,
    key_numbers,
    label_matches,
    load_keys,
    score_document,
    shown_facts,
)

REASONS = (
    "not read",
    "not proposed",
    "wrong match",
    "column unproven",
    "several amounts",
    "verification hold",
    "judge rejected",
    "grouping",
)
SEVERAL = {"several_amounts_unassigned", "amount_role_unproven"}
COLUMN = {"column_not_proven", "value_is_column_header", "person_not_carried", "column_unproven"}
JUDGE = {"judge_rejected", "judge_issue", "judge_meaning_incomplete"}
CANDIDATE_COLUMN = re.compile(r"^(header_|no_header|cell_continues)")
CANDIDATE_WRONG = {"value_not_in_the_labelled_row", "label_not_printed_on_page"}
AMOUNT = re.compile(r"\$\s?\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?\s?%")


@dataclass
class Line:
    doc: str
    type: str
    key: KeyLine
    outcome: str  # correct | held | missed
    reason: str = ""
    detail: str = ""


@dataclass
class Table:
    keyed: Counter[str] = field(default_factory=Counter)
    correct: Counter[str] = field(default_factory=Counter)
    reasons: dict[str, Counter[str]] = field(default_factory=lambda: defaultdict(Counter))
    details: dict[str, Counter[str]] = field(default_factory=lambda: defaultdict(Counter))


def numbers(text: str) -> set[Decimal]:
    return set(key_numbers(text, "amount")) | set(key_numbers(text, "percent"))


def holds_value(key: KeyLine, text: str) -> bool:
    """The text holds the key's value: one of its amounts, else its words."""
    want = numbers(key.value)
    if want:
        return bool(want & numbers(text))
    # words: letters and digits only (line breaks, hyphenation and punctuation ignored),
    # the value's first 40 characters
    head = _letters(key.value)[:40]
    return bool(head) and head in _letters(text)


def page_prints(key: KeyLine, text: str) -> bool:
    """The page's text layer has the key's value: one of its amounts, or at least half of
    its words in any order (a page that interleaves two columns still prints them)."""
    want = numbers(key.value)
    if want:
        return bool(want & numbers(text))
    words = set(re.findall(r"[a-z0-9]+", key.value.lower()))
    if not words:
        return False
    on_page = set(re.findall(r"[a-z0-9]+", text.lower()))
    return len(words & on_page) * 2 >= len(words)


def _letters(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _first(reasons: Sequence[str]) -> tuple[str, str]:
    """(bucket, the reason that decided it) for a proven fact's held reasons."""
    names = [r.split(":")[0] for r in reasons]
    for bucket, members in (("several amounts", SEVERAL), ("column unproven", COLUMN)):
        hit = next((n for n in names if n in members), None)
        if hit:
            return bucket, hit
    code = next((n for n in names if n not in JUDGE), None)
    if code:
        return "verification hold", code
    if names:
        return "judge rejected", names[0]
    return "verification hold", "not_presentable"


def held_reason(fact: dict[str, Any]) -> tuple[str, str]:
    """A proven fact's one held reason. A fact with an open condition is never sent to the
    judge (``pipeline.py`` ``judgeable``), so its ``judge_not_run`` is that condition: the
    condition is named (``column_unproven`` in the column bucket), never "judge not run"."""
    if fact.get("binding_reason"):
        return "column unproven", fact["binding_reason"]
    opened = [str(c) for c in fact.get("open_conditions") or []]
    reasons = [
        r for r in fact["semantic_reasons"] if not (opened and r.split(":")[0] == "judge_not_run")
    ]
    return _first([*reasons, *opened])


def candidate_reason(key: KeyLine, cand: dict[str, Any]) -> tuple[str, str]:
    reasons = cand["reasons"]
    if any(CANDIDATE_COLUMN.match(r) for r in reasons):
        return "column unproven", next(r for r in reasons if CANDIDATE_COLUMN.match(r))
    if "candidate_is_not_the_whole_cell" in reasons:
        several = len(AMOUNT.findall(key.value)) > 1
        return ("several amounts" if several else "wrong match"), "candidate_is_not_the_whole_cell"
    if any(r in CANDIDATE_WRONG for r in reasons):
        return "wrong match", next(r for r in reasons if r in CANDIDATE_WRONG)
    return "not proposed", (reasons[0] if reasons else cand["status"])


def lead_in(clause: dict[str, Any]) -> str:
    """The governing lines a list item was asked with (an exclusion list's lead-in,
    "... are expressly excluded from coverage ...")."""
    printed = (clause.get("asked") or {}).get("printed") or {}
    return " ".join(printed.get("governing_text_same_row_or_footnote") or [])


ITEM_NUMBER = re.compile(r"\s*(\d+(?:\.[a-z])?)\.?\s")


def item_number(label: str) -> str | None:
    """A list item's printed number ("7.b." -> "7.b"), or None."""
    m = ITEM_NUMBER.match(label.lower())
    return m.group(1) if m else None


def item_holds(key: KeyLine, clause: dict[str, Any]) -> bool:
    """A list item holds the key line: same page; its label, or its printed item number,
    is the key's; and its whole printed words (the diagnostics' ``value`` is cut short) or
    its list's lead-in hold the key's value."""
    if clause["page"] != key.page:
        return False
    number = item_number(key.row_label)
    if not (
        label_matches(key, clause["label"]) or (number and number == item_number(clause["label"]))
    ):
        return False
    full = ((clause.get("asked") or {}).get("printed") or {}).get("value") or ""
    return any(holds_value(key, t) for t in (clause["value"], full, lead_in(clause)))


def held_fact(key: KeyLine, diag: dict[str, Any]) -> dict[str, Any] | None:
    """The checked fact or clause that holds the key's value under its label (one under
    the key's column first), or None. A list item is matched by ``item_holds``: by its
    printed number too, and through its list's lead-in (the item never prints it)."""
    labelled = [
        f
        for f in diag["facts"]
        if f["page"] == key.page and holds_value(key, f["value"]) and label_matches(key, f["label"])
    ] + [f for f in diag.get("clauses", []) if item_holds(key, f)]
    labelled.sort(
        key=lambda f: not (key.network and norm(key.network) in norm(f.get("header") or ""))
    )
    return labelled[0] if labelled else None


def missed_reason(  # noqa: PLR0911 - one return per reason, in stage order
    key: KeyLine, diag: dict[str, Any], page_text: str, read: set[int] | None = None
) -> tuple[str, str]:
    """Why a key line no shown fact met: the furthest stage its value reached. ``read``:
    the pages a reader answered or a parser proposed on (None: not known, all read)."""
    proven = [*diag["facts"], *diag.get("clauses", [])]
    on_page = [f for f in proven if f["page"] == key.page and holds_value(key, f["value"])]
    f = held_fact(key, diag)
    if f is not None:
        if f.get("presentable"):
            return "grouping", "proven_not_shown"
        return held_reason(f)
    cands = [
        c
        for c in diag["candidates"]
        if c["page"] == key.page and holds_value(key, c["value"]) and label_matches(key, c["label"])
    ]
    if cands:
        if any(c["status"] == "verified" for c in cands):
            return "grouping", "proven_proposal_not_kept"  # proven, then lost forming facts
        return candidate_reason(key, cands[0])
    if on_page or any(
        c["page"] == key.page and holds_value(key, c["value"]) for c in diag["candidates"]
    ):
        return "wrong match", "value_under_another_label"
    if any(i["page"] == key.page and holds_value(key, i["line"]) for i in diag["superseded"]):
        return "grouping", "superseded"
    if not page_prints(key, page_text):
        return "not read", "value_not_in_text_layer"
    if read is not None and key.page not in read:
        return "not read", "page_not_read"  # never sent, or its reply was refused
    return "not proposed", "printed_not_proposed"


def read_pages(diag: dict[str, Any], calls: Sequence[dict[str, Any]]) -> set[int]:
    """Pages a reader answered (ok or cached), a parser proposed a value on, or a list
    item was proven on."""
    read = {c["page"] for c in diag["candidates"] if not c["reader"].startswith("text:")}
    read.update(f["page"] for f in diag.get("clauses", []))
    for c in calls:
        if c["stage"] in ("text", "visual") and c["status"] in ("ok", "cached"):
            read.update(c["pages"])
    return read


def brochure_lines(  # noqa: PLR0917
    doc: str, doc_type: str, keys: list[KeyLine], x: Extraction, diag: dict[str, Any],
    pages: list[str], read: set[int] | None = None,
) -> list[Line]:  # fmt: skip
    s = score_document(doc, doc_type, keys, shown_facts(x))
    state = {row["line"]: row["outcome"] for row in s.lines}
    out = []
    for k in keys:
        if k.expected != "printed_value":  # the frozen core-recall lines (premiums too)
            continue
        got = state.get(k.line, "missed")
        if got == "unscored":
            continue
        if got == "correct":
            out.append(Line(doc, doc_type, k, "correct"))
            continue
        text = pages[k.page - 1] if k.page <= len(pages) else ""
        reason, detail = missed_reason(k, diag, text, read)
        if got in ("couldnt_confirm", "conflicting") and reason in ("not read", "not proposed"):
            reason, detail = "verification hold", f"shown_{got}"
        out.append(Line(doc, doc_type, k, "held" if got != "missed" else "missed", reason, detail))
    return out


def sbc_lines(
    doc: str, keys: list[score_keys.Key], diag: dict[str, Any], pages: list[str],
    read: set[int] | None = None,
) -> list[Line]:  # fmt: skip
    shown: set[score_keys.Key] = set()
    for f in [*diag["facts"], *diag.get("clauses", [])]:
        if not f.get("presentable"):
            continue
        pk = [k for k in keys if k.page == f["page"]]
        verdict, key = score_keys.judge(
            pk, f["label"], tuple(f["groups"]), (f["header"],), f["value"]
        )
        if verdict == "correct" and key is not None:
            shown.add(key)
    out = []
    for n, k in enumerate(keys):
        line = KeyLine(doc, k.page, "", k.row_label, "", "", k.column, k.value, "", "",
                       "printed_value", n)  # fmt: skip
        if k in shown:
            out.append(Line(doc, "sbc", line, "correct"))
            continue
        text = pages[k.page - 1] if k.page <= len(pages) else ""
        reason, detail = missed_reason(line, diag, text, read)
        out.append(Line(doc, "sbc", line, "missed", reason, detail))
    return out


def page_texts(pdf: Path) -> list[str]:
    with pdfplumber.open(pdf) as d:
        return [p.extract_text() or "" for p in d.pages]


def tabulate(lines: Sequence[Line]) -> Table:
    t = Table()
    for ln in lines:
        t.keyed[ln.type] += 1
        if ln.outcome == "correct":
            t.correct[ln.type] += 1
        else:
            t.reasons[ln.type][ln.reason] += 1
            t.details[ln.type][f"{ln.reason}: {ln.detail}"] += 1
    return t


def report(t: Table) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for typ in ("student", "travel", "sbc"):
        if not t.keyed[typ]:
            continue
        out[typ] = {
            "keyed": t.keyed[typ],
            "shown_correct": t.correct[typ],
            "coverage": round(t.correct[typ] / t.keyed[typ], 4),
            "missing": {r: t.reasons[typ][r] for r in REASONS},
            "details": dict(t.details[typ].most_common()),
        }
    return out


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("run", type=Path)
    ap.add_argument("--pdfs", type=Path, nargs="+", required=True)
    ap.add_argument("--type", action="append", default=[], help="PREFIX=sbc|student|travel")
    ap.add_argument("--brochure-keys", type=Path)
    ap.add_argument("--sbc-keys", type=Path)
    ap.add_argument("--out", type=Path)
    args = ap.parse_args(argv)
    types = dict(t.split("=", 1) for t in args.type)
    pdfs = {p.stem: p for d in args.pdfs for p in d.glob("*.pdf")}
    bro = defaultdict(list)
    if args.brochure_keys:
        for k in load_keys(args.brochure_keys):
            bro[k.doc].append(k)
    sbc = defaultdict(list)
    if args.sbc_keys:
        for sk in score_keys.load_keys(args.sbc_keys):
            sbc[sk.doc].append(sk)
    run = json.loads((args.run / "run.json").read_text())
    calls = {d["sha"]: d["calls"] for d in run["documents"]}
    lines: list[Line] = []
    for path in sorted((args.run / "diagnostics").glob("*.json")):
        sha = path.stem
        doc_type = next((v for p, v in types.items() if sha.startswith(p)), "")
        diag = json.loads(path.read_text())
        pages = page_texts(pdfs[sha])
        read = read_pages(diag, calls.get(sha[:12], []))
        if doc_type == "sbc":
            keys = next((v for d, v in sbc.items() if sha.startswith(d)), [])
            lines += sbc_lines(sha[:8], keys, diag, pages, read)
        elif doc_type in ("student", "travel"):
            bkeys = next((v for d, v in bro.items() if sha.startswith(d)), [])
            x = Extraction.model_validate_json(
                (args.run / "extractions" / f"{sha}.json").read_text()
            )
            lines += brochure_lines(sha[:6], doc_type, bkeys, x, diag, pages, read)
    result = report(tabulate(lines))
    print(json.dumps(result, indent=1))
    if args.out:
        args.out.write_text(json.dumps([
            {"doc": ln.doc, "type": ln.type, "line": ln.key.line, "page": ln.key.page,
             "outcome": ln.outcome, "reason": ln.reason, "detail": ln.detail}
            for ln in lines
        ], indent=1))  # fmt: skip
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
