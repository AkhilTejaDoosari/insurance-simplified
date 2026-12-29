"""From engine facts to the user contract (``app.schemas.facts.Fact``).

The contract's validators are the last gate: VERIFIED and NOT_COVERED need both keys
(code + a judge of a different family), a value with a basis, and evidence on the page.
This module only fills them in from what the engine proved; it never relaxes them.

* a fact that is presentable (key 1 + key 2 + no open conditions) becomes one VERIFIED
  fact per reading (a "$500 individual / $1,000 family" cell is two facts), or
  NOT_COVERED when the printed value says so;
* anything else becomes COULDN'T CONFIRM with the page the user should check - never
  "not mentioned", and never a value the checks did not confirm;
* except a table fact that passed every check but its row's unproven governing cell
  (``VerifiedFact.found_not_confirmed``): COULDN'T CONFIRM, with its value, the reason and
  the printed limitation words in ``found_not_confirmed`` (yellow, owner 2026-12-12) - one
  per reading, as a verified fact would be; the fact's own ``value`` stays empty. The
  second kind (lane X): one whose only open condition is a reference proven to point
  outside this PDF, with that reference's page and printed words instead.

Evidence offsets index the engine's page text: the page's text-layer words in reading
order (top to bottom, then left to right) joined by single spaces (``page_text``).
"""

import hashlib
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import NamedTuple

from pydantic import ValidationError

from app.reconcile.layout import PageLayout, Word, norm
from app.recovery.clauses import ClauseFact
from app.recovery.labelled import TIER_WORDS
from app.recovery.page_context import Column, level_key
from app.recovery.restrictions import VerifiedFact
from app.recovery.semantic import (
    CHECKER,
    CHECKER_VERSION,
    JUDGE_NOT_COVERED_PROMPT_VERSION,
    JUDGE_PROMPT_VERSION,
    Interpretation,
    JudgeVerdict,
    is_not_covered,
    proposer_families,
)
from app.schemas.document import BBox, ParserInfo, TextSpan
from app.schemas.facts import (
    Basis,
    CheckResult,
    Evidence,
    Fact,
    FactScope,
    FactState,
    FactValue,
    FoundNotConfirmed,
    FoundReason,
    HeldBecause,
    Provenance,
    Qualifiers,
    Semantics,
    ValueKind,
)

STRUCTURAL = "reconcile.verify.R6"
_INDENT = 3.0  # a label-cell line starting this much right of the label's first line


def split_label(
    layout: PageLayout, label: str, value_box: tuple[float, float, float, float]
) -> tuple[str, list[str]]:
    """A row label whose printed cell holds indented lines under its name ("Acute Onset
    ..." / "   Insured Person must be under 70 years of age" / "   Refer to the ...
    provision"): (the name - its first line and the lines aligned under it, the indented
    lines). Those lines are conditions and cross-references printed with the row, never
    part of its name; they travel with the fact as conditions (never dropped). Found
    only when the label's printed lines left of the value spell the label exactly and the
    value sits beside them; otherwise (label, []) - nothing is guessed (P4, 2026-11-29)."""
    target = norm(label)
    x0, top, _, bottom = value_box
    rows: list[list[Word]] = []
    for w in sorted(layout.words, key=lambda w: (w.box.top, w.box.x0)):
        if w.box.x1 >= x0 - 1:
            continue  # the label column only
        if rows and abs(rows[-1][0].box.top - w.box.top) <= 2.5:
            rows[-1].append(w)
        else:
            rows.append([w])
    for i in range(len(rows)):
        acc, used = "", []
        for r in rows[i:]:
            text = norm(" ".join(w.text for w in sorted(r, key=lambda w: w.box.x0)))
            if not target.startswith(acc + text):
                break
            acc += text
            used.append(sorted(r, key=lambda w: w.box.x0))
            if acc == target:
                break
        if acc != target or len(used) < 2:
            continue
        first_top, last_bottom = used[0][0].box.top, max(w.box.bottom for w in used[-1])
        if not (first_top - 12 <= top <= last_bottom + 12 and bottom >= first_top - 12):
            continue  # the value is not beside these lines
        start = used[0][0].box.x0
        cut = next((k for k, r in enumerate(used) if r[0].box.x0 > start + _INDENT), None)
        if cut is None or cut == 0:
            return label, []
        name = " ".join(w.text for r in used[:cut] for w in r)
        return name, [" ".join(w.text for w in r) for r in used[cut:]]
    return label, []


