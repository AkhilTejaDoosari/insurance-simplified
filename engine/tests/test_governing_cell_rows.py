"""P5 (D-123, batch b4 step 1): a limitation cell that crosses a row line is read from the
printed page and attached to exactly the rows the drawing proves it belongs to - never
another row's text. Invented words only.

Page: label 0-200 | In-Network 200-300 | Limitations 300-500.
Rows: header 0-40 | Alpha 40-60 | Beta 60-80 | Gamma 80-100 | Delta 100-120.
Words are 8 pt tall (``w``)."""

from app.reconcile.engine import Fact
from app.reconcile.layout import Box, PageLayout, Rule, Word
from app.recovery.restrictions import link

NET, LIM = "In-Network", "Limitations, Exceptions, & Other Important Information"
V_RULES = [Rule(x, 0, 120) for x in (0, 200, 300, 500)]
FRAME = [Rule(y, 0, 500) for y in (0, 40, 120)]
LABEL_AND_NET_ROWS = [Rule(y, 0, 300) for y in (60, 80, 100)]
HEADER = [Word("Limitations,", "limitations", Box(310, 10, 380, 18)),
          Word("Exceptions", "exceptions", Box(390, 10, 450, 18))]  # fmt: skip


def w(text: str, x0: float, top: float) -> Word:
    return Word(text, text.lower(), Box(x0, top, x0 + 6 * len(text), top + 8))


def page(cell_words: list[Word], lim_rows: tuple[float, ...]) -> PageLayout:
    """``lim_rows``: the heights where a rule crosses the Limitations column."""
    rules = [*FRAME, *LABEL_AND_NET_ROWS, *(Rule(y, 300, 500) for y in lim_rows)]
    labels = [
        w(t, 10, y + 4) for t, y in (("Alpha", 40), ("Beta", 60), ("Gamma", 80), ("Delta", 100))
    ]
    words = [*HEADER, *labels, w("None", 310, 104), *cell_words]
    return PageLayout(1, 600, 800, words, rules, V_RULES)


def fact(label: str, top: float, header: str = NET, value: str = "0% coinsurance") -> Fact:
    return Fact(1, label, (), header, 1, value, (210, top + 4, 290, top + 12), True,
                label_box=(10, top + 4, 150, top + 12))  # fmt: skip


def delta_none() -> Fact:
    # a verified limitation on another row makes the page a governing page
    return Fact(1, "Delta", (), LIM, 1, "None", (310, 104, 340, 112), True,
                label_box=(10, 104, 150, 112))  # fmt: skip


def rows() -> list[Fact]:
    return [fact("Alpha", 40), fact("Beta", 60), fact("Gamma", 80), delta_none()]


# --- a cell's text that runs past the row rule into the next row's cell -----------------
EVERY_ROW = (60, 80, 100)


def test_a_line_running_a_little_past_the_row_rule_is_read_for_its_own_row_only() -> None:
    # Alpha's last line (54-62) runs 2 pt past the rule at 60 - a quarter of its height,
    # its middle is above the rule. Beta's cell holds its own words only.
    cell = [w("Zorbel", 310, 42), w("quantum.", 310, 54), w("Plink", 310, 66)]
    out = link(rows(), [page(cell, EVERY_ROW)])
    assert out[0].restrictions == ["Zorbel quantum."] and out[0].open_conditions == []
    assert out[1].restrictions == ["Plink"] and out[1].open_conditions == []
    assert out[2].open_conditions == ["governing_text_unverified"]  # Gamma: blank cell


def test_a_line_printed_across_the_row_rule_keeps_both_rows_open() -> None:
    # the line's middle sits on the rule (56-64 across 60): the drawing does not say
    # whose it is
    cell = [w("Zorbel", 310, 42), w("quantum.", 310, 56), w("Plink", 310, 68)]
    out = link(rows(), [page(cell, EVERY_ROW)])
    assert out[0].open_conditions == ["governing_text_unverified"]
    assert out[1].open_conditions == ["governing_text_unverified"]


