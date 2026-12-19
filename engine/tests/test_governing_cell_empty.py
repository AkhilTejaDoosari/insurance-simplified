"""D-136 (owner b5, SBC only): an empty limitation cell means no limitations - only when the
page proves every condition: an SBC; a real text layer; a cell box closed by ruling lines
on all four sides; no word, mark, bullet, hidden word, image or drawing inside it; one row
high, not merged and not continued over a page break; under the printed "Limitations"
header of that same column. Anything else stays held (D-099 item 2). Invented words only.

Page: label 0-200 | In-Network 200-300 | Limitations 300-500.
Rows: header 0-40 | Alpha 40-60 | Beta 60-80 | Gamma 80-100 | Delta 100-120 (Delta's cell
prints a verified limitation, so the page is a governing page). Words are 8 pt tall."""

import re

from app.reconcile.engine import Fact
from app.reconcile.layout import UNREADABLE, Box, Drawn, PageLayout, Rule, Word
from app.reconcile.verify import Candidate, Status, Verdict
from app.recovery.plain import complete_line, template_line
from app.recovery.restrictions import VerifiedFact, link
from app.recovery.semantic import carry_governing, interpret

NET, LIM = "In-Network", "Limitations, Exceptions, & Other Important Information"
HELD = ["governing_text_unverified"]
ROWS = (("Alpha", 40), ("Beta", 60), ("Gamma", 80), ("Delta", 100))
LIMITATIONS = ("Limitations,", "Exceptions")


def w(text: str, x0: float, top: float) -> Word:
    return Word(text, text.lower(), Box(x0, top, x0 + 6 * len(text), top + 8))


def page(
    number: int = 1,
    *,
    rows: tuple[tuple[str, float], ...] = ROWS,
    header: tuple[str, ...] = LIMITATIONS,
    cells: tuple[Word, ...] = (),
    drawn: tuple[Drawn, ...] = (),
    marks: tuple[Word, ...] = (),
    bullets: tuple[Box, ...] = (),
    h: list[Rule] | None = None,
    v: list[Rule] | None = None,
    ocr: str = "",
    image_cover: float = 0.0,
    read: bool = True,
) -> PageLayout:
    """``rows``: (label, top) per body row; "" prints no label. The last row's cell prints
    "Prior authorization required" unless ``cells`` are given."""
    bottom = rows[-1][1] + 20
    words = [w("Services", 10, 10), w("Network", 210, 10)]
    words += [w(t, 310 + 80 * i, 10) for i, t in enumerate(header)]
    for label, top in rows:
        if label:
            words += [w(label, 10, top + 4), w("$10", 210, top + 4), w("copay", 240, top + 4)]
    last = rows[-1][1]
    words += list(cells) or [w("Prior", 310, last + 4), w("authorization", 350, last + 4)]
    h = h if h is not None else [Rule(y, 0, 500) for y in (0, 40, *(t + 20 for _, t in rows))]
    v = v if v is not None else [Rule(x, 0, bottom) for x in (0, 200, 300, 500)]
    return PageLayout(
        number, 600, 800, words, h, v, [], image_cover, list(marks), list(bullets), ocr,
        drawn=list(drawn) if read else None,
    )  # fmt: skip


def fact(label: str, top: float, number: int = 1, header: str = NET) -> Fact:
    return Fact(number, label, (), header, number, "$10 copay", (210, top + 4, 290, top + 12),
                True, label_box=(10, top + 4, 150, top + 12))  # fmt: skip


def limitation(label: str, top: float, number: int = 1, header: str = LIM) -> Fact:
    box = (310, top + 4, 428, top + 12)
    return Fact(number, label, (), header, number, "Prior authorization", box, True,
                label_box=(10, top + 4, 150, top + 12))  # fmt: skip


def facts(number: int = 1, header: str = LIM) -> list[Fact]:
    return [fact("Alpha", 40, number), fact("Beta", 60, number), fact("Gamma", 80, number),
            limitation("Delta", 100, number, header)]  # fmt: skip


def held(vf: VerifiedFact) -> bool:
    return vf.open_conditions == HELD and vf.governing_empty == ""


def proven(vf: VerifiedFact) -> bool:
    return vf.open_conditions == [] and vf.restrictions == [] and vf.governing_empty != ""


