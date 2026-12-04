// The sample template's builder and writer (owner order 2026-12-04, demo-first), used by
// scripts/seed-demo/seed.ts and tested with made-up PDFs and made-up results only.
//
// build: every PDF goes through the upload path's own checks and page reading
// (ingestion/read-upload.ts), so the template's page texts are exactly what an upload of the
// same bytes stores; its extraction must be of those bytes (document_sha256) and those pages
// (page count). write: create-only PDFs under samples/<set>/documents/<sha256>.pdf, the
// template JSON replaced, and anything else under samples/<set>/ removed - so running it
// again with the same inputs leaves the same state. Nothing here prints or logs names,
// paths, keys or URLs.

import { readUploadedPdf } from "@/app/lib/ingestion/read-upload";
import { sha256Hex } from "@/app/lib/storage/objects";
import { SAMPLE_TEMPLATE_KEY, samplePdfKey, type SampleObjectStore } from "@/app/lib/storage/sample-objects";
import {
  decodeSampleTemplate,
  parseSampleTemplate,
  SAMPLE_TEMPLATE_VERSION,
  serializeSampleTemplate,
  type SampleTemplate,
} from "@/app/lib/samples/template";
import type { Extraction } from "@/app/lib/engine/client";

export class SeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SeedError";
  }
}

export interface SeedDocument {
  bytes: Uint8Array;
  /** The engine's saved extraction of these bytes (parsed JSON). */
  extraction: unknown;
  /** The file name a visitor sees. */
  filename: string;
}

export interface BuiltTemplate {
  template: SampleTemplate;
  pdfs: { sha256: string; bytes: Uint8Array }[];
}

export async function buildSampleTemplate(docs: SeedDocument[]): Promise<BuiltTemplate> {
  if (docs.length < 1 || docs.length > 5) throw new SeedError("give 1 to 5 documents");
  const out: BuiltTemplate = { template: { version: SAMPLE_TEMPLATE_VERSION, documents: [] }, pdfs: [] };
  for (const [i, d] of docs.entries()) {
    const n = i + 1;
    const documentId = `doc-${n}`;
    const sha256 = sha256Hex(d.bytes);
    const read = await readUploadedPdf(d.bytes, d.filename, documentId, "seed-demo");
    if (!read.ok) throw new SeedError(`document ${n}: refused by the upload checks`);
    const x = d.extraction as Partial<Extraction> | null;
    if (!x || typeof x !== "object" || !Array.isArray(x.facts)) throw new SeedError(`document ${n}: not an engine extraction`);
    if (x.document_sha256 !== sha256) throw new SeedError(`document ${n}: the extraction is of other bytes`);
    if (x.pages !== read.document.pageCount) throw new SeedError(`document ${n}: the extraction has another page count`);
    out.template.documents.push({ documentId, filename: d.filename, sha256, pages: read.document.pages, extraction: x as Extraction });
    out.pdfs.push({ sha256, bytes: d.bytes });
  }
  // the app's own reader must accept it (round trip through JSON, as Storage returns it)
  if (!parseSampleTemplate(JSON.parse(JSON.stringify(out.template)))) throw new SeedError("the template fails the app's check");
  return out;
}

export interface SeedCounts {
  documents: number;
  pages: number;
  facts: number;
  pdfUploaded: number;
  pdfKept: number;
  removed: number;
}

export async function writeSampleTemplate(store: SampleObjectStore, built: BuiltTemplate): Promise<SeedCounts> {
  let pdfUploaded = 0;
  let pdfKept = 0;
  for (const { sha256, bytes } of built.pdfs) {
    const key = samplePdfKey(sha256);
    const existing = await store.getPdf(key);
    if (existing) {
      if (sha256Hex(existing) !== sha256) throw new SeedError("a stored sample PDF failed its integrity check");
      pdfKept++;
    } else {
      await store.putPdf(key, bytes);
      pdfUploaded++;
    }
  }
  await store.putTemplate(serializeSampleTemplate(built.template));
  const wanted = new Set([SAMPLE_TEMPLATE_KEY, ...built.pdfs.map((p) => samplePdfKey(p.sha256))]);
  const stale = (await store.listKeys()).filter((k) => !wanted.has(k));
  const removed = await store.remove(stale);
  // read back what a visitor's request will read
  if (!decodeSampleTemplate(await store.getTemplate())) throw new SeedError("the stored template does not read back");
  for (const { sha256 } of built.pdfs) {
    const back = await store.getPdf(samplePdfKey(sha256));
    if (!back || sha256Hex(back) !== sha256) throw new SeedError("a stored sample PDF does not read back");
  }
  return {
    documents: built.template.documents.length,
    pages: built.template.documents.reduce((n, d) => n + d.pages.length, 0),
    facts: built.template.documents.reduce((n, d) => n + d.extraction.facts.length, 0),
    pdfUploaded,
    pdfKept,
    removed,
  };
}

/** True / false from the bucket's own settings; null when they can't be read. */
export async function bucketAcceptsJson(
  config: { url: string; serviceKey: string; bucket: string },
  fetchImpl: (i: string, n?: RequestInit) => Promise<Response> = (i, n) => fetch(i, n),
): Promise<boolean | null> {
  const res = await fetchImpl(`${config.url}/storage/v1/bucket/${encodeURIComponent(config.bucket)}`, {
    headers: { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}` },
  }).catch(() => null);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as { allowed_mime_types?: unknown } | null;
  const allowed = body?.allowed_mime_types;
  if (allowed === null || allowed === undefined) return true;
  if (!Array.isArray(allowed)) return null;
  return allowed.length === 0 || allowed.some((m) => m === "application/json" || m === "application/*" || m === "*/*");
}
