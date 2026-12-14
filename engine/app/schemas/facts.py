"""Fact schema (one-way doors #3 and #4).

The five states are kept apart on purpose: "not mentioned" is never "not
covered", and a failed check is never "not mentioned". The validators below are
the guardrails: a fact that breaks one cannot be constructed, so it cannot
reach the web app.
"""

from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Self

from pydantic import Field, model_validator

from app.schemas.common import ContractModel, CurrencyCode, Identifier, PageNumber, Sha256
from app.schemas.document import BBox, ParserInfo, TextSpan


class FactState(StrEnum):
    VERIFIED = "verified"
    NOT_COVERED = "not_covered"
    NOT_MENTIONED = "not_mentioned"
    COULDNT_CONFIRM = "couldnt_confirm"
    CONFLICTING = "conflicting"


class Basis(StrEnum):
    """What an amount applies to. Amounts are never shown without one. ``not_stated``: the
    amount is printed and proven but no basis is printed with it (shown as "basis not
    stated in document", never a guessed basis; D-047). ``unclear``: the printed words
    give two bases, or one the contract cannot hold - never verified."""

    PER_YEAR = "per_year"
    PER_INCIDENT = "per_incident"  # per illness or injury
    PER_VISIT = "per_visit"
    PER_DAY = "per_day"
    PER_ADMISSION = "per_admission"
    PER_PERIOD_OF_COVERAGE = "per_period_of_coverage"
    PER_TRIP = "per_trip"
    LIFETIME = "lifetime"
    NOT_STATED = "not_stated"
    NOT_APPLICABLE = "not_applicable"
    UNCLEAR = "unclear"


class YearKind(StrEnum):
    CALENDAR = "calendar"
    POLICY = "policy"
    UNSPECIFIED = "unspecified"


class ValueKind(StrEnum):
    AMOUNT = "amount"
    PERCENT = "percent"
    COUNT = "count"
    DURATION_DAYS = "duration_days"
    COVERED = "covered"
    TEXT = "text"


NUMERIC_KINDS = frozenset({ValueKind.AMOUNT, ValueKind.PERCENT, ValueKind.COUNT})


class NetworkTier(StrEnum):
    IN_NETWORK = "in_network"
    OUT_OF_NETWORK = "out_of_network"
    ANY = "any"
    UNSPECIFIED = "unspecified"


class PersonLevel(StrEnum):
    INDIVIDUAL = "individual"
    FAMILY = "family"
    UNSPECIFIED = "unspecified"


class FactScope(StrEnum):
    SHARED = "shared"
    LEVEL_SPECIFIC = "level_specific"


class FactValue(ContractModel):
    kind: ValueKind
    number: Decimal | None = Field(default=None, description="Amount, percent, count or days.")
    currency: CurrencyCode | None = None
    text: str | None = Field(default=None, description="Short value in plain words.")
    basis: Basis
    year_kind: YearKind | None = None
    counts_toward_deductible: bool | None = Field(
        default=None, description="Only when the document states it."
    )

    @model_validator(mode="after")
    def _shape(self) -> Self:
        if self.kind in NUMERIC_KINDS | {ValueKind.DURATION_DAYS} and self.number is None:
            raise ValueError(f"{self.kind} values need a number")
        if self.kind is ValueKind.AMOUNT and self.currency is None:
            raise ValueError("amounts need a currency")
        if self.kind is not ValueKind.AMOUNT and self.currency is not None:
            raise ValueError("only amounts carry a currency")
        if self.kind in NUMERIC_KINDS and self.basis is Basis.NOT_APPLICABLE:
            raise ValueError("numeric values need a basis (basis rule)")
        if (self.year_kind is not None) != (self.basis is Basis.PER_YEAR):
            raise ValueError("year_kind is set exactly when basis is per_year")
        return self


class Qualifiers(ContractModel):
    network_tier: NetworkTier = NetworkTier.UNSPECIFIED
    person_level: PersonLevel = PersonLevel.UNSPECIFIED
    condition: str | None = None
    plan_level_id: Identifier | None = Field(
        default=None,
        description="The plan level (Extraction.plan_levels) whose column the value sits "
        "under, proven from the layout; None for a value shared by every level.",
    )
    covered_person: str | None = Field(
        default=None,
        min_length=1,
        max_length=80,
        description="The printed person column the value sits under (Student, Spouse, "
        "Child), proven from the layout; None when it is not under person columns.",
    )


class Semantics(ContractModel):
    negated: bool = False
    exceptions: list[str] = Field(default_factory=list)
    conditions: list[str] = Field(default_factory=list)
    limits: list[str] = Field(default_factory=list)


