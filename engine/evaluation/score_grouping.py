"""Grouping errors (P5, V2.0 gates "cross-document matching errors 0" and "false unique 0")
against the grouping answer key.

    uv run python -m evaluation.score_grouping CORPUS_DIR [CORPUS_DIR ...] \\
        --keys grouping_pairs.tsv (--extractions DIR | --saved-sbc RUN --saved-brochures RUN) \\
        [--out FILE]

For each keyed document pair, the two documents' ``Extraction`` (``--extractions``: one
``<sha256>.json`` per document, as ``/v1/extract`` returned it; or replayed here from saved
model replies only, never a model call) and their page text go through the engine's
comparison (``app.compare.compare``, the code behind ``POST /v1/compare``), with one plan
per document - or per printed plan level. Prints counts only; ``--out`` writes one line per
key benefit with its outcome (derived document data: keep it outside git).

Key file (``grouping_pairs.tsv``; conventions in the keys' README): pair, benefit,
doc_a_label, doc_b_label, section, different_basis, note, status.

Matching rules (frozen 2026-11-30, written before any result was scored)
-----------------------------------------------------------------------
Text comparisons use ``norm`` (lower case; letters, digits, ``$`` and ``%`` only).

1. **Label.** A key label (``doc_a_label`` / ``doc_b_label``, split at `` | ``) matches a
   fact of that document when, for the fact's label or its row name (before an em-dash
   sub-label): they are equal; or one is a prefix of the other covering >= 60% of it
   (shorter >= 6 characters); or the fact's text ends with the key label (>= 6); or the
   key label ends with it (>= 6); or the key label's part before its first ":" is equal to
   the fact's row name (>= 6).
2. **Rows of a benefit.** A row *carries* a key label of document X when one of X's stated
   facts in that row (``details``) matches it. ``rows(X)`` = the rows carrying any of the
   benefit's X labels. A document *states* a row when any of its plans' cells is not
   "not mentioned".
3. **Outcome per key benefit**, in this order:
   a. ``rows(A)`` and ``rows(B)`` both empty - **not shown** (no fact of either document;
      silent benefit loss, not a grouping error; reported apart).
   b. key ``in_all``: a row in ``rows(A)`` that B does not state, or in ``rows(B)`` that A
      does not state - **false unique** (one document is shown "not mentioned"). Else, both
      non-empty and no row in both - **split** (shown as two separate items).
   c. key ``only_one`` (X states it, Y does not): a row in ``rows(X)`` holding a stated
      fact of Y - **false merge** (Y's fact merged into it); else a row in ``rows(X)`` that
      Y states by a search result (couldn't confirm) - **wrong section**.
   d. otherwise **correct**.
4. **Different basis** (benefits outcome *correct* under ``in_all``, judged on the rows in
   both ``rows(A)`` and ``rows(B)``): key ``yes`` and no such row has the
   ``different_basis`` marker - **missing marker**; key ``no`` or ``-`` and one has it -
   **extra marker**.
5. **Merged benefits.** A row carrying labels of two key benefits of the same pair whose
   label sets (both documents) are disjoint - one **false merge** per extra benefit,
   attributed to the later benefit in key order.
6. **Errors.** ``false_unique`` = false unique + split; ``matching_errors`` = false merge +
   wrong section + missing marker + extra marker; ``grouping_errors`` = both. Counted for
   ``status=final`` lines (the gate) and apart for ``draft`` lines. Per pair, per type (a
   pair counts for each manifest type of its two documents) and in total.
"""

import argparse
import csv
import json
import sys
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.compare import benefit_name, compare
from app.reconcile.layout import norm
from app.schemas.comparison import (
    CompareDocument,
    ComparePlan,
    CompareRequest,
    Comparison,
    ComparisonRow,
    RowMarker,
)
from app.schemas.extraction import Extraction
from app.schemas.facts import FactState

FALSE_UNIQUE = ("false_unique", "split")
MATCHING = ("false_merge", "wrong_section", "missing_marker", "extra_marker")


@dataclass(frozen=True)
class KeyBenefit:
    n: int
    pair: str
    benefit: str
    a: tuple[str, ...]
    b: tuple[str, ...]
    section: str
    different_basis: str
    status: str


def _labels(cell: str) -> tuple[str, ...]:
    return tuple(x.strip() for x in cell.split(" | ") if x.strip())


