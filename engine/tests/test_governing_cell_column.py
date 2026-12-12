"""Lane b1-L2: the governing column a row's limitation cell is read from (D-099) is named
only by printed text in that same column, and a cell the page break cuts is never read as
whole. Invented words only."""

from app.reconcile.engine import Fact
from app.reconcile.layout import Box, PageLayout, Rule, Word
from app.reconcile.verify import Candidate, Status, Verdict
from app.recovery.restrictions import link

NET, LIM = "In-Network", "Limitations, Exceptions, & Other Important Information"
# page 1 columns: label 0-200 | In-Network 200-300 | Limitations 300-500
# rows: header 0-40 | Alpha 40-60 | Beta 60-80 | Gamma 80-100 | Delta 100-120
V_RULES = [Rule(x, 0, 120) for x in (0, 200, 300, 500)]
LABEL_AND_NET_ROWS = [Rule(y, 0, 300) for y in (40, 60, 80, 100)]
LIM_ROWS = [Rule(y, 300, 500) for y in (40, 100)]  # one merged cell over Alpha..Gamma
FRAME = [Rule(y, 0, 500) for y in (0, 120)]
# a second table lower on the page: Questions 0-250 | Why This Matters 250-500
LOWER_V = [Rule(x, 200, 240) for x in (0, 250, 500)]
LOWER_H = [Rule(y, 0, 500) for y in (200, 240)]


def w(text: str, x0: float, top: float) -> Word:
    return Word(text, text.lower(), Box(x0, top, x0 + 6 * len(text), top + 8))


HEADER = [w("Limitations,", 310, 10), w("Exceptions", 390, 10)]
CELL = [w("Zorbel", 310, 62), w("quantum", 350, 62), w("rule.", 400, 62)]
LABELS = [w(t, 10, y + 4) for t, y in (("Alpha", 40), ("Beta", 60), ("Gamma", 80), ("Delta", 100))]


def page1(extra: list[Word] = (), h: list[Rule] = (), v: list[Rule] = ()) -> PageLayout:  # type: ignore[assignment]
    rules = [*FRAME, *LABEL_AND_NET_ROWS, *LIM_ROWS, Rule(0, 300, 500), *h]
    return PageLayout(
        1, 600, 800, [*HEADER, *CELL, *LABELS, w("None", 310, 104), *extra], rules, [*V_RULES, *v]
    )


def fact(label: str, top: float, header: str = NET, value: str = "0% coinsurance") -> Fact:
    return Fact(1, label, (), header, 1, value, (210, top + 4, 290, top + 12), True,
                label_box=(10, top + 4, 150, top + 12))  # fmt: skip


def delta_none() -> Fact:
    # a verified limitation on another row makes page 1 a governing page
    return Fact(1, "Delta", (), LIM, 1, "None", (310, 104, 340, 112), True,
                label_box=(10, 104, 150, 112))  # fmt: skip


def why_this_matters() -> Fact:
    # a verified cell of the lower table; its centre (x 275) is under In-Network on the
    # benefit table's rows, but its own column there is 250-500
    return Fact(1, "Is there a quizzle?", (), "Why This Matters:", 1, "Yes", (260, 204, 290, 212),
                True, label_box=(10, 204, 150, 212))  # fmt: skip


def test_prose_using_the_word_limitations_names_no_column() -> None:
    # "limitations" in a note under the table (no column rules at its height)
    note = [w("about", 10, 300), w("limitations", 60, 300)]
    out = link([fact("Alpha", 40), delta_none()], [page1(note)])
    assert out[0].restrictions == ["Zorbel quantum rule."] and out[0].open_conditions == []


def test_a_verified_cell_of_another_table_names_no_column_of_this_row() -> None:
    facts = [fact("Alpha", 40), delta_none(), why_this_matters()]
    out = link(facts, [page1(h=LOWER_H, v=LOWER_V)])
    assert out[0].restrictions == ["Zorbel quantum rule."] and out[0].open_conditions == []


def test_header_text_inside_a_value_column_still_keeps_the_row_open() -> None:
    # "Exceptions" printed in the In-Network column at the row's own height: two columns
    # are named for this row, so nothing is read (unchanged fail-closed rule)
    out = link([fact("Alpha", 40), delta_none()], [page1([w("Exceptions", 205, 66)])])
    assert out[0].open_conditions == ["governing_text_unverified"]


