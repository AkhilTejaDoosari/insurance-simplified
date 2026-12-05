"""Category check on SBCs (owner, 2026-12-05): is every category the engine gives an SBC
fact right?

    uv run python -m evaluation.score_categories --keys sbc_cells.tsv --pdfs CORPUS \\
        --saved RUN [--out FILE]

The SBCs are the documents keyed in ``sbc_cells.tsv``; each goes through ``extract_pdf``
replayed from saved model replies only (``evaluation.score_brochures.replay``, never a
model call), then through the comparison (``app.compare.compare``) alone, one plan per
printed plan level. Two categories are judged per fact: the fact's own ``category_key``
(the dashboard's) and the category of the comparison row that holds it.

Expected categories (frozen 2026-12-05, written before the change was scored)
-----------------------------------------------------------------------------
``EXPECTED``: an SBC form row name (the uniform SBC template's questions, its rows under
each "common medical event", and the excluded / other covered services the corpus SBCs
list) -> the categories that are right for it. An empty set: any category is wrong. The
frozen table also held six wordings printed by one plan only; they stay with the private
outputs, not here (no fact with a category matched them).

Matching rules (frozen with the table)
--------------------------------------
1. **Row name.** The fact's label without its group heading: when ``Fact.group_heading``
   is set and the label's words (``norm``) start with the heading's words, the words
   after it; else the whole label. A "†" is dropped.
2. **Table entry.** The entry whose words (``norm``) equal the row name's, else the
   longest entry whose words are the first words of the row name ("Chiropractic care
   (limited to 20 visits ...)" -> "Chiropractic care").
3. **Outcome** for every fact with a category: ``right`` (the category is in the entry's
   set), ``wrong`` (it is not), ``unjudged`` (no entry - listed for review). Required:
   0 wrong.
4. **Gained per target row**: facts whose category equals the target's key, by target
   entry, all states and verified only.

Prints counts; ``--out`` writes every categorised fact with its outcome (doc prefix,
label, state, both categories) - derived document data, keep it outside git.
"""

import argparse
import csv
import json
import sys
from collections import Counter
from pathlib import Path
from typing import Any

from app.reconcile.layout import norm

