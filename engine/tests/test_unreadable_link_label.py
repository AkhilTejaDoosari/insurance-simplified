"""A real SBC has a link whose label is not valid text in any encoding. Only the link's box is
used, so the label is skipped and the page is still read (it used to fail the whole upload)."""

import pytest

from app.reconcile.layout import read_layouts


def _pdf() -> bytes:
    text = b"BT /F1 12 Tf 72 700 Td (Primary care visit) Tj ET"
    objects = [
        b"<</Type/Catalog/Pages 2 0 R>>",
        b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
        b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R"
        b"/Resources<</Font<</F1 5 0 R>>>>/Annots[6 0 R]>>",
        b"<</Length %d>>stream\n%s\nendstream" % (len(text), text),
        b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
        b"<</Type/Annot/Subtype/Link/Rect[72 690 170 712]/Contents(www\\205plans)>>",
    ]
    out, offsets = b"%PDF-1.4\n", []
    for n, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj%s endobj\n" % (n, body)
    table = b"".join(b"%010d 00000 n \n" % o for o in offsets)
    size = len(objects) + 1
    return out + (
        b"xref\n0 %d\n0000000000 65535 f \n%strailer<</Size %d/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF"
        % (size, table, size, len(out))
    )


@pytest.mark.filterwarnings("ignore:Could not decode")
def test_a_link_with_an_unreadable_label_does_not_stop_the_read() -> None:
    (page,) = read_layouts(_pdf())
    assert [w.text for w in page.words] == ["Primary", "care", "visit"]
    assert page.drawn is not None
    assert [round(d.box.x0) for d in page.drawn if d.kind == "annot"] == [72]
