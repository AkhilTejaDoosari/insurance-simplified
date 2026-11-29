"""From engine facts to the user contract (``app.schemas.facts.Fact``).

The contract's validators are the last gate: VERIFIED and NOT_COVERED need both keys
(code + a judge of a different family), a value with a basis, and evidence on the page.
This module only fills them in from what the engine proved; it never relaxes them.

* a fact that is presentable (key 1 + key 2 + no open conditions) becomes one VERIFIED
  fact per reading (a "$500 individual / $1,000 family" cell is two facts), or
  NOT_COVERED when the printed value says so;
* anything else becomes COULDN'T CONFIRM with the page the user should check - never
  "not mentioned", and never a value the checks did not confirm.

Evidence offsets index the engine's page text: the page's text-layer words in reading
order (top to bottom, then left to right) joined by single spaces (``page_text``).
"""

import hashlib
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import NamedTuple

from app.reconcile.layout import PageLayout, Word
from app.recovery.clauses import ClauseFact
from app.recovery.labelled import TIER_WORDS
from app.recovery.page_context import Column, level_key
from app.recovery.restrictions import VerifiedFact
from app.recovery.semantic import (
    CHECKER,
    CHECKER_VERSION,
    Interpretation,
    JudgeVerdict,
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
    Provenance,
    Qualifiers,
    Semantics,
    ValueKind,
)

STRUCTURAL = "reconcile.verify.R6"


def _order(layout: PageLayout) -> list[Word]:
    rows: list[list[Word]] = []
    for w in sorted(layout.words, key=lambda w: (w.box.top, w.box.x0)):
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
    column's words between the lines of a multi-line cell."""
    x0, top, x1, bottom = box
    return " ".join(
        w.text
        for w in _order(layout)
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
    if isinstance(fact, VerifiedFact):
        f = fact.fact
        # the printed row label; a row without one is named by its printed group or column
        label = " ".join((*f.group_labels, f.label)).strip() or f.header
        page, box = f.page, f.value_box
    else:
        page, label, box = fact.page, fact.evidence.label, fact.evidence.text_boxes[0]
    layout = layouts[page]
    span = span_of(layout, box)
    now = datetime.now(UTC)
    structural = CheckResult(passed=True, checker=STRUCTURAL, checker_version="1")
    judge = (
        CheckResult(
            passed=verdict.confirmed,
            checker=verdict.model,
            checker_version="judge-1",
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
                    state=FactState.COULDNT_CONFIRM,
                    scope=w.scope,
                    qualifiers=Qualifiers(
                        plan_level_id=w.level,
                        covered_person=w.person,
                    ),
                    evidence=[] if evidence is None else [evidence],
                    provenance=provenance,
                    check_page=page,
                )
            )
        return out

    if not fact.presentable_as_verified or not readings or any(e is None for e in evidences):
        return couldnt()
    out: list[Fact | None] = []
    for cell, evidence in zip(cells, evidences, strict=True):
        w = _where(cell, known)
        for r in readings:
            negated_cover = r.kind is ValueKind.COVERED and r.negated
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
                    ),
                    plan_id=plan_id,
                    benefit_label=label,
                    state=FactState.NOT_COVERED if negated_cover else FactState.VERIFIED,
                    scope=w.scope,
                    value=None if negated_cover else _value(r),
                    qualifiers=Qualifiers(
                        network_tier=r.network_tier,
                        person_level=r.person_level,
                        plan_level_id=w.level,
                        covered_person=w.person,
                    ),
                    semantics=Semantics(negated=r.negated, conditions=list(r.conditions)),
                    evidence=[evidence] if evidence is not None else [],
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


def _presentable(r: Interpretation) -> bool:
    """The contract's VERIFIED rules this reading must meet (app.schemas.facts)."""
    negated_cover = r.kind is ValueKind.COVERED and r.negated
    return negated_cover or r.basis is not Basis.UNCLEAR


__all__ = ["box_text", "column_of", "level_id", "page_text", "span_of", "to_contract"]
