"""WP6: plan levels and person columns, carried only when the layout proves them.

A value under plan-level or person columns names its column (contract: scope, plan level,
covered person, the printed header as evidence) only when the layout proves it: on a
ruled table, the value's cell is framed by the same rules as the header cells it covers
(a merged cell with no rule between two plan columns spans both); without rules, it is
aligned with one header and every other column prints something beside it, and a cell
spans columns only when its own line runs across the boundary in one piece. Anything else
is couldn't confirm. Pages use made-up words; each test fails with its rule turned off.
"""

from collections.abc import Iterator, Sequence
from datetime import UTC, datetime
from typing import Any

import pytest
from pydantic import ValidationError

from app.api.extract import extract_pdf
from app.parsing.base import sha256
from app.reconcile.layout import read_layouts
from app.recovery.page_context import Binding, names_a_level, plan_binding, plan_levels
from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass
from app.recovery.present import page_text
from app.recovery.semantic import interpret
from app.schemas.document import ParserInfo, TextSpan
from app.schemas.extraction import Extraction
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
    ValueKind,
)
from tests.test_owner_rules_2026_11_28 import _page as _ruled
from tests.test_owner_rules_2026_11_29 import _free, _Gpt, _lines, _page, _Reader

__all__ = ["_free"]  # the autouse fixture: no priced model in these tests

Words = Sequence[tuple[float, float, str]]
Box4 = tuple[float, float, float, float]


def _extract(pdf: bytes, lines: dict[str, Any]) -> Extraction:
    both = frozenset({"anthropic", "openai"})
    auth = CloudAuthorization(sha256(pdf), DocumentClass.PUBLIC_CORPUS, both, "t")
    return extract_pdf(
        pdf,
        "p",
        auth,
        text_model=_Reader(lines),
        gpt_model=_Gpt(lines),
        policy=CloudPolicy(enabled_providers=both, retention_reviewed=both),
    )


def _by_label(x: Extraction, label: str) -> list[Fact]:
    return [f for f in x.facts if f.benefit_label.split(" — ")[-1] == label]


def _levels_of(x: Extraction, facts: list[Fact]) -> list[str]:
    names = {lvl.id: lvl.name or "" for lvl in x.plan_levels}
    return sorted(names[f.qualifiers.plan_level_id] for f in facts if f.qualifiers.plan_level_id)


def _header_words(pdf: bytes, f: Fact) -> str:
    """The printed words the fact's column header span covers (engine page text)."""
    (layout,) = read_layouts(pdf)
    (span,) = f.evidence[0].column_header_spans
    return page_text(layout)[span.start : span.end]


def _cells(b: Binding) -> list[list[str]]:
    return [[c.name for c in cell] for cell in b.cells]


# ------------------------------------------- ruled tables (e4a351 pages 6-9)

# the plan split (x=354) is drawn in the header row, the scan row and the dental row; the
# clinic row is one cell across both plans; the optician row's label cell is merged into
# the value (no rule at x=156) - a cell not framed like the header cells
H_RULES = [(70, 50, 550), (92, 50, 550), (117, 50, 550), (141, 50, 550), (165, 50, 550)]
H_RULES += [(189, 50, 550)]
V_RULES = [(51, 70, 189), (156, 70, 165), (354, 70, 117), (354, 141, 165), (550, 70, 189)]
WORDS: list[tuple[float, float, str]] = [
    (160, 83, "Basic"),
    (358, 83, "Premium Plan"),
    (57, 107, "Scans"),
    (162, 107, "$500 per visit"),
    (360, 107, "$900 per visit"),
    (57, 131, "Clinic"),
    (162, 131, "Paid to the Term Maximum"),
    (57, 155, "Dental"),
    (162, 155, "$40 per visit"),
    (57, 179, "Optician"),
    (162, 179, "$25 per visit"),
]
PDF = _ruled(H_RULES, V_RULES, WORDS)
LINES = _lines(
    ("Scans", "$500", "$500 per visit"),
    ("Scans", "$900", "$900 per visit"),
    ("Clinic", "Paid to the Term Maximum", "Paid to the Term Maximum"),
    ("Dental", "$40", "$40 per visit"),
    ("Optician", "$25", "$25 per visit"),
)


