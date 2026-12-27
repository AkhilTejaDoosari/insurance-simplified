"""Text a reader of the printed page cannot see (D-090 item 1a): found in code, no model.

A character is **hidden** when the renderer would not show it:

* ``invisible_render_mode``: its text render mode draws nothing (3, or 7: clip only);
* ``near_background``: its colour is within ``NEAR`` of the colour behind it - the last
  filled shape drawn under it before it, else the white page (white text on a white page);
* ``clipped``: its centre lies outside the clip path its text object is drawn with;
* ``covered``: a filled shape, an image, a form or an annotation is painted over it later;
* ``tiny_font`` (under ``TINY`` points) and ``off_page`` (its centre outside the visible
  page) are decided from the text layer itself in ``app.reconcile.layout``.

**Pixel test.** Each candidate is confirmed on the rendered page: a character is hidden
only if the inside of its box shows no visible contrast (luminance spread under
``SEEN``). This drops visible text whose background the rules above cannot know (a
gradient, a picture, a form) and the invisible OCR layer of a scanned page, which lies
over the printed image of the same words. Its limit: invisible text over a busy picture
reads as visible. Only pages with a candidate are rendered.

**Covered text** gets its own test, because what covers it may be busy (a picture, a new
number typed over a white box): the page is rendered again without the covered text, and a
character whose box looks the same with and without its text is hidden. Text inside a form
can't be taken out, so there, and under an annotation, the plain pixel test decides, in
colour. Characters printed where a covered one lies are held with it: which of the two a
reader sees is not told apart.

Behind an image, a shading or a form drawn before it, the colour behind a character is
unknown: the colour rule is not applied there (usually a dark or busy background, where
white text is visible). A colour pdfium reports with alpha 0 is a colour space it cannot
express (seen on visibly black text), so it is unknown too, never "transparent".
Read with pdfium (pypdfium2, Apache-2.0/BSD-3), the renderer pdfplumber's page images
use. Coordinates are PDF user space (x right, y up), as pdfplumber's ``x0, y0, x1, y1``.
"""

import ctypes
from dataclasses import dataclass
from typing import Any

SEEN = 0.12  # luminance spread (0..1) inside a character's box that a reader can see
SCALE = 2.0  # render scale (144 dpi) of the pixel test
NEAR = 0.06  # colour distance (largest channel difference, 0..1) that cannot be seen
TINY = 2.0  # points: a font this small cannot be read on a printed page
INVISIBLE_MODES = frozenset({3, 7})  # FPDF_TEXTRENDERMODE_INVISIBLE, _CLIP
STROKE_MODES = frozenset({1, 5})  # outline text: its stroke colour is what shows
_PATH, _IMAGE, _SHADING, _FORM = 2, 3, 4, 5  # FPDF_PAGEOBJ_*
WHITE = (1.0, 1.0, 1.0)

Rect = tuple[float, float, float, float]  # left, bottom, right, top


@dataclass(frozen=True)
class HiddenChar:
    left: float
    bottom: float
    right: float
    top: float
    reason: str
    # the character's font-height box (pdfium's loose box): the pixel test's area, wide
    # enough to hold background around a bold glyph
    loose: Rect | None = None

    def holds(self, x: float, y: float, tol: float = 1.0) -> bool:
        return self.left - tol <= x <= self.right + tol and self.bottom - tol <= y <= self.top + tol


def _contains(r: Rect, x: float, y: float) -> bool:
    return r[0] <= x <= r[2] and r[1] <= y <= r[3]


def _bounds(obj: object) -> Rect | None:
    import pypdfium2.raw as c  # noqa: PLC0415 - heavy import

    left, bottom, right, top = (ctypes.c_float() for _ in range(4))
    ok = c.FPDFPageObj_GetBounds(
        obj, ctypes.byref(left), ctypes.byref(bottom), ctypes.byref(right), ctypes.byref(top)
    )
    return (left.value, bottom.value, right.value, top.value) if ok else None


def _rgba(getter: object, *args: object) -> tuple[float, float, float, float] | None:
    r, g, b, a = (ctypes.c_uint() for _ in range(4))
    if not getter(*args, ctypes.byref(r), ctypes.byref(g), ctypes.byref(b), ctypes.byref(a)):  # type: ignore[operator]
        return None
    return r.value / 255, g.value / 255, b.value / 255, a.value / 255


