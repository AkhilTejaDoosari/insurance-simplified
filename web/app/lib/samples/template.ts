// The sample template's JSON (samples/<set>/template.json, app/lib/storage/sample-objects.ts):
// for each public plan PDF, the file name a visitor sees, the bytes' sha256 (also the
// object key), the page texts the upload path reads from those bytes
// (ingestion/read-upload.ts, the same code at seed time) and the engine's saved extraction.
// Written only by scripts/seed-demo/seed.ts; read by POST /api/sample. Parsing is strict and
// fails closed: anything unexpected = no sample offered.

import type { Extraction } from "@/app/lib/engine/client";
import { MAX_FILES, MAX_PAGES } from "@/app/lib/ingestion/limits";
import { isSha256Hex } from "@/app/lib/storage/objects";

export const SAMPLE_TEMPLATE_VERSION = 1;

export interface SampleTemplateDocument {
  /** doc-1, doc-2, … in order: the ids an upload gives. */
  documentId: string;
  filename: string;
  sha256: string;
  /** Page texts, page 1 first. */
  pages: string[];
  extraction: Extraction;
}

export interface SampleTemplate {
  version: typeof SAMPLE_TEMPLATE_VERSION;
  documents: SampleTemplateDocument[];
}

/** Deterministic bytes (no timestamps): seeding the same inputs twice writes the same object. */
export function serializeSampleTemplate(t: SampleTemplate): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(t));
}

/** The template, or null when anything about it is off (fail closed). */
export function parseSampleTemplate(raw: unknown): SampleTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Partial<SampleTemplate>;
  if (t.version !== SAMPLE_TEMPLATE_VERSION || !Array.isArray(t.documents)) return null;
  if (t.documents.length < 1 || t.documents.length > MAX_FILES) return null;
  const seen = new Set<string>();
  for (const [i, d] of t.documents.entries()) {
    if (!d || typeof d !== "object") return null;
    if (d.documentId !== `doc-${i + 1}`) return null;
    if (typeof d.filename !== "string" || !/^[^/\\]{1,200}\.pdf$/i.test(d.filename)) return null;
    if (!isSha256Hex(d.sha256) || seen.has(d.sha256)) return null;
    seen.add(d.sha256);
    if (!Array.isArray(d.pages) || d.pages.length < 1 || d.pages.length > MAX_PAGES) return null;
    if (!d.pages.every((p) => typeof p === "string")) return null;
    const x = d.extraction as Partial<Extraction> | undefined;
    if (!x || typeof x !== "object" || !Array.isArray(x.facts)) return null;
    // the extraction is of these bytes and these pages
    if (x.pages !== d.pages.length) return null;
    if (x.document_sha256 !== undefined && x.document_sha256 !== null && x.document_sha256 !== d.sha256) return null;
  }
  return { version: SAMPLE_TEMPLATE_VERSION, documents: t.documents as SampleTemplateDocument[] };
}

export function decodeSampleTemplate(bytes: Uint8Array | undefined): SampleTemplate | null {
  if (!bytes) return null;
  try {
    return parseSampleTemplate(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}
