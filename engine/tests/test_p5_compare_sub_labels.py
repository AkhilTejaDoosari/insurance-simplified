"""P5 (D-070, D-071): a benefit's own sub-labels inside one plan.

A brochure prints a benefit as a table row under a section heading ("Other Services" /
"Gizmo", the reader proves the heading) and again with a limit line under it whose heading
the clause reader proves from the layout ("Gizmo — Maximum limit:"). Both are the same
benefit of that plan: one row, never a second row that the other plan "does not mention".

Made-up documents, labels and amounts; each test fails with its rule turned off.
"""

from typing import Any

from app.compare import proven_heading
from app.schemas.comparison import RowMarker, Section
from app.schemas.facts import FactState
from tests.test_p5_compare import _ev, doc, run, unconfirmed, verified

TABLE = "Coinsurance — Other Services Gizmo"
LIMIT = "Gizmo — Maximum limit:"
OTHER_PAGES = ["Nothing here.", "The Gizmo benefit is excluded in some countries."]


def _table(page: int = 3, label: str = TABLE, heading: str | None = "Other Services") -> Any:
    return verified("a", label, n="100", evidence=[_ev("a", page)], group_heading=heading)


def _limit(page: int = 3, label: str = LIMIT, n: str = "50000") -> Any:
    return verified("a", label, n=n, evidence=[_ev("a", page)])


def _rows_holding(out: Any, plan: str, labels: set[str]) -> list[Any]:
    return [r for r in out.rows if labels & {f.benefit_label for f in r.details.get(plan, [])}]


def test_proven_heading_only_for_a_sub_label_that_names_no_benefit() -> None:
    assert proven_heading(LIMIT) == "Gizmo"
    assert proven_heading("Gizmo — Limit per day:") == "Gizmo"
    assert proven_heading("Gizmo — Ages 18 through 69") == "Gizmo"
    # a column heading, a sub-label naming something, no sub-label: no proven heading
    assert proven_heading("Coinsurance — Maximum") == ""
    assert proven_heading("Gizmo — Deductible per occurrence:") == ""
    assert proven_heading("Gizmo") == ""


def test_a_sub_label_heading_and_the_row_under_the_reader_heading_are_one_benefit() -> None:
    for facts in ([_table(), _limit()], [_limit(), _table()]):  # either document order
        a = doc("a", facts, pages=["x", "y", "z"])
        b = doc("b", [], pages=OTHER_PAGES)
        out = run(a, b)
        rows = _rows_holding(out, "a", {TABLE, LIMIT})
        assert len(rows) == 1
        row = rows[0]
        assert {f.benefit_label for f in row.details["a"]} == {TABLE, LIMIT}
        # the other plan prints the benefit's name: couldn't confirm with its page
        assert row.section is Section.IN_ALL
        cell = row.cells["b"]
        assert cell.state is FactState.COULDNT_CONFIRM and cell.check_page == 2


def test_on_different_pages_they_stay_apart() -> None:
    a = doc("a", [_table(page=3), _limit(page=4)], pages=["w", "x", "y", "z"])
    out = run(a, doc("b", [], pages=OTHER_PAGES))
    assert len(_rows_holding(out, "a", {TABLE, LIMIT})) == 2


def test_a_sub_label_that_names_something_is_not_joined() -> None:
    named = "Gizmo — Ransom payments:"
    a = doc("a", [_table(), _limit(label=named)], pages=["x", "y", "z"])
    out = run(a, doc("b", [], pages=OTHER_PAGES))
    assert len(_rows_holding(out, "a", {TABLE, named})) == 2


def test_only_a_heading_the_reader_proved_counts() -> None:
    # "Other Services" is only inferred from two names sharing it (group_headings), not
    # proven by the reader: the row name under it does not join the sub-label's heading
    inferred = [
        _table(label="Other Services Gizmo", heading=None),
        _table(label="Other Services Widget", heading=None),
        _limit(),
    ]
    out = run(doc("a", inferred, pages=["x", "y", "z"]), doc("b", [], pages=OTHER_PAGES))
    assert len(_rows_holding(out, "a", {"Other Services Gizmo", LIMIT})) == 2


def test_two_benefits_limits_on_one_page_stay_two_benefits() -> None:
    widget = "Widget — Maximum limit:"
    a = doc("a", [_table(), _limit(), _limit(label=widget, n="2000")], pages=["x", "y", "z"])
    out = run(a, doc("b", [], pages=OTHER_PAGES))
    assert len(_rows_holding(out, "a", {TABLE, LIMIT})) == 1
    widget_rows = _rows_holding(out, "a", {widget})
    assert len(widget_rows) == 1
    assert {f.benefit_label for f in widget_rows[0].details["a"]} == {widget}


def test_limits_per_adult_child_and_family_stay_separate_facts_of_one_benefit() -> None:
    labels = [
        "Carrier Mishap — Maximum Limit per adult:",
        "Carrier Mishap — Maximum Limit per Child:",
        "Carrier Mishap — Maximum Limit per Family:",
    ]
    a = doc(
        "a",
        [
            _table(label="Coinsurance — Other Services Carrier Mishap"),
            *(
                _limit(label=lbl, n=n)
                for lbl, n in zip(labels, ("50000", "25000", "100000"), strict=True)
            ),
            unconfirmed("a", "Carrier Mishap — Ages 70 through 74", page=3),
        ],
        pages=["x", "y", "z"],
    )
    b = doc("b", [verified("b", "Carrier Mishap", n="10000")])
    out = run(a, b)
    rows = _rows_holding(out, "a", set(labels))
    assert len(rows) == 1
    got = [f.benefit_label for f in rows[0].details["a"]]
    # every limit stays its own fact, in document order (verified first), none dropped
    assert got[1:4] == labels and len(got) == 5
    assert len({f.id for f in rows[0].details["a"]}) == 5
    assert rows[0].section is Section.IN_ALL and RowMarker.DIFFERS in rows[0].markers
