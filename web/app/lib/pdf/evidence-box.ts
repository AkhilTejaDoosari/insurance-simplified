/** The engine's stored evidence box (owner decision 2026-12-09, item 4): where a fact's
 *  printed words sit on its page, in PDF points with the origin at the top-left of the
 *  page as it is shown (engine `app/schemas/document.py`, `BBox`; pdfplumber coordinates,
 *  page rotation applied). The web never computes or guesses one: a box is carried only
 *  from the engine's evidence, and a fact without one opens with "Look for ..." instead. */
export interface EvidenceBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A box rectangle on the rendered page, in CSS pixels from the page's top-left corner. */
export interface CssRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** `raw` as an evidence box when it is one the engine's contract allows (four finite,
 *  non-negative numbers, corners ordered) and encloses some area; otherwise undefined.
 *  Never repairs a box: a malformed one is no box. */
export function validBox(raw: unknown): EvidenceBox | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { x0, y0, x1, y1 } = raw as Record<string, unknown>;
  if (!finite(x0) || !finite(y0) || !finite(x1) || !finite(y1)) return undefined;
  if (x0 < 0 || y0 < 0 || x1 <= x0 || y1 <= y0) return undefined;
  return { x0, y0, x1, y1 };
}

/** Points of slack allowed past the page edge before a box is refused as not on the page. */
const EDGE_SLACK = 1;

/**
 * The box's rectangle on a page rendered `scale` CSS pixels per PDF point. Both the box
 * and the page are top-left-origin (the page size is the shown page's, rotation applied),
 * so the conversion is a plain scale - no y flip. `pad` points of margin are added around
 * the words and the result is clipped to the page. A box that does not lie on the page
 * (it was measured on another page size) gives null: the caller shows "Look for ..."
 * instead of a rectangle in the wrong place.
 */
export function boxToCssRect(
  box: EvidenceBox,
  page: { width: number; height: number },
  scale: number,
  pad = 2,
): CssRect | null {
  if (!(scale > 0) || !(page.width > 0) || !(page.height > 0)) return null;
  if (!validBox(box) || box.x1 > page.width + EDGE_SLACK || box.y1 > page.height + EDGE_SLACK) return null;
  const x0 = Math.max(0, box.x0 - pad);
  const y0 = Math.max(0, box.y0 - pad);
  const x1 = Math.min(page.width, box.x1 + pad);
  const y1 = Math.min(page.height, box.y1 + pad);
  if (x1 <= x0 || y1 <= y0) return null;
  return { left: x0 * scale, top: y0 * scale, width: (x1 - x0) * scale, height: (y1 - y0) * scale };
}

/** How the viewer shows a fact: its page with the stored box highlighted, or (no box, or
 *  the page could not be drawn with it) the original PDF at the page with "Look for ...". */
export type ViewerMode = "box" | "look-for";

export function viewerMode(box: EvidenceBox | undefined | null, renderFailed = false): ViewerMode {
  return box && validBox(box) && !renderFailed ? "box" : "look-for";
}

/** The fallback count (owner item 4): of the facts the screen shows as verified, how many
 *  open on a highlighted box and how many fall back to "Look for ...". */
export function boxCoverage(facts: readonly { state: string; box?: EvidenceBox }[]): {
  withBox: number;
  withoutBox: number;
} {
  let withBox = 0;
  let withoutBox = 0;
  for (const f of facts) {
    if (f.state !== "verified") continue;
    if (validBox(f.box)) withBox++;
    else withoutBox++;
  }
  return { withBox, withoutBox };
}
