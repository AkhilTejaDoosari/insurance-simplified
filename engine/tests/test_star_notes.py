"""A starred note says what the page's own footnote for the star says. The SBC form's
footnote is "For more information about limitations and exceptions, see ...", so on such a
page "*See Prescription Drug section" only points to more information."""

import pytest

from app.reconcile.layout import Box, PageLayout, Word
from app.recovery.governing import resolve, starred_pages, units

FOOT = "For more information about limitations and exceptions, see plan document"
NOTE = (
    "For more information, refer to “Select Drug List” at http://www.example.com/pharm "
    "acyinformation/ *See Prescription Drug section."
)
ANSWERED: tuple[list[str], list[str]] = ([], ["cross_reference_unresolved"])


def _page(foot: str, star: Box | None) -> PageLayout:
    words, x = [], 44.0
    for text in foot.split():
        words.append(Word(text, text.lower().strip(","), Box(x, 700.0, x + 20, 710.0)))
        x += 23.0
    signs = [] if star is None else [Word("*", "", star)]
    return PageLayout(2, 612.0, 792.0, words, [], [], marks=signs)


@pytest.mark.parametrize(
    ("foot", "star", "found"),
    [
        (FOOT, Box(36.0, 700.0, 40.0, 710.0), {2}),
        (FOOT, None, set()),
        (FOOT, Box(36.0, 300.0, 40.0, 310.0), set()),
        (FOOT, Box(590.0, 700.0, 594.0, 710.0), set()),
        ("Prior authorization is required, see plan", Box(36.0, 700.0, 40.0, 710.0), set()),
    ],
)
def test_the_footnote_counts_only_with_its_own_star(
    foot: str, star: Box | None, found: set[int]
) -> None:
    layout = _page(foot, star)
    assert starred_pages(units([layout]), [layout]) == found


def _resolve(text: str, *, starred: bool) -> tuple[list[str], list[str]]:
    g = resolve(
        texts=["$5 copay", text],
        label="Generic drugs",
        all_units=[],
        n_pages=6,
        page=2,
        pointers=True,
        starred=starred,
    )
    return g.conditions_add, g.conditions_remove


def test_a_starred_section_name_is_released_by_the_footnote() -> None:
    assert _resolve(NOTE, starred=True) == ANSWERED


@pytest.mark.parametrize(
    ("text", "starred"),
    [
        (NOTE, False),
        ("*See Limitations and Exclusions section.", True),
        (NOTE + " Limits apply.", True),
        ("60 visits a year. See Therapy Services section.", True),
    ],
)
def test_without_that_footnote_or_with_a_condition_it_stays_held(text: str, starred: bool) -> None:
    add, remove = _resolve(text, starred=starred)
    assert add == ["external_reference"] or (add == [] and remove == [])