# --- all conditions hold ------------------------------------------------------------------


def test_an_empty_closed_limitation_cell_on_an_sbc_is_no_limitations() -> None:
    out = link(facts(), [page()], sbc=True)
    assert all(proven(vf) for vf in out[:3])
    assert out[3].restrictions == []  # the limitation row itself is unchanged
    # the proof is recorded: page, cell, header
    assert "page 1" in out[1].governing_empty and "Limitations" in out[1].governing_empty


def test_a_light_background_and_the_cells_own_borders_are_not_graphics() -> None:
    drawn = (
        Drawn("fill", Box(300, 60, 500, 80), light=True),  # the row's shading
        Drawn("line", Box(300, 60, 500, 60)),  # its top border, drawn
        Drawn("line", Box(500, 60, 500, 80)),  # its right border, drawn
    )
    assert proven(link(facts(), [page(drawn=drawn)], sbc=True)[1])


# --- 1. an SBC only ---------------------------------------------------------------------------


def test_outside_an_sbc_the_empty_cell_stays_held() -> None:
    for out in (link(facts(), [page()]), link(facts(), [page()], sbc=False)):
        assert all(held(vf) for vf in out[:3])


# --- 2. a real text layer --------------------------------------------------------------------


def test_an_ocr_page_stays_held() -> None:
    assert all(held(vf) for vf in link(facts(), [page(ocr="rapidocr 1.0")], sbc=True)[:3])


def test_a_page_whose_drawings_were_not_read_stays_held() -> None:
    assert all(held(vf) for vf in link(facts(), [page(read=False)], sbc=True)[:3])


def test_a_page_mostly_covered_by_an_image_stays_held() -> None:
    assert all(held(vf) for vf in link(facts(), [page(image_cover=0.9)], sbc=True)[:3])


# --- 3. closed by ruling lines on all four sides ------------------------------------------


def test_a_row_rule_that_stops_short_of_the_cells_edge_keeps_both_rows_held() -> None:
    h = [Rule(y, 0, 500) for y in (0, 40, 80, 100, 120)] + [Rule(60, 0, 420)]
    out = link(facts(), [page(h=h)], sbc=True)
    assert held(out[0]) and held(out[1]) and proven(out[2])


def test_a_column_rule_that_stops_inside_the_cell_keeps_it_held() -> None:
    v = [Rule(x, 0, 120) for x in (0, 200, 300)] + [Rule(500, 0, 70), Rule(500, 75, 120)]
    out = link(facts(), [page(v=v)], sbc=True)
    assert held(out[1]) and proven(out[2])


# --- 4. nothing printed or drawn inside ----------------------------------------------------


def test_a_hidden_word_in_the_cell_keeps_it_held() -> None:
    hidden = Word(UNREADABLE, UNREADABLE, Box(310, 64, 350, 72), hidden="near_background")
    out = link(facts(), [page(cells=(hidden, w("Prior", 310, 104)))], sbc=True)
    assert held(out[1]) and proven(out[0])


def test_a_mark_or_a_bullet_in_the_cell_keeps_it_held() -> None:
    out = link(facts(), [page(marks=(Word("+", "", Box(310, 64, 316, 72)),))], sbc=True)
    assert held(out[1]) and proven(out[0])
    out = link(facts(), [page(bullets=(Box(310, 64, 314, 68),))], sbc=True)
    assert held(out[1]) and proven(out[0])


def test_a_cell_whose_text_is_an_image_stays_held() -> None:
    out = link(facts(), [page(drawn=(Drawn("image", Box(310, 62, 450, 78)),))], sbc=True)
    assert held(out[1]) and proven(out[0])


def test_a_vector_graphic_only_cell_stays_held() -> None:
    for graphic in (
        Drawn("curve", Box(320, 64, 330, 74)),  # a tick or text drawn as outlines
        Drawn("line", Box(310, 70, 330, 70)),  # a short stroke
        Drawn("fill", Box(310, 64, 318, 72), light=True),  # a small box, not a background
        Drawn("fill", Box(300, 60, 500, 80)),  # a dark (or unknown colour) fill
        Drawn("shape", Box(310, 64, 318, 72)),
        Drawn("annot", Box(310, 64, 350, 72)),
    ):
        out = link(facts(), [page(drawn=(graphic,))], sbc=True)
        assert held(out[1]) and proven(out[0]), graphic


