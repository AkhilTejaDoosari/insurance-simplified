"""False "not mentioned" and false "unique" on the brochure keys (P4).

    uv run python -m evaluation.score_mentions CORPUS_DIR --keys brochure_cells.tsv \\
        --saved RUN_DIR [--out FILE]

Replays the brochures like ``evaluation.score_brochures`` (saved replies only, never a
model call) and reads what the contract says about each dictionary category
(``Extraction.category_search``): a category with no fact is "not mentioned" only when
none of its wordings is printed anywhere in the document (search before "not
mentioned"); otherwise the user is sent to the page that prints it.

* **false not mentioned**: the document says a category is not mentioned while one of its
  key lines is in that category (the key line's row label, or section + row label, maps
  to it by the dictionary's synonyms - the same mapping the engine uses);
* **false unique** (document pairs of the same type): one document has a verified or
  not-covered fact in a category and the other says "not mentioned" while its keys have
  that category - the comparison would show the benefit as only in the first.

Prints aggregates only; ``--out`` lists (doc prefix, category) - derived data, keep it
outside git.
"""

import argparse
import json
import sys
from itertools import combinations
from pathlib import Path
from typing import Any

from app.categories.mapping import Method, map_labels
from app.schemas.extraction import Extraction
from app.schemas.facts import FactState
from evaluation.score_brochures import KeyLine, load_keys

SHOWN = (FactState.VERIFIED, FactState.NOT_COVERED)


def key_categories(keys: list[KeyLine]) -> set[str]:
    """Dictionary categories of the key lines (row label, else section + row label)."""
    labels = [k.row_label for k in keys] + [f"{k.section} {k.row_label}" for k in keys]
    mapping = map_labels(labels)
    return {m.key for m in mapping.values() if m.method is Method.SYNONYM and m.key}


def not_mentioned(x: Extraction) -> set[str]:
    return {c for c, page in x.category_search.items() if page is None}


def shown_categories(x: Extraction) -> set[str]:
    return {f.category_key for f in x.facts if f.state in SHOWN and f.category_key}


def score(
    docs: dict[str, tuple[str, Extraction, list[KeyLine]]],
) -> dict[str, Any]:
    false_nm = {
        doc: sorted(not_mentioned(x) & key_categories(keys)) for doc, (_, x, keys) in docs.items()
    }
    unique: list[tuple[str, str, str]] = []
    for a, b in combinations(sorted(docs), 2):
        if docs[a][0] != docs[b][0]:
            continue  # pairs of the same type only
        for one, other in ((a, b), (b, a)):
            unique += [
                (one, other, c)
                for c in sorted(shown_categories(docs[one][1]))
                if c in false_nm[other]
            ]
    return {
        "documents": len(docs),
        "categories_not_mentioned": {d: len(not_mentioned(x)) for d, (_, x, _) in docs.items()},
        "key_categories": {d: len(key_categories(k)) for d, (_, _, k) in docs.items()},
        "false_not_mentioned": sum(len(v) for v in false_nm.values()),
        "false_unique": len(unique),
        "detail": {"false_not_mentioned": false_nm, "false_unique": unique},
    }


def main(argv: list[str]) -> int:
    from evaluation.corpus import PUBLIC_MANIFEST  # noqa: PLC0415
    from evaluation.score_brochures import replay  # noqa: PLC0415 - heavy imports

    ap = argparse.ArgumentParser()
    ap.add_argument("corpus", type=Path)
    ap.add_argument("--keys", type=Path, required=True)
    ap.add_argument("--saved", type=Path, required=True)
    ap.add_argument("--out", type=Path)
    args = ap.parse_args(argv)
    keys = load_keys(args.keys)
    manifest = json.loads(PUBLIC_MANIFEST.read_text())
    meta = [
        d
        for d in manifest["documents"]
        if d["split"] == "validation"
        and d["type"] in ("student", "travel")
        and any(d["sha256"].startswith(k.doc) for k in keys)
    ]
    xs = replay(args.corpus, args.saved, [d["sha256"] for d in meta])
    docs = {}
    for d in meta:
        prefix = next(k.doc for k in keys if d["sha256"].startswith(k.doc))
        docs[d["sha256"][:6]] = (d["type"], xs[d["sha256"]], [k for k in keys if k.doc == prefix])
    out = score(docs)
    print(json.dumps({k: v for k, v in out.items() if k != "detail"}, indent=1))
    if args.out:
        args.out.write_text(json.dumps(out["detail"], indent=1))
    return 1 if out["false_not_mentioned"] or out["false_unique"] else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