@pytest.fixture(scope="module")
def ruled() -> Iterator[Extraction]:
    with pytest.MonkeyPatch.context() as mp:  # the autouse fixture is per test
        for k in ("NVIDIA", "ANTHROPIC", "OPENAI"):
            mp.setenv(f"ENGINE_PRICE_{k}_IN", "0")
            mp.setenv(f"ENGINE_PRICE_{k}_OUT", "0")
        yield _extract(PDF, LINES)


def test_a_value_in_its_plan_column_carries_its_level_and_header(ruled: Extraction) -> None:
    assert [(lvl.name, lvl.order) for lvl in ruled.plan_levels] == [
        ("Basic", 0),
        ("Premium Plan", 1),
    ]
    names = {lvl.id: lvl.name for lvl in ruled.plan_levels}
    scans = {names[f.qualifiers.plan_level_id or ""]: f for f in _by_label(ruled, "Scans")}
    for name, number in (("Basic", 500), ("Premium Plan", 900)):
        f = scans[name]
        assert f.state is FactState.VERIFIED and f.scope is FactScope.LEVEL_SPECIFIC
        assert f.value is not None and f.value.number == number
        assert f.value.basis is Basis.PER_VISIT
        assert _header_words(PDF, f) == name
        assert ruled.printed[f.id].column_header == ""  # the level travels in the qualifiers
    # a rule between the cells proves the Basic cell even with the Premium cell empty
    (dental,) = _by_label(ruled, "Dental")
    assert dental.state is FactState.VERIFIED and _levels_of(ruled, [dental]) == ["Basic"]


def test_a_merged_cell_across_the_plan_columns_applies_to_each_level(ruled: Extraction) -> None:
    clinic = _by_label(ruled, "Clinic")
    assert _levels_of(ruled, clinic) == ["Basic", "Premium Plan"]
    assert {f.state for f in clinic} == {FactState.VERIFIED}
    assert len({f.id for f in clinic}) == 2  # one fact per level, never one id


def test_a_cell_not_framed_like_the_header_cells_is_couldnt_confirm(ruled: Extraction) -> None:
    (layout,) = read_layouts(PDF)
    binding = plan_binding(layout, (162, 171, 230, 181))
    assert not binding.proven and binding.reason == "column_span_unproven"
    (optician,) = _by_label(ruled, "Optician")
    assert optician.state is FactState.COULDNT_CONFIRM
    assert optician.qualifiers.plan_level_id is None


# ------------------------------------------- unruled pages: alignment


HEAD = [(160, 83, "Basic"), (360, 83, "Premium Plan")]
SCANS = [*HEAD, (57, 110, "Scans"), (162, 110, "$500 per visit"), (360, 110, "$900 per visit")]


def _binding(words: Words, box: Box4) -> Binding:
    (layout,) = read_layouts(_page(words))
    return plan_binding(layout, box)


def test_an_aligned_value_beside_a_filled_column_is_bound() -> None:
    b = _binding(SCANS, (360, 102, 420, 112))
    assert b.proven and _cells(b) == [["Premium Plan"]]


def test_a_value_beside_an_empty_column_is_not_proven() -> None:
    # without rules, an empty neighbour could mean one cell spanning both columns
    words = [w for w in SCANS if w[2] != "$900 per visit"]
    b = _binding(words, (162, 102, 220, 112))
    assert not b.proven and b.reason == "column_span_unproven"


def test_a_value_not_lined_up_with_a_header_is_not_proven() -> None:
    # under the Basic header but lined up with none of its edges or its middle
    words = [*HEAD, (57, 110, "Scans"), (176, 110, "$500 per visit"), (420, 110, "$900")]
    b = _binding(words, (176, 102, 236, 112))
    assert not b.proven and b.reason == "column_alignment_unproven"


