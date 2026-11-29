"""P4 rules (2026-11-29): made-up words in the documents' geometry; each test fails with
its rule turned off.

1. A lead-in that names an amount and prints a basis its own statement lost
   ("Coverage Period Maximum per Accident: $500" - a capitalised word before the colon
   starts a new statement) makes the amount unclear, never "not stated" (e4a351 p10).
2. A row label whose printed cell holds indented lines under its name (a condition, a
   cross-reference; f649df p4) is shown with its name only; the indented lines become the
   fact's conditions. A section heading the name repeats is printed once.
3. Under proven plan-level columns, a value equal to a reader's "column header" that is
   really the first data row (e4a351 p8) is a value, not a heading; a value equal to a
   proven header (a plan's name, a network tier) still is a heading.
"""

from app.reconcile.engine import Fact
from app.reconcile.layout import read_layouts
from app.recovery.page_context import Binding, Column
from app.recovery.pipeline import Engines, RecoveryPipeline, _repeats_header
from app.recovery.present import _contract_label, split_label
from app.recovery.restrictions import VerifiedFact
from app.recovery.semantic import interpret
from app.schemas.facts import Basis
from tests.test_owner_rules_2026_11_28 import _page as _ruled
from tests.test_owner_rules_2026_11_29 import _page
from tests.test_reconcile import _doc
from tests.test_recovery import OPEN, FakeReader, _auth

# ------------------------------------------- 1. a lead-in that prints a basis


def test_a_lead_in_that_prints_a_basis_makes_the_amount_unclear() -> None:
    x = interpret("Coverage Period Maximum per Accident: $500", label="Widget Care")
    assert not x.passed and x.interpretations[0].basis is Basis.UNCLEAR
    assert x.interpretations[0].basis_source == "lead_in:may_define"
    # the second of two amounts: its lead-in follows the first amount's statement
    two = interpret("Scans: $10 fee. Rides per Accident: $20 fee", label="Widget Care")
    assert [r.basis for r in two.interpretations] == [Basis.NOT_STATED, Basis.UNCLEAR]


def test_a_lead_in_without_a_basis_or_kept_in_the_statement_is_unchanged() -> None:
    # no basis in the lead-in: "not stated" as before
    plain = interpret("Upper Limit: $500", label="Widget Care")
    assert plain.passed and plain.interpretations[0].basis is Basis.NOT_STATED
    # a lowercase lead-in stays in the amount's own statement: its basis is read
    kept = interpret("Snack maximum per day: $25", label="Widget Care")
    assert kept.passed and kept.interpretations[0].basis is Basis.PER_DAY


# ------------------------------------------- 2. indented lines in a label cell

# f649df p4: the row's name at x=59, indented lines at x=67, the value at x=350 beside
# the second line
CELL = [
    (59, 200, "Widget Onset of Earlier Ailments"),
    (67, 211, "Member must be under 50 years of age"),
    (350, 211, "Up to the Term limit"),
    (67, 222, "Refer to the WIDGET ONSET provision"),
    (67, 233, "for further details"),
    (59, 260, "Next Benefit"),
]
LABEL = (
    "Widget Onset of Earlier Ailments Member must be under 50 years of age "
    "Refer to the WIDGET ONSET provision for further details"
)
VALUE_BOX = (350.0, 204.0, 430.0, 213.0)


def test_indented_label_lines_are_conditions_not_the_name() -> None:
    (layout,) = read_layouts(_page(CELL))
    name, lines = split_label(layout, LABEL, VALUE_BOX)
    assert name == "Widget Onset of Earlier Ailments"
    assert lines == [
        "Member must be under 50 years of age",
        "Refer to the WIDGET ONSET provision",
        "for further details",
    ]


def test_aligned_label_lines_stay_the_name() -> None:
    # control: the same lines aligned under the first one are the name's continuation
    aligned = [(59, y, t) if x == 67 else (x, y, t) for x, y, t in CELL]
    (layout,) = read_layouts(_page(aligned))
    assert split_label(layout, LABEL, VALUE_BOX) == (LABEL, [])


def test_a_label_the_page_does_not_spell_is_not_split() -> None:
    (layout,) = read_layouts(_page(CELL))
    other = "Widget Onset of Earlier Ailments Member must be over 50"
    assert split_label(layout, other, VALUE_BOX) == (other, [])
    # nor when the value is not beside the label's lines
    assert split_label(layout, LABEL, (350.0, 400.0, 430.0, 410.0)) == (LABEL, [])


def _table_fact(groups: tuple[str, ...], label: str) -> VerifiedFact:
    return VerifiedFact(
        Fact(1, label, groups, "Cover", 1, "Up to the Term limit", VALUE_BOX, bounded=False)
    )


def test_a_section_heading_the_name_repeats_is_printed_once() -> None:
    (layout,) = read_layouts(_page(CELL))
    heading = ("Widget Onset of Earlier Ailments",)
    label, lines = _contract_label(_table_fact(heading, LABEL), layout)
    assert label == "Widget Onset of Earlier Ailments"
    assert lines[0] == "Member must be under 50 years of age"
    # a heading the name does not repeat stays in front of it
    label, _ = _contract_label(_table_fact(("Travel Extras",), LABEL), layout)
    assert label == "Travel Extras Widget Onset of Earlier Ailments"


# ------------------------------------------- 3. a first data row read as the header row


def _first_row_page() -> bytes:
    # e4a351 p8: the plan split (x=354) is drawn only in the header row; each benefit row
    # is one cell across both plans; the first data row's value is what the reader took
    # for the column header, and the next row prints the same words
    return _ruled(
        [(70, 50, 550), (92, 50, 550), (115, 50, 550), (149, 50, 550)],
        [(51, 91, 713), (156, 70, 562), (354, 70, 92), (550, 91, 713)],
        [
            (160, 83, "Basic"),
            (358, 83, "Premium Plan"),
            (57, 107, "Scans"),
            (162, 107, "Paid to the Term Maximum"),
            (57, 131, "Infusions"),
            (162, 131, "Paid to the Term Maximum"),
        ],
    )


def test_a_first_data_row_read_as_the_header_is_not_a_heading_under_plan_columns() -> None:
    pdf = _first_row_page()
    rows = [("Infusions", "Paid to the Term Maximum", "Paid to the Term Maximum")]
    reader = FakeReader(_doc("opendataloader", rows))
    result = RecoveryPipeline(Engines(reader), policy=OPEN).run(pdf, _auth(pdf))
    got = [(c.evidence.anchor, list(c.semantic_reasons)) for c in result.clauses]
    assert ("Infusions", ["judge_not_run"]) in got  # read, waiting for a judge
    assert all("value_is_column_header" not in r for _, r in got)


def _binding() -> Binding:
    box = (0.0, 0.0, 1.0, 1.0)
    return Binding(((Column("level", "Basic", box), Column("level", "Premium Plan", box)),))


def test_a_proven_header_repeated_as_the_value_is_still_a_heading() -> None:
    term = "Paid to the Term Maximum"
    assert _repeats_header("Premium Plan", term, _binding())
    assert _repeats_header("In-Network", "In-Network", _binding())
    assert not _repeats_header(term, term, _binding())
    # outside plan columns the reader's header decides, as before
    assert _repeats_header(term, term, Binding())
