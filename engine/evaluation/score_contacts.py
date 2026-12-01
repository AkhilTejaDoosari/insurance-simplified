"""Contact errors (P5, V2.0 gate "contact errors 0") against the contact answer key.

    uv run python -m evaluation.score_contacts CORPUS_DIR [CORPUS_DIR ...] \\
        --keys contact_cells.tsv [--out FILE]

Reads each keyed validation PDF (``<sha256>.pdf`` in any CORPUS_DIR) through the engine's
contact reader - the same function ``/v1/extract`` fills ``Extraction.contacts`` with
(``app.recovery.contacts.contacts``); no model is involved. Prints counts only; ``--out``
writes one line per shown contact appearance and per key line with its outcome (derived
document data: keep it outside git).

Key file (``contact_cells.tsv``; conventions in the keys' README): doc, page, kind, value,
purpose, purpose_label, boilerplate, note, status. One line per contact per page.

Matching rules (frozen 2026-11-30, written before any result was scored)
-----------------------------------------------------------------------
1. **Appearance.** Each shown contact counts once per page its evidence is on: an
   appearance is (document, page, kind, value, purpose).
2. **Value.** An appearance meets the key lines of its document and page whose value is
   equal in comparison form (``normal_value``, applied to both sides with the key line's
   kind): phone - digits, keypad letters as digits, a parenthesised full number after a
   vanity number on its own, a leading country 1 dropped; email - lower case; website -
   lower case without scheme, ``www.`` and trailing slash or period; mailing address -
   letters and digits only. These are its **candidates**.
3. **Outcome per appearance**, in this order (each key line is used at most once):
   a. no candidate - **not in key** (an extra contact: wrong value, a fax, a form number);
   b. a candidate with ``boilerplate=no``, the same kind and the same purpose - **correct**;
   c. else a candidate with ``boilerplate=no`` - **wrong kind** (kinds differ) or **wrong
      purpose**;
   d. else only ``boilerplate=yes`` candidates - **boilerplate shown**;
   e. else (every ``boilerplate=no`` candidate already used) - **duplicate**.
4. **Missing.** A key line with ``boilerplate=no`` that no appearance used.
5. **Errors** = not in key + wrong kind + wrong purpose + boilerplate shown + duplicate +
   missing. An error belongs to the status of the key line it used or missed (for
   boilerplate shown: ``final`` when any of its boilerplate candidates is final; for not in
   key and duplicate: ``final``). **contact_errors** counts the final ones (the gate);
   ``contact_errors_draft`` the draft ones (lines waiting for owner answers), reported
   apart. Key lines read only from a page image are counted like any other line.
6. Per type (manifest ``type``: sbc, student, travel) and in total.
"""

import argparse
import csv
import json
import sys
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.recovery.contacts import normal_value
from app.schemas.contacts import Contact, ContactKind

ERRORS = (
    "not_in_key",
    "wrong_kind",
    "wrong_purpose",
    "boilerplate_shown",
    "duplicate",
    "missing",
)


@dataclass(frozen=True)
class KeyLine:
    n: int  # line number in the file (header = 1)
    doc: str
    page: int
    kind: str
    value: str
    purpose: str
    boilerplate: bool
    status: str


def load_keys(path: Path) -> list[KeyLine]:
    with path.open(newline="") as f:
        return [
            KeyLine(
                i + 2,
                r["doc"],
                int(r["page"]),
                r["kind"],
                r["value"],
                r["purpose"],
                r["boilerplate"].strip() == "yes",
                r["status"].strip(),
            )
            for i, r in enumerate(csv.DictReader(f, delimiter="\t"))
        ]


@dataclass(frozen=True)
class Appearance:
    doc: str
    page: int
    kind: str
    value: str
    purpose: str


def appearances(doc: str, shown: list[Contact]) -> list[Appearance]:
    out = []
    for c in shown:
        for page in sorted({e.page for e in c.evidence}):
            out.append(Appearance(doc, page, str(c.kind), c.value, str(c.purpose)))
    return out


