"""Owner decision 2 (2026-12-18): D-047 stays strict; only the two reading bugs found in
D-123 are fixed, each only where the printed words support it. Invented pages and cells.

P3: the lead-in of an amount ("Out-of-network:") does not reach back into the previous
amount's own words ("... family per calendar year"), when the words it would borrow print
the very basis the amount already reads. Otherwise it stays unclear, as before.

P4: a short line inside a value column (a "per prescription" line under an in-network
price) is a cell, not a heading of the label column: it never decides another column's
amount's basis. A heading printed left of every amount column still does.
"""

from app.reconcile.layout import read_layouts
from app.recovery.page_context import headings_above
from app.recovery.semantic import interpret
from app.schemas.facts import Basis
from tests.test_owner_rules_2026_11_29 import _page

DEDUCTIBLE = (
    "In-Network: $0 individual or $0 family per calendar year "
    "Out-of-network: $4,000 individual or $8,000 family per calendar year"
)

# ------------------------------------------------------------------ P3: lead-in


def test_a_network_lead_in_does_not_borrow_the_previous_amounts_basis() -> None:
    x = interpret(DEDUCTIBLE, label="What is the overall deductible?", term_rules=True)
    assert [i.basis for i in x.interpretations] == [Basis.PER_YEAR] * 4
    assert "basis_unclear" not in x.problems


def test_the_borrowed_basis_must_match_the_amounts_own_reading() -> None:
    # the previous amount prints "per visit", this one prints nothing: still unclear
    x = interpret("In-Network: $100 per visit Out-of-network: $200", label="Specialist visit")
    assert x.interpretations[1].basis is Basis.UNCLEAR
    assert x.interpretations[1].basis_source == "lead_in:may_define"
    # the previous amount prints "per visit", this one "per day": still unclear
    y = interpret(
        "In-Network: $100 per visit Out-of-network: $200 per day", label="Specialist visit"
    )
    assert y.interpretations[1].basis is Basis.UNCLEAR


def test_a_lead_in_that_is_not_a_network_label_is_unchanged() -> None:
    # D-047: a lead-in that prints a basis may define the amount's (test_p4_rules, kept)
    two = interpret("Scans: $10 fee. Rides per Accident: $20 fee", label="Widget Care")
    assert [r.basis for r in two.interpretations] == [Basis.NOT_STATED, Basis.UNCLEAR]
    one = interpret("Coverage Period Maximum per Accident: $500", label="Widget Care")
    assert one.interpretations[0].basis is Basis.UNCLEAR


def test_a_network_lead_in_that_prints_a_basis_itself_stays_unclear() -> None:
    x = interpret(
        "In-Network: $0 family per calendar year Out-of-network per visit: $40",
        label="What is the overall deductible?",
        term_rules=True,
    )
    assert x.interpretations[-1].basis is Basis.UNCLEAR


# ------------------------------------------------------------------ P4: heading

DRUGS = [
    (50, 60, "Service"),
    (214, 60, "In network"),
    (330, 60, "Out of network"),
    (54, 80, "Brand drugs"),
    (214, 80, "$40 copay"),
    (330, 80, "50% coinsurance"),
    (214, 92, "per prescription"),  # a line of the in-network cell above
    (54, 104, "Other drugs"),
    (214, 104, "$60 copay"),
    (330, 104, "50% coinsurance"),
]


def test_a_line_inside_a_value_column_is_not_a_heading() -> None:
    (layout,) = read_layouts(_page(DRUGS))
    assert "per prescription" not in headings_above(layout, (330, 96, 400, 106))


def test_a_heading_left_of_every_amount_column_is_kept() -> None:
    rates = [
        (50, 80, "Monthly rates"),
        (214, 90, "Cost"),
        (54, 102, "Clinic Pass"),
        (214, 102, "$40"),
    ]
    (layout,) = read_layouts(_page(rates))
    assert "Monthly rates" in headings_above(layout, (214, 94, 230, 104))
    # the same line, printed in the label column above the drug rows, is still a heading
    (drugs,) = read_layouts(_page([*DRUGS, (50, 70, "(Per Person, Annually)")]))
    assert "(Per Person, Annually)" in headings_above(drugs, (330, 96, 400, 106))
