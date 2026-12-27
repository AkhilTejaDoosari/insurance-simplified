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


# --- a verified cell that stops at the bottom of the page (owner's Cigna upload, 2026-12-27) ---
HEAD = [w("Limitations,", 310, 10), w("Exceptions,", 390, 10), w("Other", 310, 20),
        w("Important", 345, 20), w("Information", 410, 20)]  # fmt: skip


def _broken_over_the_page(
    last: str, first: str, *, header_rule: bool = False, strip: float = 300
) -> list[str]:
    """Open conditions of a row whose verified limitation ends with ``last`` at the bottom of
    page 1, when page 2 starts a NEW row and its limitation column prints ``first``."""
    cell = Fact(1, "Specialist visit", (), LIM, 1, f"Plink zorbel {last}",
                (310, 104, 490, 112), True, label_box=(10, 104, 150, 112))  # fmt: skip
    words = [*HEAD, w("Plink", 310, 104), w("zorbel", 345, 104), w(last, 390, 104)]
    one = PageLayout(1, 600, 800, words, [*FRAME, *LABEL_AND_NET_ROWS, *LIM_ROWS], V_RULES)
    rules = [Rule(0, 0, 500), Rule(40, 0, 500 if header_rule else 300), Rule(120, 0, 500)]
    columns = [Rule(x, 0, 120) for x in (0, 200, strip, 500)]
    words = [*HEAD, w("Next", 10, 44), w("benefit", 40, 44), w(first, 310, 44)]
    out = link(
        [fact("Specialist visit", 100), cell], [one, PageLayout(2, 600, 800, words, rules, columns)]
    )
    assert out[0].restrictions == ([] if out[0].open_conditions else [cell.value])
    return out[0].open_conditions


def test_half_a_limitation_is_never_attached_when_the_next_page_starts_a_new_row() -> None:
    for header_rule in (False, True):  # the header may share one ruled band with the text
        opened = _broken_over_the_page("supply", "(designated", header_rule=header_rule)
        assert opened == ["governing_text_unverified"]


def test_a_limitation_that_ends_on_its_page_is_attached_as_before() -> None:
    assert _broken_over_the_page("supply.", "(designated") == []  # its sentence ended
    assert _broken_over_the_page("supply", "Quantum") == []  # the next one starts afresh
    assert _broken_over_the_page("supply", "(designated", strip=400) == []  # another column
