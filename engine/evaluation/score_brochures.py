"""Score the engine's brochure facts against the brochure answer keys (P3).

    uv run python -m evaluation.score_brochures CORPUS_DIR --keys brochure_cells.tsv \\
        --saved RUN_DIR [--out FILE]

Replays the public validation brochures (student + travel) that have key lines through
the real ``/v1/extract`` code path from a saved run's model replies only (Claude's, and
Gemini's for the batches no Claude reply answers) (``RUN_DIR``
holds ``model-cache``, as written by ``evaluation.brochure_run``): every model answers
from the saved replies, a reply that was never saved stays unanswered - **this module
never calls a model.** Every provider is priced 0 and the engine's spend cap is set to 0
in this process (nothing can cost money; owner rule 2026-11-29: no model call without a
cap). To judge facts that have no saved judgment, run ``ENGINE_SPEND_CAP_USD=0
brochure_run --reader saved-claude --judge groq --saved RUN_DIR`` first (free Groq, D-045).

Prints aggregates only (the scorecard table and JSON counts), never document text.
``--out`` writes one line per fact and per key line with its outcome: derived document
data, keep it outside git.

Key file (``brochure_cells.tsv``, conventions in the keys' ``brochure_review.md``): one
line per printed value - doc, page, section, row_label, plan, person, network, value,
basis (one entry per ``$`` or ``%`` in value, ``|``-separated), kind, expected.

Matching rules (frozen 2026-11-29, written before any result was scored)
-----------------------------------------------------------------------
All text comparisons use ``norm`` (lower case; letters, digits, ``$`` and ``%`` only).
"Contains" below means: one string contains the other and the shorter has >= 4 characters.

1. **Page.** A fact meets the key lines of its document on its evidence page(s).
2. **Label** (the SBC matcher's rule, plus the printed heading the engine prepends to a
   row label): equal; or one is a prefix of the other covering >= 60% of it (shorter
   >= 6 characters); or the fact's label ends with the key's row label (shorter >= 6:
   the engine joins a printed heading before the row); or the key's row label ends with
   the fact's label (shorter >= 6); or one of these holds for the key's section + row
   label. Lines that pass 1 and 2 are the fact's **candidates**; none = **unkeyed**.
3. **Value.** amount: the fact's number equals a ``$`` amount printed in the key value
   ("no charge" counts as 0); percent: a ``%`` number; count / days: any whole number
   printed in it; covered / text: the fact's quote and the key value contain each other.
   A not-covered fact needs no value match (its key line must be ``kind=not_covered``).
   Candidates exist but none matches the value = **wrong value**.
4. **Plan level** (``qualifiers.plan_level_id`` -> ``Extraction.plan_levels`` name). Key
   plan empty, or "... (not mapped ...)": the fact names no level. Key plan "... (one
   cell spans both)": any level, or none. Any other key plan (a level, or "option (as
   indicated on the declaration)"): the fact names a level whose name and the key plan
   are prefixes of each other. Otherwise **wrong plan level**.
5. **Person.** Key person empty: the fact names no ``qualifiers.covered_person``. Key
   person set: ``covered_person`` and the key person contain each other (shorter >= 3);
   or the key person is printed in the fact's label or quote; or the key person names an
   individual ("person", "insured", "adult", "individual") / a family ("family") and
   ``qualifiers.person_level`` says the same. Otherwise **wrong person** (a missing person
   is a wrong person: the value is shown without it).
6. **Network** (only when the key's network is set). The key network names a tier
   ("out-of-network" / "out-network" -> out of network; "in-network" / "PPO" -> in
   network) and ``qualifiers.network_tier`` is that tier; or the key network and the
   fact's printed column header contain each other; or the key network is printed in the
   fact's label, quote or condition. Otherwise **wrong network**.
7. **Expected outcome and basis** (lines passing 1-6). ``expected=conflicting``: only the
   conflicting state is right - a verified (or not covered) fact is false verified.
   Otherwise the key basis entry of the matched amount (its position among the key
   value's ``$``/``%`` amounts; a single entry applies to all) maps through the keys
   README table: ``per_period`` -> ``per_period_of_coverage``, ``per_lifetime`` ->
   ``lifetime``, the other contract values as named (``per_incident`` from keys
   ``cb468d4``: per illness and injury together). A mapped basis is right when the fact
   gives it or ``not_stated`` (never a wrong claim). Key bases the contract cannot hold -
   ``per_service``, ``per_occurrence``, ``per_night``, ``per_month``, ``per_condition``,
   ``per_item`` - are right only as couldn't confirm or ``not_stated``; any other basis is
   wrong (owner rule, 2026-11-29; ``per_condition`` is not ``per_incident``).
   ``unclear``: only couldn't confirm is right - any verified basis is wrong.
   ``conflicting`` is not a basis: a contradiction is scored through
   ``expected=conflicting``; a basis entry that reads ``conflicting`` scores like
   ``unclear`` (owner, 2026-11-29). A key value the README table does not list:
   **unscored** (counted, not decided). No entry (covered / text / count / days facts, or
   ``-``): not scored on basis (counted as ``basis_not_keyed``).
   A wrong basis, an ``unclear`` key basis or ``expected=conflicting`` = **wrong basis**.
   (Until the owner's rule of 2026-11-29, ``per_condition``, ``per_item`` and
   ``conflicting`` were left unscored as owner questions.)
8. **Choice.** When several candidates pass 1-6 the fact is correct if any one of them
   is; else unscored if any is; else the first one's error. The error reported is the
   first rule a fact fails, in the order value, plan level, person, network, basis.

Outcome of a shown fact (verified or not covered - both carry two keys): **correct**,
**false verified** (wrong value / plan level / person / network / basis, or a not-covered
fact whose candidates are none ``kind=not_covered``), **unscored** or **unkeyed**.
Couldn't-confirm and conflicting facts are counted; they mark the key lines they meet
(rules 1-2 and, where the quote has an amount or words to compare, 3).

**Core recall** = key lines with ``expected=printed_value`` shown correct (verified, or
not covered for a ``kind=not_covered`` line) over all such key lines, unscored lines left
out of both. Lines whose basis is ``unclear`` stay in the denominator (they can never be
shown Verified, so core recall stays below 100% by design). This is the **old definition**
(P3); it is still printed beside the owner's.

**Core recall, owner definition** (frozen 2026-11-29, written before any result was
measured with it; owner answer 1 of 2026-11-29), printed next to the old one every time:

* **Denominator:** key lines with ``expected=printed_value`` except premium lines
  (``kind=premium``, the ``per_month`` rate lines): premiums are "Not now" in
  ``docs/v2/scope.md``. Unscored lines are left out of both, as before.
* **Hit:** a line shown correct (as above), **or** a line whose key basis is ``unclear``
  (every ``|`` entry ``unclear``) shown Couldn't confirm - a couldn't-confirm fact meets it
  (rules 1-2, and 3 where the quote can be compared) and no shown fact scores it false
  verified. Couldn't confirm is the only right answer for such a line (rule 7). A line
  with no fact at all is a miss.

9. **Draft key lines** (``status=draft``, unreviewed; direction only, never official):
   two conventions of how the drafts were written, so their numbers compare with the
   final keys'. A fact that names no plan level matches a key plan its printed column
   header names (the column is what the page and the web show); and a text fact's quote
   equal to the key value matches however short ("Yes", "10"). Final lines: unchanged.
"""

