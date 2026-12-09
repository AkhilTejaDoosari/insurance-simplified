# ruff: noqa: E501 - the page's inline script
"""The owner's local review tool: one item at a time, the text under review next to the
printed words and the PDF page crop with the evidence box highlighted (owner 2026-12-09,
C1 sample of plain lines; C5 / item 8 draft answer keys).

    uv run python -m evaluation.review_tool ITEMS.json --pdfs DIR [DIR ...] \\
        --progress FILE [--port 8765]

ITEMS.json is a list of objects: ``doc`` (the PDF's sha256; the file is ``<doc>.pdf`` in
one of ``--pdfs``), ``page`` (1-based), ``bbox`` ([x0, top, x1, bottom] in PDF points,
top-left origin, as ``Evidence.bbox``; null when there is none), ``line`` (what is under
review: a plain line, a keyed value), ``printed`` (the printed words), and optionally
``id``, ``label``, ``columns``, ``kind``. Other fields are kept but never shown (a judge's
verdict would anchor the reviewer).

Keys: A approve · F fix (type the correction, Enter) · R reject · J/K or arrows next/previous
· Z whole page / crop. Each decision is saved at once to ``--progress`` (JSON: id ->
decision, note, seconds on the item, time), so the review can stop and resume; the seconds
give the time per item. Serves 127.0.0.1 only. Items, crops and progress are derived
document data: keep them under ``.local/``, never in git.
"""

import argparse
import hashlib
import io
import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import pypdfium2 as pdfium
from PIL import Image, ImageDraw

SCALE = 2.0
MARGIN_PT = 110
DECISIONS = ("approve", "fix", "reject")


def item_id(item: dict[str, Any]) -> str:
    if item.get("id"):
        return str(item["id"])
    blob = json.dumps([item.get("doc"), item.get("page"), item.get("line"), item.get("printed")])
    return hashlib.sha256(blob.encode()).hexdigest()[:16]


def find_pdf(doc: str, dirs: list[Path]) -> Path | None:
    return next((d / f"{doc}.pdf" for d in dirs if (d / f"{doc}.pdf").is_file()), None)


def render(pdf: Path, page: int, bbox: list[float] | None, whole: bool) -> bytes:
    """The page as PNG with the box highlighted; cropped around the box unless ``whole``."""
    document = pdfium.PdfDocument(str(pdf))
    try:
        image: Image.Image = document[page - 1].render(scale=SCALE).to_pil().convert("RGB")
    finally:
        document.close()
    if bbox is not None:
        x0, top, x1, bottom = (v * SCALE for v in bbox)
        overlay = Image.new("RGBA", image.size, (0, 0, 0, 0))
        draw = ImageDraw.Draw(overlay)
        draw.rectangle((x0 - 3, top - 3, x1 + 3, bottom + 3), fill=(255, 214, 0, 90))
        draw.rectangle((x0 - 4, top - 4, x1 + 4, bottom + 4), outline=(220, 38, 38, 255), width=3)
        image = Image.alpha_composite(image.convert("RGBA"), overlay).convert("RGB")
        if not whole:
            m = MARGIN_PT * SCALE
            image = image.crop((0, max(0, top - m), image.width, min(image.height, bottom + m)))
    out = io.BytesIO()
    image.save(out, "PNG")
    return out.getvalue()


class Store:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.data: dict[str, Any] = json.loads(path.read_text()) if path.is_file() else {}

    def mark(self, key: str, decision: str, note: str, seconds: float) -> None:
        self.data[key] = {
            "decision": decision,
            "note": note,
            "seconds": round(seconds, 1),
            "at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        }
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, indent=1, ensure_ascii=False))
        os.replace(tmp, self.path)


def handler(items: list[dict[str, Any]], dirs: list[Path], store: Store) -> type:
    shown_fields = ("id", "doc", "page", "bbox", "line", "printed", "label", "columns", "kind")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_: Any) -> None:  # no page text in the terminal
            return

        def _send(self, body: bytes, kind: str, status: int = 200) -> None:
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            url = urlparse(self.path)
            q = parse_qs(url.query)
            if url.path == "/":
                self._send(PAGE.encode(), "text/html; charset=utf-8")
            elif url.path == "/items":
                rows = [{k: it.get(k) for k in shown_fields} for it in items]
                body = {"items": rows, "progress": store.data}
                self._send(json.dumps(body, ensure_ascii=False).encode(), "application/json")
            elif url.path == "/page":
                i = int(q.get("i", ["0"])[0])
                if not 0 <= i < len(items):
                    self._send(b"no such item", "text/plain", 404)
                    return
                it = items[i]
                pdf = find_pdf(str(it["doc"]), dirs)
                if pdf is None:
                    self._send(b"PDF not found", "text/plain", 404)
                    return
                whole = q.get("whole", ["0"])[0] == "1"
                self._send(render(pdf, int(it["page"]), it.get("bbox"), whole), "image/png")
            else:
                self._send(b"not found", "text/plain", 404)

        def do_POST(self) -> None:
            if urlparse(self.path).path != "/mark":
                self._send(b"not found", "text/plain", 404)
                return
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
            if body.get("decision") not in DECISIONS or body.get("id") not in {
                item_id(it) for it in items
            }:
                self._send(b"bad mark", "text/plain", 400)
                return
            store.mark(
                body["id"], body["decision"], str(body.get("note", "")), float(body["seconds"])
            )
            self._send(b"{}", "application/json")

    return Handler


PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Review</title>
<style>
body{font:15px/1.45 system-ui,sans-serif;margin:0;color:#111;background:#f6f7f9}
header{display:flex;gap:16px;align-items:center;padding:10px 18px;background:#fff;
border-bottom:1px solid #ddd;position:sticky;top:0}
main{display:grid;grid-template-columns:minmax(320px,38%) 1fr;gap:18px;padding:18px}
.card{background:#fff;border:1px solid #ddd;border-radius:8px;padding:14px 16px}
.k{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#666;margin:10px 0 2px}
.line{font-size:19px;font-weight:600}.printed{font-family:ui-monospace,monospace;background:#fffbe6;
padding:6px 8px;border-radius:4px;white-space:pre-wrap}
img{max-width:100%;border:1px solid #ccc;border-radius:4px;background:#fff}
.dec{font-weight:700}.approve{color:#15803d}.fix{color:#b45309}.reject{color:#b91c1c}
kbd{border:1px solid #bbb;border-bottom-width:2px;border-radius:3px;padding:0 5px;font-size:12px}
#note{width:100%;font-size:15px;padding:6px;display:none;margin-top:8px}
</style></head><body>
<header><b id="pos"></b><span id="done"></span><span id="state"></span>
<span style="margin-left:auto"><kbd>A</kbd> approve <kbd>F</kbd> fix <kbd>R</kbd> reject
<kbd>J</kbd>/<kbd>K</kbd> next/prev <kbd>Z</kbd> whole page</span></header>
<main><section class="card"><div class="k">Under review</div><div class="line" id="line"></div>
<div class="k">Printed words</div><div class="printed" id="printed"></div>
<div class="k">Where</div><div id="where"></div>
<input id="note" placeholder="Correction, then Enter (Esc cancels)"></section>
<section class="card"><img id="img" alt="page crop"></section></main>
<script>
let items=[],progress={},i=0,whole=false,since=Date.now();
const $=id=>document.getElementById(id);
async function load(){const r=await (await fetch('/items')).json();items=r.items;progress=r.progress;
 i=Math.max(0,items.findIndex(it=>!progress[it.id]));if(i<0)i=0;show();}
function show(){const it=items[i];if(!it)return;since=Date.now();
 $('pos').textContent=`${i+1} / ${items.length}`;
 $('done').textContent=`${Object.keys(progress).length} decided`;
 const p=progress[it.id];$('state').innerHTML=p?`<span class="dec ${p.decision}">${p.decision}</span> ${p.note?'— '+esc(p.note):''}`:'';
 $('line').textContent=it.line;$('printed').textContent=it.printed||'(none)';
 $('where').textContent=`${(it.label||'')} ${(it.columns||[]).join(' · ')} — ${it.doc.slice(0,8)} page ${it.page}${it.bbox?'':' (no evidence box)'}`;
 $('img').src=`/page?i=${i}&whole=${whole?1:0}`;$('note').style.display='none';$('note').value='';}
function esc(s){return s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));}
async function mark(decision,note=''){const it=items[i];const seconds=(Date.now()-since)/1000;
 const r=await fetch('/mark',{method:'POST',body:JSON.stringify({id:it.id,decision,note,seconds})});
 if(!r.ok){$('state').textContent='NOT SAVED - try again';return;}progress[it.id]={decision,note};if(i<items.length-1)i++;show();}
document.addEventListener('keydown',e=>{if(e.target===$('note')){
  if(e.key==='Enter'){mark('fix',$('note').value.trim());}
  if(e.key==='Escape'){$('note').style.display='none';}return;}
 const k=e.key.toLowerCase();
 if(k==='a')mark('approve');else if(k==='r')mark('reject');
 else if(k==='f'){$('note').style.display='block';$('note').focus();e.preventDefault();}
 else if(k==='j'||k==='arrowright'||k==='arrowdown'){if(i<items.length-1){i++;show();}}
 else if(k==='k'||k==='arrowleft'||k==='arrowup'){if(i>0){i--;show();}}
 else if(k==='z'){whole=!whole;show();}});
load();
</script></body></html>"""


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("items", type=Path)
    ap.add_argument("--pdfs", type=Path, nargs="+", required=True)
    ap.add_argument("--progress", type=Path, required=True)
    ap.add_argument("--port", type=int, default=8765)
    args = ap.parse_args(argv)
    items: list[dict[str, Any]] = json.loads(args.items.read_text())
    for it in items:
        it["id"] = item_id(it)
    missing = sorted(
        {str(it["doc"])[:8] for it in items if find_pdf(str(it["doc"]), args.pdfs) is None}
    )
    if missing:
        print(f"PDFs not found for: {', '.join(missing)}")
        return 2
    store = Store(args.progress)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler(items, args.pdfs, store))
    print(f"{len(items)} items, {len(store.data)} decided: http://127.0.0.1:{args.port}/")
    server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