# --- a cell cut by the page break -------------------------------------------------------
# page 1 ends after Gamma (the merged cell Alpha..Gamma is the column's last cell)
SHORT_V = [Rule(x, 0, 100) for x in (0, 200, 300, 500)]
SHORT_H = [Rule(y, 0, 500) for y in (0, 100)] + [Rule(y, 0, 300) for y in (40, 60, 80)]


def short_page() -> PageLayout:
    rules = [*SHORT_H, Rule(40, 300, 500)]
    return PageLayout(1, 600, 800, [*HEADER, *CELL, *LABELS[:3]], rules, SHORT_V)


def gamma_verified() -> Fact:
    return Fact(1, "Gamma", (), LIM, 1, "Zorbel quantum rule.", (310, 62, 450, 70), True,
                label_box=(10, 84, 150, 92))  # fmt: skip


def next_page(first_band: list[Word]) -> PageLayout:
    # the header repeats (band 0-20), then the first body band 20-60
    words = [w("Limitations,", 310, 5), *first_band]
    return PageLayout(
        2, 600, 800, words, [Rule(y, 0, 500) for y in (0, 20, 60)],
        [Rule(x, 0, 60) for x in (0, 200, 300, 500)],
    )  # fmt: skip


def test_a_last_cell_continued_on_the_next_page_stays_open() -> None:
    cont = next_page([w("blorp", 310, 25), w("wibble.", 350, 25)])  # no label: the same cell
    out = link([fact("Alpha", 40), gamma_verified()], [short_page(), cont])
    assert out[0].restrictions == [] and out[0].open_conditions == ["governing_text_unverified"]


def test_a_last_cell_followed_by_a_new_row_on_the_next_page_is_read() -> None:
    new_row = next_page([w("Epsilon", 10, 25), w("Blorp", 310, 25)])
    out = link([fact("Alpha", 40), gamma_verified()], [short_page(), new_row])
    assert out[0].restrictions == ["Zorbel quantum rule."] and out[0].open_conditions == []


def test_a_new_row_whose_column_is_blank_ends_the_cell() -> None:
    new_row = next_page([w("Epsilon", 10, 25)])
    out = link([fact("Alpha", 40), gamma_verified()], [short_page(), new_row])
    assert out[0].restrictions == ["Zorbel quantum rule."] and out[0].open_conditions == []


def test_a_cell_running_on_into_the_next_rows_band_stays_open() -> None:
    # the next page prints a new label, but its column text goes on mid-sentence
    run_on = next_page([w("Epsilon", 10, 45), w("blorp", 310, 25)])
    out = link([fact("Alpha", 40), gamma_verified()], [short_page(), run_on])
    assert out[0].open_conditions == ["governing_text_unverified"]


def test_a_cell_cut_mid_sentence_stays_open_before_a_new_row() -> None:
    cut = [w("Zorbel", 310, 62), w("quantum", 350, 62), w("up", 400, 62), w("to", 420, 62)]
    page = PageLayout(1, 600, 800, [*HEADER, *cut, *LABELS[:3]], [*SHORT_H, Rule(40, 300, 500)],
                      SHORT_V)  # fmt: skip
    new_row = next_page([w("Epsilon", 10, 25), w("Blorp", 310, 25)])
    out = link([fact("Alpha", 40), gamma_verified()], [page, new_row])
    assert out[0].open_conditions == ["governing_text_unverified"]


def test_a_last_cell_with_no_ruled_table_on_the_next_page_stays_open() -> None:
    bare = PageLayout(2, 600, 800, [w("Quibble", 10, 25)], [], [])
    out = link([fact("Alpha", 40), gamma_verified()], [short_page(), bare])
    assert out[0].open_conditions == ["governing_text_unverified"]


def test_a_last_cell_on_the_last_page_is_read() -> None:
    out = link([fact("Alpha", 40), gamma_verified()], [short_page()])
    assert out[0].restrictions == ["Zorbel quantum rule."] and out[0].open_conditions == []


