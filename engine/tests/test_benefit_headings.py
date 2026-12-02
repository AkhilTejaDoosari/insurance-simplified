"""A label made only of limit words ("Maximum Limit per Family", "Combined Maximum Limit")
names no benefit: it is shown with the printed benefit heading it belongs to, proven from
the page layout only, or it is couldn't confirm with its page (P4, 2026-12-02).

Made-up words in the geometry of a public validation brochure (f649df p8-p9): benefit
names at x=59, their sub-lines at x=67, a share column at x=401 printing "100%" on lines of
its own between the sub-lines, and a value column at x=349 whose first line sits on the
benefit name's own line. Each test fails with its protection turned off."""

from collections.abc import Sequence
from typing import Any

from app.reconcile.layout import read_layouts
from app.recovery.labelled import _rows, generic_label, limit_only_label, section_heading
from tests.test_owner_rules_2026_11_29 import _free, _lines, _page

__all__ = ["_free"]  # the autouse fixture: no priced model in these tests

HEAD = [(127, 87, "Benefit"), (382, 87, "Cover")]


def _facts(words: Sequence[tuple[float, float, str]], *lines: tuple[str, str]) -> dict[str, Any]:
    from tests.test_wp6_plan_levels import _extract  # noqa: PLC0415

    proposed = _lines(*((label, value, value) for label, value in lines))
    return {f.benefit_label: f for f in _extract(_page(words), proposed).facts}


def _heading(words: Sequence[tuple[float, float, str]], label: str) -> str:
    (layout,) = read_layouts(_page(words))
    for row in _rows(layout):
        text = " ".join(w.text for w in row)
        if text.startswith(label):
            return section_heading(layout, row[: len(label.split())])
    raise AssertionError(label)


# ------------------------------------------------------------ which labels name no benefit


def test_limit_only_labels_name_no_benefit() -> None:
    for label in (
        "Maximum Limit per Family:",
        "Combined Maximum Limit:",
        "Maximum limit per covered accident:",
        "Overnight limit:",
        "Limit per day:",
        "Maximum Limit per adult:",
        "Principal sum maximum limit:",
        "Lifetime maximum",
    ):
        assert limit_only_label(label) and generic_label(label), label
    for label in (
        "Meal maximum per day:",  # names what is limited
        "Local Burial Cremation Maximum Limit:",
        "Accident maximum:",  # a unit word before any limit word names something
        "Deductible per occurrence:",
        "Maximum days:" + " Zephyr",
        "Annual Deductible",
    ):
        assert not limit_only_label(label), label


# ------------------------------------------------------- (a) the heading, from the layout

# the share column's "100%" sits on a line of its own between the sub-lines (f649df p8)
CARRIER = [
    *HEAD,
    (59, 165, "Gizmo Carrier Mishap"),
    (67, 176, "Maximum Limit per adult: $100,000"),
    (401, 181, "100%"),
    (67, 187, "Maximum Limit per Child: $25,000"),
    (67, 198, "Maximum Limit per Family: $250,000"),
    # "100%" between the benefit name and its only sub-line (f649df p9)
    (59, 240, "Zephyr Mishap Benefit"),
    (401, 245, "100%"),
    (67, 251, "Maximum limit per insured person: $300"),
    # the value column's first line on the benefit name's own line, 2.6 pt lower
    (59, 300, "Gizmo Liability"),
    (349, 302.6, "Combined Maximum Limit: $25,000"),
    (67, 311, "Secondary to any other cover"),
    (67, 322, "Refer to the provision for details"),
]
CARRIER_LINES = (
    ("Maximum Limit per Family:", "$250,000"),
    ("Maximum limit per insured person:", "$300"),
    ("Combined Maximum Limit:", "$25,000"),
)


def test_a_limit_only_label_is_shown_with_its_printed_benefit_heading() -> None:
    facts = _facts(CARRIER, *CARRIER_LINES)
    for label, number in (
        ("Gizmo Carrier Mishap — Maximum Limit per Family:", 250000),
        ("Zephyr Mishap Benefit — Maximum limit per insured person:", 300),
        ("Gizmo Liability — Combined Maximum Limit:", 25000),
    ):
        f = facts[label]
        assert f.state == "verified" and f.value is not None, (label, f.state)
        assert f.value.number == number
    # never shown without the heading
    assert not any(
        label.startswith(("Maximum Limit per", "Combined", "Maximum limit")) for label in facts
    )


