// match_chunks session scope against Supabase (M5, migration 0007). SKIPS (never fails,
// never fake-passes) when SUPABASE_URL / SUPABASE_SECRET_KEY are absent.
//
// 2026-11-29: upload no longer embeds and the app neither writes nor reads vectors (the
// V2 chat does no retrieval, D-057), so the PostgresVectorStore round-trip test was
// removed with the store (tests/CHAT-V1-TEST-MAP.md). The `chunks.embedding` column and
// the match_chunks RPC stay in the database until an approved migration drops them, so
// the RPC's session scope is still tested here, over plain PostgREST with synthetic rows.
import { describe, expect, it } from "vitest";
import { isPostgresConfigured } from "@/app/lib/rag/postgres-vector";

/** Width of the `chunks.embedding vector(1024)` column (db/migrations/0001_init.sql). */
const VECTOR_WIDTH = 1024;

const configured = isPostgresConfigured();

function restConfig(): { url: string; serviceKey: string } {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const serviceKey = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) throw new Error("integration test requires Supabase credentials");
  return { url, serviceKey };
}

function restHeaders(): Record<string, string> {
  const { serviceKey } = restConfig();
  return { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" };
}

// Production flow creates the documents row (owner_session scope) before any
// chunk upsert — chunks.document_id is a foreign key, so the parent row must
// exist first. Same service-key REST surface the adapter uses.
async function insertDocumentRow(documentId: string, sessionId: string): Promise<void> {
  const { url } = restConfig();
  const res = await fetch(`${url}/rest/v1/documents`, {
    method: "POST",
    headers: restHeaders(),
    body: JSON.stringify({
      id: documentId,
      owner_session: sessionId,
      filename: `${documentId}.pdf`,
      sha256: "0".repeat(64),
      status: "active",
    }),
  });
  if (!res.ok) throw new Error(`test setup: POST /rest/v1/documents failed with status ${res.status}`);
}

async function deleteDocumentRow(documentId: string): Promise<void> {
  const { url } = restConfig();
  await fetch(`${url}/rest/v1/documents?id=eq.${encodeURIComponent(documentId)}`, {
    method: "DELETE",
    headers: restHeaders(),
  });
}

function unitVector(seed: number): number[] {
  const v = new Array<number>(VECTOR_WIDTH).fill(0);
  v[seed % VECTOR_WIDTH] = 1;
  return v;
}

// One synthetic chunk row with a vector, written directly (no app code writes vectors).
async function insertChunkRow(documentId: string, vector: number[]): Promise<void> {
  const { url } = restConfig();
  const text = `synthetic chunk of ${documentId}`;
  const res = await fetch(`${url}/rest/v1/chunks`, {
    method: "POST",
    headers: restHeaders(),
    body: JSON.stringify({
      chunk_id: `${documentId}-c0`,
      document_id: documentId,
      page_number: 1,
      chunk_order: 0,
      text,
      token_count: 4,
      char_start: 0,
      char_end: text.length,
      section: null,
      text_hash: "0".repeat(16),
      embedding: `[${vector.join(",")}]`,
    }),
  });
  if (!res.ok) throw new Error(`test setup: POST /rest/v1/chunks failed with status ${res.status}`);
}

async function matchChunks(sessionId: string, query: number[], k: number): Promise<{ document_id: string }[]> {
  const { url } = restConfig();
  const res = await fetch(`${url}/rest/v1/rpc/match_chunks`, {
    method: "POST",
    headers: restHeaders(),
    body: JSON.stringify({ query_embedding: query, match_count: k, filter_document_id: null, filter_session: sessionId }),
  });
  if (!res.ok) throw new Error(`match_chunks failed with status ${res.status}`);
  return (await res.json()) as { document_id: string }[];
}

describe.skipIf(!configured)("match_chunks session scope (M5, migration 0007)", () => {
  it("rejects a NULL or blank filter_session instead of searching every owner", async () => {
    const { url } = restConfig();
    for (const filter_session of [null, "  "]) {
      const res = await fetch(`${url}/rest/v1/rpc/match_chunks`, {
        method: "POST",
        headers: restHeaders(),
        body: JSON.stringify({
          query_embedding: unitVector(0),
          match_count: 5,
          filter_document_id: null,
          filter_session,
        }),
      });
      expect(res.ok).toBe(false);
      expect(res.status).toBe(400);
    }
  });

  it("ranks a session's chunks across all of its documents, never another session's", async () => {
    const run = `it-m5-scope-${Date.now().toString(36)}`;
    const mine = `${run}-mine`;
    const other = `${run}-other`;
    const docs = [`${mine}-d1`, `${mine}-d2`, `${other}-d1`];
    await insertDocumentRow(docs[0], mine);
    await insertDocumentRow(docs[1], mine);
    await insertDocumentRow(docs[2], other);
    try {
      // The foreign chunk is the exact query direction: it must still never appear.
      await insertChunkRow(docs[0], unitVector(1));
      await insertChunkRow(docs[1], unitVector(2));
      await insertChunkRow(docs[2], unitVector(0));
      const hits = await matchChunks(mine, unitVector(0), 40);
      expect(hits.map((h) => h.document_id).sort()).toEqual([docs[0], docs[1]]);
      // A session with no documents gets nothing, never another session's chunks.
      expect(await matchChunks(`${run}-absent`, unitVector(0), 40)).toEqual([]);
    } finally {
      for (const doc of docs) await deleteDocumentRow(doc);
    }
  });
});

describe.skipIf(configured)("match_chunks session scope (no credentials)", () => {
  it("SKIPS honestly without SUPABASE_URL/SUPABASE_SECRET_KEY", () => {
    expect(configured).toBe(false);
  });
});
