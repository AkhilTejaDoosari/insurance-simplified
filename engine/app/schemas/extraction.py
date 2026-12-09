"""Result of reading one uploaded plan document (POST /v1/extract)."""

from enum import StrEnum
from typing import Self

from pydantic import Field, model_validator

from app.schemas.common import ContractModel, PageNumber
from app.schemas.contacts import Contact
from app.schemas.document import ParserInfo
from app.schemas.facts import Evidence, Fact
from app.schemas.plans import DocumentFamily, PlanLevel


class InstructionsCheckStatus(StrEnum):
    PASSED = "passed"
    FLAGGED = "flagged"
    NOT_RUN = "not_run"


class InstructionsCheck(ContractModel):
    """D-090 item 1: before any model reads a consented document, a model of another
    family reads its text and its hidden words and says whether it tries to instruct an AI.
    Flagged or not run: no model read the document."""

    status: InstructionsCheckStatus = Field(
        description="passed: models read the document. flagged: every fact is held as "
        "couldn't confirm (held_because 'instructions_in_document'). not_run: the check "
        "could not run (not configured or not allowed), so no model read the document."
    )
    reason: str = Field(
        default="",
        max_length=300,
        description="The checker's reason when flagged (a model's words about the "
        "document, shown as plain text), or 'instructions_check_failed' when it gave no "
        "readable answer.",
    )
    checker: str = Field(default="", description="The checking model's id.")
    checker_version: str = Field(default="", description="The check's prompt version.")
    hidden_pages: list[PageNumber] = Field(
        default_factory=list,
        description="Pages with text the page does not show (white or background colour, "
        "tiny, off the page, clipped or invisible). Such words never verify a value.",
    )


class OpenItem(ContractModel):
    """A printed line the engine could not settle: the user is sent to that page."""

    page: PageNumber
    state: str = Field(description="not_extracted | unresolved | conflicting | rejected")
    line: str = Field(default="", description="The printed line, as on the page.")


class CategoryInfo(ContractModel):
    """A dictionary category (US pack). Used only to match wording and order rows."""

    key: str = Field(min_length=1)
    name: str = Field(min_length=1)
    tier: int = Field(ge=1, le=3, description="1 must know, 2 important, 3 good to know")
    order: int = Field(ge=0, description="Display order inside the tier.")
    explain: str = Field(description="One-line general explanation ('general info').")


class Printed(ContractModel):
    """The exact printed words a fact's evidence span covers, and its printed column."""

    text: str = Field(min_length=1)
    column_header: str = ""


class DocumentKind(StrEnum):
    """What the document is (docs/v2/scope.md, Market and documents). Full support: SBC,
    international student plan, travel medical plan. A certificate or ID card covers only
    what it prints (the user is asked for the full plan document); a marketing brochure is
    read conditionally; unknown is read best effort, labelled."""

    SBC = "sbc"
    INTERNATIONAL_STUDENT = "international_student_plan"
    TRAVEL_MEDICAL = "travel_medical_plan"
    CERTIFICATE_OR_ID_CARD = "certificate_or_id_card"
    MARKETING_BROCHURE = "marketing_brochure"
    UNKNOWN = "unknown"


class KindRule(StrEnum):
    """The printed evidence that decided the kind, checked in this order:
    ``sbc_form_title`` (the federal form's title on page 1), ``certificate_title`` (a
    document of at most two pages whose first lines or cover title name an ID card,
    certificate, proof or confirmation of coverage), ``student_words`` (a visa class, visa
    holders or international students on the first page with text), ``travel_words``
    (travel, trips, abroad there), ``cover_title`` (only a cover title), ``no_text_layer``
    (every page scanned), ``no_rule`` (nothing to go on)."""

    SBC_FORM_TITLE = "sbc_form_title"
    CERTIFICATE_TITLE = "certificate_title"
    STUDENT_WORDS = "student_words"
    TRAVEL_WORDS = "travel_words"
    COVER_TITLE = "cover_title"
    NO_TEXT_LAYER = "no_text_layer"
    NO_RULE = "no_rule"


