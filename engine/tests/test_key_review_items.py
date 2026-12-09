"""Draft key lines become review items with the drafted value located on its page."""

import io
import json
from pathlib import Path

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from evaluation.key_review_items import balanced, describe, main

A, B = "a" * 64, "b" * 64


def _pdf(path: Path, text: str) -> None:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.drawString(72, 700, text)
    c.showPage()
    c.save()
    path.write_bytes(buf.getvalue())


def test_items_locate_the_drafted_value(tmp_path: Path) -> None:
    _pdf(tmp_path / f"{A}.pdf", "Annual Deductible   $250   per Policy Year")
    draft = tmp_path / "d.tsv"
    draft.write_text(
        "doc\tpage\tsection\trow_label\tplan\tperson\tnetwork\tvalue\tbasis\tconditions\tkind\tnote\n"
        "aaaaaaaa\t1\t\tAnnual Deductible\t\t\tIn-Network\t"
        "$250 per Policy Year\tper_year\t\tbenefit\t\n"
        "aaaaaaaa\t1\t\tDental\t\t\t\t$99\tnot_stated\t\tbenefit\t\n"
    )
    out = tmp_path / "items.json"
    assert main([str(draft), "--pdfs", str(tmp_path), "--out", str(out)]) == 0
    found, missing = json.loads(out.read_text())
    assert found["doc"] == A and found["page"] == 1 and found["kind"] == "draft key"
    x0, top, x1, bottom = found["bbox"]
    assert x0 > 72 and x1 > x0 and 80 < top < bottom < 100  # 792 - 700 = 92, top-left origin
    assert (
        found["line"]
        == "Annual Deductible (In-Network): $250 per Policy Year  [basis: per_year; kind: benefit]"
    )
    assert missing["bbox"] is None and missing["kind"] == "draft key - not found on page"


def test_a_missing_pdf_is_refused(tmp_path: Path) -> None:
    draft = tmp_path / "d.tsv"
    draft.write_text("doc\tpage\trow_label\tvalue\nzzzzzzzz\t1\tX\t$1\n")
    assert main([str(draft), "--pdfs", str(tmp_path), "--out", str(tmp_path / "o.json")]) == 2


def test_documents_interleave_by_type() -> None:
    items = [{"doc": d, "n": i} for i, d in enumerate([A, A, B, "c" * 64])]
    order = [
        it["doc"][0]
        for it in balanced(items, {A[:8]: "student", B[:8]: "student", "c" * 8: "travel"})
    ]
    assert order == ["a", "a", "c", "b"]
    assert describe({"row_label": "ER", "value": "$50", "restrictions": "after deductible"}) == (
        "ER: $50  [conditions: after deductible]"
    )
