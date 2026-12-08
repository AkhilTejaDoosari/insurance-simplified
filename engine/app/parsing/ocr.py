"""Local OCR of scanned pages (no text layer): words with boxes and a confidence each.

Runs only on pages the caller names (the engine names only image-only pages: identity
rule ``scanned_pages``), on this machine, with no network: RapidOCR (Apache-2.0) and the
PaddleOCR PP-OCRv6 small detection and recognition models bundled in its wheel
(Apache-2.0), on onnxruntime (MIT). The page is rendered with pdfium (pypdfium2).

What it returns is only what the image shows, with how sure the reader was:

* every word carries the **lowest** probability the recogniser gave any of its
  characters (``confidence``) - one doubtful character makes the whole word doubtful;
  RapidOCR's own per-word score is not used (it is not the word's own characters);
* ink the detector found no text in (a word it missed) comes back as a word with
  confidence 0 and no text, so nothing can be read across it (``unread``);
* ruling lines drawn in the image (table borders) come back as rules, like the vector
  lines of a printed page.

Memory (the engine runs on a small VPS with no swap): text detection runs on the page
scaled to ``DET_WIDTH`` pixels wide, in fixed-size horizontal strips, so its memory does
not grow with the page; recognition reads each detected line from the full-resolution
render. Callers run it in the parser sandbox (``app.parsing.sandbox.ocr_isolated``), so
its memory is returned when the child exits.
"""

import io
import itertools
import os
from collections.abc import Callable, Iterator, Sequence
from dataclasses import asdict, dataclass
from importlib.metadata import version
from pathlib import Path
from typing import Any

import numpy as np

OCR_DPI = 200  # render resolution: recognition reads each line from this image
DET_WIDTH = 1024  # detection input width (letter width at ~120 dpi)
DET_STRIP = 512  # detection strip height (fixed: onnxruntime memory follows the shape)
DET_OVERLAP = 128  # strips overlap this much; a line belongs to the strip holding its centre
REC_BATCH = 1
MAX_LINE_RATIO = 16  # longer lines are read in pieces (recogniser memory follows length)
INK = 200  # grey level below which a pixel is ink (thin grey table borders included)
BAND_INK = 128  # a dark bar is darker than this (light print on it)
RULE_PT = 20.0  # a stroke at least this long (points) is a ruling line (layout.MIN_RULE)
RULE_THICK_PT = 3.0  # thicker strokes are filled shapes, not lines
BAND_MIN_PT = 6.0  # a dark bar at least this tall can carry light print
BAND_FILL = 0.65  # share of its box the bar's ink fills (print on it leaves the rest)
BAND_WINDOW_PT = 8.0  # the window (points) the background tone is taken over
TINT_TONE = 240  # a background tone at most this light (and not dark) is shading
TINT_MIN_W_PT = 60.0
TINT_MIN_H_PT = 8.0
TINT_FILL = 0.45  # share of its box the shading fills (print on it takes the rest)
REREAD_BELOW = 0.99  # words read less surely than this are read a second time, alone
REREAD_PAD_X = 0.08  # of the word's height: paper kept around it when cut out alone
REREAD_PAD_Y = 0.25
UNREAD_EDGE = 0.35  # of a read word's height: its own ink past its box
UNREAD_MIN_PT = 4.0  # ink blobs smaller than this (height, points) are specks, not words
MODELS = ("PP-OCRv6_det_small.onnx", "PP-OCRv6_rec_small.onnx")

Box4 = tuple[float, float, float, float]  # x0, top, x1, bottom in PDF points


@dataclass(frozen=True)
class OcrWord:
    text: str  # "" for unread ink
    box: Box4
    confidence: float  # lowest character probability; 0.0 for unread ink


@dataclass(frozen=True)
class OcrRule:
    at: float
    a: float
    b: float