_KIND_RULES: dict[DocumentKind, frozenset[KindRule]] = {
    DocumentKind.SBC: frozenset({KindRule.SBC_FORM_TITLE}),
    DocumentKind.CERTIFICATE_OR_ID_CARD: frozenset({KindRule.CERTIFICATE_TITLE}),
    DocumentKind.INTERNATIONAL_STUDENT: frozenset({KindRule.STUDENT_WORDS}),
    DocumentKind.TRAVEL_MEDICAL: frozenset({KindRule.TRAVEL_WORDS}),
    DocumentKind.MARKETING_BROCHURE: frozenset({KindRule.COVER_TITLE}),
    DocumentKind.UNKNOWN: frozenset({KindRule.NO_TEXT_LAYER, KindRule.NO_RULE}),
}


class DocumentClassification(ContractModel):
    """The document's kind with the printed words that decided it, and its scanned pages
    (an image and no text layer: nothing on them is read)."""

    kind: DocumentKind
    rule: KindRule
    evidence: list[Evidence] = Field(
        default_factory=list,
        description="The printed words that decided the kind, one span per printed line. "
        "Empty only for unknown.",
    )
    scanned: bool = Field(default=False, description="Every page is scanned (no text layer).")
    scanned_pages: list[PageNumber] = Field(
        default_factory=list, description="Pages that are an image with no text layer."
    )

    @model_validator(mode="after")
    def _decided_by_print(self) -> Self:
        if self.rule not in _KIND_RULES[self.kind]:
            raise ValueError(f"kind {self.kind} is not decided by rule {self.rule}")
        if (self.kind is DocumentKind.UNKNOWN) == bool(self.evidence):
            raise ValueError("a kind other than unknown needs its printed evidence (only)")
        if self.scanned != (self.rule is KindRule.NO_TEXT_LAYER):
            raise ValueError("a scanned document is unknown by no_text_layer, and only it")
        if self.scanned_pages != sorted(set(self.scanned_pages)):
            raise ValueError("scanned pages are listed once, in order")
        return self


class ModelUsage(ContractModel):
    provider: str
    model: str
    stage: str = Field(description="text | judge | plain (recovery stage).")
    calls: int = Field(ge=0, description="Calls sent (cached replies are not counted).")
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    cost_usd: float | None = Field(default=None, ge=0)


class TokenAllowance(ContractModel):
    cap: int = Field(ge=1, description="ENGINE_CLAUDE_TOKEN_CAP: cumulative Claude tokens.")
    committed: int = Field(ge=0, description="Claude tokens used so far, all documents.")
    remaining: int = Field(ge=0)