def score(keys: list[KeyLine], shown: list[Appearance]) -> list[dict[str, Any]]:
    """One outcome line per appearance and per unused non-boilerplate key line."""
    used: set[int] = set()
    out: list[dict[str, Any]] = []
    for a in shown:
        cands = [
            k
            for k in keys
            if k.doc == a.doc
            and k.page == a.page
            and normal_value(ContactKind(k.kind), k.value)
            == normal_value(ContactKind(k.kind), a.value)
        ]
        free = [k for k in cands if not k.boilerplate and k.n not in used]
        exact = [k for k in free if k.kind == a.kind and k.purpose == a.purpose]
        line: KeyLine | None = None
        if not cands:
            outcome, status = "not_in_key", "final"
        elif exact:
            line, outcome = exact[0], "correct"
        elif free:
            line = free[0]
            outcome = "wrong_kind" if line.kind != a.kind else "wrong_purpose"
        elif all(k.boilerplate for k in cands):
            outcome = "boilerplate_shown"
            status = "final" if any(k.status == "final" for k in cands) else "draft"
        else:
            outcome, status = "duplicate", "final"
        if line is not None:
            used.add(line.n)
            status = line.status
        out.append(
            {
                "doc": a.doc,
                "page": a.page,
                "kind": a.kind,
                "value": a.value,
                "purpose": a.purpose,
                "outcome": outcome,
                "status": status,
                "key_line": line.n if line else (cands[0].n if cands else None),
            }
        )
    docs = {a.doc for a in shown} | {k.doc for k in keys}
    for k in keys:
        if k.doc in docs and not k.boilerplate and k.n not in used:
            out.append(
                {
                    "doc": k.doc,
                    "page": k.page,
                    "kind": k.kind,
                    "value": k.value,
                    "purpose": k.purpose,
                    "outcome": "missing",
                    "status": k.status,
                    "key_line": k.n,
                }
            )
    return out


def summary(lines: list[dict[str, Any]], keys: list[KeyLine]) -> dict[str, Any]:
    final = Counter(line["outcome"] for line in lines if line["status"] == "final")
    draft = Counter(line["outcome"] for line in lines if line["status"] != "final")
    return {
        "shown": sum(line["outcome"] != "missing" for line in lines),
        "correct": final["correct"] + draft["correct"],
        "key_lines": len(keys),
        "key_lines_shown_expected_final": sum(
            not k.boilerplate and k.status == "final" for k in keys
        ),
        "contact_errors": sum(final[e] for e in ERRORS),
        "contact_errors_draft": sum(draft[e] for e in ERRORS),
        "errors_final": {e: final[e] for e in ERRORS if final[e]},
        "errors_draft": {e: draft[e] for e in ERRORS if draft[e]},
    }


def main(argv: list[str]) -> int:
    from app.api.extract import contacts_of_pdf  # noqa: PLC0415 - heavy imports
    from evaluation.corpus import PUBLIC_MANIFEST  # noqa: PLC0415

    ap = argparse.ArgumentParser()
    ap.add_argument("corpus", type=Path, nargs="+")
    ap.add_argument("--keys", type=Path, required=True)
    ap.add_argument("--out", type=Path)
    args = ap.parse_args(argv)
    keys = load_keys(args.keys)
    manifest = json.loads(PUBLIC_MANIFEST.read_text())
    types = {
        d["sha256"]: d["type"]
        for d in manifest["documents"]
        if d["split"] == "validation" and any(d["sha256"].startswith(k.doc) for k in keys)
    }
    lines: list[dict[str, Any]] = []
    by_type: dict[str, list[dict[str, Any]]] = {}
    for sha, kind in sorted(types.items()):
        pdf = next((c / f"{sha}.pdf" for c in args.corpus if (c / f"{sha}.pdf").exists()), None)
        if pdf is None:
            raise SystemExit(f"missing PDF {sha[:8]}")
        prefix = next(k.doc for k in keys if sha.startswith(k.doc))
        shown = contacts_of_pdf(pdf.read_bytes())
        mine = [k for k in keys if k.doc == prefix]
        doc_lines = score(mine, appearances(prefix, shown))
        for line in doc_lines:
            line["type"] = kind
        lines += doc_lines
        by_type.setdefault(kind, []).extend(doc_lines)
    out = {
        "documents": len(types),
        **summary(lines, keys),
        "types": {
            t: summary(ls, [k for k in keys if any(x["doc"] == k.doc for x in ls)])
            for t, ls in sorted(by_type.items())
        },
    }
    print(json.dumps(out, indent=1))
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(lines, indent=1))
    return 1 if out["contact_errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