class Evidence(ContractModel):
    document_sha256: Sha256
    page: PageNumber
    printed_page: str | None = None
    value_span: TextSpan
    row_label_span: TextSpan | None = None
    column_header_spans: list[TextSpan] = Field(default_factory=list)
    bbox: BBox | None = None

    @model_validator(mode="after")
    def _spans_on_this_page(self) -> Self:
        spans = [self.value_span, *self.column_header_spans]
        if self.row_label_span:
            spans.append(self.row_label_span)
        if any(s.page != self.page for s in spans):
            raise ValueError("every evidence span must be on the evidence page")
        return self


class HeldBecause(StrEnum):
    INSTRUCTIONS_IN_DOCUMENT = "instructions_in_document"
    HIDDEN_TEXT = "hidden_text"


class FoundReason(StrEnum):
    """Why a value was found but not fully confirmed (owner 2026-12-12): its row's
    limitations cell is unproven (beta.1 lane L1), or the words printed with it send the
    reader to another document (beta.1 plan 2 lane X; the web shows this kind only behind
    its own flag, off by default)."""

    GOVERNING_TEXT_UNVERIFIED = "governing_text_unverified"
    OUTSIDE_REFERENCE = "outside_reference"


class FoundNotConfirmed(ContractModel):
    """A couldn't-confirm value shown as "found, not fully confirmed" (yellow): it passed
    every check a verified value needs - both keys - except one, named by ``reason``. Never
    verified: never compared, scored, or given as a verified answer."""

    reason: FoundReason
    value: FactValue
    limitation_text: str | None = Field(
        default=None,
        min_length=1,
        max_length=1000,
        description="governing_text_unverified: the printed words a reader proposed for "
        "this row's limitations cell, located word for word on the fact's page but not "
        "proven to be this row's cell (shown quoted, as not confirmed for this row). None "
        "when no such text was found: the user checks the page.",
    )
    reference_page: int | None = Field(
        default=None,
        ge=1,
        description="outside_reference only: the page of this PDF where the reference to "
        "the other document is printed (the user checks it there).",
    )
    reference_words: list[Annotated[str, Field(min_length=1, max_length=1000)]] = Field(
        default_factory=list,
        max_length=10,
        description="outside_reference only: the printed sentences, word for word, that send "
        "the reader to the other document. Never cut.",
    )

    @model_validator(mode="after")
    def _kind_rules(self) -> Self:
        """Each reason carries only its own words: a reference kind its page and printed
        reference sentences (never limitation words); the limitations kind none of them."""
        if self.reason is FoundReason.OUTSIDE_REFERENCE:
            if self.reference_page is None or not self.reference_words:
                raise ValueError("an outside reference needs its page and its printed words")
            if self.limitation_text is not None:
                raise ValueError("an outside reference carries no limitation words")
        elif self.reference_page is not None or self.reference_words:
            raise ValueError("only an outside reference carries reference words")
        return self


class CheckResult(ContractModel):
    passed: bool
    checker: str = Field(min_length=1, description="Code check name or model id.")
    checker_version: str = Field(min_length=1)
    model_family: str | None = Field(default=None, description="Set for model-based checks.")
    reasons: list[str] = Field(default_factory=list)


class Provenance(ContractModel):
    parser: ParserInfo
    extractor_model: str | None = None
    extractor_model_family: str | None = None
    prompt_version: str | None = None
    structural_check: CheckResult | None = None
    judge_check: CheckResult | None = None
    created_at: datetime


