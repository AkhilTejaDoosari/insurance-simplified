"""Grid reading (open the tap): ruled value cells proposed as (row label, header, value)
from the page's geometry. Synthetic layouts only."""

from app.reconcile.layout import Box, PageLayout, Rule, Word
from app.recovery.grid_cells import grid_candidates

# columns: group 0-100 | label 100-250 | network 250-400 | out-of-network 400-550
COLS = [Rule(x, 0, 200) for x in (0, 100, 250, 400, 550)]
# header row 0-40; rows 40-80, 80-120; the group cell (0-100) spans 40-120
ROWS = [Rule(y, 0, 550) for y in (0, 40, 200)] + [Rule(y, 100, 550) for y in (80, 120)]
ROWS += [Rule(120, 0, 100)]
# row 120-200: a value cell merged over two label rows (label rule at 160 only)
ROWS += [Rule(160, 0, 250)]


def w(text: str, x0: float, top: float) -> Word:
    return Word(text, text.lower(), Box(x0, top, x0 + 6 * len(text), top + 8))


def page(number: int = 1, words: list[Word] | None = None) -> PageLayout:
    base = [
        w("Event", 5, 10),
        w("Service", 105, 10),
        w("Network", 255, 10),
        w("Outside", 405, 10),
        w("Visit", 5, 50),
        w("Specialist", 105, 50),
        w("$40", 255, 50),
        w("Not", 405, 50),
        w("covered", 430, 50),
        w("Urgent", 105, 90),
        w("$75", 255, 90),
        w("50%", 405, 90),
        w("Lab", 105, 130),
        w("X-ray", 105, 170),
        w("$10", 255, 140),  # one value merged over Lab and X-ray: no own row
    ]
    return PageLayout(number, 600, 800, words if words is not None else base, ROWS, COLS)


def test_each_value_cell_with_its_row_label_group_and_header() -> None:
    got = {(c.group_labels, c.label, c.header_path, c.value) for c in grid_candidates([page()])}
    assert got == {
        (("Visit",), "Specialist", ("Network",), "$40"),
        (("Visit",), "Specialist", ("Outside",), "Not covered"),
        (("Visit",), "Urgent", ("Network",), "$75"),
        (("Visit",), "Urgent", ("Outside",), "50%"),
    }


def test_a_value_merged_over_two_rows_and_the_header_cells_are_not_proposed() -> None:
    values = {c.value for c in grid_candidates([page()])}
    assert "$10" not in values and "Network" not in values


def test_a_table_continued_on_the_next_page_takes_the_header_printed_there() -> None:
    nxt = [w("Clinic", 105, 10), w("$20", 255, 10), w("$90", 405, 10), w("Lab", 105, 50)]
    cont = PageLayout(2, 600, 800, nxt, [Rule(y, 0, 550) for y in (0, 40, 80)], COLS)
    got = {(c.page, c.label, c.header_path, c.value) for c in grid_candidates([page(), cont])}
    assert (2, "Clinic", ("Network",), "$20") in got
    assert (2, "Clinic", ("Outside",), "$90") in got


def test_an_unruled_page_proposes_nothing() -> None:
    flat = PageLayout(1, 600, 800, [w("Deductible", 10, 10), w("$500", 200, 10)], [], [])
    assert grid_candidates([flat]) == []


def test_stacked_tables_take_no_header_from_a_value_of_the_table_above() -> None:
    # a page with two tables in the same ruled columns: "Area | Worldwide" on top, then a
    # plan header band ("Plan A") and "Office | $30". The column's topmost cell is the
    # first table's value, not the second table's header: nothing is proposed.
    rows = [Rule(y, 0, 550) for y in (0, 40, 80, 120)]
    words = [
        w("Area", 105, 10),
        w("Worldwide", 255, 10),
        w("Plan", 255, 50),
        w("A", 285, 50),
        w("Office", 105, 90),
        w("$30", 255, 90),
    ]
    stacked = PageLayout(1, 600, 800, words, rows, COLS)
    assert [c for c in grid_candidates([stacked]) if c.value == "$30"] == []