import argparse
import csv
import json
import re
import sys
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from app.reconcile.layout import norm
from app.schemas.extraction import Extraction
from app.schemas.facts import FactState, NetworkTier, PersonLevel

# keys README "Basis vocabulary and the engine contract"
TO_CONTRACT = {
    "not_stated": "not_stated",
    "per_year": "per_year",
    "per_visit": "per_visit",
    "per_day": "per_day",
    "per_trip": "per_trip",
    "per_admission": "per_admission",
    # keys cb468d4 (owner 2026-11-29): "per illness/injury", "per injury or illness" - both
    # words; "per Injury" alone stays per_condition (can't hold)
    "per_incident": "per_incident",
    "per_period": "per_period_of_coverage",
    "per_lifetime": "lifetime",
}
# key bases the contract cannot hold: right only as couldn't confirm or not_stated (owner)
NO_CONTRACT = frozenset(
    {"per_service", "per_occurrence", "per_night", "per_month", "per_condition", "per_item"}
)
UNCLEAR = "unclear"
CONFLICTING = "conflicting"  # not a basis: scored like unclear (owner, 2026-11-29)

ERRORS = (
    "wrong_value",
    "wrong_plan_level",
    "wrong_person",
    "wrong_network",
    "wrong_basis",
    "wrong_state",
)
SHOWN_STATES = (FactState.VERIFIED, FactState.NOT_COVERED)

