// The server's upload checks for one PDF, shared by both ways a PDF reaches the server
// (POST /api/upload as a form, or straight to Storage and then "finish", owner §4 #68):
// size, type (the %PDF- header), password, pages (pdf/extract-pages.ts) and a text layer
// (quality-gate.ts), with the limits of ingestion/limits.ts. A refusal is the reason the
// user sees, never the raw error.

import type { LayoutTable } from "@/app/lib/pdf/layout-tables";
import type { PageReadability } from "@/app/lib/pdf/page-readability";
import { extractPages } from "@/app/lib/pdf/extract-pages";
import { checkExtraction, classifyExtractorError, userVisibleMessage } from "@/app/lib/ingestion/quality-gate";
import { transition, type IngestionState } from "@/app/lib/ingestion/lifecycle";
import { timeAsync, timeSync } from "@/app/lib/observability/timing";

export interface ReadUpload {
  documentId: string;
  filename: string;
  pageCount: number;
  pages: string[];
  /** Layout tables from the same text items as `pages` (instance cache). */
  tables: LayoutTable[];
  /** Per-page readability from the same extraction (EC-10). */
  readability?: PageReadability[];
}

export type ReadUploadResult = { ok: true; document: ReadUpload } | { ok: false; filename: string; reason: string };

export async function readUploadedPdf(
  bytes: ArrayBuffer | Uint8Array,
  filename: string,
  documentId: string,
  requestId: string,
): Promise<ReadUploadResult> {
  let state: IngestionState = "UPLOADING";
  try {
    state = transition(state, "PROCESSING");
    const byteCount = bytes.byteLength;
    const { pageCount, pages, tables, readability } = await timeAsync(
      "upload.extractPages",
      () => extractPages(bytes, filename),
      { documentId, byteCount },
    );
    const gate = timeSync("upload.checkExtraction", () => checkExtraction(pages));
    if (!gate.ok) {
      state = transition(state, "FAILED");
      return { ok: false, filename, reason: userVisibleMessage(gate.reason) };
    }
    state = transition(state, "READY");
    return {
      ok: true,
      document: { documentId, filename, pageCount, pages, tables, ...(Array.isArray(readability) ? { readability } : {}) },
    };
  } catch (err) {
    try {
      state = transition(state, "FAILED");
    } catch {
      // Already terminal
    }
    void state;
    const classified = classifyExtractorError(err);
    console.error("[UPLOAD] file processing failed", { requestId, documentId, reason: classified.reason });
    return { ok: false, filename, reason: userVisibleMessage(classified.reason) };
  }
}