def _label_parts(fact: VerifiedFact, layout: PageLayout) -> tuple[list[str], str, list[str]]:
    """A table fact's printed group labels (section headings), row name and the label-cell
    lines that are its conditions (split_label). A group label that the row's name repeats
    is printed once."""
    f = fact.fact
    name, lines = split_label(layout, f.label, f.value_box)
    groups = [g for g in f.group_labels if g.strip()]
    if groups and norm(name).startswith(norm(groups[-1])):
        groups = groups[:-1]  # a section heading printed again as the row's name
    return groups, name, lines


def _contract_label(fact: VerifiedFact, layout: PageLayout) -> tuple[str, list[str]]:
    """The label a person reads for a table fact, and the label-cell lines that are its
    conditions (split_label). A group label that the row's name repeats is printed once."""
    f = fact.fact
    groups, name, lines = _label_parts(fact, layout)
    label = " ".join((*groups, name)).strip() or f.header
    if fact.column_label:  # shown with its column's heading ("Coinsurance — Surgery")
        label = f"{fact.column_label} — {label}"
    return label, lines


def group_heading(fact: VerifiedFact, layout: PageLayout) -> str | None:
    """The printed section heading(s) the contract label starts with, when a row name
    follows them ("Emergency Services" in "Emergency Services Political Evacuation"); None
    for a label without one."""
    groups, name, _ = _label_parts(fact, layout)
    heading = " ".join(" ".join(groups).split())
    return heading[:500] if heading and name.strip() else None


def _order(layout: PageLayout) -> list[Word]:
    return _in_order(layout.words)


def _in_order(words: Sequence[Word]) -> list[Word]:
    rows: list[list[Word]] = []
    for w in sorted(words, key=lambda w: (w.box.top, w.box.x0)):
        if rows and abs(rows[-1][0].box.top - w.box.top) <= 2.5:
            rows[-1].append(w)
        else:
            rows.append([w])
    return [w for r in rows for w in sorted(r, key=lambda w: w.box.x0)]


def page_text(layout: PageLayout) -> str:
    return " ".join(w.text for w in _order(layout))


def box_text(layout: PageLayout, box: tuple[float, float, float, float]) -> str:
    """Only the words printed inside ``box``, in reading order. Unlike the
    ``page_text`` span (a positional anchor), this never takes in a neighbouring
    column's words between the lines of a multi-line cell. The marks printed between the
    words ("+", "/", "&") are kept: the user reads this as the document's own words, and
    "$3,000 person + 1" was shown as "$3,000 person 1" (live check 2026-12-29)."""
    x0, top, x1, bottom = box
    return " ".join(
        w.text
        for w in _in_order([*layout.words, *layout.marks])
        if x0 - 1 <= w.box.cx <= x1 + 1 and top - 1 <= (w.box.top + w.box.bottom) / 2 <= bottom + 1
    )


def span_of(layout: PageLayout, box: tuple[float, float, float, float]) -> TextSpan | None:
    """The span of ``page_text`` covering the words inside ``box``."""
    x0, top, x1, bottom = box
    start = end = None
    pos = 0
    for w in _order(layout):
        cy = (w.box.top + w.box.bottom) / 2
        inside = x0 - 1 <= w.box.cx <= x1 + 1 and top - 1 <= cy <= bottom + 1
        if inside:
            start = pos if start is None else start
            end = pos + len(w.text)
        pos += len(w.text) + 1
    if start is None or end is None or end <= start:
        return None
    return TextSpan(page=layout.number, start=start, end=end)


def _value(r: Interpretation) -> FactValue:
    kind = ValueKind.COVERED if r.kind is ValueKind.COVERED else r.kind
    return FactValue(
        kind=kind,
        number=r.number,
        currency=r.currency,
        text=r.printed if r.number is None else None,
        basis=r.basis,
        year_kind=r.year_kind,
    )


class _Where(NamedTuple):
    scope: FactScope
    level: str | None  # plan level id
    person: str | None  # printed person column


def _where(cell: tuple[Column, ...], known: Mapping[str, str]) -> _Where:
    level = next((c for c in cell if c.kind == "level"), None)
    person = next((c.name for c in cell if c.kind == "person"), None)
    if level is None:
        return _Where(FactScope.SHARED, None, person)
    return _Where(FactScope.LEVEL_SPECIFIC, known[level_key(level.name)], person)


