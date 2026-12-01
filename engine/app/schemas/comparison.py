"""Document-relative comparison: in all / in some / only one plan.

No checklist defines what a document should contain. A benefit's section is
decided only by which selected plans state it.
"""

from enum import StrEnum
from typing import Self

from pydantic import Field, model_validator

from app.schemas.common import ContractModel, Identifier, Sha256
from app.schemas.extraction import Extraction
from app.schemas.facts import Fact, FactState


class ImportanceGroup(StrEnum):
    MUST_KNOW = "must_know"
    IMPORTANT = "important"
    GOOD_TO_KNOW = "good_to_know"
    ADMIN = "admin"


class Section(StrEnum):
    IN_ALL = "in_all"
    IN_SOME = "in_some"
    ONLY_ONE = "only_one"


class RowMarker(StrEnum):
    DIFFERS = "differs"
    DIFFERENT_BASIS = "different_basis"
    SAME_FOR_ALL_LEVELS = "same_for_all_levels"


class ComparisonRow(ContractModel):
    key: Identifier
    label: str = Field(min_length=1)
    category_key: str | None = None
    group: ImportanceGroup
    weight: float = Field(ge=0)
    section: Section
    cells: dict[Identifier, Fact]
    details: dict[Identifier, list[Fact]] = Field(
        default_factory=dict,
        description="Every fact each plan states for this benefit (network tiers, persons, "
        "conditions), in document order; the plan's cell is the first. Absent for a plan "
        "whose cell is not mentioned or a search result.",
    )
    markers: list[RowMarker] = Field(default_factory=list)

    def stating_plans(self) -> list[str]:
        return [pid for pid, f in self.cells.items() if f.state is not FactState.NOT_MENTIONED]


class Comparison(ContractModel):
    plan_ids: list[Identifier] = Field(min_length=1, max_length=25)
    rows: list[ComparisonRow]

    @model_validator(mode="after")
    def _sections_follow_the_documents(self) -> Self:
        plans = set(self.plan_ids)
        for row in self.rows:
            if set(row.cells) != plans:
                raise ValueError(f"row {row.key} needs exactly one cell per selected plan")
            if any(f.plan_id != pid for pid, f in row.cells.items()):
                raise ValueError(f"row {row.key} has a cell filed under another plan")
            for pid, facts in row.details.items():
                if pid not in plans or not facts or any(f.plan_id != pid for f in facts):
                    raise ValueError(f"row {row.key} lists details under another plan")
                if row.cells[pid] != facts[0]:
                    raise ValueError(f"row {row.key}: a plan's cell is its first detail")
                if any(f.state is FactState.NOT_MENTIONED for f in facts):
                    raise ValueError(f"row {row.key}: not mentioned is never a detail")
            stating = len(row.stating_plans())
            expected = (
                Section.IN_ALL
                if stating == len(plans)
                else Section.ONLY_ONE
                if stating == 1
                else Section.IN_SOME
            )
            if stating == 0:
                raise ValueError(f"row {row.key} is stated by no plan")
            if len(plans) > 1 and row.section is not expected:
                raise ValueError(f"row {row.key} belongs in {expected}, not {row.section}")
        return self


class ComparePlan(ContractModel):
    """One column: a plan of a selected document - the document's whole plan, or one of
    the plan levels it prints."""

    plan_id: Identifier
    document_sha256: Sha256
    level_id: Identifier | None = Field(
        default=None,
        description="One of the document's plan_levels ids; required when the document "
        "prints levels, absent when it prints none.",
    )


class CompareDocument(ContractModel):
    extraction: Extraction
    pages: list[str] = Field(
        min_length=1,
        description="The document's page text, one string per PDF page (the session's own "
        "text): searched before a cell says 'not mentioned in this document'.",
    )

    @model_validator(mode="after")
    def _every_page(self) -> Self:
        if len(self.pages) != self.extraction.pages:
            raise ValueError("pages holds one text per page of the document")
        return self


class CompareRequest(ContractModel):
    """POST /v1/compare: the selected documents' extractions and the plans to compare."""

    documents: list[CompareDocument] = Field(min_length=1, max_length=5)
    plans: list[ComparePlan] = Field(min_length=1, max_length=25)

    @model_validator(mode="after")
    def _plans_of_these_documents(self) -> Self:
        docs = {d.extraction.document_sha256: d.extraction for d in self.documents}
        if len(docs) != len(self.documents):
            raise ValueError("each document is selected once")
        if len({p.plan_id for p in self.plans}) != len(self.plans):
            raise ValueError("plan ids are unique")
        seen = set()
        for p in self.plans:
            x = docs.get(p.document_sha256)
            if x is None:
                raise ValueError(f"plan {p.plan_id} names a document that is not selected")
            levels = {lvl.id for lvl in x.plan_levels}
            if (p.level_id is None) != (not levels) or (p.level_id and p.level_id not in levels):
                raise ValueError(f"plan {p.plan_id} must name one of its document's levels")
            if (p.document_sha256, p.level_id) in seen:
                raise ValueError(f"plan {p.plan_id} repeats a plan already selected")
            seen.add((p.document_sha256, p.level_id))
        return self
