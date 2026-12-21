"""evaluation.on_screen: only what the web still shows as confirmed counts (owner 2026-12-20)."""

from typing import Any

from evaluation.on_screen import sbc_counts
from evaluation.score_keys import Key, load_keys


def _keys(tmp: Any) -> list[Key]:
    rows = [
        ("d", "1", "Specialist visit", "Network Provider", "$40 copay/visit"),
        ("d", "1", "Diagnostic test", "Network Provider", "$55 copay (lab) $105 copay (xray)"),
        ("d", "1", "Are there other deductibles?", "Answers", "No"),
    ]
    path = tmp / "keys.tsv"
    head = "doc\tpage\trow_label\tcolumn\tvalue\n"
    path.write_text(head + "".join("\t".join(r) + "\n" for r in rows))
    return load_keys(path)


def _fact(label: str, header: str, value: str, box: list[float] | None) -> dict[str, Any]:
    fact = {"page": 1, "label": label, "groups": [], "header": header, "value": value}
    return {**fact, "presentable": True, **({"value_box": box} if box else {})}


def test_a_value_the_web_lowers_is_not_counted_as_on_screen(tmp_path: Any) -> None:
    keys = _keys(tmp_path)
    diag = {
        "facts": [
            _fact("Specialist visit", "Network Provider", "$40 copay/visit", [1.2, 2, 3, 4]),
            _fact("Diagnostic test", "Network Provider", keys[1].value, [5, 6, 7, 8]),
        ],
        "clauses": [_fact("Are there other deductibles?", "Answers", "No", None)],
    }
    boxes: set[tuple[int, ...]] = {(1, 1, 2, 3, 4)}
    words = {(1, "no")}
    assert sbc_counts(keys, diag, boxes, words) == (3, 2)  # the several-amounts cell is lowered
    assert sbc_counts(keys, diag, boxes, set()) == (3, 1)
    assert sbc_counts(keys, diag, set(), set()) == (3, 0)
    held = {"facts": [{**f, "presentable": False} for f in diag["facts"]]}
    assert sbc_counts(keys, held, boxes, words) == (0, 0)
