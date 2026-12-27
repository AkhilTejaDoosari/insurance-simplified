// Server-side per-page PDF text extraction (research decision 2).
// Page numbers are the citation unit, so extraction MUST preserve the
// 1-based page alignment of the source document.

import { getDocumentProxy, getResolvedPDFJS } from "unpdf";
import { detectTables, positionItems, type LayoutTable, type RawTextItem } from "@/app/lib/pdf/layout-tables";
import {
  PARTLY_READ_MAX_CHARS,
  classifyPage,
  textCharCount,
  type PageReadability,
} from "@/app/lib/pdf/page-readability";

import { MAX_FILE_BYTES, MAX_PAGES, MAX_READ_MS, MAX_TEXT_WEIGHT } from "@/app/lib/ingestion/limits";
import { unpacksTooLarge } from "@/app/lib/pdf/unpacked-size";

export { MAX_FILE_BYTES, MAX_PAGES };

export type RejectionReason =
  | "not-pdf"
  | "unreadable"
  | "encrypted"
  | "non-english"
  | "over-size-limit"
  | "over-page-limit";

export interface ExtractedPdf {
  pageCount: number;
  /** One entry per page; index 0 === page 1. */
  pages: string[];
  /** Header-anchored benefit tables, spans into `pages` (layout-tables.ts). */
  tables: LayoutTable[];
  /** Per-page readability (page-readability.ts): which pages were read,
   *  empty, image-only or only partly read. One entry per page. */
  readability: PageReadability[];
}

type PdfPage = Awaited<ReturnType<Awaited<ReturnType<typeof getDocumentProxy>>["getPage"]>>;

// pdf.js (v5+) transfers font buffers with ArrayBuffer#transferToFixedLength,
// which Node < 21 lacks (the Docker image is node:20). Without it the
// operator list of any page that loads a font is silently truncated, so an
// image after the first text run is never seen. Install a copying fallback
// only when the method is missing (no state; same result bytes).
const arrayBufferProto = ArrayBuffer.prototype as ArrayBuffer & { transferToFixedLength?: (length?: number) => ArrayBuffer };
if (typeof arrayBufferProto.transferToFixedLength !== "function") {
  Object.defineProperty(ArrayBuffer.prototype, "transferToFixedLength", {
    configurable: true,
    writable: true,
    value: function transferToFixedLength(this: ArrayBuffer, length = this.byteLength): ArrayBuffer {
      const out = new ArrayBuffer(length);
      new Uint8Array(out).set(new Uint8Array(this, 0, Math.min(length, this.byteLength)));
      return out;
    },
  });
}

interface ImageOperators {
  paint: ReadonlySet<number>;
  /** Paired operators a complete operator list balances (save/restore,
   *  beginText/endText). pdf.js "ignores" a page error by truncating the
   *  list, which leaves a pair open. */
  pairs: readonly (readonly [number, number])[];
}

/** True/false when the page's complete operator list shows whether it paints
 *  an image; "failed" when the list could not be read or is truncated (an
 *  unbalanced save/restore or beginText/endText). */
export function imagesInOperatorList(fnArray: readonly number[], ops: ImageOperators): boolean | "failed" {
  for (const [open, close] of ops.pairs) {
    let depth = 0;
    for (const fn of fnArray) {
      if (fn === open) depth++;
      else if (fn === close) depth--;
    }
    if (depth !== 0) return "failed";
  }
  return fnArray.some((fn) => ops.paint.has(fn));
}

async function pagePaintsImages(page: PdfPage, ops: ImageOperators): Promise<boolean | "failed"> {
  try {
    const list = await page.getOperatorList();
    return imagesInOperatorList(list.fnArray as number[], ops);
  } catch {
    return "failed";
  }
}

async function imageOperators(): Promise<ImageOperators | undefined> {
  try {
    const { OPS } = await getResolvedPDFJS();
    const paint = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject,
      OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintImageMaskXObjectGroup,
      OPS.paintInlineImageXObjectGroup, OPS.paintSolidColorImageMask].filter((op) => typeof op === "number"));
    const pairs = ([[OPS.save, OPS.restore], [OPS.beginText, OPS.endText]] as const)
      .filter(([a, b]) => typeof a === "number" && typeof b === "number");
    return paint.size > 0 ? { paint, pairs } : undefined;
  } catch {
    return undefined;
  }
}

const tooLarge = (filename: string) =>
  Object.assign(new Error(`${filename} holds more than can be read`), {
    reason: "over-size-limit" satisfies RejectionReason,
  });

/** `work`, or `late` when it is not done by then. */
async function before<T>(late: Promise<never>, work: Promise<T>): Promise<T> {
  work.catch(() => undefined); // it may still fail after `late` has won
  return Promise.race([work, late]);
}