DOLLAR = re.compile(r"\$\s?(\d[\d,]*(?:\.\d+)?)")
PERCENT = re.compile(r"(\d+(?:\.\d+)?)\s?%")
MONEY_OR_PERCENT = re.compile(r"\$\s?\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?\s?%")
WHOLE = re.compile(r"\d[\d,]*")
NO_CHARGE = re.compile(r"\bno charge\b", re.I)


@dataclass(frozen=True)
class KeyLine:
    doc: str
    page: int
    section: str
    row_label: str
    plan: str
    person: str
    network: str
    value: str
    basis: str
    kind: str
    expected: str
    line: int = 0  # line number in the key file (for the private per-line file only)
    status: str = "final"  # "draft": an unreviewed key line (direction only, rule 9)


def load_keys(path: Path) -> list[KeyLine]:
    with path.open(newline="") as f:
        return [
            KeyLine(
                r["doc"],
                int(r["page"]),
                r.get("section") or "",
                r["row_label"],
                r.get("plan") or "",
                r.get("person") or "",
                r.get("network") or "",
                r.get("value") or "",
                r.get("basis") or "",
                r.get("kind") or "",
                r.get("expected") or "printed_value",
                n,
                r.get("status") or "final",
            )
            for n, r in enumerate(csv.DictReader(f, delimiter="\t"), start=2)
        ]


@dataclass(frozen=True)
class Shown:
    """What the contract shows for one fact - read from ``Extraction`` only."""

    id: str
    state: str
    pages: tuple[int, ...]
    label: str
    quote: str = ""
    column: str = ""
    kind: str | None = None
    number: Decimal | None = None
    basis: str | None = None
    level: str | None = None  # the plan level's printed name
    person: str | None = None
    person_level: str = PersonLevel.UNSPECIFIED.value
    network_tier: str = NetworkTier.UNSPECIFIED.value
    condition: str = ""


def shown_facts(x: Extraction) -> list[Shown]:
    names = {lvl.id: lvl.name or lvl.id for lvl in x.plan_levels}
    out = []
    for f in x.facts:
        printed = x.printed.get(f.id)
        pages = tuple(dict.fromkeys(e.page for e in f.evidence)) or (
            (f.check_page,) if f.check_page else ()
        )
        q = f.qualifiers
        out.append(
            Shown(
                id=f.id,
                state=str(f.state),
                pages=pages,
                label=f.benefit_label,
                quote=printed.text if printed else "",
                column=printed.column_header if printed else "",
                kind=str(f.value.kind) if f.value else None,
                number=f.value.number if f.value else None,
                basis=str(f.value.basis) if f.value else None,
                level=names.get(q.plan_level_id, q.plan_level_id) if q.plan_level_id else None,
                person=q.covered_person,
                person_level=str(q.person_level),
                network_tier=str(q.network_tier),
                condition=" ".join([q.condition or "", *f.semantics.conditions]).strip(),
            )
        )
    return out


# --- rules 2-7 -----------------------------------------------------------------------