# --- the header row's rules set slightly in from the body's ---------------------------
def test_a_header_whose_cell_rules_sit_slightly_inside_the_column_still_names_it() -> None:
    # header row 0-40 drawn with its own rules at 302 / 496; the body column is 300-500
    header_v = [Rule(x, 0, 40) for x in (0, 200, 302, 496)]
    body_v = [Rule(x, 40, 120) for x in (0, 200, 300, 500)]
    page = PageLayout(1, 600, 800, [*HEADER, *CELL, *LABELS, w("None", 310, 104)],
                      [*FRAME, *LABEL_AND_NET_ROWS, *LIM_ROWS, Rule(0, 300, 500)],
                      [*header_v, *body_v])  # fmt: skip
    # no verified limitation on the page: only the header names the column
    proposed = Verdict(Candidate("r", 1, (), "Delta", ("x", LIM), "None"), Status.REJECTED, ())
    out = link([fact("Alpha", 40)], [page], [proposed])
    assert out[0].restrictions == ["Zorbel quantum rule."] and out[0].open_conditions == []


# --- a table continued on a page that does not repeat its header -----------------------
GRID = (0, 200, 300, 500)


def continued(xs: tuple[float, ...] = GRID) -> PageLayout:
    # page 2 continues the table: rows Kappa 0-30, Lambda 30-60, no header, no verified
    # limitation on the page
    words = [w("Kappa", 10, 4), w("Lambda", 10, 34), w("Quorp", 310, 34), w("zing.", 350, 34)]
    rules = [Rule(y, 0, 500) for y in (0, 30, 60)]
    return PageLayout(2, 600, 800, words, rules, [Rule(x, 0, 60) for x in xs])


def lambda_row() -> Fact:
    return Fact(2, "Lambda", (), NET, 1, "$5 copay", (210, 34, 290, 42), True,
                label_box=(10, 34, 150, 42))  # fmt: skip


def proposed_on_page_2() -> Verdict:
    # a reader proposed a limitation cell on page 2 that did not verify
    return Verdict(Candidate("r", 2, (), "Kappa", ("x", LIM), "None"), Status.REJECTED, ())


def test_a_page_continuing_the_same_grid_takes_the_column_named_on_the_page_before() -> None:
    out = link([fact("Alpha", 40), delta_none(), lambda_row()], [page1(), continued()],
               [proposed_on_page_2()])  # fmt: skip
    assert out[2].restrictions == ["Quorp zing."] and out[2].open_conditions == []


def test_a_page_with_another_grid_does_not_take_the_column_named_before() -> None:
    other_grid = continued((0, 200, 260, 500))
    out = link([fact("Alpha", 40), delta_none(), lambda_row()], [page1(), other_grid],
               [proposed_on_page_2()])  # fmt: skip
    assert out[2].open_conditions == ["governing_text_unverified"]


def test_a_carried_column_named_twice_on_the_page_before_stays_open() -> None:
    # page 1 also prints "exceptions" inside the In-Network column (same grid): two columns
    page = page1([w("Exceptions", 205, 66)])
    out = link([fact("Beta", 60), delta_none(), lambda_row()], [page, continued()],
               [proposed_on_page_2()])  # fmt: skip
    assert out[2].open_conditions == ["governing_text_unverified"]


def with_cell(cell: list[Word]) -> PageLayout:
    rules = [*FRAME, *LABEL_AND_NET_ROWS, *LIM_ROWS, Rule(0, 300, 500)]
    return PageLayout(1, 600, 800, [*HEADER, *cell, *LABELS, w("None", 310, 104)], rules, V_RULES)


# --- a "cell" box holding two rows' cells (their separator drawn as a bar) -------------
def test_a_cell_whose_text_falls_in_blocks_far_apart_is_not_read() -> None:
    far = [w("Zorbel", 310, 42), w("quantum.", 350, 42), w("Wibble", 310, 82), w("rule.", 360, 82)]
    out = link([fact("Alpha", 40), delta_none()], [with_cell(far)])
    assert out[0].open_conditions == ["governing_text_unverified"]


def test_paragraphs_a_blank_line_apart_are_one_cell() -> None:
    near = [w("Zorbel", 310, 42), w("quantum.", 350, 42), w("Wibble", 310, 60), w("rule.", 360, 60)]
    out = link([fact("Alpha", 40), delta_none()], [with_cell(near)])
    assert out[0].restrictions == ["Zorbel quantum. Wibble rule."]