# --- 5. one row high, not merged, not continued --------------------------------------------


def test_a_merged_two_row_empty_cell_stays_held() -> None:
    # no rule at 60 across the Limitations column: one cell over Alpha and Beta
    h = [Rule(y, 0, 500) for y in (0, 40, 80, 100, 120)] + [Rule(60, 0, 300)]
    out = link(facts(), [page(h=h)], sbc=True)
    assert held(out[0]) and held(out[1]) and proven(out[2])


def two_pages(
    next_rows: tuple[tuple[str, float], ...], next_cell: tuple[Word, ...]
) -> list[PageLayout]:
    """Page 1: Alpha (40-60, a printed limitation), Beta (60-80, empty) - the page's last
    row. Page 2: the header again, then ``next_rows`` with ``next_cell`` in the
    Limitations column of its first row."""
    first = page(rows=(("Alpha", 40), ("Beta", 60)), cells=(w("Prior", 310, 44),))
    second = page(2, rows=next_rows, cells=next_cell)
    return [first, second]


def page_one() -> list[Fact]:
    return [limitation("Alpha", 40), fact("Beta", 60)]


def test_an_empty_cell_at_the_page_bottom_that_goes_on_over_the_page_stays_held() -> None:
    # page 2's first band prints no label, and text in the Limitations column
    lays = two_pages((("", 40), ("Gamma", 60)), (w("and", 310, 44), w("more", 340, 44)))
    assert held(link(page_one(), lays, sbc=True)[1])


def test_an_empty_cell_at_the_page_bottom_followed_by_a_new_row_is_no_limitations() -> None:
    lays = two_pages((("Gamma", 40), ("Delta", 60)), (w("Prior", 310, 44),))
    assert proven(link(page_one(), lays, sbc=True)[1])


def test_an_empty_first_row_that_repeats_the_last_row_of_the_previous_page_stays_held() -> None:
    first = page(rows=(("Alpha", 40), ("Beta", 60)), cells=(w("Prior", 310, 64),))
    second = page(2, rows=(("Beta", 40), ("Gamma", 60)), cells=(w("Prior", 310, 64),))
    rows = [fact("Alpha", 40), limitation("Beta", 60), fact("Beta", 40, 2),
            limitation("Gamma", 60, 2)]  # fmt: skip
    assert held(link(rows, [first, second], sbc=True)[2])
    second = page(2, rows=(("Epsilon", 40), ("Gamma", 60)), cells=(w("Prior", 310, 64),))
    rows[2] = fact("Epsilon", 40, 2)
    assert proven(link(rows, [first, second], sbc=True)[2])


# --- 6. under the printed limitations header of that column -------------------------------


def test_an_empty_cell_under_another_governing_header_is_unchanged() -> None:
    for header, name in ((("Why", "This", "Matters:"), "Why This Matters"), (("Notes",), "Notes")):
        out = link(facts(header=name), [page(header=header)], sbc=True)
        assert all(held(vf) for vf in out[:3]), name


def test_a_reader_that_proposed_text_for_the_cell_keeps_it_held() -> None:
    claim = Candidate("reader", 1, (), "Beta", (LIM,), "Referral required")
    out = link(facts(), [page()], [Verdict(claim, Status.REJECTED, ("value_not_found",))], sbc=True)
    assert held(out[1]) and proven(out[0])


# --- the shown line ------------------------------------------------------------------------


def test_the_plain_line_adds_no_wording_for_an_empty_cell() -> None:
    vf = link(facts(), [page()], sbc=True)[1]
    assert proven(vf)
    lines = [*vf.restrictions, *vf.footnotes]
    code = carry_governing(interpret("$10 copay", label="Beta", header=NET, governing=lines), lines)
    plain = interpret("$10 copay", label="Beta", header=NET)  # a page with no such column
    assert code.interpretations == plain.interpretations
    line = template_line("Beta", [NET], None, "$10 copay") or 'For Beta, "$10 copay".'
    shown = complete_line(line, (NET,), "$10 copay", code.interpretations[0].conditions)
    assert shown == complete_line(line, (NET,), "$10 copay", plain.interpretations[0].conditions)
    assert not re.search(r"limitation|exception|restriction|none|no limit", shown, re.I)