def test_a_table_over_three_pages_takes_the_header_of_the_page_it_starts_on() -> None:
    # page 2 continues page 1 and starts with a text cell in the value column ("Same as
    # Office"); page 3 continues page 2: its header is page 1's, never page 2's top cell
    mid = [w("Therapy", 105, 10), w("Same", 255, 10), w("as", 285, 10), w("Office", 300, 10)]
    p2 = PageLayout(2, 600, 800, mid, [Rule(y, 0, 550) for y in (0, 40, 80)], COLS)
    last = [w("Clinic", 105, 10), w("$20", 255, 10)]
    p3 = PageLayout(3, 600, 800, last, [Rule(y, 0, 550) for y in (0, 40, 80)], COLS)
    got = {(c.page, c.header_path, c.value) for c in grid_candidates([page(), p2, p3])}
    assert (3, ("Network",), "$20") in got
    assert not any(c[0] == 3 and c[1] != ("Network",) for c in got)


def test_a_continued_table_takes_no_header_when_a_text_cell_ends_the_column_before() -> None:
    # page 1's network column ends with a text cell ("Same as Office") below its header:
    # which of the two heads page 2's value is not proven, so nothing is proposed for it
    words = [*page().words[:-1], w("Same", 255, 130), w("as", 285, 130), w("Office", 300, 130)]
    first = PageLayout(1, 600, 800, words, ROWS, COLS)
    nxt = [w("Clinic", 105, 10), w("$20", 255, 10)]
    cont = PageLayout(2, 600, 800, nxt, [Rule(y, 0, 550) for y in (0, 40, 80)], COLS)
    assert [c for c in grid_candidates([first, cont]) if c.value == "$20"] == []


def test_a_value_merged_over_two_columns_is_not_proposed() -> None:
    # the network | outside rule stops above the last row: its "$75" spans both columns
    # and has no one column header
    cols = [Rule(x, 0, 120) for x in (0, 100, 250, 550)] + [Rule(400, 0, 80)]
    rows = [Rule(y, 0, 550) for y in (0, 40, 80, 120)]
    words = [
        w("Network", 255, 10),
        w("Outside", 405, 10),
        w("Specialist", 105, 50),
        w("$40", 255, 50),
        w("50%", 405, 50),
        w("Urgent", 105, 90),
        w("$75", 300, 90),
    ]
    got = {
        (c.label, c.value) for c in grid_candidates([PageLayout(1, 600, 800, words, rows, cols)])
    }
    assert ("Specialist", "$40") in got
    assert ("Urgent", "$75") not in got


def test_a_merged_value_on_a_continued_page_takes_no_merged_cell_as_its_header() -> None:
    # page 1 ends with a row merged over both value columns ("Same as Office"); page 2
    # starts with a value merged over the same two columns: no column heads it
    cols1 = [Rule(x, 0, 120) for x in (0, 100, 250, 550)] + [Rule(400, 0, 80)]
    rows = [Rule(y, 0, 550) for y in (0, 40, 80, 120)]
    words1 = [
        w("Network", 255, 10),
        w("Outside", 405, 10),
        w("Specialist", 105, 50),
        w("$40", 255, 50),
        w("50%", 405, 50),
        w("Therapy", 105, 90),
        w("Same", 300, 90),
        w("as", 330, 90),
        w("Office", 345, 90),
    ]
    first = PageLayout(1, 600, 800, words1, rows, cols1)
    cols2 = [Rule(x, 0, 80) for x in (0, 100, 250, 550)] + [Rule(400, 40, 80)]
    words2 = [w("Clinic", 105, 10), w("$75", 300, 10), w("Lab", 105, 50), w("$5", 255, 50)]
    cont = PageLayout(2, 600, 800, words2, [Rule(y, 0, 550) for y in (0, 40, 80)], cols2)
    got = [c for c in grid_candidates([first, cont]) if c.value == "$75"]
    assert got == []


def test_a_line_that_runs_across_a_column_edge_is_no_cell() -> None:
    # a shading edge at x=400 reads as a rule, but the row's sentence runs across it
    # ("... $500 per | limited to $100"): the words right of the edge are no cell
    words = [
        *page().words[:4],
        w("Bags", 105, 50),
        w("Max", 255, 50),
        w("$500", 280, 50),
        w("per", 308, 50),
        w("trip", 330, 50),
        w("and", 356, 50),
        w("then", 378, 50),  # ends at 402: runs over the edge at 400
        w("limited", 405, 50),
        w("$100", 450, 50),
    ]
    rows = [Rule(y, 0, 550) for y in (0, 40, 80)]
    got = {c.value for c in grid_candidates([PageLayout(1, 600, 800, words, rows, COLS)])}
    assert not any("$100" in v for v in got)
