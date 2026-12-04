// "Try a sample comparison" (owner order 2026-12-04, demo-first): a brand-new NORMAL session
// for the visitor, filled from the read-only sample template with 0 engine and 0 model calls.
//
// The session-auth model and state ownership are unchanged: the session row, its capability
// (returned once, set as the usual HttpOnly cookie), its `documents` rows (each written
// BEFORE its object, naming a `sessions/<id>/documents/...` key, docs/operations.md §2), its
// `pages` rows (one insert) and its `comparison_results` row (the same shape and 24-hour
// expiry a read saves, jobs/assemble.ts) are exactly what an upload + read writes. So
// results, comparison, chat, export, close (DELETE /api/upload) and the 24-hour sweep work
// on it as on any upload, and two visitors always get two separate sessions. The template
// itself (samples/<set>/, outside `sessions/`) is only read and copied from; nothing a
// session's deletion or the sweep does reaches it. Any failure after the session row exists
// deletes the session in the documented order (deleteSessionData) and answers an error.

import type { SessionDocument } from "@/app/lib/session";
import type { Extraction, V2Document } from "@/app/lib/engine/client";
import { sessionObjectKeyFor } from "@/app/lib/storage/objects";
import { samplePdfKey, type SampleObjectStore } from "@/app/lib/storage/sample-objects";
import { decodeSampleTemplate, type SampleTemplate } from "@/app/lib/samples/template";

export interface SampleSessionDeps {
  samples: SampleObjectStore | null;
  /** Database and Storage are both configured (persist-session isDurableConfigured). */
  durable: () => boolean;
  createSession: (input: { context: Record<string, string> }) => Promise<{ sessionId: string; capability: string }>;
  recordDocumentRow: (sessionId: string, doc: { documentId: string; filename: string; sha256: string }) => Promise<{ objectKey: string }>;
  writeSessionPages: (sessionId: string, docs: { documentId: string; pages: string[] }[]) => Promise<void>;
  markReady: (sessionId: string) => Promise<void>;
  saveResults: (
    sessionId: string,
    documents: SessionDocument[],
    userContext: Record<string, string>,
    extractions: Map<string, Extraction>,
  ) => Promise<V2Document[]>;
  /** deleteSessionData; resolves even when the cleanup itself did not finish. */
  cleanUp: (sessionId: string) => Promise<void>;
}

export type SampleRefusal = "unconfigured" | "not_seeded" | "failed";

export type SampleSessionResult =
  | { ok: true; sessionId: string; capability: string; documents: SessionDocument[]; engineDocuments: V2Document[] }
  | { ok: false; reason: SampleRefusal; step?: string };

/** The template, or a refusal: unconfigured (no durable store), not_seeded (nothing or
 *  nothing valid seeded), failed (Storage did not answer). */
export async function loadSampleTemplate(
  deps: Pick<SampleSessionDeps, "samples" | "durable">,
): Promise<{ ok: true; template: SampleTemplate } | { ok: false; reason: SampleRefusal }> {
  if (!deps.durable() || !deps.samples) return { ok: false, reason: "unconfigured" };
  let bytes: Uint8Array | undefined;
  try {
    bytes = await deps.samples.getTemplate();
  } catch {
    return { ok: false, reason: "failed" };
  }
  const template = decodeSampleTemplate(bytes);
  return template ? { ok: true, template } : { ok: false, reason: "not_seeded" };
}

export async function createSampleSession(deps: SampleSessionDeps): Promise<SampleSessionResult> {
  const loaded = await loadSampleTemplate(deps);
  if (!loaded.ok) return loaded;
  const { template } = loaded;
  const samples = deps.samples!;

  let sessionId: string;
  let capability: string;
  try {
    ({ sessionId, capability } = await deps.createSession({ context: {} }));
  } catch {
    return { ok: false, reason: "failed", step: "session" };
  }

  let step = "documents";
  try {
    const documents: SessionDocument[] = [];
    for (const d of template.documents) {
      // the row first: it names the session-owned key before the object exists
      const { objectKey } = await deps.recordDocumentRow(sessionId, { documentId: d.documentId, filename: d.filename, sha256: d.sha256 });
      if (objectKey !== sessionObjectKeyFor(sessionId, d.documentId, d.sha256)) throw new Error("object key mismatch");
      step = "objects";
      await samples.copyToSession(samplePdfKey(d.sha256), objectKey);
      step = "documents";
      documents.push({
        documentId: d.documentId,
        filename: d.filename,
        pageCount: d.pages.length,
        pages: d.pages,
        sha256: d.sha256,
        objectKey,
      });
    }
    step = "pages";
    await deps.writeSessionPages(sessionId, documents.map(({ documentId, pages }) => ({ documentId, pages })));
    step = "results";
    const extractions = new Map(template.documents.map((d) => [d.documentId, d.extraction] as const));
    const engineDocuments = await deps.saveResults(sessionId, documents, {}, extractions);
    // the pages and results are written and served; the status is informative only (as in
    // the direct upload's finish)
    await deps.markReady(sessionId).catch(() => undefined);
    return { ok: true, sessionId, capability, documents, engineDocuments };
  } catch {
    await deps.cleanUp(sessionId);
    return { ok: false, reason: "failed", step };
  }
}
