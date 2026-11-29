// P8b: the 24-hour expiry on a LOCAL Supabase stack (Postgres + PostgREST + Storage,
// db/migrations applied: scripts/e2e-local-supabase.sh; CI e2e job). SKIPS unless
// SUPABASE_URL points at this machine and a storage bucket is set.
//
// Proves on real Postgres/PostgREST/Storage: a session created more than 24 hours ago is
// refused on read before the sweep runs; the sweep route (with CRON_SECRET) then deletes
// its PDF object, job rows, document/page/chunk rows and comparison result and clears
// its context (DELETED); a fresh session is untouched. Other expired sessions on the
// same throwaway database may be deleted by the same runs (that is the sweep's job).
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/internal/expire-sessions/route";
import { requireSessionCapability } from "@/app/lib/session-auth";
import { loadSession } from "@/app/lib/session-store";
import { hashCapability } from "@/app/lib/session-capability";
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
const OLD = `sess-exp-old-${run}`;
const NEW = `sess-exp-new-${run}`;
const CAP = { [OLD]: `cap-old-${randomUUID()}`, [NEW]: `cap-new-${randomUUID()}` };
const SHA = "aa".padEnd(64, "3");
const SECRET = `cron-${randomUUID()}`;
const PDF = new TextEncoder().encode("%PDF-1.4 synthetic test bytes, not an insurance document");

async function seed(s: string, createdAt: string) {
  await rest("/rest/v1/sessions", {
    method: "POST",
    body: JSON.stringify({ id: s, status: "READY", capability_hash: hashCapability(CAP[s]), context_json: { age: "30" }, created_at: createdAt, updated_at: createdAt }),
  });
  const docId = `${s}--doc-1`;
  const objectKey = sessionObjectKeyFor(s, "doc-1", SHA);
  await getDefaultObjectStore().put(objectKey, PDF);
  await rest("/rest/v1/documents", {
    method: "POST",
    body: JSON.stringify({ id: docId, owner_session: s, filename: "synthetic.pdf", sha256: SHA, object_key: objectKey, uploaded_at: createdAt }),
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
    body: JSON.stringify({ session_id: s, document_fingerprint: "f", result_json: {}, expires_at: new Date(Date.parse(createdAt) + 86_400_000).toISOString() }),
  });
  await rest("/rest/v1/extraction_jobs", {
    method: "POST",
    body: JSON.stringify({ id: `${s}-job-1`, session_id: s, document_id: "doc-1", result_json: { facts: ["synthetic"] } }),
  });
  return { docId, objectKey };
}

describe.skipIf(!configured)("24-hour expiry on a local Supabase stack", () => {
  const saved = process.env.CRON_SECRET;
  afterAll(async () => {
    process.env.CRON_SECRET = saved;
    if (!configured) return;
    for (const s of [OLD, NEW]) {
      await rest(`/rest/v1/extraction_jobs?session_id=eq.${s}`, { method: "DELETE" }).catch(() => {});
      await rest(`/rest/v1/comparison_results?session_id=eq.${s}`, { method: "DELETE" }).catch(() => {});
      await rest(`/rest/v1/documents?owner_session=eq.${s}`, { method: "DELETE" }).catch(() => {});
      await rest(`/rest/v1/sessions?id=eq.${s}`, { method: "DELETE" }).catch(() => {});
    }
    await getDefaultObjectStore().delete(sessionObjectKeyFor(NEW, "doc-1", SHA)).catch(() => false);
    resetDefaultObjectStore();
  });

  it("refuses an expired session on read, then the sweep deletes it; a fresh one stays", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    resetDefaultObjectStore();
    // oldest possible, so the bounded sweep reaches it first
    const old = await seed(OLD, "2000-01-01T00:00:00.000Z");
    const fresh = await seed(NEW, new Date().toISOString());

    const req = (s: string) => new NextRequest(`http://localhost/api/results/${s}`, { headers: { "x-session-capability": CAP[s] } });
    expect((await requireSessionCapability(req(OLD), OLD)).errorResponse?.status).toBe(401);
    expect(await loadSession(OLD)).toBeUndefined();
    expect((await requireSessionCapability(req(NEW), NEW)).ok).toBe(true);

    process.env.CRON_SECRET = SECRET;
    const sweep = () => GET(new NextRequest("http://localhost/api/internal/expire-sessions", { headers: { authorization: `Bearer ${SECRET}` } }));
    expect((await GET(new NextRequest("http://localhost/api/internal/expire-sessions"))).status).toBe(401);
    for (let i = 0; i < 20; i++) {
      const res = await sweep();
      expect(res.status).toBe(200);
      const [row] = await rows(`/rest/v1/sessions?id=eq.${OLD}&select=status`);
      if (row.status === "DELETED") break;
    }

    expect(await getDefaultObjectStore().exists(old.objectKey)).toBe(false);
    expect(await rows(`/rest/v1/extraction_jobs?session_id=eq.${OLD}&select=id`)).toEqual([]);
    expect(await rows(`/rest/v1/documents?owner_session=eq.${OLD}&select=id`)).toEqual([]);
    expect(await rows(`/rest/v1/pages?document_id=eq.${old.docId}&select=id`)).toEqual([]);
    expect(await rows(`/rest/v1/chunks?document_id=eq.${old.docId}&select=chunk_id`)).toEqual([]);
    expect(await rows(`/rest/v1/comparison_results?session_id=eq.${OLD}&select=session_id`)).toEqual([]);
    expect(await rows(`/rest/v1/sessions?id=eq.${OLD}&select=status,context_json`)).toEqual([{ status: "DELETED", context_json: {} }]);

    expect(await getDefaultObjectStore().exists(fresh.objectKey)).toBe(true);
    expect(await rows(`/rest/v1/extraction_jobs?session_id=eq.${NEW}&select=id`)).toHaveLength(1);
    expect(await rows(`/rest/v1/documents?owner_session=eq.${NEW}&select=id`)).toHaveLength(1);
    expect(await rows(`/rest/v1/sessions?id=eq.${NEW}&select=status,context_json`)).toEqual([{ status: "READY", context_json: { age: "30" } }]);
  });
});