def _ident(*parts: object) -> str:
    return "f-" + hashlib.sha256("|".join(map(str, parts)).encode()).hexdigest()[:24]


def unique_id(fact: Fact, taken: set[str]) -> Fact:
    """The fact with an id no other fact of the extraction has (the web keys facts by
    id): a taken id gets the fact's occurrence number, in document order, so the same
    document gives the same ids. Records the id as taken."""
    n, ident = 1, fact.id
    while ident in taken:
        n += 1
        ident = _ident(fact.id, n)
    taken.add(ident)
    return fact if ident == fact.id else fact.model_copy(update={"id": ident})


def column_of(fact: VerifiedFact | ClauseFact) -> str:
    """The printed column header a fact sits under ("" when none was proven). Under plan-
    level or person columns only a network-tier header is kept: those columns travel in
    the qualifiers (WP6), and any other header the table reader gave the value there is
    unproven."""
    header = fact.fact.header if isinstance(fact, VerifiedFact) else (fact.evidence.column or "")
    if fact.binding.under_columns and not TIER_WORDS.search(header):
        return ""
    return header


def level_id(document_sha256: str, name: str) -> str:
    """The id of a printed plan level: the same printed name is the same level."""
    digest = hashlib.sha256(f"{document_sha256}|{level_key(name)}".encode()).hexdigest()
    return "lvl-" + digest[:16]


# the holds whose reason the user is shown (D-090 item 1)
SHOWN = frozenset(str(h) for h in HeldBecause)


