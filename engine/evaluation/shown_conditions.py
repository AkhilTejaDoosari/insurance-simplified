"""M1, hidden conditions (evidence-integrity audit 2026-12-11, boundary B3): verified facts
the web shows with a condition that neither their printed words nor their shown plain line
carries. Reported per type beside coverage; the frozen scorers are untouched.

    uv run python -m evaluation.shown_conditions RUN_DIR [RUN_DIR ...] --type PREFIX=student ...
        [--default-type sbc]

Reads each run's saved extractions only: no model call, no PDF. A fact counts when the web
shows it VERIFIED (``faithful_rewrites.web_keeps_verified``) and one of its
``semantics.conditions`` is not inside its printed words (``Extraction.printed``). Its
shown line is the engine-checked ``Extraction.plain`` line. A condition is carried when its
letters and digits appear, in order, inside the text (spacing and punctuation ignored).

A condition is MATERIAL (owner 2026-12-11) when it limits or changes the value: a cap on
visits, days or amounts, prior authorization or a referral, a waiting period, an exclusion, a
network-only restriction, an age or person band, a deductible or "subject to" rule. It is NOT
MATERIAL only on positive evidence: it repeats the shown column, network, label or value, it
is formatting, or every sentence of it only adds or explains ("Includes retail clinics.",
"benefits available", "without a referral"), or it only explains the row already shown
(owner 2026-12-11, printed templates tied to their row: "they don't count toward the
out-of-pocket limit" on the out-of-pocket exclusions row; the family out-of-pocket note when
the value shows both a person and a family amount; "This plan does not have an out-of-pocket
limit" on "Not Applicable"; a "----none----" placeholder). Anything else is material (fail-closed,
``rule == "default"``). Not-material notes are still shown where possible but never block
Verified; the invariant ("Verified shown without its material condition" = 0) counts material
only.

Engine view (RUN_DIR) reads the saved extractions. Web view (``--web-rows FILE``) reads the
rows ``web/scripts/shown-conditions/run.ts`` writes after the web's own read-back (D-104),
with what each surface (card, compare, chat, export) shows, and classifies them here: one
classifier for both views.
"""

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

from app.schemas.extraction import Extraction
from app.schemas.facts import FactState
from evaluation.faithful_rewrites import web_keeps_verified


