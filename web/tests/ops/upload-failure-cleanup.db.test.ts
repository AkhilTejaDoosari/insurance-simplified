// A failed POST /api/upload against a LOCAL Supabase stack (Postgres + PostgREST + Storage,
// db/migrations applied: scripts/e2e-local-supabase.sh; CI e2e job). SKIPS (never
// fake-passes) unless SUPABASE_URL points at this machine and a storage bucket is set:
// a hosted project is never touched. PDF parsing is replaced by synthetic pages (no real
// PDFs); embeddings are switched off (no external call).
//
// Proves on real Postgres/PostgREST/Storage, through the real route: a failure after a
// document was fully stored (the next PDF object is refused) and a failure writing pages
// both answer 503 and leave no PDF object, no documents/pages/chunks rows and no context
// answers (session DELETED); a retry uploads normally. The crash window: the PDF object
// is written and the request never answers (no cleanup); once the session is past 24
// hours the sweep finds the object through its documents row and deletes it. Faults are
// injected around the real store and fetch. Does NOT prove hosted behaviour.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/upload/route";

vi.mock("@/app/lib/pdf/extract-pages", () => ({
  extractPages: vi.fn(async () => ({
    pageCount: 1,
    pages: ["Annual deductible is $250 in network. ".repeat(12)],
    tables: [],
  })),
}));

import { deleteSessionData } from "@/app/lib/ops/session-deletion";
import { expireSessions } from "@/app/lib/ops/session-expiry";
import { deleteSession } from "@/app/lib/session";
import {
  resetDefaultObjectStore,
  resolveObjectStore,
  sessionObjectKeyFor,
  setDefaultObjectStore,
  sha256Hex,
  type ObjectStore,
} from "@/app/lib/storage/objects";