class Extraction(ContractModel):
    document_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    pages: int = Field(ge=1)
    parser: ParserInfo
    facts: list[Fact] = Field(
        description="Verified facts (both keys) and couldn't-confirm facts with their page."
    )
    plan_levels: list[PlanLevel] = Field(
        default_factory=list,
        description="The plan levels this document prints as table column headers, in "
        "document order (never ranked by name), each with its printed header as evidence. "
        "Empty when it prints none. A level-specific fact names one in "
        "qualifiers.plan_level_id; a shared fact applies to every level.",
    )
    plan_family: DocumentFamily | None = Field(
        default=None,
        description="The plan family this document describes: its printed name with "
        "evidence (or the neutral name, labelled not from the document) and its level ids "
        "(every plan_levels id, in order). Null only in results saved before WP6.",
    )
    document_class: DocumentClassification | None = Field(
        default=None,
        description="What the document is (SBC, student plan, travel plan, certificate or "
        "ID card, brochure, unknown) with the printed words that decided it, and its "
        "scanned pages. Null only in results saved before WP6.",
    )
    contacts: list[Contact] = Field(
        default_factory=list,
        description="The insurer's and plan's contacts the document prints (phone, email, "
        "website, mailing address), each with its purpose, the printed sentence it is in "
        "(purpose_label) and every printed place as evidence; proven by format from the "
        "printed words, no model. Government and regulator contacts and contacts printed "
        "only inside federally required notices are left out. Empty in results saved "
        "before P5.",
    )
    printed: dict[str, Printed] = Field(
        default_factory=dict,
        description="Fact id -> the exact printed words (and column) of its evidence (quotes).",
    )
    open_items: list[OpenItem] = Field(default_factory=list)
    model_calls: int = Field(default=0, description="Cloud model calls made for this document.")
    dictionary_version: str = Field(default="", description="Category dictionary version.")
    categories: list[CategoryInfo] = Field(
        default_factory=list, description="The category dictionary the facts were mapped with."
    )
    category_search: dict[str, PageNumber | None] = Field(
        default_factory=dict,
        description="For each dictionary category no fact of this document maps to: the first "
        "page where one of its dictionary wordings is printed (couldn't confirm - check that "
        "page), or null when none is printed anywhere. Searched by the dictionary's wording "
        "only, not by meaning.",
    )
    plain: dict[str, str] = Field(
        default_factory=dict,
        description="Fact id -> the one plain-words line shown under a VERIFIED fact "
        "(D-095): a code sentence for a common category or a line written from the fact's "
        "printed label and quote, present only when a judge confirmed it keeps the printed "
        "words' meaning (explanation, never evidence).",
    )
    checks_incomplete: bool = Field(
        default=False,
        description="True when model checks the user consented to could not all run (a "
        "provider refused - budget, rate limit, unprocessable - timed out, failed, or a "
        "cost or token cap was reached). What the local readers verified is still "
        "returned; everything else is couldn't confirm with its page.",
    )
    checks_incomplete_reasons: list[str] = Field(
        default_factory=list, description="Why, as short codes (never document content)."
    )
    model_usage: list[ModelUsage] = Field(
        default_factory=list, description="Tokens and cost per provider and stage."
    )
    claude_tokens: TokenAllowance | None = Field(
        default=None, description="The cumulative Claude token allowance, when one is set."
    )
    instructions_check: InstructionsCheck | None = Field(
        default=None,
        description="The hidden-instruction check (D-090); null when no model was to read "
        "the document.",
    )
    model_cost_usd: float | None = Field(
        default=0.0,
        ge=0,
        description="USD charged for this document's model calls at list price "
        "(capped per document); null when a call's cost could not be known.",
    )

    @model_validator(mode="after")
    def _levels(self) -> Self:
        ids = [lvl.id for lvl in self.plan_levels]
        if len(set(ids)) != len(ids):
            raise ValueError("plan level ids are unique")
        if [lvl.order for lvl in self.plan_levels] != list(range(len(ids))):
            raise ValueError("plan levels are listed in document order 0..n-1")
        if any(lvl.name is None for lvl in self.plan_levels):
            raise ValueError("every printed plan level has its printed name")
        if any(
            e.document_sha256 != self.document_sha256
            for lvl in self.plan_levels
            for e in lvl.evidence
        ):
            raise ValueError("a plan level's evidence is in this document")
        known = set(ids)
        if any(
            f.qualifiers.plan_level_id is not None and f.qualifiers.plan_level_id not in known
            for f in self.facts
        ):
            raise ValueError("a fact names a plan level this document does not print")
        return self

    @model_validator(mode="after")
    def _family_and_kind(self) -> Self:
        evidence = [
            *(self.plan_family.evidence if self.plan_family else []),
            *(self.document_class.evidence if self.document_class else []),
        ]
        if any(e.document_sha256 != self.document_sha256 for e in evidence):
            raise ValueError("a family name's or kind's evidence is in this document")
        if any(e.page > self.pages for e in evidence):
            raise ValueError("evidence lies on a page of this document")
        if self.plan_family and self.plan_family.level_ids != [lvl.id for lvl in self.plan_levels]:
            raise ValueError("the family lists exactly the document's plan levels, in order")
        for c in self.contacts:
            if any(e.document_sha256 != self.document_sha256 for e in c.evidence):
                raise ValueError("a contact's evidence is in this document")
            if any(e.page > self.pages for e in c.evidence):
                raise ValueError("a contact's evidence lies on a page of this document")
            if self.plan_family and c.plan_family_id != self.plan_family.id:
                raise ValueError("a contact belongs to this document's plan family")
        if self.document_class:
            pages = self.document_class.scanned_pages
            if any(p > self.pages for p in pages):
                raise ValueError("a scanned page is a page of this document")
            if self.document_class.scanned != (len(pages) == self.pages):
                raise ValueError("the document is scanned exactly when every page is")
        return self
