"""A model proposal no check confirmed is an open item, never dropped (owner 2026-11-30).

Closes the gap D-061 left open: a reader's proposal whose value is not the printed words
(a brochure line, a table cell or a clause) never becomes a value or a VERIFIED fact, and
the page it names comes back as an open item ("Couldn't confirm - check page N"). The
item's line is the page's printed words only (the line its label is printed on, or "").
Made-up pages and words only. Guard: ``pipeline._unconfirmed`` +
``coverage.proposal_items`` + the merge in ``api.extract.extract_pdf``; with them off,
the invented proposals leave no open item and these tests fail.
"""

from typing import Any

import pytest

from app.schemas.extraction import Extraction
from tests.test_owner_rules_2026_11_29 import _free, _page
from tests.test_wp6_plan_levels import _extract

__all__ = ["_free"]  # the autouse fixture: no priced model in these tests

PAGE = _page(
    [
        (160, 83, "Zorvek Outline"),
        (57, 110, "Vexlo Benefit"),
        (360, 110, "$345 per Trimble"),
        (57, 130, "Quandry Fee"),
        (360, 130, "Ask the Plimbo desk"),
    ]
)
QUANDRY_LINE = "Quandry Fee Ask the Plimbo desk"  # as printed: label, then its text
CONTROL = {"page": 1, "label": "Vexlo Benefit", "value": "$345", "quote": "$345 per Trimble"}
UNPRINTED = ("812", "Snorvel", "Wibble", "9,431", "Flomp", "Glorp")
COULDNT = {"not_extracted", "unresolved", "rejected"}


def _reader(
    values: list[dict[str, Any]] = (),  # type: ignore[assignment]
    facts: list[dict[str, Any]] = (),  # type: ignore[assignment]
    clauses: list[dict[str, Any]] = (),  # type: ignore[assignment]
) -> dict[str, Any]:
    return {"facts": list(facts), "clauses": list(clauses), "values": [CONTROL, *values]}


def _no_model_words(x: Extraction) -> None:
    """None of the unprinted words reach a surface: no fact, value or open item."""
    for f in x.facts:
        assert not any(w in f.benefit_label for w in UNPRINTED)
        assert f.value is None or not any(w in f.value.model_dump_json() for w in UNPRINTED)
    for p in x.printed.values():
        assert not any(w in p.text or w in p.column_header for w in UNPRINTED)
    for item in x.open_items:
        assert not any(w in item.line for w in UNPRINTED)


def _check_control(x: Extraction) -> None:
    """The page reads: the printed line verifies, so a missing item is the guard's doing."""
    verified = [f for f in x.facts if f.state == "verified"]
    assert [f.benefit_label for f in verified] == ["Vexlo Benefit"]


@pytest.mark.parametrize(
    "reader",
    [
        # a brochure line under a printed label, its value and quote not printed
        _reader(
            values=[
                {"page": 1, "label": "Quandry Fee", "value": "$812", "quote": "$812 per Snorvel"}
            ]
        ),
        # a table cell under a printed row label, its value not printed
        _reader(
            facts=[
                {
                    "page": 1,
                    "group_label": "",
                    "row_label": "Quandry Fee",
                    "column_header": "Zorvek Outline",
                    "value": "$812 per Snorvel",
                }
            ]
        ),
        # a clause under a printed heading, its text not printed
        _reader(clauses=[{"page": 1, "anchor": "Quandry Fee", "text": "Snorvel members pay $812"}]),
    ],
    ids=["brochure-line", "table-cell", "clause"],
)
def test_an_unprinted_value_is_an_open_item_on_its_printed_line(reader: dict[str, Any]) -> None:
    x = _extract(PAGE, reader)
    _check_control(x)
    assert not [f for f in x.facts if f.benefit_label == "Quandry Fee" and f.state == "verified"]
    _no_model_words(x)
    items = [(i.page, i.state, i.line) for i in x.open_items]
    assert items == [(1, "rejected", QUANDRY_LINE)]  # one item, the page's own words


def test_an_unprinted_label_is_an_open_item_for_its_page_without_a_line() -> None:
    lost = {"page": 1, "label": "Wibble Cover", "value": "$9,431", "quote": "$9,431 per Flomp"}
    x = _extract(PAGE, _reader(values=[lost]))
    _check_control(x)
    _no_model_words(x)
    assert [(i.page, i.state, i.line) for i in x.open_items] == [(1, "rejected", "")]


def test_an_open_line_or_page_is_not_repeated() -> None:
    twice = [
        {"page": 1, "label": "Quandry Fee", "value": "$812", "quote": "$812 per Snorvel"},
        {"page": 1, "label": "Quandry Fee", "value": "Glorp", "quote": "Glorp only"},
        {"page": 1, "label": "Wibble Cover", "value": "$9,431", "quote": "$9,431 per Flomp"},
    ]
    x = _extract(PAGE, _reader(values=twice))
    _no_model_words(x)
    # the line once; the page-level item is not added: the page already sends the user there
    assert [(i.page, i.state, i.line) for i in x.open_items] == [(1, "rejected", QUANDRY_LINE)]


def test_a_confirmed_proposal_adds_no_open_item() -> None:
    x = _extract(PAGE, _reader())
    _check_control(x)
    assert x.open_items == []


def test_a_fact_without_printed_words_sends_the_user_to_its_page(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.api import extract  # noqa: PLC0415

    monkeypatch.setattr(extract, "_printed", lambda *_: "")  # no fact's words can be shown
    x = _extract(PAGE, _reader())
    assert x.facts and not x.printed
    assert [(i.page, i.line) for i in x.open_items if i.state in COULDNT] == [(1, "")]
