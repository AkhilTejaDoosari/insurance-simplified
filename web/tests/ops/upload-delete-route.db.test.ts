// P8b: DELETE /api/upload against a LOCAL Supabase stack (Postgres + PostgREST + Storage,
// db/migrations applied: scripts/e2e-local-supabase.sh; CI e2e job). SKIPS (never
// fake-passes) unless SUPABASE_URL points at this machine and a storage bucket is set:
// a hosted project is never touched.
//
// Proves on real Postgres/PostgREST/Storage, through the route on a cold instance (no
// local cache): after it answers 200 the session's PDF objects, extraction_jobs rows
// (job results), documents, pages, chunks (vectors) and comparison_results rows are gone
// and context_json is cleared (status DELETED); a second session is untouched; a
// repeated delete answers 200. Does NOT prove hosted behaviour (backups, replication,
// storage soft-delete windows).
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { DELETE } from "@/app/api/upload/route";
import { hashCapability } from "@/app/lib/session-capability";
import { getSession } from "@/app/lib/session";
import { getDefaultObjectStore, resetDefaultObjectStore, sessionObjectKeyFor } from "@/app/lib/storage/objects";

const url = (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? "";
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url);
const configured = LOCAL && Boolean(key && process.env.SUPABASE_STORAGE_BUCKET);
const headers = { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" };

async function rest(path: string, init: RequestInit = {}) {
  const res = await fetch(`${url}${path}`, { ...init, headers: { ...headers, ...(init.headers as object) } });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]} -> ${res.status}`);
  return res;
}
const rows = async (path: string) => (await (await rest(path)).json()) as Record<string, unknown>[];

const run = randomUUID().slice(0, 8);
const A = `sess-rdel-a-${run}`;
const B = `sess-rdel-b-${run}`;
const CAP = { [A]: `cap-a-${randomUUID()}`, [B]: `cap-b-${randomUUID()}` };
const SHA = "ef".padEnd(64, "2");
const PDF = new TextEncoder().encode("%PDF-1.4 synthetic test bytes, not an insurance document");

async function seed(s: string) {
  await rest("/rest/v1/sessions", {
    method: "POST",
    body: JSON.stringify({ id: s, status: "READY", capability_hash: hashCapability(CAP[s]), context_json: { age: "30", visaOrStatus: "F-1" } }),
  });
  const docId = `${s}--doc-1`;
  const objectKey = sessionObjectKeyFor(s, "doc-1", SHA);
  await getDefaultObjectStore().put(objectKey, PDF);
  await rest("/rest/v1/documents", {
    method: "POST",
    body: JSON.stringify({ id: docId, owner_session: s, filename: "synthetic.pdf", sha256: SHA, object_key: objectKey }),
  });
  await rest("/rest/v1/pages", { method: "POST", body: JSON.stringify({ document_id: docId, page_number: 1, text: "synthetic", text_hash: "h" }) });
  await rest("/rest/v1/chunks", {
    method: "POST",
    body: JSON.stringify({
      chunk_id: `${docId}-c1`, document_id: docId, page_number: 1, chunk_order: 0, text: "synthetic",
      token_count: 1, char_start: 0, char_end: 9, text_hash: "h", embedding: `[${new Array(1024).fill(0.01).join(",")}]`,
    }),
  });
  await rest("/rest/v1/comparison_results", {
    method: "POST",
    body: JSON.stringify({ session_id: s, document_fingerprint: "f", result_json: {}, expires_at: new Date(Date.now() + 86_400_000).toISOString() }),
  });
  await rest("/rest/v1/extraction_jobs", {
    method: "POST",
    body: JSON.stringify({ id: `${s}-job-1`, session_id: s, document_id: "doc-1", result_json: { facts: ["synthetic"] } }),
  });
  return { docId, objectKey };
}

const close = (s: string) =>
  DELETE(new NextRequest(`http://localhost/api/upload?sessionId=${s}`, { method: "DELETE", headers: { "x-session-capability": CAP[s] } }));

describe.skipIf(!configured)("DELETE /api/upload on a local Supabase stack", () => {
  afterAll(async () => {
    if (!configured) return;
    for (const s of [A, B]) {
      await rest(`/rest/v1/documents?owner_session=eq.${s}`, { method: "DELETE" }).catch(() => {});
      await rest(`/rest/v1/sessions?id=eq.${s}`, { method: "DELETE" }).catch(() => {});
    }
    await getDefaultObjectStore().delete(sessionObjectKeyFor(B, "doc-1", SHA)).catch(() => false);
    resetDefaultObjectStore();
  });

  it("removes PDFs, job results, every DB row and the context answers; the other session stays", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    resetDefaultObjectStore();
    const a = await seed(A);
    const b = await seed(B);
    expect(getSession(A)).toBeUndefined(); // cold instance

    const res = await close(A);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });

    expect(await getDefaultObjectStore().exists(a.objectKey)).toBe(false);
    expect(await rows(`/rest/v1/extraction_jobs?session_id=eq.${A}&select=id`)).toEqual([]);
    expect(await rows(`/rest/v1/documents?owner_session=eq.${A}&select=id`)).toEqual([]);
    expect(await rows(`/rest/v1/pages?document_id=eq.${a.docId}&select=id`)).toEqual([]);
    expect(await rows(`/rest/v1/chunks?document_id=eq.${a.docId}&select=chunk_id`)).toEqual([]);
    expect(await rows(`/rest/v1/comparison_results?session_id=eq.${A}&select=session_id`)).toEqual([]);
    const [session] = await rows(`/rest/v1/sessions?id=eq.${A}&select=status,context_json,deleted_at`);
    expect(session).toMatchObject({ status: "DELETED", context_json: {} });
    expect(session.deleted_at).toEqual(expect.any(String));

    expect(await getDefaultObjectStore().exists(b.objectKey)).toBe(true);
    expect(await rows(`/rest/v1/extraction_jobs?session_id=eq.${B}&select=id`)).toHaveLength(1);
    expect(await rows(`/rest/v1/documents?owner_session=eq.${B}&select=id`)).toHaveLength(1);
    expect(await rows(`/rest/v1/pages?document_id=eq.${b.docId}&select=id`)).toHaveLength(1);
    expect(await rows(`/rest/v1/chunks?document_id=eq.${b.docId}&select=chunk_id`)).toHaveLength(1);
    expect(await rows(`/rest/v1/comparison_results?session_id=eq.${B}&select=session_id`)).toHaveLength(1);
    expect(await rows(`/rest/v1/sessions?id=eq.${B}&select=status,context_json`)).toEqual([
      { status: "READY", context_json: { age: "30", visaOrStatus: "F-1" } },
    ]);

    // already gone: answers 200 again
    const again = await close(A);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ deleted: true });
  });
});