def load_keys(path: Path) -> list[KeyBenefit]:
    with path.open(newline="") as f:
        return [
            KeyBenefit(
                i + 2,
                r["pair"],
                r["benefit"],
                _labels(r["doc_a_label"]),
                _labels(r["doc_b_label"]),
                r["section"].strip(),
                r["different_basis"].strip(),
                r["status"].strip(),
            )
            for i, r in enumerate(csv.DictReader(f, delimiter="\t"))
        ]


def label_matches(key: str, fact_label: str) -> bool:
    k = norm(key)
    for text in (fact_label, benefit_name(fact_label)):
        c = norm(text)
        if not k or not c:
            continue
        short, long_ = sorted((k, c), key=len)
        if k == c:
            return True
        if len(short) >= 6 and len(short) >= 0.6 * len(long_) and long_.startswith(short):
            return True
        if len(short) >= 6 and (c.endswith(k) or k.endswith(c)):
            return True
    head = norm(key.split(":", 1)[0])
    return len(head) >= 6 and head == norm(benefit_name(fact_label))


def _carries(row: ComparisonRow, plans: list[str], labels: tuple[str, ...]) -> bool:
    return any(
        label_matches(k, f.benefit_label)
        for pid in plans
        for f in row.details.get(pid, [])
        for k in labels
    )


def _states(row: ComparisonRow, plans: list[str]) -> bool:
    return any(row.cells[p].state is not FactState.NOT_MENTIONED for p in plans)


def _stated_by_fact(row: ComparisonRow, plans: list[str]) -> bool:
    return any(row.details.get(p) for p in plans)


def score_pair(  # noqa: PLR0912 - the frozen rules, one branch per outcome
    keys: list[KeyBenefit], comparison: Comparison, plans_a: list[str], plans_b: list[str]
) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    carried: dict[str, list[int]] = {}  # row key -> key benefits it carries
    for k in keys:
        ra = [r for r in comparison.rows if k.a and _carries(r, plans_a, k.a)]
        rb = [r for r in comparison.rows if k.b and _carries(r, plans_b, k.b)]
        for r in {r.key: r for r in ra + rb}.values():
            carried.setdefault(r.key, []).append(k.n)
        both = [r for r in ra if r in rb]
        outcome = "correct"
        if not ra and not rb:
            outcome = "not_shown"
        elif k.section == "in_all":
            if any(not _states(r, plans_b) for r in ra) or any(not _states(r, plans_a) for r in rb):
                outcome = "false_unique"
            elif ra and rb and not both:
                outcome = "split"
        else:
            rx, py = (ra, plans_b) if k.a else (rb, plans_a)
            if any(_stated_by_fact(r, py) for r in rx):
                outcome = "false_merge"
            elif any(_states(r, py) for r in rx):
                outcome = "wrong_section"
        if outcome == "correct" and k.section == "in_all":
            marked = any(RowMarker.DIFFERENT_BASIS in r.markers for r in both)
            if k.different_basis == "yes" and not marked:
                outcome = "missing_marker"
            elif k.different_basis != "yes" and marked:
                outcome = "extra_marker"
        out.append(
            {
                "pair": k.pair,
                "key_line": k.n,
                "benefit": k.benefit,
                "section": k.section,
                "different_basis": k.different_basis,
                "status": k.status,
                "outcome": outcome,
                "rows": sorted({r.key for r in ra + rb}),
            }
        )
    by_n = {k.n: k for k in keys}
    lines = {line["key_line"]: line for line in out}
    for benefits in carried.values():
        for i, n in enumerate(benefits):
            k = by_n[n]
            earlier = [by_n[m] for m in benefits[:i]]
            labels = set(k.a) | set(k.b)
            disjoint = all(not (labels & (set(e.a) | set(e.b))) for e in earlier)
            if earlier and disjoint and lines[n]["outcome"] in ("correct", "not_shown"):
                lines[n]["outcome"] = "false_merge"
    return out


def summary(lines: list[dict[str, Any]]) -> dict[str, Any]:
    final = Counter(x["outcome"] for x in lines if x["status"] == "final")
    draft = Counter(x["outcome"] for x in lines if x["status"] != "final")

    def errors(c: Counter[str]) -> dict[str, int]:
        fu = sum(c[e] for e in FALSE_UNIQUE)
        me = sum(c[e] for e in MATCHING)
        return {"false_unique": fu, "matching_errors": me, "grouping_errors": fu + me}

    return {
        "benefits": len(lines),
        "final": len([x for x in lines if x["status"] == "final"]),
        "correct": final["correct"] + draft["correct"],
        "not_shown_final": final["not_shown"],
        **errors(final),
        "draft": errors(draft),
        "outcomes_final": dict(sorted(final.items())),
        "outcomes_draft": dict(sorted(draft.items())),
    }