def _contains(a: str, b: str, shortest: int = 4) -> bool:
    short, long_ = sorted((a, b), key=len)
    return len(short) >= shortest and short in long_


def _label_pair(k: str, c: str) -> bool:
    if not k or not c:
        return False
    if k == c:
        return True
    short, long_ = sorted((k, c), key=len)
    if len(short) >= 6 and len(short) >= 0.6 * len(long_) and long_.startswith(short):
        return True
    return len(short) >= 6 and (c.endswith(k) or k.endswith(c))


def label_matches(key: KeyLine, label: str) -> bool:
    c = norm(label)
    return _label_pair(norm(key.row_label), c) or _label_pair(norm(key.section + key.row_label), c)


def _decimal(raw: str) -> Decimal | None:
    try:
        return Decimal(raw.replace(",", ""))
    except InvalidOperation:
        return None


def key_numbers(value: str, kind: str | None) -> list[Decimal]:
    if kind == "amount":
        found = [_decimal(m.group(1)) for m in DOLLAR.finditer(value)]
        if NO_CHARGE.search(value):
            found.append(Decimal(0))
    elif kind == "percent":
        found = [_decimal(m.group(1)) for m in PERCENT.finditer(value)]
    else:  # count, duration_days
        found = [_decimal(m.group(0)) for m in WHOLE.finditer(value)]
    return [d for d in found if d is not None]


def value_matches(key: KeyLine, f: Shown) -> bool:
    if f.state == FactState.NOT_COVERED:
        return True  # rule 3: its key line must be kind=not_covered (checked by the caller)
    if f.kind in ("amount", "percent", "count", "duration_days") and f.number is not None:
        return any(n == f.number for n in key_numbers(key.value, f.kind))
    if key.status == "draft" and norm(f.quote) and norm(f.quote) == norm(key.value):
        return True  # rule 9: a short printed text ("Yes", "10") equal to the key's
    return _contains(norm(f.quote), norm(key.value))


def plan_matches(key: KeyLine, f: Shown) -> bool:
    if key.status == "draft" and f.level is None and _column_names_plan(key.plan, f.column):
        return True  # rule 9: the printed column names the key's plan
    return _plan_matches(key, f)


def _column_names_plan(plan: str, column: str) -> bool:
    p, c = norm(plan), norm(column)
    return len(p) >= 3 and bool(c) and (c.startswith(p) or p in c)


def _plan_matches(key: KeyLine, f: Shown) -> bool:
    plan = key.plan.lower()
    if not plan or "not mapped" in plan:
        return f.level is None
    if "spans both" in plan:
        return True
    if f.level is None:
        return False
    k, lvl = norm(key.plan), norm(f.level)
    return bool(k and lvl) and (k.startswith(lvl) or lvl.startswith(k))


def _person_scope(person: str) -> str | None:
    p = person.lower()
    if "family" in p:
        return PersonLevel.FAMILY.value
    if any(w in p for w in ("person", "insured", "adult", "individual")):
        return PersonLevel.INDIVIDUAL.value
    return None


def person_matches(key: KeyLine, f: Shown) -> bool:
    if not key.person:
        return f.person is None
    k = norm(key.person)
    if f.person and _contains(k, norm(f.person), shortest=3):
        return True
    if k and (k in norm(f.label) or k in norm(f.quote)):
        return True
    scope = _person_scope(key.person)
    return scope is not None and f.person_level == scope


def _tier(network: str) -> str | None:
    n = norm(network)
    if "outofnetwork" in n or "outnetwork" in n:
        return NetworkTier.OUT_OF_NETWORK.value
    if "innetwork" in n or "ppo" in n:
        return NetworkTier.IN_NETWORK.value
    return None


def network_matches(key: KeyLine, f: Shown) -> bool:
    if not key.network:
        return True
    k = norm(key.network)
    tier = _tier(key.network)
    if tier is not None and f.network_tier == tier:
        return True
    if f.column and _contains(k, norm(f.column)):
        return True
    return any(k and k in norm(t) for t in (f.label, f.quote, f.condition))


