"""Owner 2026-12-10: proposals of one cell are one fact, keeping their evidence. The
reconciler merges one cell's candidates; what can still arrive twice is one cell's
repeated amount ("Tier 1: $0 Copayment Tier 2: $0 Copayment"): two facts that differ
only by which printed "$0" they point at, shown identically. They become one fact with
both evidence spans. Synthetic facts only."""

from app.api.extract import _one_fact_per_cell
from app.schemas.extraction import Printed
from app.schemas.facts import Evidence
from tests import factories as fx


def _ev(start: int) -> Evidence:
    return Evidence(
        document_sha256=fx.SHA,
        page=2,
        value_span=fx.span(start, start + 2, 2),
        row_label_span=fx.span(0, 9, 2),
    )


def test_identical_facts_of_one_cell_become_one_fact_with_all_evidence() -> None:
    cell = Printed(text="Tier 1: $0 Copayment Tier 2: $0 Copayment", column_header="In-Network")
    a = fx.fact(id="f1", value=fx.amount("0"), evidence=[_ev(8)])
    b = fx.fact(id="f2", value=fx.amount("0"), evidence=[_ev(29)])
    other = fx.fact(id="f3", value=fx.amount("5"), evidence=[_ev(40)])
    facts, printed = _one_fact_per_cell(
        [a, b, other], {"f1": cell, "f2": cell, "f3": Printed(text="$5")}
    )
    assert [f.id for f in facts] == ["f1", "f3"]
    assert [e.value_span.start for e in facts[0].evidence] == [8, 29]
    assert set(printed) == {"f1", "f3"}


def test_facts_shown_differently_are_kept_apart() -> None:
    a = fx.fact(id="f1", value=fx.amount("0"), evidence=[_ev(8)])
    b = fx.fact(id="f2", value=fx.amount("0"), evidence=[_ev(29)])
    facts, _ = _one_fact_per_cell(
        [a, b],
        {"f1": Printed(text="$0", column_header="In-Network"), "f2": Printed(text="$0")},
    )
    assert [f.id for f in facts] == ["f1", "f2"]
