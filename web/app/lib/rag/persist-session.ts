import { createHash } from "node:crypto";
import { databaseFetch, MAX_REQUEST_BYTES } from "@/app/lib/db/rest";
import { requireScopeId } from "@/app/lib/rag/ownership";
import {
  isPostgresConfigured,
  resolvePostgresConfig,
} from "@/app/lib/rag/postgres-vector";
import {
  getDefaultObjectStore,
  isObjectStoreConfigured,
  putDocumentBytes,
  sessionObjectKeyFor,
  sha256Hex,
} from "@/app/lib/storage/objects";

export interface PersistInputDocument {
  documentId: string;
  filename: string;
  pages: string[];
  bytes: Uint8Array;
}

export interface PersistedDocumentMeta {
  documentId: string;
  sha256: string;
  objectKey: string;
}

export class PersistenceError extends Error {
  readonly step: string;
  readonly documentId?: string;
  constructor(step: string, message: string, documentId?: string) {
    super(`persist-session ${step}: ${message}`);
    this.name = "PersistenceError";
    this.step = step;
    this.documentId = documentId;
  }
}

/** The database and the chosen object store both have every name they need. */
export function isDurableConfigured(): boolean {
  return isPostgresConfigured() && isObjectStoreConfigured();
}

export function durableDocumentId(
  sessionId: string,
  documentId: string,
): string {
  const scope = requireScopeId(sessionId, "durableDocumentId");
  if (!/^[A-Za-z0-9][A-Za-z0-9-_]{0,127}$/.test(documentId)) {
    throw new PersistenceError("ids", "invalid documentId", documentId);
  }
  return `${scope}--${documentId}`;
}

/** `pages.text_hash`: sha256 (16 hex chars) of the page text with whitespace runs
 *  collapsed and trimmed. Same value the removed chunker (app/lib/rag/chunks.ts) wrote. */
export function pageTextHash(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 16);
}

async function restPostgrest(path: string, init: RequestInit): Promise<void> {
  const config = resolvePostgresConfig();
  if (!config)
    throw new PersistenceError(
      "config",
      "the database is not configured",
    );
  const res = await databaseFetch(config, path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...((init.headers ?? {}) as Record<string, string>),
    },
  });
  if (!res.ok) {
    throw new PersistenceError(
      "postgrest",
      `${init.method ?? "GET"} ${path} failed with status ${res.status}`,
    );
  }
}

/**
 * Writes each document's durable state: its `documents` row, then the PDF object, then
 * its pages (read back by app/lib/session-db.ts to rebuild a session on any instance).
 *
 * No chunks and no embeddings (owner decision 2026-11-29): the V2 chat answers from saved
 * engine facts with no retrieval (D-057), so upload calls no embedding provider and
 * writes no chunk row and no vector, whatever EMBEDDING_* holds. Nothing read them. The
 * `chunks` table and its `embedding` column stay until an approved migration drops them;
 * session deletion still removes old rows. tests/ops/upload-no-embedding.test.ts.
 *
 * The row is written BEFORE the object (docs/operations.md §2). The object key is derived
 * from the session, the document id and the bytes' sha256, so the row can name it before
 * the bytes exist. Every object this writes is therefore named by a durable row first:
 * deletion (`deleteSessionData`) and the 24-hour sweep find it from the row even when the
 * request dies between the two writes. A row whose object was never written is harmless
 * (deleting a missing key is a no-op) and is never served: the capability is returned
 * only after the whole upload succeeds.
 *
 * On a failure this throws and removes nothing itself: the caller (POST /api/upload)
 * runs `deleteSessionData`, which deletes in the documented order (objects before the
 * rows that name them), so a failed cleanup still leaves the keys durable for a retry.
 */
export async function persistSessionUpload(
  sessionId: string,
  docs: PersistInputDocument[],
): Promise<PersistedDocumentMeta[]> {
  const scope = requireScopeId(sessionId, "persistSessionUpload");
  if (!isDurableConfigured()) {
    throw new PersistenceError(
      "config",
      "durable persistence is not configured",
    );
  }
  const out: PersistedDocumentMeta[] = [];
  for (const doc of docs) {
    try {
      // 1. the durable record of the object key, before the object exists
      const { sha256, objectKey } = await recordDocumentRow(scope, {
        documentId: doc.documentId,
        filename: doc.filename,
        sha256: sha256Hex(doc.bytes),
      });
      // 2. the object itself, under the key the row already names
      const stored = await putDocumentBytes(doc.bytes, scope, doc.documentId, getDefaultObjectStore());
      if (stored.objectKey !== objectKey || stored.sha256 !== sha256) {
        throw new PersistenceError("objects", "stored object key differs from the documents row", doc.documentId);
      }
      // 3. its pages
      await writeDocumentPages(scope, doc.documentId, doc.pages);
      out.push({
        documentId: doc.documentId,
        sha256: stored.sha256,
        objectKey: stored.objectKey,
      });
    } catch (err) {
      // No rollback here (see above): the caller deletes in the documented order.
      if (err instanceof PersistenceError) throw err;
      throw new PersistenceError(
        "persist",
        err instanceof Error ? err.message : "unknown persistence failure",
        doc.documentId,
      );
    }
  }
  return out;
}

