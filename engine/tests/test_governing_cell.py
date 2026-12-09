"""Procedure 3.3: a row's limitation cell read from the ruled page when no reader proved it
(a cell merged over several rows, or one nobody proposed)."""

from app.reconcile.engine import Fact
from app.reconcile.layout import Box, PageLayout, Rule, Word
from app.recovery.restrictions import link

NET, LIM = "In-Network", "Limitations, Exceptions, & Other Important Information"
# columns: label 0-200 | In-Network 200-300 | Limitations 300-500
# rows: header 0-40 | Tier 1 40-60 | Tier 2 60-80 | Tier 3 80-100 | Specialist 100-120
V_RULES = [Rule(x, 0, 120) for x in (0, 200, 300, 500)]
LABEL_AND_NET_ROWS = [Rule(y, 0, 300) for y in (40, 60, 80, 100)]
LIM_ROWS = [Rule(y, 300, 500) for y in (0, 40, 100, 120)]  # one merged cell, rows 40-100
FRAME = [Rule(y, 0, 500) for y in (0, 120)]


def w(text: str, x0: float, top: float) -> Word:
    return Word(text, text.lower(), Box(x0, top, x0 + 6 * len(text), top + 8))


def layout(extra: list[Word] = (), lim_rows: list[Rule] = LIM_ROWS) -> PageLayout:  # type: ignore[assignment]
    words = [w("Limitations,", 310, 10), w("Exceptions", 390, 10),
             w("Select", 310, 62), w("Drug", 350, 62), w("List", 380, 62), *extra]  # fmt: skip
    return PageLayout(1, 600, 800, words, [*FRAME, *LABEL_AND_NET_ROWS, *lim_rows], V_RULES)


def fact(label: str, top: float, header: str = NET, value: str = "0% coinsurance") -> Fact:
    return Fact(1, label, (), header, 1, value, (210, top + 4, 290, top + 12), True,
                label_box=(10, top + 4, 150, top + 12))  # fmt: skip


def rows() -> list[Fact]:
    # a verified limitation on another row of the page makes it a governing page
    other = Fact(1, "Specialist visit", (), LIM, 1, "None", (310, 104, 340, 112), True,
                 label_box=(10, 104, 150, 112))  # fmt: skip
    return [fact("Generic drugs", 40), fact("Preferred brand drugs", 60), other]


def test_a_merged_limitation_cell_is_attached_to_every_row_it_spans() -> None:
    out = link(rows(), [layout()])
    for vf in out[:2]:
        assert vf.restrictions == ["Select Drug List"] and vf.open_conditions == []


def test_an_unruled_limitation_column_is_never_read_as_one_cell() -> None:
    out = link(rows(), [layout(lim_rows=[Rule(0, 300, 500), Rule(120, 300, 500)])])
    assert all(vf.open_conditions == ["governing_text_unverified"] for vf in out[:2])


def test_a_word_across_the_cell_edge_keeps_the_row_open() -> None:
    out = link(rows(), [layout([w("Spanning", 280, 66)])])
    assert all(vf.open_conditions == ["governing_text_unverified"] for vf in out[:2])


def test_without_the_page_layout_nothing_changes() -> None:
    out = link(rows())
    assert all(vf.open_conditions == ["governing_text_unverified"] for vf in out[:2])
