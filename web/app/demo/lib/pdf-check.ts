/**
 * Upload checks in the browser, before anything is sent (scope.md "Upload checks (type,
 * size, pages, text PDF)"). The server checks every file again (api/upload: extract-pages
 * + quality-gate), with the same limits (ingestion/limits.ts). A check that can't run here
 * never blocks a file: the server decides then.
 */
import { MAX_FILE_BYTES, MAX_FILES, MAX_PAGES, MIN_TEXT_CHARS } from "@/app/lib/ingestion/limits";

export interface Rejected {
  name: string;
  reason: string;
}

/** What opening the PDF in the browser showed. */
export type PdfFacts =
  | { kind: "opened"; pages: number; text: boolean }
  | { kind: "not-pdf" }
  | { kind: "encrypted" };

const MB = Math.round(MAX_FILE_BYTES / 1024 / 1024);

/** The limits, in the words shown under the drop zone. */
export const LIMITS_LINE = `Up to ${MAX_FILES} files, ${MB} MB and ${MAX_PAGES} pages each, with selectable text`;

export const REASONS = {
  type: "This isn't a PDF, so it was not added.",
  size: `This file is over ${MB} MB, so it was not added.`,
  duplicate: "This file is already in the list.",
  count: `Up to ${MAX_FILES} files per comparison, so it was not added.`,
  header: "This file is named .pdf but isn't a PDF inside, so it was not added.",
  encrypted: "This PDF is password-protected, so it can't be read. Save a copy without a password and add that.",
  pages: (n: number) => `This PDF has ${n} pages. The limit is ${MAX_PAGES} pages, so it was not added.`,
  scanned:
    "This looks like a scanned PDF: its pages are pictures, with no text we can select, so it can't be read yet. Add a PDF with selectable text, or save the insurer's web page as a PDF.",
} as const;

/** The reason a file opened in the browser can't be read, or null when it can. */
export function judgePdf(facts: PdfFacts | null): string | null {
  if (!facts) return null; // couldn't check here: the server checks
  switch (facts.kind) {
    case "not-pdf":
      return REASONS.header;
    case "encrypted":
      return REASONS.encrypted;
    case "opened":
      if (facts.pages > MAX_PAGES) return REASONS.pages(facts.pages);
      if (!facts.text) return REASONS.scanned;
      return null;
  }
}

/** The quick checks (type, size, duplicates, count), without opening any file. */
export function checkFiles(current: File[], added: File[]): { files: File[]; rejected: Rejected[] } {
  const files = [...current];
  const rejected: Rejected[] = [];
  for (const f of added) {
    if (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf") rejected.push({ name: f.name, reason: REASONS.type });
    else if (f.size > MAX_FILE_BYTES) rejected.push({ name: f.name, reason: REASONS.size });
    else if (files.some((x) => x.name === f.name && x.size === f.size)) rejected.push({ name: f.name, reason: REASONS.duplicate });
    else if (files.length >= MAX_FILES) rejected.push({ name: f.name, reason: REASONS.count });
    else files.push(f);
  }
  return { files, rejected };
}

/** The quick checks, then each new file opened (pages, password, text layer). */
export async function checkFilesDeep(
  current: File[],
  added: File[],
  inspect: (f: File) => Promise<PdfFacts | null>,
): Promise<{ files: File[]; rejected: Rejected[] }> {
  const quick = checkFiles(current, added);
  const fresh = quick.files.slice(current.length);
  const facts = await Promise.all(fresh.map((f) => inspect(f).catch(() => null)));
  const rejected = [...quick.rejected];
  const keep: File[] = [];
  fresh.forEach((f, i) => {
    const reason = judgePdf(facts[i]);
    if (reason) rejected.push({ name: f.name, reason });
    else keep.push(f);
  });
  return { files: [...current, ...keep], rejected };
}

const INSPECT_TIMEOUT_MS = 20_000;

/** Open the PDF in the browser with pdf.js (the package's own worker, no CDN). Reads text
 *  page by page only until there is enough to know the PDF has a text layer. Null when
 *  the check itself couldn't run (no worker, timeout): never a rejection. */
export async function inspectPdf(file: File): Promise<PdfFacts | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 5 || String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") return { kind: "not-pdf" };
  let pdfjs: typeof import("pdfjs-dist");
  try {
    pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  } catch {
    return null;
  }
  // Empty password: opens owner-password-only PDFs, like the server and the viewer.
  const task = pdfjs.getDocument({ data: bytes, password: "" });
  const timer = new Promise<null>((res) => setTimeout(() => res(null), INSPECT_TIMEOUT_MS));
  const run = async (): Promise<PdfFacts | null> => {
    let pdf;
    try {
      pdf = await task.promise;
    } catch (e) {
      const name = (e as { name?: string } | null)?.name;
      if (name === "PasswordException") return { kind: "encrypted" };
      // Anything else (a damaged file pdf.js can't open here): the server's reader decides,
      // and its refusal comes back to the upload screen with the reason.
      return null;
    }
    if (pdf.numPages > MAX_PAGES) return { kind: "opened", pages: pdf.numPages, text: true };
    // Same text the server reads: each item's string, a newline at each line end.
    let text = "";
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      for (const it of content.items) if ("str" in it) text += it.str + (it.hasEOL ? "\n" : "");
      text += "\n";
      if (text.trim() && text.length >= MIN_TEXT_CHARS) return { kind: "opened", pages: pdf.numPages, text: true };
    }
    return { kind: "opened", pages: pdf.numPages, text: false };
  };
  try {
    return await Promise.race([run(), timer]);
  } catch {
    return null;
  } finally {
    void task.destroy().catch(() => undefined);
  }
}