def test_a_line_printed_across_the_columns_spans_them() -> None:
    words = [
        *HEAD,
        (57, 140, "Clinic"),
        (162, 140, "Covered in full when referred by the campus clinic staff on site"),
    ]
    (layout,) = read_layouts(_page(words))
    line = [w for w in layout.words if w.box.x0 >= 160 and w.box.top > 100]
    box = (line[0].box.x0, line[0].box.top, max(w.box.x1 for w in line), line[0].box.bottom)
    assert box[2] > 360  # the printed line runs into the second column
    b = plan_binding(layout, box)
    assert b.proven and _cells(b) == [["Basic"], ["Premium Plan"]]


def test_two_cells_read_as_one_value_are_not_a_span() -> None:
    # the same words in both columns, a gap at the boundary: two cells, never one span
    words = [
        *HEAD,
        (57, 140, "Clinic"),
        (162, 140, "Referral needed"),
        (360, 140, "Referral needed"),
    ]
    b = _binding(words, (162, 132, 430, 142))
    assert not b.proven and b.reason == "column_span_unproven"


# ------------------------------------------- person columns


PERSONS = [(160, 83, "Member"), (300, 83, "Partner"), (440, 83, "Kid")]
P_RULES_H = [(70, 50, 550), (92, 50, 550), (117, 50, 550)]
P_RULES_V = [(51, 70, 117), (156, 70, 117), (296, 70, 117), (436, 70, 117), (550, 70, 117)]
P_WORDS = [
    *PERSONS,
    (57, 107, "Clinic Pass"),
    (162, 107, "$20 per visit"),
    (302, 107, "$30 per visit"),
    (442, 107, "$10 per visit"),
]


def test_a_value_under_person_columns_names_its_person() -> None:
    pdf = _ruled(P_RULES_H, P_RULES_V, P_WORDS)
    x = _extract(pdf, _lines(("Clinic Pass", "$30", "$30 per visit")))
    verified = [f for f in _by_label(x, "Clinic Pass") if f.state is FactState.VERIFIED]
    by_person = {f.qualifiers.covered_person: f for f in verified}
    assert set(by_person) == {"Member", "Partner", "Kid"}  # the table reader's cells too
    for person, number in (("Member", 20), ("Partner", 30), ("Kid", 10)):
        f = by_person[person]
        assert f.value is not None and f.value.number == number
        assert f.qualifiers.plan_level_id is None and f.scope is FactScope.SHARED
        assert _header_words(pdf, f) == person
    assert x.plan_levels == []


@pytest.mark.parametrize("cell", ["$900 Member $300 Kid (Partner/Kid)", "$250 per person Member"])
def test_an_amount_naming_its_person_inside_the_cell_is_couldnt_confirm(cell: str) -> None:
    # e4a351 p6: "$500,000 Student $100,000 Dependent (Spouse/Child)" - the person is not
    # a proven column, so the amount would be shown for everyone
    x = interpret(cell, label="Per Visit Maximum")
    assert not x.passed and "person_not_carried" in x.problems
    # control: an amount without a person word still reads
    assert interpret("$250 per visit", label="Per Visit Maximum").passed


@pytest.mark.parametrize(
    "cell",
    [
        # a thing named after a person is not a person (an SBC's "Member Saving Site")
        "$55 fee/visit (scan) Member Rewards Site $105 fee/visit (scan) All other sites",
        # a coverage level right after the amount is its person level (individual/family)
        "Clinic: $700 employee or $1,400 family per calendar year",
    ],
)
def test_a_coverage_level_or_a_named_thing_is_not_a_person(cell: str) -> None:
    assert "person_not_carried" not in interpret(cell, label="Yearly Excess").problems


def test_a_level_row_above_a_person_row_is_not_proven_nesting() -> None:
    words = [(160, 60, "Basic"), (360, 60, "Premium Plan"), *PERSONS, (302, 110, "$30")]
    b = _binding(words, (302, 102, 330, 112))
    assert not b.proven and b.reason == "nested_columns_unproven"