def test_the_heading_proof_is_geometric() -> None:
    assert _heading(CARRIER, "Maximum Limit per Family:") == "Gizmo Carrier Mishap"
    assert _heading(CARRIER, "Maximum limit per insured person:") == "Zephyr Mishap Benefit"
    assert _heading(CARRIER, "Combined Maximum Limit:") == "Gizmo Liability"


# ----------------------------------------- (b) no provable heading: couldn't confirm, page

UNPROVABLE = [
    *HEAD,
    # flush left: no less-indented line above
    (59, 165, "Maximum Limit per Family: $250,000"),
    # a line of another column that is not a number stands between name and sub-line
    (59, 240, "Zephyr Mishap Benefit"),
    (401, 245, "See schedule"),
    (67, 251, "Maximum limit per insured person: $300"),
    # a value-column label beside a benefit name with no indented sub-line under it
    (59, 300, "Gizmo Liability"),
    (349, 302.6, "Combined Maximum Limit: $25,000"),
    (59, 320, "Gizmo Return"),
]


def test_without_a_provable_heading_a_limit_only_label_is_couldnt_confirm() -> None:
    facts = _facts(UNPROVABLE, *CARRIER_LINES)
    for label in (
        "Maximum Limit per Family:",
        "Maximum limit per insured person:",
        "Combined Maximum Limit:",
    ):
        f = facts[label]
        assert f.state == "couldnt_confirm" and f.value is None, (label, f.state)
        assert f.check_page == 1 or {e.page for e in f.evidence} == {1}


# the value column already printed a line of this block above the label: the label does
# not open its column's block, so the name on its line is not proven its heading
COLUMN_ABOVE = [
    *HEAD,
    (349, 291, "Each person"),
    (59, 300, "Gizmo Liability"),
    (349, 302.6, "Combined Maximum Limit: $25,000"),
    (67, 311, "Secondary to any other cover"),
]
# the name on the label's line continues a name wrapped from the line above
WRAPPED = [
    *HEAD,
    (59, 289, "Gizmo Carrier and"),
    (59, 300, "Liability"),
    (349, 302.6, "Combined Maximum Limit: $25,000"),
    (67, 311, "Secondary to any other cover"),
]
# the line on the label's line prints an amount: a value line, not a name
VALUED = [
    *HEAD,
    (59, 300, "Gizmo Liability $10"),
    (349, 302.6, "Combined Maximum Limit: $25,000"),
    (67, 311, "Secondary to any other cover"),
]


def test_a_name_beside_the_label_is_proven_only_when_it_opens_both_blocks() -> None:
    for words in (COLUMN_ABOVE, WRAPPED, VALUED):
        assert _heading(words, "Combined Maximum Limit:") == ""
        facts = _facts(words, ("Combined Maximum Limit:", "$25,000"))
        assert facts["Combined Maximum Limit:"].state == "couldnt_confirm"


# a heading that is itself only limit words names no benefit
GENERIC_HEADING = [
    *HEAD,
    (59, 165, "Maximum Limits"),
    (67, 176, "Maximum Limit per Family: $250,000"),
]


def test_a_heading_of_limit_words_only_is_not_a_benefit_heading() -> None:
    assert _heading(GENERIC_HEADING, "Maximum Limit per Family:") == ""
    facts = _facts(GENERIC_HEADING, ("Maximum Limit per Family:", "$250,000"))
    assert facts["Maximum Limit per Family:"].state == "couldnt_confirm"
    assert not any(label.startswith("Maximum Limits —") for label in facts)


# a label far right of a sub-line's text is in another column: that line is not its heading
OTHER_COLUMN = [
    *HEAD,
    (59, 240, "Zephyr Mishap Benefit"),
    (67, 251, "Kites must be flown low"),
    (300, 262, "Maximum Limit per Family: $250,000"),
]


def test_a_line_a_column_gap_left_of_the_label_is_not_its_heading() -> None:
    assert _heading(OTHER_COLUMN, "Maximum Limit per Family:") == ""
    facts = _facts(OTHER_COLUMN, ("Maximum Limit per Family:", "$250,000"))
    assert facts["Maximum Limit per Family:"].state == "couldnt_confirm"


# ------------------------------------------------ (c) a label that names its benefit