def _clip_box(obj: object) -> Rect | None:
    """The box every path of the object's clip path bounds (their intersection), or None
    when it has no clip path. A path's box is the box of its points: a clip shape that is
    not a rectangle is taken as its bounding box."""
    import pypdfium2.raw as c  # noqa: PLC0415

    clip = c.FPDFPageObj_GetClipPath(obj)
    if not clip:
        return None
    box: Rect | None = None
    for p in range(c.FPDFClipPath_CountPaths(clip)):
        xs: list[float] = []
        ys: list[float] = []
        for s in range(c.FPDFClipPath_CountPathSegments(clip, p)):
            seg = c.FPDFClipPath_GetPathSegment(clip, p, s)
            x, y = ctypes.c_float(), ctypes.c_float()
            if seg and c.FPDFPathSegment_GetPoint(seg, ctypes.byref(x), ctypes.byref(y)):
                xs.append(x.value)
                ys.append(y.value)
        if not xs:
            continue
        r = (min(xs), min(ys), max(xs), max(ys))
        box = (
            r
            if box is None
            else (max(box[0], r[0]), max(box[1], r[1]), min(box[2], r[2]), min(box[3], r[3]))
        )
    return box


def _backgrounds(
    page: object,
) -> tuple[dict[int, int], list[tuple[int, Rect, tuple[float, ...] | str | None]]]:
    """(page-object address -> drawing order, filled shapes and images in drawing order:
    (order, bounds, fill colour, None for an image))."""
    import pypdfium2.raw as c  # noqa: PLC0415

    order: dict[int, int] = {}
    shapes: list[tuple[int, Rect, tuple[float, ...] | str | None]] = []
    for i in range(c.FPDFPage_CountObjects(page)):
        obj = c.FPDFPage_GetObject(page, i)
        order[ctypes.cast(obj, ctypes.c_void_p).value or 0] = i
        kind = c.FPDFPageObj_GetType(obj)
        if kind not in (_PATH, _IMAGE, _SHADING, _FORM):
            continue
        bounds = _bounds(obj)
        if bounds is None:
            continue
        if kind in (_IMAGE, _SHADING, _FORM):  # what it paints behind a word is unknown
            shapes.append((i, bounds, "form" if kind == _FORM else None))
            continue
        fill, stroke = ctypes.c_int(), ctypes.c_int()
        if not c.FPDFPath_GetDrawMode(obj, ctypes.byref(fill), ctypes.byref(stroke)):
            continue
        colour = _rgba(c.FPDFPageObj_GetFillColor, obj) if fill.value else None
        if colour is not None and colour[3] > 0:
            shapes.append((i, bounds, colour[:3]))
    return order, shapes


def _behind(
    x: float,
    y: float,
    at: int | None,
    shapes: list[tuple[int, Rect, tuple[float, ...] | str | None]],
) -> tuple[float, ...] | None:
    """The colour behind a point: the last shape drawn before ``at`` that covers it (for
    text inside a form, whose place in the drawing order is unknown, the smallest filled
    shape or image that covers it, its own form left out); white when none does; None
    (unknown) under an image, a shading or an earlier form."""
    covering = [
        s
        for s in shapes
        if _contains(s[1], x, y) and (s[0] < at if at is not None else s[2] != "form")
    ]
    if not covering:
        return WHITE
    if at is None:
        pick = min(covering, key=lambda s: (s[1][2] - s[1][0]) * (s[1][3] - s[1][1]))
    else:
        pick = max(covering, key=lambda s: s[0])
    return pick[2] if isinstance(pick[2], tuple) else None


def _in_object(obj: object, x: float, y: float, span: Rect | None) -> tuple[float, float] | None:
    """A page-space point of a text object's character in the object's own space (where
    its clip path is given: inside a form XObject that is the form's space): the object's
    characters span ``span`` on the page and its bounds in its own space, linearly."""
    own = _bounds(obj)
    if own is None or span is None:
        return None
    w, h = span[2] - span[0], span[3] - span[1]
    fx = (x - span[0]) / w if w > 0 else 0.5
    fy = (y - span[1]) / h if h > 0 else 0.5
    return own[0] + fx * (own[2] - own[0]), own[1] + fy * (own[3] - own[1])


def _loose(text: object, i: int) -> Rect | None:
    import pypdfium2.raw as c  # noqa: PLC0415

    r = c.FS_RECTF()
    if not c.FPDFText_GetLooseCharBox(text, i, ctypes.byref(r)):
        return None
    return (min(r.left, r.right), min(r.bottom, r.top), max(r.left, r.right), max(r.bottom, r.top))


