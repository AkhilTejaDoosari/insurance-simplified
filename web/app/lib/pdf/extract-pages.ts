// Server-side per-page PDF text extraction (research decision 2).
// Page numbers are the citation unit, so extraction MUST preserve the
// 1-based page alignment of the source document.

import { detectTables, positionItems, type LayoutTable } from "@/app/lib/pdf/layout-tables";
import {
  PARTLY_READ_MAX_CHARS,
  classifyPage,
  type PageReadability,
} from "@/app/lib/pdf/page-readability";

import { MAX_FILE_BYTES, MAX_PAGES, MAX_READ_MS, MAX_TEXT_WEIGHT } from "@/app/lib/ingestion/limits";
import { readInChild } from "@/app/lib/pdf/read-in-child";
import { unpacksTooLarge } from "@/app/lib/pdf/unpacked-size";

export { imagesInOperatorList } from "@/app/lib/pdf/image-operators.mjs";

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

const tooLarge = (filename: string) =>
  Object.assign(new Error(`${filename} holds more than can be read`), {
    reason: "over-size-limit" satisfies RejectionReason,
  });

/** Most pieces of text on a page that is searched for tables. */
const MAX_TABLE_ITEMS = 10_000;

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

  // The PDF is opened only in a process of its own, which is ended at the time or memory limit.
  const read = await readInChild(bytes, {
    ms: MAX_READ_MS,
    maxPages: MAX_PAGES,
    maxWeight: MAX_TEXT_WEIGHT,
    sparseChars: PARTLY_READ_MAX_CHARS,
  });
  if ("failed" in read) {
    console.error("[PDF] the reading process failed", { code: read.failed });
    throw new Error(`${filename} could not be read`);
  }
  if ("refused" in read) {
    if (read.refused === "over-size-limit") throw tooLarge(filename);
    if (read.refused === "over-page-limit") {
      throw Object.assign(new Error(`${filename} exceeds the 200-page limit`), { reason: "over-page-limit" satisfies RejectionReason });
    }
    throw Object.assign(
      new Error(`${filename} is encrypted or corrupt and cannot be read`),
      { reason: "encrypted" satisfies RejectionReason }
    );
  }

  // Page text is the same join unpdf's extractText produces (str + "\n" on hasEOL), so citation
  // offsets are unchanged; the positioned items additionally feed table detection.
  const pages: string[] = [];
  const tables: LayoutTable[] = [];
  const readability: PageReadability[] = [];
  for (const [i, { items: raw, images }] of read.pages.entries()) {
    await new Promise<void>((next) => setImmediate(next)); // other visitors get their turn
    if (Date.now() > read.until) throw tooLarge(filename);
    const p = i + 1;
    const { text, items } = positionItems(raw);
    pages.push(text);
    readability.push(images === "failed"
      ? classifyPage(p, text, undefined, "failed")
      : classifyPage(p, text, images));
    try {
      // Finding tables compares pieces with each other: a page of far more pieces than any plan has is left to the line engine.
      if (items.length <= MAX_TABLE_ITEMS) tables.push(...detectTables(text, items, p));
    } catch {
      // Layout reading is an enhancement: a failure leaves the page to the
      // line engine and never fails the upload.
    }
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