@dataclass(frozen=True)
class OcrPage:
    number: int
    width: float  # the rendered page, in points
    height: float
    words: tuple[OcrWord, ...]
    h_rules: tuple[OcrRule, ...] = ()
    v_rules: tuple[OcrRule, ...] = ()
    bands: tuple[Box4, ...] = ()  # dark filled bars (white print on them was read inverted)
    tints: tuple[Box4, ...] = ()  # light shaded areas behind print (a table's row shading)

    def to_json(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_json(cls, data: dict[str, Any]) -> "OcrPage":
        return cls(
            number=int(data["number"]),
            width=float(data["width"]),
            height=float(data["height"]),
            words=tuple(
                OcrWord(str(w["text"]), _box4(w["box"]), float(w["confidence"]))
                for w in data["words"]
            ),
            h_rules=tuple(OcrRule(**r) for r in data["h_rules"]),
            v_rules=tuple(OcrRule(**r) for r in data["v_rules"]),
            bands=tuple(_box4(b) for b in data.get("bands", ())),
            tints=tuple(_box4(b) for b in data.get("tints", ())),
        )


def _box4(raw: Sequence[float]) -> Box4:
    x0, top, x1, bottom = (float(v) for v in raw)
    return (x0, top, x1, bottom)


def engine_version() -> str:
    """The OCR engine and models, as recorded in provenance and cache keys."""
    return f"rapidocr-{version('rapidocr')}+onnxruntime-{version('onnxruntime')}+PP-OCRv6-small"


ENGINE_NAME = "rapidocr"


def _models_dir() -> Path:
    import rapidocr  # noqa: PLC0415 - heavy: loaded only where OCR runs

    return Path(rapidocr.__file__).resolve().parent / "models"


class _Reader:
    """RapidOCR's detector and recogniser, driven page by page (no angle classifier:
    upside-down lines read as low-confidence text and are never used)."""

    def __init__(self) -> None:
        # onnxruntime >= 1.29 sends 1DS usage telemetry on Linux unless this is set; the
        # engine reads customer documents and sends nothing it does not declare (also
        # set in the Dockerfile; must be set before onnxruntime loads)
        os.environ["ORT_DISABLE_TELEMETRY"] = "1"
        from rapidocr import RapidOCR  # noqa: PLC0415
        from rapidocr.cal_rec_boxes import CalRecBoxes  # noqa: PLC0415

        models = _models_dir()
        self._engine = RapidOCR(
            params={
                "Global.log_level": "error",
                "Global.use_cls": False,
                "Det.model_path": str(models / MODELS[0]),
                "Rec.model_path": str(models / MODELS[1]),
                "Det.limit_side_len": 32,  # strips are fed at their own size
                "Rec.rec_batch_num": REC_BATCH,
                "EngineConfig.onnxruntime.intra_op_num_threads": 2,
                "EngineConfig.onnxruntime.inter_op_num_threads": 1,
            }
        )
        # pinned rapidocr (pyproject): its loaders build the sessions from the paths above
        self._det: Any = self._engine._load_det_model()  # type: ignore[no-untyped-call]
        self._rec: Any = self._engine._load_rec_model()  # type: ignore[no-untyped-call]
        self._boxes = CalRecBoxes()

    def lines(self, rgb: np.ndarray) -> list[np.ndarray]:
        """Detected text-line quadrilaterals in full-resolution pixels."""
        import cv2  # noqa: PLC0415

        h, w = rgb.shape[:2]
        scale = min(1.0, DET_WIDTH / w)
        small = cv2.resize(rgb, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA)
        sh = small.shape[0]
        step = DET_STRIP - DET_OVERLAP
        out: list[np.ndarray] = []
        for y0 in range(0, max(1, sh - DET_OVERLAP), step):
            strip = np.full((DET_STRIP, DET_WIDTH, 3), 255, np.uint8)
            part = small[y0 : y0 + DET_STRIP, :DET_WIDTH]
            strip[: part.shape[0], : part.shape[1]] = part
            res = self._det(strip)
            if res.boxes is None:
                continue
            lo = 0 if y0 == 0 else DET_OVERLAP / 2
            hi = DET_STRIP if y0 + DET_STRIP >= sh else DET_STRIP - DET_OVERLAP / 2
            for quad in res.boxes:
                cy = float(np.mean(quad[:, 1]))
                if lo <= cy < hi:
                    q = quad.astype(np.float32).copy()
                    q[:, 1] += y0
                    out.append(q / scale)
        return out

    def read(
        self, rgb: np.ndarray, quads: list[np.ndarray], ink: np.ndarray
    ) -> Iterator[tuple[str, Box4, float]]:
        """(word text, pixel box, lowest character probability) per recognised word. A
        word's height is its line's printed height (``_line_rows``), not the detector's
        padded box: one height for the whole line, as a text layer gives."""
        from rapidocr.ch_ppocr_rec import TextRecInput  # noqa: PLC0415
        from rapidocr.utils.process_img import get_rotate_crop_image  # noqa: PLC0415

        crops: list[np.ndarray] = []
        parts: list[np.ndarray] = []
        for q in quads:
            crop = get_rotate_crop_image(rgb, q.copy())
            for part in _segments(q, crop):
                parts.append(part)
                crops.append(crop if part is q else get_rotate_crop_image(rgb, part.copy()))
        quads = parts
        keep = [i for i, c in enumerate(crops) if c.size and min(c.shape[:2]) > 1]
        if not keep:
            return
        rec = self._rec(TextRecInput(img=[crops[i] for i in keep], return_word_box=True))
        for j, i in enumerate(keep):
            text = rec.txts[j] if rec.txts else ""
            info = rec.word_results[j] if rec.word_results else None
            if not text.strip() or info is None:
                continue
            rows = _line_rows(ink, _pixel_box(quads[i]))
            for word, box, conf in self._words(crops[i], quads[i], text, info):
                yield word, box if rows is None else (box[0], rows[0], box[2], rows[1]), conf

    def reread(
        self, rgb: np.ndarray, words: list[tuple[str, Box4, float]]
    ) -> list[tuple[str, Box4, float]]:
        """A second, independent reading of every word below ``REREAD_BELOW``: the word
        cut out alone. Where it reads the very same text, its own confidence stands (the
        word read alone, free of its neighbours); where it reads anything else, the first
        confidence stands. The text is always the first reading."""
        from rapidocr.ch_ppocr_rec import TextRecInput  # noqa: PLC0415

        h, w = rgb.shape[:2]
        out = []
        for text, box, conf in words:
            if conf >= REREAD_BELOW or not text:
                out.append((text, box, conf))
                continue
            size = box[3] - box[1]
            x0, x1 = int(box[0] - REREAD_PAD_X * size), int(box[2] + REREAD_PAD_X * size) + 1
            y0, y1 = int(box[1] - REREAD_PAD_Y * size), int(box[3] + REREAD_PAD_Y * size) + 1
            crop = rgb[max(0, y0) : min(h, y1), max(0, x0) : min(w, x1)]
            second = conf
            if crop.size and min(crop.shape[:2]) > 1:
                rec = self._rec(TextRecInput(img=[crop], return_word_box=True))
                again = rec.txts[0] if rec.txts else ""
                info = rec.word_results[0] if rec.word_results else None
                confs = list(info.confs) if info is not None else []
                if again.strip() == text and len(confs) == len(again):
                    second = min(
                        float(c) for c, ch in zip(confs, again, strict=True) if not ch.isspace()
                    )
            out.append((text, box, second))
        return out

    def _words(
        self, crop: np.ndarray, quad: np.ndarray, text: str, info: Any
    ) -> Iterator[tuple[str, Box4, float]]:
        from rapidocr.ch_ppocr_rec import TextRecOutput  # noqa: PLC0415

        confs = list(info.confs)
        line_box = _pixel_box(quad)
        if len(confs) != len(text) or not info.words:  # nothing to align: doubtful line
            yield text, line_box, 0.0
            return
        one = TextRecOutput(txts=(text,), word_results=(info,))
        chars: Any = self._boxes([crop], quad[None, ...], one, return_single_char_box=True)
        boxes = [b for _, _, b in chars.word_results[0]] if chars.word_results else []
        where = [k for k, c in enumerate(text) if not c.isspace()]
        if len(boxes) != len(where) or sum(len(w) for w in info.words) != len(where):
            yield text, line_box, 0.0
            return
        at = 0
        for word in info.words:
            n = len(word)
            pts = np.array([p for b in boxes[at : at + n] for p in b], dtype=np.float32)
            conf = min(confs[k] for k in where[at : at + n])
            at += n
            yield "".join(word), _pixel_box(pts), float(conf)


def _line_rows(ink: np.ndarray, box: Box4) -> tuple[float, float] | None:
    """The printed rows of the line in ``box`` (pixels): the run of rows with ink that is
    nearest the box's middle - ascenders to descenders, without the neighbouring lines a
    padded box may touch. None when the box holds no ink."""
    h, w = ink.shape[:2]
    x0, y0 = max(0, int(box[0])), max(0, int(box[1]))
    x1, y1 = min(w, int(box[2]) + 1), min(h, int(box[3]) + 1)
    if x1 <= x0 or y1 <= y0:
        return None
    rows = ink[y0:y1, x0:x1].any(axis=1)
    found = np.flatnonzero(rows)
    if not found.size:
        return None
    middle = (y1 - y0) // 2
    top = bottom = int(found[np.argmin(np.abs(found - middle))])
    while top > 0 and rows[top - 1]:
        top -= 1
    while bottom + 1 < len(rows) and rows[bottom + 1]:
        bottom += 1
    return float(y0 + top), float(y0 + bottom + 1)


def _segments(quad: np.ndarray, crop: np.ndarray) -> list[np.ndarray]:
    """A long line cut at blank gaps (between words) into pieces of at most
    ``MAX_LINE_RATIO`` widths per height: the recogniser's memory grows with the line's
    length. A line with no gap wide enough is cut where it must; a letter cut that way
    reads with low confidence (never used)."""
    h, w = crop.shape[:2]
    if h < 2 or w <= MAX_LINE_RATIO * h:
        return [quad]
    gray = crop.min(axis=2) if crop.ndim == 3 else crop
    band = gray[h // 5 : h - h // 5] if h >= 5 else gray  # the line itself, not its neighbours
    blank = ~(band < INK).any(axis=0)
    limit = MAX_LINE_RATIO * h
    cuts: list[float] = []
    start = 0
    while w - start > limit:
        end = start + limit
        lo = start + limit // 2
        best, best_len, run = None, 0, 0
        for x in range(lo, end):
            run = run + 1 if blank[x] else 0
            if run >= max(2, h // 6) and run >= best_len:
                best, best_len = x - run // 2, run
        cut = best if best is not None else end
        cuts.append(cut)
        start = cut
    edges = [0.0, *[float(c) for c in cuts], float(w)]
    tl, tr, br, bl = (quad[i].astype(np.float32) for i in range(4))
    out = []
    for a, b in itertools.pairwise(edges):
        fa, fb = a / w, b / w
        out.append(
            np.array(
                [
                    tl + (tr - tl) * fa,
                    tl + (tr - tl) * fb,
                    bl + (br - bl) * fb,
                    bl + (br - bl) * fa,
                ],
                dtype=np.float32,
            )
        )
    return out


def _pixel_box(points: np.ndarray) -> Box4:
    pts = np.asarray(points, dtype=np.float32).reshape(-1, 2)
    return (
        float(pts[:, 0].min()),
        float(pts[:, 1].min()),
        float(pts[:, 0].max()),
        float(pts[:, 1].max()),
    )


def _rules(ink: np.ndarray, px_per_pt: float) -> tuple[list[OcrRule], list[OcrRule], np.ndarray]:
    """Horizontal and vertical ruling lines drawn in the image (in points), and their
    pixel mask (so they are not taken for unread text)."""
    import cv2  # noqa: PLC0415

    length = max(3, round(RULE_PT * px_per_pt))
    thick = RULE_THICK_PT * px_per_pt
    h_mask = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((1, length), np.uint8))
    v_mask = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((max(3, length // 2), 1), np.uint8))
    h: list[OcrRule] = []
    v: list[OcrRule] = []
    for mask, out, horizontal in ((h_mask, h, True), (v_mask, v, False)):
        n, _, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
        for k in range(1, n):
            x, y, w, hh = (int(s) for s in stats[k, :4])
            across = hh if horizontal else w
            if across > thick:
                continue  # a filled shape, not a line
            if horizontal:
                out.append(OcrRule((y + hh / 2) / px_per_pt, x / px_per_pt, (x + w) / px_per_pt))
            else:
                out.append(OcrRule((x + w / 2) / px_per_pt, y / px_per_pt, (y + hh) / px_per_pt))
    return h, v, cv2.bitwise_or(h_mask, v_mask)


def _tints(gray: np.ndarray, px_per_pt: float) -> list[tuple[int, int, int, int]]:
    """Light shaded areas (pixel boxes) behind print, such as a table's alternate row
    shading: where the background tone is grey but not dark, at least ``TINT_MIN_W_PT``
    wide and ``TINT_MIN_H_PT`` tall, and mostly a rectangle. Only drawn into the readers'
    text twin (their cell edges, as on a printed page); never a rule for the verifier."""
    import cv2  # noqa: PLC0415

    size = max(3, round(BAND_WINDOW_PT * px_per_pt)) | 1
    tone = cv2.medianBlur(gray, size)
    grey = np.where((tone >= BAND_INK) & (tone <= TINT_TONE), 255, 0).astype(np.uint8)
    n, _, stats, _ = cv2.connectedComponentsWithStats(grey, connectivity=8)
    out = []
    for k in range(1, n):
        x, y, w, h, area = (int(s) for s in stats[k, :5])
        if (
            w >= TINT_MIN_W_PT * px_per_pt
            and h >= TINT_MIN_H_PT * px_per_pt
            and area >= TINT_FILL * w * h
        ):
            out.append((x, y, x + w, y + h))
    return out


def _as_paper(bar: np.ndarray) -> np.ndarray:
    """A dark bar's pixels inverted and stretched so the bar's own tone becomes white
    paper: its light print becomes dark print, and a light gap in it a dark line."""
    tone = int(np.median(bar))
    flipped = (255 - bar.astype(np.float32)) * (255.0 / max(1, 255 - tone))
    out: np.ndarray = np.clip(flipped, 0, 255).astype(np.uint8)
    return out


def _in_glyph(boxes: list[Box4], x0: float, x1: float, top: float, bottom: float) -> bool:
    """A stroke inside a read word's box (points) is part of its letters - the stem of "$",
    a dash - not a cell border: a text layer never reports such strokes as lines."""
    return any(
        b[0] - 1 <= x0 and x1 <= b[2] + 1 and b[1] - 2 <= top and bottom <= b[3] + 2 for b in boxes
    )


def _bands(gray: np.ndarray, px_per_pt: float) -> list[tuple[int, int, int, int]]:
    """Dark filled bars (pixel boxes) that carry light print, such as a table's header row:
    where the page's background tone itself is dark, so a bar is found even where the
    table grid or dark print touches it. A bar is at least ``BAND_MIN_PT`` tall and
    ``RULE_PT`` wide, and mostly dark ink (``BAND_FILL``): dark print, even bold, leaves
    more paper than that between its letters."""
    import cv2  # noqa: PLC0415

    dark = np.where(gray < BAND_INK, 255, 0).astype(np.uint8)
    # the page's background tone: the median over a window wider than print strokes is
    # dark only where most of it is dark, which print on paper never is
    size = max(3, round(BAND_WINDOW_PT * px_per_pt)) | 1
    solid = np.where(cv2.medianBlur(dark, size) > 0, 255, 0).astype(np.uint8)
    n, _, stats, _ = cv2.connectedComponentsWithStats(solid, connectivity=8)
    out = []
    for k in range(1, n):
        x, y, w, h = (int(s) for s in stats[k, :4])
        if h < BAND_MIN_PT * px_per_pt or w < RULE_PT * px_per_pt:
            continue
        if np.count_nonzero(dark[y : y + h, x : x + w]) >= BAND_FILL * w * h:
            out.append((x, y, x + w, y + h))
    return out


def _unread(
    ink: np.ndarray, rules: np.ndarray, read: list[Box4], px_per_pt: float
) -> list[OcrWord]:
    """Ink the detector found no text in: word-sized blobs outside every read word and
    every ruling line. Each becomes an empty word with confidence 0."""
    import cv2  # noqa: PLC0415

    rest = cv2.subtract(ink, rules)
    for x0, top, x1, bottom in read:
        # a read word's box can fall a little short of its outer letters' ink
        pad = max(2, round(UNREAD_EDGE * (bottom - top)))
        cv2.rectangle(
            rest,
            (int(x0) - pad, int(top) - 2),
            (int(x1) + pad, int(bottom) + 2),
            0,
            thickness=-1,
        )
    joined = cv2.dilate(rest, np.ones((3, max(3, round(2 * px_per_pt))), np.uint8))
    n, _, stats, _ = cv2.connectedComponentsWithStats(joined, connectivity=8)
    out: list[OcrWord] = []
    for k in range(1, n):
        x, y, w, h, area = (int(s) for s in stats[k, :5])
        if h < UNREAD_MIN_PT * px_per_pt or area < 4 * (UNREAD_MIN_PT * px_per_pt):
            continue
        box = (x / px_per_pt, y / px_per_pt, (x + w) / px_per_pt, (y + h) / px_per_pt)
        out.append(OcrWord("", box, 0.0))
    return out


# a cloud OCR service's words for one page image: (PNG bytes, page width and height in
# points) -> words with boxes in points (app.parsing.cloud_ocr)
CloudWords = Callable[[bytes, float, float], list[OcrWord]]


def read_pages(pdf: bytes, pages: Sequence[int], cloud: CloudWords | None = None) -> list[OcrPage]:
    """OCR of the named pages (1-based). Runs in the caller's process: the engine calls it
    through ``app.parsing.sandbox.ocr_isolated``. With ``cloud``, the words come from that
    service (it receives the page's rendered image only) instead of the local recogniser;
    everything else - ruling lines, bars, shading, unread ink - is found here, the same way."""
    import cv2  # noqa: PLC0415
    import pypdfium2 as pdfium  # noqa: PLC0415

    reader = _Reader() if cloud is None else None
    doc = pdfium.PdfDocument(pdf)
    out: list[OcrPage] = []
    try:
        for number in pages:
            page = doc[number - 1]
            width, height = page.get_size()
            bitmap = page.render(scale=OCR_DPI / 72)
            rgb = np.ascontiguousarray(bitmap.to_numpy()[:, :, :3])
            page.close()
            px = rgb.shape[1] / width  # pixels per point
            png = _png(rgb) if cloud is not None else b""  # the page as rendered, before edits
            gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
            bands = _bands(gray, px)
            tints = _tints(gray, px)
            for x0, y0, x1, y1 in bands:  # light print on a dark bar: read it as dark on paper
                gray[y0:y1, x0:x1] = _as_paper(gray[y0:y1, x0:x1])
                rgb[y0:y1, x0:x1] = gray[y0:y1, x0:x1, None]
            ink = np.where(gray < INK, 255, 0).astype(np.uint8)
            del gray
            h_rules, v_rules, rule_mask = _rules(ink, px)
            if cloud is not None:
                words = cloud(png, float(width), float(height))
            elif reader is not None:
                raw = list(reader.read(rgb, reader.lines(rgb), cv2.subtract(ink, rule_mask)))
                words = [
                    OcrWord(t, (b[0] / px, b[1] / px, b[2] / px, b[3] / px), c)
                    for t, b, c in reader.reread(rgb, raw)
                ]
            del rgb
            pixel_boxes = [
                (w.box[0] * px, w.box[1] * px, w.box[2] * px, w.box[3] * px) for w in words
            ]
            words += _unread(ink, rule_mask, pixel_boxes, px)
            read = [w.box for w in words if w.text]
            h_rules = [r for r in h_rules if not _in_glyph(read, r.a, r.b, r.at, r.at)]
            v_rules = [r for r in v_rules if not _in_glyph(read, r.at, r.at, r.a, r.b)]
            out.append(
                OcrPage(
                    number,
                    float(width),
                    float(height),
                    tuple(words),
                    tuple(h_rules),
                    tuple(v_rules),
                    tuple((x0 / px, y0 / px, x1 / px, y1 / px) for x0, y0, x1, y1 in bands),
                    tuple((x0 / px, y0 / px, x1 / px, y1 / px) for x0, y0, x1, y1 in tints),
                )
            )
    finally:
        doc.close()
    return out


def _png(rgb: np.ndarray) -> bytes:
    import cv2  # noqa: PLC0415

    ok, buf = cv2.imencode(".png", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
    if not ok:
        raise ValueError("page image could not be encoded")
    return bytes(buf)


WORD_GAP_PT = 3.5  # the readers' word gap is 3 points (pdfplumber x_tolerance)
HELVETICA_ASCENT = 0.718  # of the font size (standard Helvetica metrics)
HELVETICA_DESCENT = 0.207
DOUBT_MARK = "\u00bf"  # drawn for a doubtful word: readers see a gap, never a guess


def _text_obj(doc: Any, font: Any, text: str, size: float) -> Any:
    import ctypes  # noqa: PLC0415

    import pypdfium2.raw as pdfium_c  # noqa: PLC0415

    obj = pdfium_c.FPDFPageObj_CreateTextObj(doc.raw, font, ctypes.c_float(size))
    data = (text + "\x00").encode("utf-16-le")
    pdfium_c.FPDFText_SetText(obj, (ctypes.c_ushort * (len(data) // 2)).from_buffer_copy(data))
    return obj


def _spaced(boxes: list[Box4]) -> list[Box4]:
    """Each word's box, its right end pulled in where the next word on its line starts
    closer than ``WORD_GAP_PT``: the readers split words on the gap, not on a space, and
    two OCR words are always two words. At most half a word is given up."""
    out = []
    for i, (x0, top, x1, bottom) in enumerate(boxes):
        starts = [
            b[0]
            for j, b in enumerate(boxes)
            if j != i
            and b[0] > x0
            and min(bottom, b[3]) - max(top, b[1]) >= 0.5 * min(bottom - top, b[3] - b[1])
        ]
        nearest = min(starts, default=None)
        right = x1
        if nearest is not None and nearest - x1 < WORD_GAP_PT:
            right = max(x0 + (x1 - x0) / 2, nearest - WORD_GAP_PT)
        out.append((x0, top, right, bottom))
    return out


def _draw_word(doc: Any, page: Any, font: Any, text: str, box: Box4) -> None:
    """``text`` stretched to ``box`` (points from the top-left), then a space: readers
    split words on it, as on a printed page."""
    import ctypes  # noqa: PLC0415

    import pypdfium2.raw as pdfium_c  # noqa: PLC0415

    x0, top, x1, bottom = box
    if bottom - top <= 0 or x1 - x0 <= 0:
        return
    size = (bottom - top) / (HELVETICA_ASCENT + HELVETICA_DESCENT)
    base = page.get_height() - bottom + HELVETICA_DESCENT * size
    obj = _text_obj(doc, font, text, size)
    left, low, right, high = (ctypes.c_float() for _ in range(4))
    pdfium_c.FPDFPageObj_GetBounds(obj, left, low, right, high)
    natural = right.value - left.value
    pdfium_c.FPDFPageObj_Transform(
        obj, (x1 - x0) / natural if natural > 0 else 1.0, 0, 0, 1, x0, base
    )
    pdfium_c.FPDFPage_InsertObject(page.raw, obj)
    gap = _text_obj(doc, font, " ", size)
    pdfium_c.FPDFPageObj_Transform(gap, 1, 0, 0, 1, x1, base)
    pdfium_c.FPDFPage_InsertObject(page.raw, gap)


def _draw_line(page: Any, a: tuple[float, float], b: tuple[float, float]) -> None:
    import ctypes  # noqa: PLC0415

    import pypdfium2.raw as pdfium_c  # noqa: PLC0415

    h = page.get_height()
    path = pdfium_c.FPDFPageObj_CreateNewPath(a[0], h - a[1])
    pdfium_c.FPDFPath_LineTo(path, b[0], h - b[1])
    pdfium_c.FPDFPath_SetDrawMode(path, 0, 1)
    pdfium_c.FPDFPageObj_SetStrokeWidth(path, ctypes.c_float(0.5))
    pdfium_c.FPDFPage_InsertObject(page.raw, path)


def _draw_tint(page: Any, box: Box4) -> None:
    import ctypes  # noqa: PLC0415

    import pypdfium2.raw as pdfium_c  # noqa: PLC0415

    h = page.get_height()
    x0, top, x1, bottom = box
    rect = pdfium_c.FPDFPageObj_CreateNewRect(
        ctypes.c_float(x0),
        ctypes.c_float(h - bottom),
        ctypes.c_float(x1 - x0),
        ctypes.c_float(bottom - top),
    )
    pdfium_c.FPDFPageObj_SetFillColor(rect, 230, 230, 230, 255)
    pdfium_c.FPDFPath_SetDrawMode(rect, pdfium_c.FPDF_FILLMODE_ALTERNATE, 0)
    pdfium_c.FPDFPage_InsertObject(page.raw, rect)


def rendition(pdf: bytes, pages: Sequence[OcrPage], min_confidence: float) -> bytes:
    """A text-only twin of the document for the table readers: every page the same size,
    the OCR pages printed as their OCR words (in place, Helvetica stretched to each word's
    box), ruling lines, dark bars' outlines and light shading, every other page blank. A
    doubtful word (below ``min_confidence``, or unread ink) is printed as a mark with no
    comparison form. The
    readers' cells are only candidates: each is still verified against the OCR words."""
    import pypdfium2 as pdfium  # noqa: PLC0415
    import pypdfium2.raw as pdfium_c  # noqa: PLC0415

    src = pdfium.PdfDocument(pdf)
    out = pdfium.PdfDocument.new()
    by_number = {p.number: p for p in pages}
    try:
        font = pdfium_c.FPDFText_LoadStandardFont(out.raw, b"Helvetica")
        for index in range(len(src)):
            width, height = src.get_page_size(index)
            page = out.new_page(width, height)
            ocr = by_number.get(index + 1)
            if ocr is not None:
                sx, sy = width / ocr.width, height / ocr.height
                for tint in ocr.tints:  # behind the print, as on the page
                    _draw_tint(page, (tint[0] * sx, tint[1] * sy, tint[2] * sx, tint[3] * sy))
                boxes = _spaced(
                    [
                        (w.box[0] * sx, w.box[1] * sy, w.box[2] * sx, w.box[3] * sy)
                        for w in ocr.words
                    ]
                )
                for w, box in zip(ocr.words, boxes, strict=True):
                    shown = w.text if w.text and w.confidence >= min_confidence else DOUBT_MARK
                    _draw_word(out, page, font, shown, box)
                for r in ocr.h_rules:
                    _draw_line(page, (r.a * sx, r.at * sy), (r.b * sx, r.at * sy))
                for r in ocr.v_rules:
                    _draw_line(page, (r.at * sx, r.a * sy), (r.at * sx, r.b * sy))
                for bar in ocr.bands:  # a dark bar's outline, as its edges
                    x0, y0, x1, y1 = bar[0] * sx, bar[1] * sy, bar[2] * sx, bar[3] * sy
                    for a, b in (
                        ((x0, y0), (x1, y0)),
                        ((x0, y1), (x1, y1)),
                        ((x0, y0), (x0, y1)),
                        ((x1, y0), (x1, y1)),
                    ):
                        _draw_line(page, a, b)
                pdfium_c.FPDFPage_GenerateContent(page.raw)
            page.close()
        buf = io.BytesIO()
        out.save(buf)
        return buf.getvalue()
    finally:
        out.close()
        src.close()


class LocalOcr:
    """The sandbox's OCR reader (app.parsing.sandbox.ocr_isolated)."""

    def read_pages(self, pdf: bytes, pages: Sequence[int]) -> list[OcrPage]:
        return read_pages(pdf, pages)

    def rendition(self, pdf: bytes, pages: Sequence[OcrPage], min_confidence: float) -> bytes:
        return rendition(pdf, pages, min_confidence)


__all__ = [
    "ENGINE_NAME",
    "LocalOcr",
    "OcrPage",
    "OcrRule",
    "OcrWord",
    "engine_version",
    "read_pages",
]