def _spans(text: object, boxes: dict[int, Rect]) -> dict[int, Rect]:
    """Per text object (its address), the page-space box its characters cover."""
    import pypdfium2.raw as c  # noqa: PLC0415

    out: dict[int, Rect] = {}
    for i, b in boxes.items():
        obj = c.FPDFText_GetTextObject(text, i)
        key = ctypes.cast(obj, ctypes.c_void_p).value or 0 if obj else 0
        if not key:
            continue
        r = out.get(key)
        out[key] = (
            b if r is None else (min(r[0], b[0]), min(r[1], b[1]), max(r[2], b[2]), max(r[3], b[3]))
        )
    return out


def _seen_dropped(page: Any, found: list[HiddenChar]) -> list[HiddenChar]:
    """The candidates whose box shows no visible contrast on the rendered page."""
    image = page.render(scale=SCALE, grayscale=True).to_pil().convert("L")
    height = float(page.get_height())
    out = []
    for h in found:
        left, bottom, right, top = h.loose or (h.left, h.bottom, h.right, h.top)
        x0, x1 = left * SCALE, right * SCALE
        y0, y1 = (height - top) * SCALE, (height - bottom) * SCALE
        lo_x, hi_x = max(0, int(x0)), min(image.width, int(x1) + 1)
        lo_y, hi_y = max(0, int(y0)), min(image.height, int(y1) + 1)
        if hi_x <= lo_x or hi_y <= lo_y:  # outside the rendered page: nothing shows
            out.append(h)
            continue
        lo, hi = image.crop((lo_x, lo_y, hi_x, hi_y)).getextrema()
        if (hi - lo) / 255 < SEEN:
            out.append(h)
    return out


def _covers(page: object) -> list[Rect]:
    """The boxes of the annotations drawn over the page (a link or a pop-up shows nothing)."""
    import pypdfium2.raw as c  # noqa: PLC0415

    out: list[Rect] = []
    for i in range(c.FPDFPage_GetAnnotCount(page)):
        annot = c.FPDFPage_GetAnnot(page, i)
        if not annot:
            continue
        r = c.FS_RECTF()
        kind = c.FPDFAnnot_GetSubtype(annot)
        if kind not in (c.FPDF_ANNOT_LINK, c.FPDF_ANNOT_POPUP) and c.FPDFAnnot_GetRect(
            annot, ctypes.byref(r)
        ):
            out.append(
                (
                    min(r.left, r.right),
                    min(r.bottom, r.top),
                    max(r.left, r.right),
                    max(r.bottom, r.top),
                )
            )
        c.FPDFPage_CloseAnnot(annot)
    return out


def _covered(
    page: Any,
    at_risk: list[tuple[HiddenChar, Any]],
) -> list[HiddenChar]:
    """The characters of ``at_risk`` (with their text object, None when it can't be taken off
    the page) that show nothing. Takes text off ``page``: nothing may read it afterwards."""
    import pypdfium2.raw as c  # noqa: PLC0415
    from PIL import ImageChops  # noqa: PLC0415 - heavy import

    def render() -> Any:
        return page.render(scale=SCALE).to_pil().convert("RGB")

    full = render()
    height = float(page.get_height())
    objects = {ctypes.cast(o, ctypes.c_void_p).value: o for _, o in at_risk if o is not None}
    taken = {k: o for k, o in objects.items() if c.FPDFPage_RemoveObject(page.raw, o)}
    changed = ImageChops.difference(full, render()) if taken else None
    for o in taken.values():
        c.FPDFPageObj_Destroy(o)
    out = []
    for h, o in at_risk:
        gone = o is not None and ctypes.cast(o, ctypes.c_void_p).value in taken
        # the glyph's own box when its text was taken off: a neighbour's ink is not its own
        left, bottom, right, top = (
            (h.left, h.bottom, h.right, h.top)
            if gone
            else h.loose or (h.left, h.bottom, h.right, h.top)
        )
        box = (
            max(0, int(left * SCALE)),
            max(0, int((height - top) * SCALE)),
            min(full.width, int(right * SCALE) + 1),
            min(full.height, int((height - bottom) * SCALE) + 1),
        )
        if box[2] <= box[0] or box[3] <= box[1]:
            out.append(h)
            continue
        part = (changed if gone and changed is not None else full).crop(box)
        spread = 0  # the largest difference in one colour
        for channel in part.split():
            ends: Any = channel.getextrema()  # (lowest, highest), one channel
            lo, hi = ends
            spread = max(spread, hi if gone else hi - lo)
        if spread / 255 < SEEN:
            out.append(h)
    return out


