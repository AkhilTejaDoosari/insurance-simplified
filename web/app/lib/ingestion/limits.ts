// Upload limits, one source for the server checks (pdf/extract-pages.ts,
// ingestion/quality-gate.ts) and the browser's checks before upload
// (demo/lib/pdf-check.ts). No imports: safe in the client bundle.

/** Largest PDF accepted, in bytes (20 MB). */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Most pages per PDF (the engine's reader sandbox has the same limit). */
export const MAX_PAGES = 200;
/** Most PDFs per session. */
export const MAX_FILES = 5;
/** Fewer extracted characters than this across the whole PDF: no text layer to read
 *  (a scanned PDF). Mirrors quality-gate.ts MIN_EXTRACTED_CHARS. */
export const MIN_TEXT_CHARS = 50;
/** Most text read from one PDF before reading stops: every character counts 1 and every separate piece
 *  of text 20 more, for the memory it takes. 200 full pages stay well below it. */
export const MAX_TEXT_WEIGHT = 8_000_000;
/** Longest time spent reading one PDF. */
export const MAX_READ_MS = 15_000;
/** Largest set of files sent to POST /api/upload as one form, in bytes: a web host
 *  takes only a few MB in one request (Vercel: 4.5 MB; owner §4 #68). A larger set goes straight to
 *  Storage with one-time upload URLs (ingestion/direct-upload.ts), whatever its size up to
 *  MAX_FILES x MAX_FILE_BYTES. */
export const MAX_FORM_UPLOAD_BYTES = 4_000_000;