# indented 40 pt: beyond the text-layer discovery's reach, so only the model proposes it
NAMED = [
    *HEAD,
    (59, 165, "Gizmo Carrier Mishap"),
    (99, 176, "Widget Maximum Limit: $900"),
]


def test_a_label_that_names_its_benefit_is_unchanged() -> None:
    facts = _facts(NAMED, ("Widget Maximum Limit:", "$900"))
    f = facts["Widget Maximum Limit:"]
    assert f.state == "verified" and f.value is not None and f.value.number == 900
    assert not any(label.startswith("Gizmo Carrier Mishap") for label in facts)


# ------------------------------------------ a rotated side tab is not part of a heading


def _with_side_tab(
    words: Sequence[tuple[float, float, str]], tab: str, x: float, y: float
) -> bytes:
    """``words`` as ``_page`` prints them, plus ``tab`` printed bottom to top at (x, y): a
    rotated side tab beside the page's lines (f649df p8-p10)."""
    import io  # noqa: PLC0415

    from reportlab.lib.pagesizes import letter  # noqa: PLC0415
    from reportlab.pdfgen import canvas  # noqa: PLC0415

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica", 9)
    for wx, wy, s in words:
        c.drawString(wx, 792.0 - wy, s)
    c.saveState()
    c.translate(x, 792.0 - y)
    c.rotate(90)
    c.drawString(0, 0, tab)
    c.restoreState()
    c.showPage()
    c.save()
    return buf.getvalue()


def test_a_rotated_side_tab_is_not_part_of_the_heading_line() -> None:
    words = [*HEAD, (59, 520, "Kite Return"), (67, 531, "Maximum Limit per Family: $250,000")]
    (layout,) = read_layouts(_with_side_tab(words, "SIDEWARD", 38, 560))
    rows = _rows(layout)
    # the tab's top is level with the benefit name: the text layer puts it on that line
    # (the text layer reads it letter by letter, in either direction)
    assert [w.text for w in rows[1]][1:] == ["Kite", "Return"]
    assert rows[1][0].text in ("SIDEWARD", "DRAWEDIS")
    row = next(r for r in rows if r[0].text == "Maximum")
    assert section_heading(layout, row[:4]) == "Kite Return"


# ------------------------- "per covered accident" is "per accident" (D-060, lead 2026-12-02)

COVERED_WORDING = [
    *HEAD,
    (59, 165, "Zephyr Mishap Benefit"),
    (67, 176, "Maximum limit per covered accident: $300"),
    (59, 240, "Gizmo Mishap Benefit"),
    (67, 251, "Maximum limit: $400 per covered incident"),
    (59, 300, "Widget Mishap Benefit"),
    (67, 311, "Maximum limit per covered person: $500"),
]


def test_per_covered_accident_is_unclear_in_the_label_or_the_value() -> None:
    from app.recovery.semantic import printed_basis  # noqa: PLC0415
    from app.schemas.facts import Basis  # noqa: PLC0415

    for words in ("per covered accident", "$300 each Covered Accident", "per covered accidents"):
        assert printed_basis(words) is Basis.UNCLEAR, words
    # owner 2026-12-02 (PROGRESS §4 #65): "per covered incident" is per incident
    assert printed_basis("per covered incidents") is Basis.PER_INCIDENT
    assert printed_basis("per covered person") is None  # not an accident or incident
    # a closed list: only "covered" between the per-word and accident/incident
    assert printed_basis("per insured accident") is None
    facts = _facts(
        COVERED_WORDING,
        ("Maximum limit per covered accident:", "$300"),
        ("Maximum limit:", "$400 per covered incident"),
        ("Maximum limit per covered person:", "$500"),
    )
    label = "Zephyr Mishap Benefit — Maximum limit per covered accident:"  # in the label
    assert facts[label].state == "couldnt_confirm" and facts[label].value is None, label
    assert facts[label].check_page == 1 or {e.page for e in facts[label].evidence} == {1}
    # owner 2026-12-02 (#65): "per covered incident" in the value line reads per incident
    gizmo = facts["Gizmo Mishap Benefit — Maximum limit:"]
    assert gizmo.state == "verified" and gizmo.value is not None
    assert (gizmo.value.number, str(gizmo.value.basis)) == (400, "per_incident")
    person = facts["Widget Mishap Benefit — Maximum limit per covered person:"]
    assert person.state == "verified" and person.value is not None
    assert person.value.number == 500