class Fact(ContractModel):
    id: Identifier
    plan_id: Identifier
    benefit_label: str = Field(min_length=1, description="The document's own wording.")
    category_key: str | None = Field(
        default=None, description="Dictionary category, used only to match and order rows."
    )
    group_heading: str | None = Field(
        default=None,
        max_length=500,
        description=(
            "The printed section heading the label's row name follows (the table's group "
            "row, as the reader proved it), when the label starts with one. Comparison "
            "matches the row name without it."
        ),
    )
    state: FactState
    scope: FactScope = FactScope.SHARED
    value: FactValue | None = None
    qualifiers: Qualifiers = Field(default_factory=Qualifiers)
    semantics: Semantics = Field(default_factory=Semantics)
    evidence: list[Evidence] = Field(default_factory=list)
    provenance: Provenance
    check_page: PageNumber | None = Field(
        default=None, description="Where the user should look (couldn't confirm)."
    )
    searched_document: bool = Field(
        default=False, description="The whole document was searched before 'not mentioned'."
    )
    mentioned_by_plan_ids: list[Identifier] = Field(
        default_factory=list,
        description="Other selected plans that state this benefit (not mentioned only).",
    )
    held_because: list[HeldBecause] = Field(
        default_factory=list,
        description="Why a couldn't-confirm value is held, when the reason is shown to the "
        "user (D-090): 'instructions_in_document' (the document's hidden-instruction check "
        "flagged it: Extraction.instructions_check has the reason) or 'hidden_text' (its "
        "printed words include text the page does not show). Couldn't confirm only.",
    )
    found_not_confirmed: FoundNotConfirmed | None = Field(
        default=None,
        description="A couldn't-confirm value found but not fully confirmed (yellow, owner "
        "2026-12-12): its value, why it is not verified and the printed limitation words. "
        "Couldn't confirm only; the fact's own value stays empty.",
    )

    @model_validator(mode="after")
    def _state_rules(self) -> Self:  # noqa: PLR0912 - one rule per state, kept together
        if self.held_because and self.state is not FactState.COULDNT_CONFIRM:
            raise ValueError("only a couldn't-confirm fact is held")
        if self.found_not_confirmed is not None:
            self._found_rules()
        match self.state:
            case FactState.VERIFIED:
                if self.value is None or not self.evidence:
                    raise ValueError("verified needs a value and evidence")
                if self.value.basis is Basis.UNCLEAR:
                    raise ValueError("an unclear basis can't be verified (couldn't confirm)")
                self._require_both_keys()
            case FactState.NOT_COVERED:
                if not self.evidence:
                    raise ValueError("not covered needs the exclusion as evidence")
                self._require_both_keys()
            case FactState.NOT_MENTIONED:
                if self.value is not None or self.evidence:
                    raise ValueError("not mentioned has no value and no evidence")
                if not self.searched_document:
                    raise ValueError("search the document before saying not mentioned")
                if not self.mentioned_by_plan_ids or self.plan_id in self.mentioned_by_plan_ids:
                    raise ValueError("not mentioned is relative to another selected plan")
            case FactState.COULDNT_CONFIRM:
                if self.check_page is None:
                    raise ValueError("couldn't confirm needs a page for the user to check")
            case FactState.CONFLICTING:
                if len(self.evidence) < 2:
                    raise ValueError("conflicting needs at least two pieces of evidence")
        if self.state is not FactState.NOT_MENTIONED and self.mentioned_by_plan_ids:
            raise ValueError("mentioned_by_plan_ids is only for not mentioned")
        if (self.scope is FactScope.LEVEL_SPECIFIC) != (self.qualifiers.plan_level_id is not None):
            raise ValueError("level-specific facts, and only they, name their plan level")
        columns = self.scope is FactScope.LEVEL_SPECIFIC or self.qualifiers.covered_person
        if (
            columns
            and self.state in {FactState.VERIFIED, FactState.NOT_COVERED}
            and not all(e.column_header_spans for e in self.evidence)
        ):
            raise ValueError(
                "a plan-level or person value is verified or not covered only with its "
                "column header as evidence"
            )
        return self

    def _found_rules(self) -> None:
        """A yellow value: couldn't confirm, its value only in ``found_not_confirmed``,
        printed evidence, both keys passed (as a verified value), never held, never an
        unclear basis, and under plan-level or person columns only with their headers."""
        found = self.found_not_confirmed
        if found is None:
            return
        if self.state is not FactState.COULDNT_CONFIRM:
            raise ValueError("only a couldn't-confirm fact is found, not fully confirmed")
        if self.value is not None:
            raise ValueError("a found, not fully confirmed value is never the fact's value")
        if not self.evidence:
            raise ValueError("found, not fully confirmed needs its printed evidence")
        if self.held_because:
            raise ValueError("a held value is never found, not fully confirmed")
        if found.value.basis is Basis.UNCLEAR:
            raise ValueError("an unclear basis is never found, not fully confirmed")
        columns = self.scope is FactScope.LEVEL_SPECIFIC or self.qualifiers.covered_person
        if columns and not all(e.column_header_spans for e in self.evidence):
            raise ValueError("a plan-level or person value needs its column header as evidence")
        self._require_both_keys()

    def _require_both_keys(self) -> None:
        s, j, p = self.provenance.structural_check, self.provenance.judge_check, self.provenance
        if not (s and s.passed and j and j.passed):
            raise ValueError("verified and not covered need both checks to pass (two keys)")
        if j.model_family is None:
            raise ValueError("the judge check must name its model family")
        if p.extractor_model_family is not None and j.model_family == p.extractor_model_family:
            raise ValueError("the judge must come from a different model family than the extractor")