EXPECTED: dict[str, frozenset[str]] = {
    k: frozenset(v.split()) if v else frozenset()
    for k, v in {
        # the form's questions (page 1)
        "What is the overall deductible?": "ded",
        "What is the out-of-pocket limit for this plan?": "oop",
        "What is the out-of-pocket limit for this plan? Per participant:": "oop",
        "What is the out-of-pocket limit for this plan? Per family:": "oop",
        "What is not included in the out-of-pocket limit?": "",
        "Are there services covered before you meet your deductible?": "",
        "Are there other deductibles for specific services?": "",
        "Will you pay less if you use a network provider?": "",
        "Do you need a referral to see a specialist?": "",
        "Do I need a referral to see a specialist?": "",
        "Per participant:": "",
        "Per family:": "",
        # If you visit a health care provider's office or clinic
        "Primary care visit to treat an injury or illness": "doc",
        "Specialist visit": "spec",
        "Preventive care/screening/immunization": "",
        "Preventive care/ screening/ immunization": "",
        "Telehealth": "",
        # If you have a test
        "Diagnostic test (x-ray, blood work)": "",
        "Diagnostic test (xray, blood work)": "",
        "Imaging (CT/PET scans, MRIs)": "",
        # If you need drugs to treat your illness or condition
        "Generic drugs": "rx",
        "Generic drugs (Tier 1)": "rx",
        "Tier 1": "",
        "Tier 2": "",
        "Tier 3": "",
        "Tier 4": "",
        "Preferred brand drugs": "",
        "Non-preferred brand drugs": "",
        "Non-preferred drugs": "",
        "Specialty drugs": "",
        "Preventive drugs": "",
        # If you have outpatient surgery / If you have a hospital stay
        "Facility fee": "",
        "Facility fee (e.g., ambulatory surgery center)": "",
        "Facility fee (e.g., hospital room)": "hosp",
        "Physician/surgeon fees": "",
        # If you need immediate medical attention
        "Emergency room care": "er",
        "Emergency medical transportation": "ambulance",
        "Urgent care": "urgent",
        # If you need mental health, behavioral health, or substance abuse services
        "Outpatient services": "mh",
        "Inpatient services": "mh",
        "Mental/Behavioral health outpatient services": "mh",
        "Mental/Behavioral health inpatient services": "mh",
        "Substance use disorder outpatient services": "mh",
        "Substance use disorder inpatient services": "mh",
        # If you are pregnant
        "Office visits": "mat",
        "Childbirth/delivery professional services": "mat",
        "Childbirth/delivery facility services": "mat",
        # If you need help recovering or have other special health needs
        "Home health care": "",
        "Rehabilitation services": "pt",
        "Habilitation services": "pt",
        "Physical/Occupational therapy": "pt",
        "Skilled nursing care": "",
        "Skilled nursing facility care, including rehabilitation": "",
        "Durable medical equipment": "",
        "Hospice services": "",
        "Speech therapy": "",
        "Occupational therapy": "pt",
        # If your child needs dental or eye care
        "Children's eye exam": "vision",
        "Children's glasses": "vision",
        "Children's eyewear": "vision",
        "Glasses for a child": "vision",
        "Children's dental check-up": "dent",
        # Excluded services & other covered services
        "Abortion": "",
        "Acupuncture": "",
        "Adult Orthodontia": "dent",
        "Alternative Medicine": "",
        "Bariatric surgery": "",
        "Care when traveling outside the U.S.": "",
        "Chiropractic care": "chiro",
        "Cosmetic surgery": "",
        "Custodial Care": "",
        "Dental care": "dent",
        "Dental Check-up": "dent",
        "Dental Services": "dent",
        "Hearing aids": "",
        "Infertility treatment": "",
        "Long-term care": "",
        "Newborn Care": "",
        "Non-emergency care when traveling": "",
        "Non-network dental check-up": "dent",
        "Non-network eye exam and/or glasses": "vision",
        "Out-of-network providers": "",
        "Private-duty nursing": "",
        "Private duty nursing": "",
        "Reconstruction Surgery": "",
        "Routine eye care": "vision",
        "Routine Eye Exams for Adults": "vision",
        "Routine foot care": "",
        "Services that are experimental or investigational, or not medically necessary": "",
        "Weight loss": "",
        "Weight loss programs": "",
    }.items()
}

# the owner's target rows (2026-12-05): entry -> the key it must gain
TARGETS: dict[str, str] = {
    "What is the overall deductible?": "ded",
    "What is the out-of-pocket limit for this plan?": "oop",
    "Emergency room care": "er",
    "Urgent care": "urgent",
    "Primary care visit to treat an injury or illness": "doc",
    "Specialist visit": "spec",
    "Generic drugs": "rx",
    "Generic drugs (Tier 1)": "rx",
    "Emergency medical transportation": "ambulance",
}


def _words(text: str) -> list[str]:
    return [t for w in text.replace("†", " ").split() if (t := norm(w))]


def row_name(label: str, heading: str | None) -> list[str]:
    """Rule 1: the label's words after its group heading."""
    words, head = _words(label), _words(heading or "")
    if head and words[: len(head)] == head and len(words) > len(head):
        return words[len(head) :]
    return words


_ENTRIES = sorted(((tuple(_words(k)), k) for k in EXPECTED), key=lambda e: -len(e[0]))


def entry_of(label: str, heading: str | None) -> str | None:
    """Rule 2: the table entry for a fact's row name."""
    row = tuple(row_name(label, heading))
    joined = "".join(row)
    for words, k in _ENTRIES:
        if "".join(words) == joined:
            return k
    for words, k in _ENTRIES:
        if row[: len(words)] == words:
            return k
    return None