/**
 * Step 1 of a document's durable state: its `documents` row, naming the object key
 * (derived from the session, the document id and the bytes' sha256) BEFORE any object
 * exists under it. The direct upload (owner §4 #68) writes this row before it signs the
 * one-time upload URL for that key, so every object the browser can write is named by a
 * durable row first (deletion and the 24-hour sweep find it from the row).
 */
export async function recordDocumentRow(
  sessionId: string,
  doc: { documentId: string; filename: string; sha256: string },
): Promise<PersistedDocumentMeta> {
  const scope = requireScopeId(sessionId, "recordDocumentRow");
  const durableId = durableDocumentId(scope, doc.documentId);
  const objectKey = sessionObjectKeyFor(scope, doc.documentId, doc.sha256);
  await restPostgrest("/rest/v1/documents", {
    method: "POST",
    body: JSON.stringify([
      {
        id: durableId,
        owner_session: scope,
        filename: doc.filename,
        sha256: doc.sha256,
        object_key: objectKey,
        status: "active",
      },
    ]),
  });
  return { documentId: doc.documentId, sha256: doc.sha256, objectKey };
}

/**
 * Step 3: the documents' page texts, every document of the upload at once. Normally that is ONE
 * request (one INSERT: all rows or none). AWS takes at most 1 MiB per request (D-149), so a longer
 * upload goes in parts, and the LAST part holds page 1 of every document: readers skip a document
 * whose pages don't start at 1, so until that one INSERT nothing of the upload can be seen. A session is rebuilt on another instance only from documents
 * that have pages (session-db `loadSessionDocumentsDb`), so a document is never served
 * before this write, and the direct upload (owner §4 #68), whose capability cookie exists
 * before its pages do, never shows some of its documents while the rest are still being
 * written. Pages are written only after every upload check passed.
 */
export async function writeSessionPages(sessionId: string, docs: { documentId: string; pages: string[] }[]): Promise<void> {
  const scope = requireScopeId(sessionId, "writeSessionPages");
  const rows = docs.flatMap(({ documentId, pages }) => {
    const durableId = durableDocumentId(scope, documentId);
    return pages.map((text, i) => ({
      document_id: durableId,
      page_number: i + 1,
      text,
      text_hash: pageTextHash(text),
    }));
  });
  for (const body of pageRequests(rows)) await restPostgrest("/rest/v1/pages", { method: "POST", body });
}

/** The page rows as request bodies of at most `limit` bytes, page 1 of every document in the last
 *  one. Page 1s that don't fit in one request together are refused: splitting them would show some
 *  documents before the others. */
export function pageRequests<R extends { page_number: number }>(rows: R[], limit = MAX_REQUEST_BYTES): string[] {
  const size = (text: string) => new TextEncoder().encode(text).length;
  const whole = JSON.stringify(rows);
  if (size(whole) <= limit) return [whole];
  const last = JSON.stringify(rows.filter((r) => r.page_number === 1));
  if (size(last) > limit) throw new PersistenceError("pages", "the first pages are too long to save together");
  const bodies: string[] = [];
  let part: string[] = [];
  let bytes = 2; // the brackets
  for (const row of rows) {
    if (row.page_number === 1) continue;
    const text = JSON.stringify(row);
    const n = size(text) + 1; // its comma
    if (n + 2 > limit) throw new PersistenceError("pages", "one page is too long to save");
    if (bytes + n > limit) {
      bodies.push(`[${part.join(",")}]`);
      part = [];
      bytes = 2;
    }
    part.push(text);
    bytes += n;
  }
  if (part.length) bodies.push(`[${part.join(",")}]`);
  return [...bodies, last];
}

/** One document's pages (the form upload writes them document by document). */
export async function writeDocumentPages(sessionId: string, documentId: string, pages: string[]): Promise<void> {
  await writeSessionPages(sessionId, [{ documentId, pages }]);
}