/** page.getTextContent(), piece by piece, so a page made to fill the memory is left part-way. */
async function readItems(page: PdfPage, late: Promise<never>, room: { left: number; until: number }, filename: string): Promise<RawTextItem[]> {
  const reader = page.streamTextContent().getReader();
  const items: RawTextItem[] = [];
  try {
    for (;;) {
      const { value, done } = await before(late, reader.read());
      if (done) return items;
      if (Date.now() > room.until) throw tooLarge(filename);
      for (const item of value.items as RawTextItem[]) {
        room.left -= 20 + (item.str?.length ?? 0);
        if (room.left < 0) throw tooLarge(filename);
        items.push(item);
      }
    }
  } catch (err) {
    reader.cancel(new Error("stopped")).catch(() => undefined);
    throw err;
  }
}

/** Very small heuristic: reject buffers with no extractable Latin text. */
function looksEnglish(text: string): boolean {
  const letters = text.replace(/[^A-Za-z]/g, "");
  return letters.length > 0;
}

export async function extractPages(
  buffer: ArrayBuffer | Uint8Array,
  filename: string
): Promise<ExtractedPdf> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length > MAX_FILE_BYTES) {
    throw Object.assign(new Error(`${filename} exceeds the 20 MB limit`), {
      reason: "over-size-limit" satisfies RejectionReason,
    });
  }
  if (
    bytes.length < 5 ||
    String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-"
  ) {
    throw Object.assign(new Error(`${filename} is not a PDF`), {
      reason: "not-pdf" satisfies RejectionReason,
    });
  }

  const deadline = Date.now() + MAX_READ_MS;
  if (await unpacksTooLarge(bytes, undefined, deadline)) throw tooLarge(filename);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(tooLarge(filename)), Math.max(0, deadline - Date.now()));
  });
  late.catch(() => undefined);
  try {
    return await readPdf(bytes, filename, late, deadline);
  } finally {
    clearTimeout(timer);
  }
}

async function readPdf(bytes: Uint8Array, filename: string, late: Promise<never>, deadline: number): Promise<ExtractedPdf> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    pdf = await before(late, getDocumentProxy(new Uint8Array(bytes)));
  } catch (err) {
    if ((err as { reason?: unknown } | null)?.reason === "over-size-limit") throw err;
    throw Object.assign(
      new Error(`${filename} is encrypted or corrupt and cannot be read`),
      { reason: "encrypted" satisfies RejectionReason }
    );
  }

  if (pdf.numPages > MAX_PAGES) {
    throw Object.assign(
      new Error(`${filename} exceeds the 200-page limit`),
      { reason: "over-page-limit" satisfies RejectionReason }
    );
  }

  // One text-content pass per page. Page text is the same join unpdf's
  // extractText produces (str + "\n" on hasEOL), so citation offsets are
  // unchanged; the positioned items additionally feed table detection.
  const pages: string[] = [];
  const tables: LayoutTable[] = [];
  const readability: PageReadability[] = [];
  let imageOps: ImageOperators | undefined | null = null;
  const room = { left: MAX_TEXT_WEIGHT, until: deadline };
  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      // The reader works without a pause, so the timer behind `late` gets its turn only here.
      await before(late, new Promise<void>((next) => setImmediate(next)));
      const page = await before(late, pdf.getPage(p));
      const { text, items } = positionItems(await readItems(page, late, room, filename));
      pages.push(text);
      // Only sparse pages need the (costlier) operator list: a text-rich page
      // is "read" whether or not it also paints images.
      // A check that cannot complete is recorded as failed, never as "read".
      let images: boolean | "failed" | undefined;
      if (textCharCount(text) < PARTLY_READ_MAX_CHARS) {
        if (imageOps === null) imageOps = await imageOperators();
        images = imageOps ? await before(late, pagePaintsImages(page, imageOps)) : "failed";
      }
      readability.push(images === "failed"
        ? classifyPage(p, text, undefined, "failed")
        : classifyPage(p, text, images));
      try {
        tables.push(...detectTables(text, items, p));
      } catch {
        // Layout reading is an enhancement: a failure leaves the page to the
        // line engine and never fails the upload.
      }
    }
  } catch (err) {
    void pdf.loadingTask.destroy().catch(() => undefined); // stop whatever is still being read
    throw err;
  }

  const joined = pages.join("\n");
  if (!joined.trim()) {
    throw Object.assign(
      new Error(`${filename} contains no extractable text`),
      { reason: "unreadable" satisfies RejectionReason }
    );
  }
  if (!looksEnglish(joined)) {
    throw Object.assign(
      new Error(`${filename} does not appear to be an English document`),
      { reason: "non-english" satisfies RejectionReason }
    );
  }

  return { pageCount: pages.length, pages, tables, readability };
}
