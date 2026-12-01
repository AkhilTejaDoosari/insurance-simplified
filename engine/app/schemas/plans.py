"""Plan families and levels: plan identity = family + level + source document."""

from enum import StrEnum
from typing import Self

from pydantic import Field, model_validator

from app.schemas.common import ContractModel, Identifier, Sha256
from app.schemas.facts import Evidence


class PlanLevel(ContractModel):
    id: Identifier = Field(description="Plan id used by facts, comparison, scoring and chat.")
    name: str | None = Field(default=None, description="None when the family has one level.")
    order: int = Field(ge=0, description="Document order. Levels are never ranked by name.")
    evidence: list[Evidence] = Field(min_length=1)


class PlanFamily(ContractModel):
    id: Identifier
    name: str = Field(min_length=1)
    document_sha256: Sha256
    levels: list[PlanLevel] = Field(min_length=1)

    @model_validator(mode="after")
    def _levels_in_document_order(self) -> Self:
        if [lvl.order for lvl in self.levels] != list(range(len(self.levels))):
            raise ValueError("levels are listed in document order 0..n-1")
        if len(self.levels) > 1 and any(lvl.name is None for lvl in self.levels):
            raise ValueError("every level of a multi-level family has a name")
        if len({lvl.id for lvl in self.levels}) != len(self.levels):
            raise ValueError("level ids are unique")
        return self


NEUTRAL_FAMILY_NAME = "Plan in this document"


class NameSource(StrEnum):
    """Where a plan family's name comes from. ``not_from_document``: the engine could not
    prove a printed name, so the family carries the neutral name (never a guessed one)."""

    DOCUMENT = "document"
    NOT_FROM_DOCUMENT = "not_from_document"


class FamilyNameRule(StrEnum):
    """How the printed name was found. ``sbc_header``: the header the federal SBC form
    prints between its title and its first paragraph, left of "Coverage for:".
    ``cover_title``: the largest print on the first page, printed again elsewhere in the
    document. ``none``: no printed name proven."""

    SBC_HEADER = "sbc_header"
    COVER_TITLE = "cover_title"
    NONE = "none"


class DocumentFamily(ContractModel):
    """The plan family one document describes (WP6): its name as the document prints it,
    with the printed words as evidence, and the document's printed levels."""

    id: Identifier
    name: str = Field(
        min_length=1,
        max_length=200,
        description="As printed; the neutral 'Plan in this document' when not from the "
        "document (the web may show the file name instead, labelled the same way).",
    )
    name_source: NameSource
    rule: FamilyNameRule
    evidence: list[Evidence] = Field(
        default_factory=list,
        description="The printed name, one span per printed line. Empty only when the name "
        "is not from the document.",
    )
    level_ids: list[Identifier] = Field(
        default_factory=list,
        description="Extraction.plan_levels ids in document order; empty when the document "
        "prints no levels (the family is one plan).",
    )

    @model_validator(mode="after")
    def _name_is_printed_or_neutral(self) -> Self:
        if self.name_source is NameSource.DOCUMENT:
            if not self.evidence:
                raise ValueError("a name from the document needs its printed evidence")
            if self.rule is FamilyNameRule.NONE:
                raise ValueError("a name from the document names the rule that found it")
        else:
            if self.name != NEUTRAL_FAMILY_NAME:
                raise ValueError("a name not from the document is always the neutral name")
            if self.evidence or self.rule is not FamilyNameRule.NONE:
                raise ValueError("a name not from the document has no evidence and no rule")
        if len(set(self.level_ids)) != len(self.level_ids):
            raise ValueError("level ids are unique")
        return self
