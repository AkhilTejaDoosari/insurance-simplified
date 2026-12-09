"""Draft answer-key lines -> items for the owner's review tool (owner 2026-12-09, item 8 / C5).

    uv run python -m evaluation.key_review_items DRAFT.tsv --pdfs DIR [DIR ...] --out ITEMS.json
        [--types MANIFEST.json]   # documents interleaved by type

Reads a DRAFT key file (``brochure_cells.DRAFT.tsv`` or ``sbc_cells.DRAFT.tsv``, as
``.local/corpus/tools/draft_keys.py`` writes them) and writes one review item per line:
``line`` is the drafted key in words (row, columns, value, basis, conditions), ``printed``
the value as drafted, and ``bbox`` where pdfplumber finds those words on the page (the
first place on the page, searched as printed, spacing aside). A value the page does not
print as drafted gets no box (the whole page is shown) and ``kind`` = "not found on page" -
the reviewer's first thing to check. Nothing is decided here; the owner approves, fixes or
rejects each line in ``evaluation.review_tool``. Items are derived document data: write
them under ``.local/``, never into git.
"""

import argparse
import csv
import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

import pdfplumber


def _words(s: str) -> str:
    return " ".join(s.split())


def find_box(page: Any, value: str) -> list[float] | None:
    """[x0, top, x1, bottom] of the first place the page prints ``value`` (spacing aside)."""
    text = _words(value)
    if not text:
        return None
    pattern = r"\s+".join(re.escape(w) for w in text.split(" "))
    hits = page.search(pattern, regex=True, case=False)
    if not hits:
        return None
    h = hits[0]
    return [round(h["x0"], 1), round(h["top"], 1), round(h["x1"], 1), round(h["bottom"], 1)]


def describe(row: dict[str, str]) -> str:
    """The drafted key line in words, as the reviewer checks it."""
    where = [row.get(k, "") for k in ("section", "plan", "person", "network", "column")]
    where = [w for w in where if w]
    head = row.get("row_label", "")
    if where:
        head += f" ({' · '.join(where)})"
    tail = []
    if row.get("basis"):
        tail.append(f"basis: {row['basis']}")
    conditions = row.get("conditions") or row.get("restrictions") or ""
    if conditions:
        tail.append(f"conditions: {conditions}")
    if row.get("kind"):
        tail.append(f"kind: {row['kind']}")
    return f"{head}: {row.get('value', '')}" + (f"  [{'; '.join(tail)}]" if tail else "")


def balanced(items: list[dict[str, Any]], types: dict[str, str]) -> list[dict[str, Any]]:
    """Documents interleaved by type (one of each type in turn), each document's lines in
    page order - so a partial review already covers every type."""
    by_type: dict[str, list[list[dict[str, Any]]]] = defaultdict(list)
    by_doc: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for it in items:
        by_doc[it["doc"]].append(it)
    for doc, rows in sorted(by_doc.items()):
        by_type[types.get(doc[:8], "")].append(rows)
    out: list[dict[str, Any]] = []
    queues = [q for _, q in sorted(by_type.items())]
    while any(queues):
        for q in queues:
            if q:
                out += q.pop(0)
    return out


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("draft", type=Path)
    ap.add_argument("--pdfs", type=Path, nargs="+", required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--types", type=Path, help="manifest.json ({'dev': [{sha256, kind}]})")
    args = ap.parse_args(argv)
    pdfs = {p.stem[:8]: p for d in args.pdfs for p in d.glob("*.pdf")}
    with args.draft.open(newline="") as fh:
        rows = list(csv.DictReader(fh, delimiter="\t"))
    items: list[dict[str, Any]] = []
    missing: set[str] = set()
    open_docs: dict[str, Any] = {}
    try:
        for n, row in enumerate(rows):
            pdf = pdfs.get(row["doc"])
            if pdf is None:
                missing.add(row["doc"])
                continue
            if row["doc"] not in open_docs:
                open_docs[row["doc"]] = pdfplumber.open(pdf)
            page_no = int(row["page"])
            box = find_box(open_docs[row["doc"]].pages[page_no - 1], row.get("value", ""))
            items.append(
                {
                    "id": f"{row['doc']}-{n}",
                    "doc": pdf.stem,
                    "page": page_no,
                    "bbox": box,
                    "line": describe(row),
                    "printed": row.get("value", ""),
                    "label": row.get("row_label", ""),
                    "kind": "draft key" if box else "draft key - not found on page",
                    "row": n,
                }
            )
    finally:
        for d in open_docs.values():
            d.close()
    if missing:
        print(f"no PDF for: {', '.join(sorted(missing))}")
        return 2
    if args.types:
        kinds = {d["sha256"][:8]: d["kind"] for d in json.loads(args.types.read_text())["dev"]}
        items = balanced(items, kinds)
    args.out.write_text(json.dumps(items, indent=1, ensure_ascii=False))
    found = sum(1 for it in items if it["bbox"])
    print(f"{len(items)} items, {found} located on their page, {len(items) - found} not found")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