def basis_entry(key: KeyLine, f: Shown) -> str | None:
    """The key basis of the fact's amount (rule 7), or None when the key gives none."""
    entries = [b.strip() for b in key.basis.split("|")] if key.basis.strip() else []
    if not entries or f.kind not in ("amount", "percent") or f.number is None:
        return None
    slots = []
    for m in MONEY_OR_PERCENT.finditer(key.value):
        t = m.group(0)
        is_pct = t.endswith("%")
        if is_pct == (f.kind == "percent"):
            slots.append(_decimal(re.sub(r"[$%\s]", "", t)))
        else:
            slots.append(None)
    idx = next((i for i, n in enumerate(slots) if n == f.number), None)
    if len(entries) == 1:
        entry = entries[0]
    elif idx is not None and idx < len(entries):
        entry = entries[idx]
    else:
        return None
    return None if entry in ("", "-") else entry


def basis_outcome(key: KeyLine, f: Shown) -> str:  # noqa: PLR0911 - one return per rule
    """'correct' | 'unscored' | 'unkeyed_basis' (correct, no key basis) | 'wrong_basis'."""
    if key.expected == "conflicting":
        return "wrong_basis"
    if f.state == FactState.NOT_COVERED:
        return "correct"
    entry = basis_entry(key, f)
    if entry is None:
        return "unkeyed_basis"
    if entry in (UNCLEAR, CONFLICTING):
        return "wrong_basis"
    if entry in NO_CONTRACT:
        return "correct" if f.basis == "not_stated" else "wrong_basis"
    want = TO_CONTRACT.get(entry)
    if want is None:
        return "unscored"  # a key value the README table does not list
    return "correct" if f.basis in (want, "not_stated") else "wrong_basis"


@dataclass
class FactScore:
    outcome: str  # correct | false_verified | unscored | unkeyed
    reason: str = ""  # the error (false verified) or the unlisted key basis (unscored)
    key: KeyLine | None = None
    note: str = ""
    basis_not_keyed: bool = False
    basis_not_stated_where_printed: bool = False


def candidates(keys: Iterable[KeyLine], f: Shown) -> list[KeyLine]:
    return [k for k in keys if k.page in f.pages and label_matches(k, f.label)]


def score_shown(keys: Sequence[KeyLine], f: Shown) -> FactScore:
    """Rules 1-8 for one verified or not-covered fact."""
    cands = candidates(keys, f)
    if not cands:
        return FactScore("unkeyed")
    if f.state == FactState.NOT_COVERED:
        nc = [k for k in cands if k.kind == "not_covered"]
        if not nc:
            return FactScore("false_verified", "wrong_state", cands[0])
        cands = nc
    steps = (value_matches, plan_matches, person_matches, network_matches)
    names = ("wrong_value", "wrong_plan_level", "wrong_person", "wrong_network")
    left = cands
    for step, name in zip(steps, names, strict=True):
        passed = [k for k in left if step(k, f)]
        if not passed:
            return FactScore("false_verified", name, left[0])
        left = passed
    outcomes = [(basis_outcome(k, f), k) for k in left]
    for want in ("correct", "unkeyed_basis"):
        for got, k in outcomes:
            if got == want:
                entry = basis_entry(k, f)
                printed = entry is not None and entry != "not_stated" and entry in TO_CONTRACT
                return FactScore(
                    "correct",
                    key=k,
                    basis_not_keyed=got == "unkeyed_basis",
                    basis_not_stated_where_printed=printed and f.basis == "not_stated",
                )
    for got, k in outcomes:
        if got == "unscored":
            return FactScore("unscored", f"key_basis_not_listed:{basis_entry(k, f)}", k)
    _, k = outcomes[0]
    why = "expected_conflicting" if k.expected == "conflicting" else f"key {basis_entry(k, f)}"
    return FactScore("false_verified", "wrong_basis", k, note=why)


