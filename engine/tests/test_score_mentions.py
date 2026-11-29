"""False "not mentioned" and false "unique" (P4): synthetic extractions and key lines."""

from typing import Any

from app.schemas.document import ParserInfo
from app.schemas.extraction import Extraction
from app.schemas.facts import FactState
from evaluation.score_brochures import KeyLine
from evaluation.score_mentions import key_categories, score
from tests import factories as fx


def _key(row_label: str) -> KeyLine:
    return KeyLine("abc", 1, "", row_label, "", "", "", "$10", "", "benefit", "printed_value")


def _x(search: dict[str, int | None], shown: dict[str, str] | None = None) -> Any:
    facts = [
        fx.fact(category_key=cat, state=FactState.VERIFIED, benefit_label=label)
        for label, cat in (shown or {}).items()
    ]
    return Extraction.model_construct(  # only the fields the scorer reads
        document_sha256="0" * 64,
        pages=1,
        parser=ParserInfo(name="t", version="t"),
        facts=facts,
        category_search=search,
    )


def test_a_keyed_category_said_not_mentioned_is_false() -> None:
    keys = [_key("Deductible")]
    (cat,) = key_categories(keys)
    out = score({"aaa": ("travel", _x({cat: None}), keys)})
    assert out["false_not_mentioned"] == 1
    # searched and found on a page: not "not mentioned"
    assert score({"aaa": ("travel", _x({cat: 3}), keys)})["false_not_mentioned"] == 0


def test_false_unique_needs_a_shown_fact_in_the_other_document() -> None:
    keys = [_key("Deductible")]
    (cat,) = key_categories(keys)
    docs = {
        "aaa": ("travel", _x({}, {"Deductible": cat}), keys),
        "bbb": ("travel", _x({cat: None}), keys),
        "ccc": ("student", _x({}, {"Deductible": cat}), keys),  # another type: no pair
    }
    out = score(docs)
    assert out["false_unique"] == 1
    assert out["detail"]["false_unique"] == [("aaa", "bbb", cat)]