def plans_of(x: Extraction, prefix: str) -> list[ComparePlan]:
    if not x.plan_levels:
        return [ComparePlan(plan_id=prefix, document_sha256=x.document_sha256)]
    return [
        ComparePlan(plan_id=f"{prefix}.{i}", document_sha256=x.document_sha256, level_id=lvl.id)
        for i, lvl in enumerate(x.plan_levels)
    ]


def main(argv: list[str]) -> int:
    from app.reconcile.layout import read_layouts  # noqa: PLC0415 - heavy imports
    from app.recovery.present import page_text  # noqa: PLC0415
    from evaluation.corpus import PUBLIC_MANIFEST  # noqa: PLC0415

    ap = argparse.ArgumentParser()
    ap.add_argument("corpus", type=Path, nargs="+")
    ap.add_argument("--keys", type=Path, required=True)
    ap.add_argument("--extractions", type=Path, help="folder of <sha256>.json Extractions")
    ap.add_argument("--saved-sbc", type=Path, help="run folder with model-cache/ (SBCs)")
    ap.add_argument("--saved-brochures", type=Path, help="run folder with model-cache/")
    ap.add_argument("--out", type=Path)
    args = ap.parse_args(argv)
    keys = load_keys(args.keys)
    manifest = json.loads(PUBLIC_MANIFEST.read_text())
    types: dict[str, str] = {str(d["sha256"]): str(d["type"]) for d in manifest["documents"]}

    def sha_of(prefix: str) -> str:
        return next(s for s in types if s.startswith(prefix))

    def pdf_of(sha: str) -> bytes:
        corpora: list[Path] = args.corpus
        for c in corpora:
            if (c / f"{sha}.pdf").exists():
                return (c / f"{sha}.pdf").read_bytes()
        raise SystemExit(f"missing PDF {sha[:8]}")

    cache: dict[str, Extraction] = {}

    def extraction(sha: str) -> Extraction:
        if sha not in cache:
            if args.extractions:
                path = args.extractions / f"{sha}.json"
                cache[sha] = Extraction.model_validate_json(path.read_text())
            else:
                from evaluation.score_brochures import replay  # noqa: PLC0415

                saved = args.saved_sbc if types[sha] == "sbc" else args.saved_brochures
                if saved is None:
                    raise SystemExit("--extractions or --saved-sbc/--saved-brochures needed")
                corpus = next(c for c in args.corpus if (c / f"{sha}.pdf").exists())
                cache[sha] = replay(corpus, saved, [sha])[sha]
        return cache[sha]

    lines: list[dict[str, Any]] = []
    for pair in dict.fromkeys(k.pair for k in keys):
        pa, pb = pair.split("+")
        sa, sb = sha_of(pa), sha_of(pb)
        docs = []
        for sha in (sa, sb):
            pages = [page_text(lay) for lay in read_layouts(pdf_of(sha))]
            docs.append(CompareDocument(extraction=extraction(sha), pages=pages))
        plans_a, plans_b = plans_of(docs[0].extraction, pa), plans_of(docs[1].extraction, pb)
        comparison = compare(CompareRequest(documents=docs, plans=[*plans_a, *plans_b]))
        pair_lines = score_pair(
            [k for k in keys if k.pair == pair],
            comparison,
            [p.plan_id for p in plans_a],
            [p.plan_id for p in plans_b],
        )
        for line in pair_lines:
            line["types"] = sorted({types[sa], types[sb]})
        lines += pair_lines
    out = {
        "pairs": len({x["pair"] for x in lines}),
        **summary(lines),
        "by_pair": {
            p: summary([x for x in lines if x["pair"] == p])
            for p in dict.fromkeys(x["pair"] for x in lines)
        },
        "types": {
            t: summary([x for x in lines if t in x["types"]])
            for t in sorted({t for x in lines for t in x["types"]})
        },
    }
    print(json.dumps(out, indent=1))
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(lines, indent=1))
    return 1 if out["grouping_errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