def _meets(key: KeyLine, f: Shown) -> bool:
    """A couldn't-confirm / conflicting fact meets a key line (rules 1-2, and 3 when it
    can be compared: an amount in its quote, else its words)."""
    if key.page not in f.pages or not label_matches(key, f.label):
        return False
    q = f.quote
    if not q:
        return True
    amounts = [_decimal(m.group(1)) for m in DOLLAR.finditer(q)]
    amounts += [_decimal(m.group(1)) for m in PERCENT.finditer(q)]
    found = [a for a in amounts if a is not None]
    if found:
        printed = set(key_numbers(key.value, "amount")) | set(key_numbers(key.value, "percent"))
        return any(a in printed for a in found)
    return _contains(norm(q), norm(key.value))


# --- documents and the scorecard -----------------------------------------------------


COLUMNS = (
    "verified",
    "correct",
    "false_verified",
    "couldnt_confirm",
    "not_covered",
    "conflicting",
    "wrong_basis",
    "wrong_plan_level",
    "wrong_person",
    "wrong_value",
    "wrong_network",
    "unscored",
    "unkeyed",
)


@dataclass
class DocScore:
    doc: str
    type: str
    counts: Counter[str] = field(default_factory=Counter)
    core_hit: int = 0  # old definition (P3)
    core_total: int = 0
    owner_hit: int = 0  # owner definition (2026-11-29): no premiums; unclear shown CC is right
    owner_total: int = 0
    facts: list[dict[str, Any]] = field(default_factory=list)  # private per-line file
    lines: list[dict[str, Any]] = field(default_factory=list)

    @property
    def core_recall(self) -> float | None:
        return round(self.core_hit / self.core_total, 4) if self.core_total else None

    @property
    def owner_recall(self) -> float | None:
        return round(self.owner_hit / self.owner_total, 4) if self.owner_total else None


PREMIUM = "premium"  # key kind of the per-month rate lines (premiums: "Not now", scope.md)


def unclear_line(k: KeyLine) -> bool:
    """Every basis entry of the key line is ``unclear``: only couldn't confirm is right."""
    entries = [b.strip() for b in k.basis.split("|")] if k.basis.strip() else []
    return bool(entries) and all(e == UNCLEAR for e in entries)


def owner_core(k: KeyLine, state: str) -> tuple[int, int]:
    """(hit, counted) of one key line under the owner's core-recall definition."""
    if k.expected != "printed_value" or state == "unscored" or k.kind == PREMIUM:
        return 0, 0
    hit = state == "correct" or (state == "couldnt_confirm" and unclear_line(k))
    return int(hit), 1


def score_document(
    doc: str, doc_type: str, keys: Sequence[KeyLine], shown: list[Shown]
) -> DocScore:
    s = DocScore(doc, doc_type)
    line_state: dict[KeyLine, str] = {}
    rank = ("correct", "false_verified", "unscored", "conflicting", "couldnt_confirm")

    def mark(k: KeyLine, state: str) -> None:
        old = line_state.get(k)
        if old is None or rank.index(state) < rank.index(old):
            line_state[k] = state

    for f in shown:
        if f.state in SHOWN_STATES:
            s.counts["verified" if f.state == FactState.VERIFIED else "not_covered"] += 1
            r = score_shown(keys, f)
            s.counts[r.outcome] += 1
            if r.outcome == "false_verified":
                s.counts[r.reason] += 1
            s.counts["basis_not_keyed"] += r.basis_not_keyed
            s.counts["basis_not_stated_where_printed"] += r.basis_not_stated_where_printed
            if r.key is not None and r.outcome != "unkeyed":
                mark(r.key, r.outcome)
            s.facts.append(_fact_row(doc, f, r))
        elif f.state in (FactState.COULDNT_CONFIRM, FactState.CONFLICTING):
            name = "couldnt_confirm" if f.state == FactState.COULDNT_CONFIRM else "conflicting"
            s.counts[name] += 1
            for k in keys:
                if _meets(k, f):
                    mark(k, name)
        else:
            s.counts[str(f.state)] += 1
    for k in keys:
        state = line_state.get(k, "missed")
        if k.expected == "printed_value" and state != "unscored":
            s.core_total += 1
            s.core_hit += state == "correct"
        hit, counted = owner_core(k, state)
        s.owner_hit += hit
        s.owner_total += counted
        s.lines.append({"line": k.line, "doc": doc, "page": k.page, "outcome": state})
    s.counts["key_lines"] = len(keys)
    s.counts["key_lines_unclear_basis"] = sum(UNCLEAR in k.basis.split("|") for k in keys)
    s.counts["key_lines_conflicting"] = sum(k.expected == "conflicting" for k in keys)
    return s