const url = (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? "";
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url);
const configured = LOCAL && Boolean(key && process.env.SUPABASE_STORAGE_BUCKET);
const headers = { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" };
const realFetch = globalThis.fetch;

async function rest(path: string, init: RequestInit = {}) {
  const res = await realFetch(`${url}${path}`, { ...init, headers: { ...headers, ...(init.headers as object) } });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]} -> ${res.status}`);
  return res;
}
const rows = async (path: string) => (await (await rest(path)).json()) as Record<string, unknown>[];

const HOUR = 60 * 60 * 1000;
const run = Math.random().toString(36).slice(2, 10);
const bytesOf = (i: number) => new TextEncoder().encode(`%PDF-1.4 synthetic upload-failure ${run} ${i}, not an insurance document`);
const keyOf = (sid: string, i: number) => sessionObjectKeyFor(sid, `doc-${i + 1}`, sha256Hex(bytesOf(i)));

/** The real store, plus faults; records the session ids the upload wrote objects for. */
function faultyStore(fault: { failPutAt?: number; hangAfterWrite?: boolean }, seen: Set<string>): ObjectStore {
  const real = resolveObjectStore();
  let puts = 0;
  return {
    get: (k) => real.get(k),
    exists: (k) => real.exists(k),
    delete: (k) => real.delete(k),
    async put(k, b) {
      seen.add(k.split("/")[1]);
      puts++;
      if (puts === fault.failPutAt) throw new Error("storage unavailable (test)");
      await real.put(k, b);
      if (fault.hangAfterWrite) await new Promise<never>(() => {});
    },
  };
}

function upload(files: number) {
  const form = new FormData();
  for (let i = 0; i < files; i++) form.append("documents", new File([bytesOf(i)], `synthetic-${i}.pdf`, { type: "application/pdf" }));
  form.append("age", "30");
  form.append("visaOrStatus", "F-1");
  return POST(new NextRequest("http://localhost/api/upload", { method: "POST", body: form }));
}

const sessions = new Set<string>();

async function expectNothingLeft(sid: string, files: number) {
  const store = resolveObjectStore();
  for (let i = 0; i < files; i++) expect(await store.exists(keyOf(sid, i)), `object ${i}`).toBe(false);
  expect(await rows(`/rest/v1/documents?owner_session=eq.${sid}&select=id`)).toEqual([]);
  for (const t of ["pages", "chunks"]) {
    expect(await rows(`/rest/v1/${t}?document_id=like.${sid}--*&select=document_id`), t).toEqual([]);
  }
  expect(await rows(`/rest/v1/extraction_jobs?session_id=eq.${sid}&select=id`)).toEqual([]);
  expect(await rows(`/rest/v1/comparison_results?session_id=eq.${sid}&select=session_id`)).toEqual([]);
  const [session] = await rows(`/rest/v1/sessions?id=eq.${sid}&select=status,context_json`);
  expect(session).toEqual({ status: "DELETED", context_json: {} });
}

async function expectRetryWorks(files: number) {
  resetDefaultObjectStore();
  vi.unstubAllGlobals();
  const res = await upload(files);
  expect(res.status).toBe(201);
  const { sessionId } = (await res.json()) as { sessionId: string };
  sessions.add(sessionId);
  expect(await rows(`/rest/v1/documents?owner_session=eq.${sessionId}&select=id`)).toHaveLength(files);
  for (let i = 0; i < files; i++) expect(await resolveObjectStore().exists(keyOf(sessionId, i))).toBe(true);
  expect(await rows(`/rest/v1/pages?document_id=like.${sessionId}--*&select=document_id`)).toHaveLength(files);
  // test hygiene: the verified deletion removes the successful upload again
  expect((await deleteSessionData(sessionId)).ok).toBe(true);
  deleteSession(sessionId);
}

describe.skipIf(!configured)("POST /api/upload failure cleanup on a local Supabase stack", () => {
  const savedEmbedding = { base: process.env.EMBEDDING_BASE_URL, key: process.env.EMBEDDING_API_KEY };
  beforeAll(() => {
    delete process.env.EMBEDDING_BASE_URL; // no external embedding call
    delete process.env.EMBEDDING_API_KEY;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterAll(async () => {
    if (savedEmbedding.base !== undefined) process.env.EMBEDDING_BASE_URL = savedEmbedding.base;
    if (savedEmbedding.key !== undefined) process.env.EMBEDDING_API_KEY = savedEmbedding.key;
    vi.unstubAllGlobals();
    resetDefaultObjectStore();
    if (!configured) return;
    const store = resolveObjectStore();
    for (const s of sessions) {
      for (let i = 0; i < 2; i++) await store.delete(keyOf(s, i)).catch(() => false);
      await rest(`/rest/v1/documents?owner_session=eq.${s}`, { method: "DELETE" }).catch(() => {});
      await rest(`/rest/v1/sessions?id=eq.${s}`, { method: "DELETE" }).catch(() => {});
    }
    vi.restoreAllMocks();
  });

  it("a failure after the first document was fully stored leaves nothing; a retry works", async () => {
    const seen = new Set<string>();
    setDefaultObjectStore(faultyStore({ failPutAt: 2 }, seen));
    const res = await upload(2);
    expect(res.status).toBe(503);
    expect(res.headers.has("set-cookie")).toBe(false);
    const [sid] = [...seen];
    sessions.add(sid);
    await expectNothingLeft(sid, 2);
    await expectRetryWorks(2);
  });

  it("a failure writing pages (object already stored) leaves nothing; a retry works", async () => {
    const seen = new Set<string>();
    setDefaultObjectStore(faultyStore({}, seen));
    let failed = false;
    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
      if (!failed && String(input).endsWith("/rest/v1/pages") && init?.method === "POST") {
        failed = true;
        return Promise.resolve(new Response("", { status: 500 }));
      }
      return realFetch(input, init);
    });
    const res = await upload(1);
    vi.unstubAllGlobals();
    expect(failed).toBe(true);
    expect(res.status).toBe(503);
    const [sid] = [...seen];
    sessions.add(sid);
    await expectNothingLeft(sid, 1);
    await expectRetryWorks(1);
  });

  it("crash window: the object is written and the request dies; the sweep finds it through the documents row", async () => {
    const seen = new Set<string>();
    setDefaultObjectStore(faultyStore({ hangAfterWrite: true }, seen));
    void upload(1); // never answers: no cleanup runs, as if the process died here
    const store = resolveObjectStore();
    await vi.waitFor(async () => {
      expect(seen.size).toBe(1);
      expect(await store.exists(keyOf([...seen][0], 0))).toBe(true);
    }, { timeout: 10_000 });
    const sid = [...seen][0];
    sessions.add(sid);
    resetDefaultObjectStore();
    expect(await rows(`/rest/v1/documents?owner_session=eq.${sid}&select=object_key`)).toEqual([{ object_key: keyOf(sid, 0) }]);

    // the session is now past its 24-hour lifetime
    const old = new Date(Date.now() - 25 * HOUR).toISOString();
    await rest(`/rest/v1/sessions?id=eq.${sid}`, { method: "PATCH", body: JSON.stringify({ created_at: old, updated_at: old }) });
    for (let i = 0; i < 5; i++) {
      await expireSessions();
      const [s] = await rows(`/rest/v1/sessions?id=eq.${sid}&select=status`);
      if (s.status === "DELETED") break;
    }
    await expectNothingLeft(sid, 1);
  }, 30_000);
});