def to_contract(
    fact: VerifiedFact | ClauseFact,
    readings: list[Interpretation],
    verdict: JudgeVerdict | None,
    *,
    layouts: dict[int, PageLayout],
    document_sha256: str,
    plan_id: str,
    parser: ParserInfo,
    levels: Mapping[str, str] | None = None,
) -> list[Fact]:
    """``levels``: level_key(name) -> plan level id, for the document's printed levels. A
    fact under proven plan-level or person columns becomes one fact per column it applies
    to (a proven spanning cell applies to each), naming its level and person and carrying
    the printed header as evidence; a level the document's levels do not list is never
    named (couldn't confirm)."""
    label_lines: list[str] = []  # label-cell lines printed under the row's name
    if isinstance(fact, VerifiedFact):
        f = fact.fact
        page, box = f.page, f.value_box
        # the printed row label; a row without one is named by its printed group or column
        label, label_lines = _contract_label(fact, layouts[page])
        heading = group_heading(fact, layouts[page])
    else:
        page, label, box = fact.page, fact.evidence.label, fact.evidence.text_boxes[0]
        heading = None
        label_lines = list(fact.block_conditions)  # its block's "Subject to ..." lines
    layout = layouts[page]
    span = span_of(layout, box)
    now = datetime.now(UTC)
    structural = CheckResult(passed=True, checker=STRUCTURAL, checker_version="1")
    judge = (
        CheckResult(
            passed=verdict.confirmed,
            checker=verdict.model,
            # the prompt the fact was judged with (pipeline._judge_prompt)
            checker_version=JUDGE_NOT_COVERED_PROMPT_VERSION
            if readings and all(is_not_covered(r) for r in readings)
            else JUDGE_PROMPT_VERSION,
            model_family=verdict.family,
            reasons=list(verdict.reasons),
        )
        if verdict is not None
        else None
    )
    # the proposing model's family, so the contract itself also refuses a same-family judge
    families = proposer_families(fact.proposed_by_all)
    models = sorted(p.split(":", 1)[1] for p in fact.proposed_by_all if ":" in p)
    provenance = Provenance(
        parser=parser,
        extractor_model=", ".join(models) or None,
        extractor_model_family=next(iter(families)) if len(families) == 1 else None,
        structural_check=CheckResult(
            passed=True,
            checker=f"{STRUCTURAL}+{CHECKER}",
            checker_version=CHECKER_VERSION,
        )
        if readings
        else structural,
        judge_check=judge,
        created_at=now,
    )
    known = levels or {}
    cells: list[tuple[Column, ...]] = list(fact.binding.cells) or [()]
    named = all(level_key(c.name) in known for cell in cells for c in cell if c.kind == "level")
    if not named:  # a level the document's levels do not list: never named
        cells = [()]
    evidences: list[Evidence | None] = []
    for cell in cells:
        headers = [span_of(layout, c.box) for c in cell]
        evidences.append(
            None
            if span is None or any(h is None for h in headers)
            else Evidence(
                document_sha256=document_sha256,
                page=page,
                value_span=span,
                column_header_spans=[h for h in headers if h is not None],
                bbox=BBox(x0=box[0], y0=box[1], x1=box[2], y1=box[3]),
            )
        )
    lead = _lead_in_evidence(fact, layouts, document_sha256)
    if lead is False:  # an exclusion list item whose lead-in cannot be shown: never shown
        evidences = [None for _ in evidences]

    def couldnt() -> list[Fact]:
        # Not verified: no value (nothing is interpreted), but the printed words and their
        # place on the page travel with it, so the user can read the original there.
        out: list[Fact] = []
        for cell, evidence in zip(cells, evidences, strict=True):
            w = _where(cell if evidence is not None else (), known)
            out.append(
                Fact(
                    # one id per printed cell (and column): a row's columns are different facts
                    id=_ident(
                        document_sha256,
                        page,
                        label,
                        "couldnt",
                        column_of(fact),
                        box,
                        *((w.level, w.person) if cell else ()),
                    ),
                    plan_id=plan_id,
                    benefit_label=label,
                    group_heading=heading,
                    state=FactState.COULDNT_CONFIRM,
                    scope=w.scope,
                    qualifiers=Qualifiers(
                        plan_level_id=w.level,
                        covered_person=w.person,
                    ),
                    evidence=[] if evidence is None else [evidence],
                    provenance=provenance,
                    check_page=page,
                    held_because=[HeldBecause(c) for c in fact.open_conditions if c in SHOWN],
                )
            )
        return out

    if not fact.presentable_as_verified or not readings or any(e is None for e in evidences):
        where = _Shown(document_sha256, plan_id, page, label, heading, box, label_lines)
        yellow = _found(fact, readings, cells, evidences, known, where, provenance, lead)
        return yellow or couldnt()
    try:
        out: list[Fact | None] = []
        for cell, evidence in zip(cells, evidences, strict=True):
            w = _where(cell, known)
            for r in readings:
                negated_cover = r.kind is ValueKind.COVERED and r.negated
                # the same amount printed twice in one cell ("$25 ... $50 ... $25 ..."): each
                # reading's own words tell the two apart (they collided into one id)
                twins = sum(
                    (o.printed, o.person_level) == (r.printed, r.person_level) for o in readings
                )
                own = (r.network_tier, *r.conditions) if twins > 1 else ()
                out.append(
                    Fact(
                        # one id per printed cell, column and reading: the same words under two
                        # columns are two facts (they collided, and one showed the other's column)
                        id=_ident(
                            document_sha256,
                            page,
                            label,
                            r.printed,
                            r.person_level,
                            column_of(fact),
                            box,
                            *((w.level, w.person) if cell else ()),
                            *own,
                        ),
                        plan_id=plan_id,
                        benefit_label=label,
                        group_heading=heading,
                        state=FactState.NOT_COVERED if negated_cover else FactState.VERIFIED,
                        scope=w.scope,
                        value=None if negated_cover else _value(r),
                        qualifiers=Qualifiers(
                            network_tier=r.network_tier,
                            person_level=r.person_level,
                            plan_level_id=w.level,
                            covered_person=w.person,
                        ),
                        semantics=Semantics(
                            negated=r.negated,
                            conditions=list(dict.fromkeys([*r.conditions, *label_lines])),
                        ),
                        evidence=[evidence, *([lead] if isinstance(lead, Evidence) else [])]
                        if evidence is not None
                        else [],
                        provenance=provenance,
                    )
                    if _presentable(r)
                    else None
                )
        if any(f is None for f in out):
            # a reading the contract cannot carry as verified (e.g. an amount whose basis is
            # unclear): the whole printed fact stays "couldn't confirm" (fail-closed)
            return couldnt()
        return [f for f in out if f is not None]
    except ValidationError:
        # the contract refuses this fact as verified (e.g. a person value without its
        # column header as evidence): the fact is held back as "couldn't confirm" at its
        # page, never failing the document (lane A finding, b4bd2d27, 2026-12-07)
        return couldnt()


class _Shown(NamedTuple):
    """Where a fact is printed, as every contract fact made from it names it."""

    document_sha256: str
    plan_id: str
    page: int
    label: str
    heading: str | None
    box: tuple[float, float, float, float]
    label_lines: list[str]