def hidden_chars(pdf: bytes) -> dict[int, list[HiddenChar]]:
    """Per page number (1-based), the characters the renderer would not show. Pages with
    none are left out."""
    import pypdfium2 as pdfium  # noqa: PLC0415
    import pypdfium2.raw as c  # noqa: PLC0415

    out: dict[int, list[HiddenChar]] = {}
    doc = pdfium.PdfDocument(pdf)
    try:
        for number, page in enumerate(doc, start=1):
            text = page.get_textpage()
            order, shapes = _backgrounds(page.raw)
            found: list[HiddenChar] = []
            boxes: dict[int, Rect] = {}
            for i in range(c.FPDFText_CountChars(text.raw)):
                code = c.FPDFText_GetUnicode(text.raw, i)
                if code == 0 or chr(code).isspace():
                    continue
                left, right, bottom, top = (ctypes.c_double() for _ in range(4))
                if not c.FPDFText_GetCharBox(
                    text.raw,
                    i,
                    ctypes.byref(left),
                    ctypes.byref(right),
                    ctypes.byref(bottom),
                    ctypes.byref(top),
                ):
                    continue
                boxes[i] = (left.value, bottom.value, right.value, top.value)
            spans = _spans(text.raw, boxes)
            annotations = _covers(page.raw)
            at_risk: list[tuple[HiddenChar, Any]] = []
            for i, box in boxes.items():
                reason = _reason(text.raw, i, box, order=order, shapes=shapes, spans=spans)
                if reason:
                    found.append(HiddenChar(*box, reason, _loose(text.raw, i)))
                    continue
                # a comma or a dash is a few pixels, and its box is often beside its ink: it says
                # nothing on its own, and the word's letters and digits are tested
                sign = chr(c.FPDFText_GetUnicode(text.raw, i))
                if not (sign.isalnum() or sign in "$%"):
                    continue
                x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
                obj = c.FPDFText_GetTextObject(text.raw, i)
                at = order.get(ctypes.cast(obj, ctypes.c_void_p).value or 0) if obj else None
                noted = any(_contains(r, x, y) for r in annotations)
                # inside a form (`at` None) the drawing order is unknown: any shape may be over it
                if noted or any(
                    (at is None or s[0] > at) and _contains(s[1], x, y) for s in shapes
                ):
                    char = HiddenChar(*box, "covered", _loose(text.raw, i))
                    at_risk.append((char, obj if at is not None else None))
            if found:
                found = _seen_dropped(page, found)
            if at_risk:
                found += _covered(page, at_risk)
            text.close()
            if found:
                out[number] = found
            page.close()
    finally:
        doc.close()
    return out


def _reason(
    text: object,
    i: int,
    box: Rect,
    *,
    order: dict[int, int],
    shapes: list[tuple[int, Rect, tuple[float, ...] | str | None]],
    spans: dict[int, Rect],
) -> str:
    import pypdfium2.raw as c  # noqa: PLC0415

    obj = c.FPDFText_GetTextObject(text, i)
    mode = c.FPDFTextObj_GetTextRenderMode(obj) if obj else 0
    if mode in INVISIBLE_MODES:
        return "invisible_render_mode"
    x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    if obj and (clip := _clip_box(obj)) is not None:
        own = _in_object(obj, x, y, spans.get(ctypes.cast(obj, ctypes.c_void_p).value or 0))
        if own is not None and not _contains(clip, *own):
            return "clipped"
    getter = c.FPDFText_GetStrokeColor if mode in STROKE_MODES else c.FPDFText_GetFillColor
    colour = _rgba(getter, text, i)
    if colour is None or colour[3] == 0:  # alpha 0: a colour space pdfium cannot express
        return ""
    at = order.get(ctypes.cast(obj, ctypes.c_void_p).value or 0) if obj else None
    behind = _behind(x, y, at, shapes)
    if (
        behind is not None
        and max(abs(a - b) for a, b in zip(colour[:3], behind, strict=True)) <= NEAR
    ):
        return "near_background"
    return ""


__all__ = ["NEAR", "TINY", "HiddenChar", "hidden_chars"]