def test_a_line_mostly_past_the_rule_is_not_read_for_either_row() -> None:
    # 3.5 of its 8 pt lie below the rule: more than a descender's overhang
    cell = [w("Zorbel", 310, 42), w("quantum.", 310, 55.5), w("Plink", 310, 68)]
    out = link(rows(), [page(cell, EVERY_ROW)])
    assert out[0].open_conditions == ["governing_text_unverified"]
    assert out[1].open_conditions == ["governing_text_unverified"]


# --- a limitation cell merged over several rows -----------------------------------------
MERGED = (100,)  # no rule crosses the Limitations column between Alpha and Gamma


def test_a_merged_cell_that_mentions_limitations_is_read_for_every_row_it_spans() -> None:
    # the cell's own text says "limitations": that is not the column's header (which is
    # printed above the rows), so the merged cell is read for Alpha, Beta and Gamma
    # (lines 4 pt apart: one paragraph; "limitations." level with Gamma's label)
    lines = ("Zorbel", "quantum", "fizzle", "wobble", "limitations.")
    cell = [w(t, 310, 42 + 12 * i) for i, t in enumerate(lines)]
    out = link(rows(), [page(cell, MERGED)])
    for vf in out[:3]:
        assert vf.restrictions == [" ".join(lines)] and vf.open_conditions == []
    assert out[3].restrictions == []  # Delta's own cell: "None"


def test_the_column_header_inside_a_cell_still_keeps_the_rows_open() -> None:
    # an unruled column: the "cell" reaches up over the header, printed above the rows
    rules = [Rule(y, 0, 500) for y in (0, 120)] + [Rule(y, 0, 300) for y in (40, 60, 80, 100)]
    layout = PageLayout(1, 600, 800, [*HEADER, w("Zorbel", 310, 42)], rules, V_RULES)
    out = link(rows(), [layout])
    assert all(vf.open_conditions == ["governing_text_unverified"] for vf in out[:3])


# --- a verified limitation cell whose text crosses a drawn row rule ---------------------
def alpha_verified(value: str, bottom: float) -> Fact:
    return Fact(1, "Alpha", (), LIM, 1, value, (310, 42, 450, bottom), True,
                label_box=(10, 44, 150, 52))  # fmt: skip


def test_a_verified_cell_running_across_a_row_rule_is_not_attached_to_its_row() -> None:
    # a reader proposed Alpha's and Beta's text as one Alpha cell, and the rule at 60
    # across the Limitations column runs between them: Alpha gets only its own cell
    cell = [w("Zorbel", 310, 42), w("Plink", 310, 66)]
    facts = [fact("Alpha", 40), alpha_verified("Zorbel Plink", 74), fact("Beta", 60), delta_none()]
    out = link(facts, [page(cell, EVERY_ROW)])
    assert out[0].restrictions == ["Zorbel"] and out[0].open_conditions == []
    assert out[2].restrictions == ["Plink"] and out[2].open_conditions == []


def test_a_verified_cell_across_a_rule_whose_own_cell_cannot_be_read_stays_open() -> None:
    # Alpha's own cell (40-60) has a line across its bottom rule: nothing is attached
    cell = [w("Zorbel", 310, 42), w("quantum", 310, 56), w("Plink", 310, 68)]
    facts = [fact("Alpha", 40), alpha_verified("Zorbel quantum Plink", 76), delta_none()]
    out = link(facts, [page(cell, EVERY_ROW)])
    assert out[0].restrictions == [] and out[0].open_conditions == ["governing_text_unverified"]


def test_a_verified_merged_cell_with_no_rule_across_it_is_attached_as_before() -> None:
    cell = [w("Zorbel", 310, 42), w("Plink", 310, 56)]
    facts = [fact("Alpha", 40), alpha_verified("Zorbel Plink", 64), fact("Beta", 60), delta_none()]
    out = link(facts, [page(cell, MERGED)])
    assert out[0].restrictions == ["Zorbel Plink"] and out[0].open_conditions == []
    assert out[2].restrictions == ["Zorbel Plink"] and out[2].open_conditions == []
