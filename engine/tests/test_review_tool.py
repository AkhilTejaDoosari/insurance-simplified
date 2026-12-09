"""The local review tool: page crops with the evidence box, saved decisions, 127.0.0.1 only."""

import io
import json
import threading
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import Any

from PIL import Image
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from evaluation.review_tool import Store, handler, item_id, render

DOC = "a" * 64


def _open(url: str, body: bytes | None = None) -> Any:
    request = urllib.request.Request(url, body, method="POST" if body else "GET")  # noqa: S310
    return urllib.request.urlopen(request)  # noqa: S310 - a local http:// test server


def _pdf(tmp: Path) -> Path:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.drawString(72, 700, "Deductible $250 per Policy Year")
    c.showPage()
    c.save()
    path = tmp / f"{DOC}.pdf"
    path.write_bytes(buf.getvalue())
    return path


def test_the_crop_holds_the_highlighted_box(tmp_path: Path) -> None:
    pdf = _pdf(tmp_path)
    box = [72.0, 82.0, 260.0, 96.0]  # top-left origin: 792 - 700 = 92
    whole = Image.open(io.BytesIO(render(pdf, 1, box, whole=True)))
    crop = Image.open(io.BytesIO(render(pdf, 1, box, whole=False)))
    assert crop.width == whole.width and crop.height < whole.height
    pixel = whole.convert("RGB").getpixel((72 * 2 - 4, 89 * 2))
    assert isinstance(pixel, tuple)
    r, g, _ = pixel
    assert r > 200 and g < 80  # the red outline at the box edge
    assert Image.open(io.BytesIO(render(pdf, 1, None, whole=False))).size == whole.size


def test_decisions_are_saved_and_reloaded(tmp_path: Path) -> None:
    pdf_dir = tmp_path
    _pdf(pdf_dir)
    item: dict[str, Any] = {"doc": DOC, "page": 1, "bbox": None, "line": "L", "printed": "P"}
    item["id"] = item_id(item)
    progress = tmp_path / "progress.json"
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler([item], [pdf_dir], Store(progress)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        listed = json.load(_open(f"{base}/items"))
        assert listed["items"][0]["line"] == "L" and listed["progress"] == {}
        assert _open(f"{base}/page?i=0").headers["Content-Type"] == "image/png"
        body = json.dumps({"id": item["id"], "decision": "fix", "note": "per year", "seconds": 4.2})
        _open(f"{base}/mark", body.encode())
        bad = json.dumps({"id": "nope", "decision": "approve", "seconds": 1})
        try:
            _open(f"{base}/mark", bad.encode())
            raise AssertionError("an unknown id was accepted")
        except urllib.error.HTTPError as e:
            assert e.code == 400
    finally:
        server.shutdown()
    saved = json.loads(progress.read_text())[item["id"]]
    assert (saved["decision"], saved["note"], saved["seconds"]) == ("fix", "per year", 4.2)
    assert Store(progress).data == json.loads(progress.read_text())