def _found(  # noqa: PLR0917 - the pieces to_contract already holds
    fact: VerifiedFact | ClauseFact,
    readings: list[Interpretation],
    cells: list[tuple[Column, ...]],
    evidences: list[Evidence | None],
    known: Mapping[str, str],
    at: _Shown,
    provenance: Provenance,
    lead: Evidence | bool | None,
) -> list[Fact]:
    """Yellow, "found, not fully confirmed" (owner 2026-12-12, beta.1 lane L1): a table
    fact that passed every check but its row's unproven governing cell
    (``VerifiedFact.found_not_confirmed``) - each reading as a verified fact would carry
    it, kept out of ``value``. [] (plain couldn't confirm) unless every reading and cell
    qualifies and the contract accepts each fact."""
    if not isinstance(fact, VerifiedFact) or not fact.found_not_confirmed or lead is not None:
        return []
    if not readings or any(e is None for e in evidences):
        return []
    if any(r.kind is ValueKind.COVERED or not _presentable(r) for r in readings):
        return []
    reason = FoundReason(fact.found_reason or "")
    limitation = fact.proposed_limitation or None
    if limitation is not None and len(limitation) > 1000:
        limitation = None  # printed words are never cut: the user checks the page
    page, words = None, []
    if reason is FoundReason.OUTSIDE_REFERENCE:
        # lane X: the page and printed words of the reference; no limitation words
        limitation = None
        if fact.outside_reference is None:
            return []
        page, words = fact.outside_reference[0], list(fact.outside_reference[1])
    out: list[Fact] = []
    try:
        for cell, evidence in zip(cells, evidences, strict=True):
            w = _where(cell, known)
            for r in readings:
                twins = sum(
                    (o.printed, o.person_level) == (r.printed, r.person_level) for o in readings
                )
                own = (r.network_tier, *r.conditions) if twins > 1 else ()
                ident = _ident(
                    at.document_sha256, at.page, at.label, "found", r.printed, r.person_level,
                    column_of(fact), at.box, *((w.level, w.person) if cell else ()), *own,
                )  # fmt: skip
                out.append(
                    Fact(
                        id=ident,
                        plan_id=at.plan_id,
                        benefit_label=at.label,
                        group_heading=at.heading,
                        state=FactState.COULDNT_CONFIRM,
                        scope=w.scope,
                        qualifiers=Qualifiers(
                            network_tier=r.network_tier,
                            person_level=r.person_level,
                            plan_level_id=w.level,
                            covered_person=w.person,
                        ),
                        semantics=Semantics(
                            negated=r.negated,
                            conditions=list(dict.fromkeys([*r.conditions, *at.label_lines])),
                        ),
                        evidence=[evidence] if evidence is not None else [],
                        provenance=provenance,
                        check_page=at.page,
                        found_not_confirmed=FoundNotConfirmed(
                            reason=reason,
                            value=_value(r),
                            limitation_text=limitation,
                            reference_page=page,
                            reference_words=words,
                        ),
                    )
                )
    except ValidationError:
        return []  # the contract refuses it: plain couldn't confirm
    return out


def _lead_in_evidence(
    fact: VerifiedFact | ClauseFact, layouts: dict[int, PageLayout], document_sha256: str
) -> Evidence | bool | None:
    """An exclusion list item's printed lead-in as evidence of "not covered" (its words
    exclude the item); None for any other fact; False when the lead-in cannot be located
    (the item is then never verified or not covered)."""
    if not isinstance(fact, ClauseFact) or not fact.evidence.lead_in:
        return None
    e = fact.evidence
    layout = layouts.get(e.lead_in_page)
    span = None if layout is None else span_of(layout, e.lead_in_box)
    if span is None:
        return False
    x0, top, x1, bottom = e.lead_in_box
    return Evidence(
        document_sha256=document_sha256,
        page=e.lead_in_page,
        value_span=span,
        bbox=BBox(x0=x0, y0=top, x1=x1, y1=bottom),
    )


def _presentable(r: Interpretation) -> bool:
    """The contract's VERIFIED rules this reading must meet (app.schemas.facts)."""
    negated_cover = r.kind is ValueKind.COVERED and r.negated
    return negated_cover or r.basis is not Basis.UNCLEAR


__all__ = [
    "box_text",
    "column_of",
    "level_id",
    "page_text",
    "span_of",
    "to_contract",
    "unique_id",
]