def judge(label: str, heading: str | None, key: str) -> tuple[str, str | None]:
    """Rule 3: right / wrong / unjudged, and the entry."""
    entry = entry_of(label, heading)
    if entry is None:
        return "unjudged", None
    return ("right" if key in EXPECTED[entry] else "wrong"), entry


def main(argv: list[str]) -> int:
    from app.compare import compare  # noqa: PLC0415 - heavy imports
    from app.reconcile.layout import read_layouts  # noqa: PLC0415
    from app.recovery.present import page_text  # noqa: PLC0415
    from app.schemas.comparison import CompareDocument, CompareRequest  # noqa: PLC0415
    from app.schemas.facts import FactState  # noqa: PLC0415
    from evaluation.score_brochures import replay  # noqa: PLC0415
    from evaluation.score_grouping import plans_of  # noqa: PLC0415

    ap = argparse.ArgumentParser()
    ap.add_argument("--keys", type=Path, required=True, help="sbc_cells.tsv")
    ap.add_argument("--pdfs", type=Path, required=True, help="folder with <sha256>.pdf")
    ap.add_argument("--saved", type=Path, required=True, help="run folder with model-cache/")
    ap.add_argument("--out", type=Path)
    args = ap.parse_args(argv)
    with args.keys.open(newline="") as f:
        prefixes = sorted({r["doc"] for r in csv.DictReader(f, delimiter="\t")})
    pdfs: list[Path] = sorted(args.pdfs.glob("*.pdf"))
    shas = [p.stem for p in pdfs if any(p.stem.startswith(x) for x in prefixes)]
    if len(shas) != len(prefixes):
        raise SystemExit(f"{len(prefixes)} keyed SBCs, {len(shas)} PDFs found")
    outcomes: dict[str, Counter[str]] = {"fact": Counter(), "row": Counter()}
    gained: dict[str, Counter[str]] = {t: Counter() for t in TARGETS}
    kinds: Counter[str] = Counter()
    lines: list[dict[str, Any]] = []
    for sha in shas:
        x = replay(args.pdfs, args.saved, [sha])[sha]
        kinds[x.document_class.kind.value if x.document_class else "none"] += 1
        pages = [page_text(lay) for lay in read_layouts((args.pdfs / f"{sha}.pdf").read_bytes())]
        plans = plans_of(x, sha[:8])
        comparison = compare(
            CompareRequest(documents=[CompareDocument(extraction=x, pages=pages)], plans=plans)
        )
        row_of = {
            f.id: r.category_key for r in comparison.rows for fs in r.details.values() for f in fs
        }
        for f in x.facts:
            entry = entry_of(f.benefit_label, f.group_heading)
            if entry in TARGETS and f.category_key == TARGETS[entry]:
                gained[entry]["all"] += 1
                gained[entry]["verified"] += f.state is FactState.VERIFIED
            for kind, key in (("fact", f.category_key), ("row", row_of.get(f.id))):
                if not key:
                    continue
                outcome, _ = judge(f.benefit_label, f.group_heading, key)
                outcomes[kind][outcome] += 1
                lines.append(
                    {
                        "doc": sha[:8],
                        "kind": kind,
                        "label": f.benefit_label,
                        "group_heading": f.group_heading,
                        "entry": entry,
                        "state": f.state.value,
                        "category": key,
                        "outcome": outcome,
                    }
                )
    out = {
        "documents": len(shas),
        "document_kinds": dict(kinds),
        "fact_category": dict(sorted(outcomes["fact"].items())),
        "row_category": dict(sorted(outcomes["row"].items())),
        "gained_fact_category": {t: dict(c) for t, c in gained.items()},
    }
    print(json.dumps(out, indent=1))
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(lines, indent=1))
    return 1 if outcomes["fact"]["wrong"] else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