def _fact_row(doc: str, f: Shown, r: FactScore) -> dict[str, Any]:
    return {
        "doc": doc,
        "fact": f.id,
        "state": f.state,
        "page": f.pages[0] if f.pages else None,
        "label": f.label,
        "quote": f.quote,
        "number": None if f.number is None else str(f.number),
        "basis": f.basis,
        "level": f.level,
        "person": f.person,
        "person_level": f.person_level,
        "network_tier": f.network_tier,
        "outcome": r.outcome,
        "reason": r.reason,
        "note": r.note,
        "key_line": r.key.line if r.key else None,
    }


def total(scores: Iterable[DocScore], name: str, doc_type: str) -> DocScore:
    t = DocScore(name, doc_type)
    for s in scores:
        t.counts.update(s.counts)
        t.core_hit += s.core_hit
        t.core_total += s.core_total
        t.owner_hit += s.owner_hit
        t.owner_total += s.owner_total
    return t


def table(scores: Sequence[DocScore]) -> str:
    """The scorecard table (markdown): aggregates only."""
    heads = ("doc", "type", *COLUMNS, "core recall (old)", "core recall (owner)")
    rows = ["| " + " | ".join(heads) + " |", "|" + " --- |" * len(heads)]

    def ratio(hit: int, n: int, r: float | None) -> str:
        return f"{hit}/{n}" + (f" ({r:.0%})" if r is not None else "")

    for s in scores:
        recall = ratio(s.core_hit, s.core_total, s.core_recall)
        owner = ratio(s.owner_hit, s.owner_total, s.owner_recall)
        cells = [s.doc, s.type, *(str(s.counts[c]) for c in COLUMNS), recall, owner]
        rows.append("| " + " | ".join(cells) + " |")
    return "\n".join(rows)


def scorecard(scores: Sequence[DocScore]) -> list[DocScore]:
    """Per document, then per type, then all."""
    out = list(scores)
    for doc_type in sorted({s.type for s in scores}):
        out.append(total((s for s in scores if s.type == doc_type), f"all {doc_type}", doc_type))
    out.append(total(scores, "all", "student+travel"))
    return out


# --- replay ------------------------------------------------------------------------