# ------------------------------------------- heading rows and level headings


def test_a_label_column_header_does_not_hide_the_plan_columns() -> None:
    (layout,) = read_layouts(_page([(57, 83, "Benefit Outline"), *SCANS]))
    assert [c.name for _, c in plan_levels([layout])] == ["Basic", "Premium Plan"]


def test_repeated_words_across_a_row_are_not_a_heading_row() -> None:
    words = [(57, 83, "Scans"), (160, 83, "Plan Pays"), (360, 83, "Plan Pays")]
    (layout,) = read_layouts(_page(words))
    assert plan_levels([layout]) == []


RATES = [
    (50, 40, "Basic Plan"),
    (50, 60, "Premium Plan"),
    (214, 90, "Cost"),
    (54, 102, "Clinic Pass"),
    (214, 102, "$40 per visit"),
]
RATES_LINE = _lines(("Clinic Pass", "$40", "$40 per visit"))


def test_a_value_under_a_level_heading_without_its_column_is_couldnt_confirm() -> None:
    # two level-shaped headings name the document's levels; the value has no level column
    (f,) = _by_label(_extract(_page(RATES), RATES_LINE), "Clinic Pass")
    assert f.state is FactState.COULDNT_CONFIRM
    # control: one such heading is the document's own plan name, not one level of several
    (f,) = _by_label(_extract(_page(RATES[1:]), RATES_LINE), "Clinic Pass")
    assert f.state is FactState.VERIFIED
    # "Level 1" (a network-tier name on an SBC) is not a level heading
    assert names_a_level("Basic", ["Basic Plan"]) and not names_a_level("Level 1", [])
    assert names_a_level("Acme Scholar Basic Plan", ["Basic"])  # after the family's name
    assert not names_a_level("Basic Care", ["Basic"])


# ------------------------------------------- the contract refuses an unproven column


def _fact(**qualifiers: Any) -> Fact:
    span = TextSpan(page=1, start=0, end=4)
    check = CheckResult(passed=True, checker="code", checker_version="1")
    judge = CheckResult(passed=True, checker="j", checker_version="1", model_family="other")
    scope = FactScope.LEVEL_SPECIFIC if qualifiers.get("plan_level_id") else FactScope.SHARED
    return Fact(
        id="f1",
        plan_id="p",
        benefit_label="Scans",
        state=FactState.VERIFIED,
        scope=scope,
        value=FactValue(kind=ValueKind.AMOUNT, number=5, currency="USD", basis=Basis.PER_VISIT),
        qualifiers=Qualifiers(**qualifiers),
        evidence=[Evidence(document_sha256="a" * 64, page=1, value_span=span)],
        provenance=Provenance(
            parser=ParserInfo(name="x", version="1"),
            structural_check=check,
            judge_check=judge,
            created_at=datetime.now(UTC),
        ),
    )


@pytest.mark.parametrize("qualifiers", [{"plan_level_id": "lvl-1"}, {"covered_person": "Kid"}])
def test_a_column_value_is_never_verified_without_its_printed_header(
    qualifiers: dict[str, str],
) -> None:
    with pytest.raises(ValidationError, match="column header"):
        _fact(**qualifiers)


def test_a_shared_fact_never_names_a_plan_level() -> None:
    shared = _fact().model_dump()
    with pytest.raises(ValidationError, match="name their plan level"):
        Fact.model_validate({**shared, "qualifiers": {"plan_level_id": "lvl-1"}})


def test_a_fact_never_names_a_level_the_document_does_not_print(ruled: Extraction) -> None:
    f = next(f for f in ruled.facts if f.qualifiers.plan_level_id)
    q = f.qualifiers.model_copy(update={"plan_level_id": "lvl-x"})
    other = f.model_copy(update={"qualifiers": q})
    with pytest.raises(ValidationError, match="does not print"):
        Extraction.model_validate({**ruled.model_dump(), "facts": [other.model_dump()]})