def _letters(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def carried(condition: str, text: str) -> bool:
    c = _letters(condition)
    return not c or c in _letters(text)


_SENTENCE = re.compile(r"(?<=[.!?;])\s+(?=[A-Z(])")
_DASH = r"[\s\-\u2010-\u2015]*"
# Words that name a thing rather than limit this value, removed before the rules run.
_NAMES = re.compile(
    rf"\bout{_DASH}of{_DASH}pocket\s+limits?|\bpages?\s+\d+"
    r"|\bwithout (?:a |an )?(?:referral|permission|prior authori[sz]ation)\b",
    re.IGNORECASE,
)
_RULES: list[tuple[str, re.Pattern[str]]] = [
    (name, re.compile(pattern, re.IGNORECASE))
    for name, pattern in [
        (
            "number",
            r"\d|\b(?:once|twice|one|two|three|four|five|six|seven|eight|nine|ten|eleven"
            r"|twelve|fifteen|twenty|thirty|fifty|hundred)\b",
        ),
        (
            "limit",
            r"\b(?:limit(?:s|ed)?|maximum|max|minimum|up to|lifetime|only)\b"
            r"|\bper (?:visit|day|year|calendar year|benefit period|admission|stay|person)\b",
        ),
        (
            "authorization",
            r"\b(?:pre|prior)[\s-]?(?:authori[sz]|approv|certif)|\bauthori[sz]ation\b"
            r"|\breferral\b",
        ),
        ("waiting", r"\bwaiting\b"),
        ("person", r"\b(?:age[sd]?|child(?:ren)?|dependents?|spouse|family|individual)\b"),
        (
            "exclusion",
            r"\b(?:not covered|no coverage|exclud\w*|exclusions?|except|unless|not payable"
            r"|penalty|reduced|waived?|otherwise|in lieu of|responsible for|may have to pay"
            r"|(?:does|do|did) not (?:apply|count)|(?:doesn|don|aren|isn)['\u2019]?t"
            r"(?! have to))\b",
        ),
        (
            "deductible",
            r"\bsubject to\b|\bafter (?:the )?(?:\w+ )?deductible"
            r"|\bup to the (?:\w+ )?deductible amount|\bmay apply\b",
        ),
        (
            "network",
            rf"\b(?:in|out{_DASH}of|non){_DASH}network\b[^.]*\b(?:only|not covered|applies)\b"
            r"|\bnetwork (?:providers? )?only\b",
        ),
    ]
]
# A sentence that only adds or explains (positive evidence; checked after the rules).
_INFORMATIONAL = re.compile(
    r"^(?:includes|including)\b|\bbenefits? (?:are )?available\b|\bmay include\b"
    r"|\b(?:is|are) included with\b|\byou can see\b|\byou don['\u2019]?t have to\b"
    r"|\bthis plan uses a provider network\b|\byou will pay (?:less|the most)\b"
    r"|\bis the most you could pay\b|\bask your provider\b|\bcheck with your provider\b",
    re.IGNORECASE,
)
_COST_WORDS = frozenset(
    "copay copayment copays coinsurance per visit the of cost costs charge charges you pay "
    "your a an and or for is after".split()
)
_NETWORK_WORDS = frozenset(
    "in out of network networks provider providers preferred participating non tier level "
    "you will pay the least most more less plan".split()
)
_NETWORK_NAMED = re.compile(r"\bnetwork\b|\bpreferred\b|\bparticipating\b|\btier\b", re.I)


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", text.lower())


# Owner 2026-12-11 (1a): a sentence that only explains or repeats the row already shown.
# Each is a printed SBC template (compared on letters and digits only) AND tied to the row
# it explains; the same words on another row, or beside a value they do not explain, are
# judged by the rules as before.
_OOP = "outofpocketlimit"
_NOT_COUNTED = re.compile(
    r"^(?:eventhough)?youpaythese(?:expenses)?theydo(?:nt|not)counttowardtheoutofpocketlimit$"
)
_FAMILY_OOP = re.compile(
    r"^ifyouhaveotherfamilymembersin(?:this|the)plantheyhavetomeettheirownoutofpocketlimits"
    r"untiltheoverallfamilyoutofpocketlimithasbeenmet$"
)
_NO_OOP = re.compile(r"^thisplandoesnothaveanoutofpocketlimit(?:onyourexpenses)?$")
_NOT_APPLICABLE = frozenset({"notapplicable", "na", "none"})
_PERSON_AMOUNT = re.compile(r"\b(?:individual|person|member|self|single)\b", re.IGNORECASE)
# A sub-row label followed by a "----none----" placeholder; the label itself must name no
# restriction (a rule matching the label keeps the sentence material).
_PLACEHOLDER = re.compile(r"^(?P<label>[A-Za-z /&]{0,40}?)\s*-{3,}\s*none\s*-{3,}\.?$", re.I)


def _explains_shown(sentence: str, label: str, value: str) -> bool:
    s, lab, val = _letters(sentence), _letters(label), _letters(value)
    if m := _PLACEHOLDER.match(sentence.strip()):
        return not any(rule.search(m["label"]) for _, rule in _RULES)
    if _NOT_COUNTED.match(s):
        return f"notincludedinthe{_OOP}" in lab
    if _FAMILY_OOP.match(s):
        both = "family" in value.lower() and _PERSON_AMOUNT.search(value) is not None
        return _OOP in lab and both and len(re.findall(r"\$\s?\d", value)) >= 2
    if _NO_OOP.match(s):
        return _OOP in lab and val in _NOT_APPLICABLE
    return False


def materiality(
    condition: str, *, column: str = "", label: str = "", value: str = ""
) -> tuple[bool, str]:
    """(material, rule). Not material: ``repeats_shown``, ``network_repeat``, ``formatting``,
    ``informational``. Material: the first rule a sentence matches, else ``default``."""
    c = _letters(condition)
    if not c:
        return False, "formatting"
    if any(s and c in _letters(s) for s in (column, label, value)):
        return False, "repeats_shown"
    words = _words(condition)
    if all(w in _NETWORK_WORDS for w in words) and _NETWORK_NAMED.search(column):
        return False, "network_repeat"
    if all(w in _COST_WORDS for w in words):
        return False, "formatting"
    default = False
    for sentence in _SENTENCE.split(condition.strip()):
        if _explains_shown(sentence, label, value):
            continue
        text = _NAMES.sub(" ", sentence).strip()
        hit = next((name for name, rule in _RULES if rule.search(text)), None)
        if hit:
            return True, hit
        if not _INFORMATIONAL.search(text) and not all(w in _COST_WORDS for w in _words(text)):
            default = True
    return (True, "default") if default else (False, "informational")


def _tier(tier: str) -> str:
    return "" if tier in ("any", "unspecified") else tier.replace("_", " ")


def count(x: Extraction) -> Counter[str]:
    """One extraction's counts: verified_shown, with_condition (a condition outside the
    printed words), line_carries / line_omits / no_line, hidden (= line_omits + no_line);
    with_material and hidden_material for MATERIAL conditions only (the invariant)."""
    c: Counter[str] = Counter()
    levels = {lv.id: lv.name or "" for lv in x.plan_levels}
    for f in x.facts:
        printed = (x.printed or {}).get(f.id)
        if f.state is not FactState.VERIFIED or printed is None or not f.evidence:
            continue
        if not web_keeps_verified(printed.text, f.value):
            continue
        c["verified_shown"] += 1
        outside = [k for k in f.semantics.conditions if not carried(k, printed.text)]
        if not outside:
            continue
        c["with_condition"] += 1
        line = (x.plain or {}).get(f.id)
        if not line:
            c["no_line"] += 1
        elif all(carried(k, line) for k in outside):
            c["line_carries"] += 1
        else:
            c["line_omits"] += 1
        q = f.qualifiers
        column = " ".join(
            filter(
                None, [levels.get(q.plan_level_id or ""), q.covered_person, _tier(q.network_tier)]
            )
        )
        material = [
            k
            for k in outside
            if materiality(k, column=column, label=f.benefit_label, value=printed.text)[0]
        ]
        if material:
            c["with_material"] += 1
            if not line or not all(carried(k, line) for k in material):
                c["hidden_material"] += 1
    c["hidden"] = c["no_line"] + c["line_omits"]
    return c


def run_counts(run: Path, types: dict[str, str], default: str = "") -> dict[str, Any]:
    by_type: dict[str, Counter[str]] = {}
    for path in sorted((run / "extractions").glob("*.json")):
        t = next((t for p, t in types.items() if path.stem.startswith(p)), default)
        x = Extraction.model_validate_json(path.read_text())
        by_type.setdefault(t, Counter()).update(count(x))
    return {t: dict(c) for t, c in sorted(by_type.items())}


SURFACES = ("card", "compare", "chat", "export")


def web_counts(rows: list[dict[str, Any]]) -> dict[str, dict[str, dict[str, int]]]:
    """Per run and type, from run.ts rows (one per value VERIFIED after read-back; each
    condition outside the printed words carries ``shown``: surface -> carried there)."""
    out: dict[str, dict[str, Counter[str]]] = {}
    for r in rows:
        c = out.setdefault(r["run"], {}).setdefault(r["type"], Counter())
        c["verified_after_read_back"] += 1
        material = []
        for k in r["conditions"]:
            is_material, rule = materiality(
                k["text"], column=r["column"], label=r["label"], value=r["value"]
            )
            k["material"], k["rule"] = is_material, rule
            c[f"conditions_{'material' if is_material else 'not_material'}_{rule}"] += 1
            if is_material:
                material.append(k)
        if material:
            c["facts_with_material"] += 1
        elif r["conditions"]:
            c["facts_with_only_not_material"] += 1
        for s in SURFACES:
            if any(not k["shown"][s] for k in material):
                c[f"hidden_material_{s}"] += 1
    return {run: {t: dict(sorted(c.items())) for t, c in by.items()} for run, by in out.items()}


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", type=Path, nargs="*")
    ap.add_argument("--web-rows", type=Path, help="rows from web/scripts/shown-conditions/run.ts")
    ap.add_argument("--type", action="append", default=[], help="PREFIX=sbc|student|travel")
    ap.add_argument("--default-type", default="", help="type of a document no prefix names")
    args = ap.parse_args(argv)
    types = dict(t.split("=", 1) for t in args.type)
    if args.web_rows:
        rows = json.loads(args.web_rows.read_text())
        print(json.dumps(web_counts(rows), indent=1))
    for run in args.runs:
        print(run.name, json.dumps(run_counts(run, types, args.default_type)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