def replay(corpus: Path, saved: Path, shas: Sequence[str]) -> dict[str, Extraction]:
    """Each document through ``extract_pdf`` from the saved replies only (no model call)."""
    import os  # noqa: PLC0415

    from app.api.extract import extract_pdf  # noqa: PLC0415 - heavy imports
    from app.parsing.base import sha256  # noqa: PLC0415
    from app.providers.anthropic import DEFAULT_MODEL as CLAUDE  # noqa: PLC0415
    from app.providers.google import DEFAULT_MODEL as GEMINI  # noqa: PLC0415
    from app.providers.groq import DEFAULT_MODEL as GROQ  # noqa: PLC0415
    from app.providers.nvidia import DEFAULT_MODEL as NEMOTRON  # noqa: PLC0415
    from app.recovery.cache import Cache  # noqa: PLC0415
    from app.recovery.policy import (  # noqa: PLC0415
        CloudAuthorization,
        CloudPolicy,
        DocumentClass,
    )
    from evaluation.brochure_run import SavedReplies  # noqa: PLC0415

    providers = frozenset({"anthropic", "groq", "nvidia", "google"})
    for p in providers:  # replays cost nothing
        os.environ[f"ENGINE_PRICE_{p.upper()}_IN"] = "0"
        os.environ[f"ENGINE_PRICE_{p.upper()}_OUT"] = "0"
    # saved replies only: a cap of 0 admits providers priced 0 - every one here, and none
    # of them can be called (SavedReplies never sends anything)
    os.environ["ENGINE_SPEND_CAP_USD"] = "0"
    policy = CloudPolicy(enabled_providers=providers, retention_reviewed=providers)
    cache = Cache(saved / "model-cache")
    claude = os.environ.get("ENGINE_ANTHROPIC_MODEL") or CLAUDE
    groq = os.environ.get("ENGINE_GROQ_MODEL") or GROQ
    out = {}
    for sha in shas:
        pdf = (corpus / f"{sha}.pdf").read_bytes()
        if sha256(pdf) != sha:
            raise SystemExit(f"hash mismatch {sha[:12]}")
        auth = CloudAuthorization(sha, DocumentClass.PUBLIC_CORPUS, providers, "score-replay")
        out[sha] = extract_pdf(
            pdf,
            "eval",
            auth,
            text_model=SavedReplies(claude, "anthropic"),
            policy=policy,
            cache=cache,
            text_provider="anthropic",
            judge=(SavedReplies(groq, "groq"), "groq"),
            backup_judge=(SavedReplies(NEMOTRON, "nvidia"), "nvidia"),
            # Gemini's saved replies for the batches no Claude reply answers (owner #22)
            fallback_text=(
                SavedReplies(os.environ.get("ENGINE_GOOGLE_MODEL") or GEMINI, "google"),
                "google",
            ),
        )
    return out


def main(argv: list[str]) -> int:
    from evaluation.corpus import PUBLIC_MANIFEST  # noqa: PLC0415

    ap = argparse.ArgumentParser()
    ap.add_argument("corpus", type=Path, help="folder with <sha256>.pdf")
    ap.add_argument("--keys", type=Path, required=True)
    ap.add_argument("--saved", type=Path, required=True, help="a run folder with model-cache/")
    ap.add_argument("--out", type=Path, help="per-fact and per-line outcomes (outside git)")
    args = ap.parse_args(argv)
    if not (args.saved / "model-cache").is_dir():
        print(f"--saved: no model-cache in {args.saved}")
        return 2
    keys = load_keys(args.keys)
    manifest = json.loads(PUBLIC_MANIFEST.read_text())
    docs = sorted(
        (
            d
            for d in manifest["documents"]
            if d["split"] == "validation"
            and d["type"] in ("student", "travel")
            and any(d["sha256"].startswith(k.doc) for k in keys)
        ),
        key=lambda d: (d["type"], d["sha256"]),
    )
    extractions = replay(args.corpus, args.saved, [d["sha256"] for d in docs])
    scores = []
    for d in docs:
        sha = d["sha256"]
        prefix = next(k.doc for k in keys if sha.startswith(k.doc))
        doc_keys = [k for k in keys if k.doc == prefix]
        scores.append(score_document(sha[:6], d["type"], doc_keys, shown_facts(extractions[sha])))
    card = scorecard(scores)
    print(table(card))
    print(
        json.dumps(
            {
                s.doc: {
                    **dict(sorted(s.counts.items())),
                    "core_recall": s.core_recall,
                    "core_old": [s.core_hit, s.core_total],
                    "core_owner": [s.owner_hit, s.owner_total],
                    "core_recall_owner": s.owner_recall,
                }
                for s in card
            },
            indent=1,
        )
    )
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        rows = {"facts": [r for s in scores for r in s.facts], "lines": []}
        rows["lines"] = [r for s in scores for r in s.lines]
        args.out.write_text(json.dumps(rows, indent=1, ensure_ascii=False))
    return 1 if card[-1].counts["false_verified"] else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
