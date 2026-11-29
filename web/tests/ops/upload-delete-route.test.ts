// P8b: DELETE /api/upload runs the verified deletion (deleteSessionData) from durable
// state alone, against an in-memory PostgREST and object store (fake-supabase.ts).
//
// Proves, through the real route on a COLD instance (no local session cache): after the
// route answers 200, the session's PDF objects, extraction_jobs rows (job results),
// documents, pages, chunks (vectors) and comparison_results rows are gone and its
// context answers (context_json) are cleared; another session is untouched. A repeated
// delete answers 200 again; a failure answers 503 retryable, leaves the session DELETING
// (unreadable) and a retry finishes; a wrong or missing capability deletes nothing.
// Real Postgres/PostgREST/Storage: upload-delete-route.db.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DELETE } from "@/app/api/upload/route";
import { hashCapability } from "@/app/lib/session-capability";
import { getSession } from "@/app/lib/session";
import { loadSession } from "@/app/lib/session-store";
import { resetDefaultObjectStore, sessionObjectKeyFor, setDefaultObjectStore } from "@/app/lib/storage/objects";
import { fakePostgrest, MemoryObjects, type Tables } from "./fake-supabase";

const A = "sess-route-del-a";
const B = "sess-route-keep-b";
const CAP: Record<string, string> = { [A]: "capability-route-delete-a-0123456789", [B]: "capability-route-keep-b-0123456789" };
const SHA = "ab".padEnd(64, "0");
const key = (s: string, d: string) => sessionObjectKeyFor(s, d, SHA);

function seed(objects: MemoryObjects, createdAt = new Date().toISOString()): Tables {
  const t: Tables = { sessions: [], documents: [], pages: [], chunks: [], comparison_results: [], extraction_jobs: [] };
  for (const s of [A, B]) {
    t.sessions.push({ id: s, status: "READY", capability_hash: hashCapability(CAP[s]), context_json: { age: "30", visaOrStatus: "F-1" }, created_at: createdAt, deleted_at: null });
    for (const d of ["doc-1", "doc-2"]) {
      const id = `${s}--${d}`;
      t.documents.push({ id, owner_session: s, object_key: key(s, d), status: d === "doc-1" ? "active" : "superseded", uploaded_at: createdAt });
      t.pages.push({ document_id: id, page_number: 1, text: "synthetic" });
      t.chunks.push({ document_id: id, chunk_id: `${id}-c1`, embedding: [0.1] });
      void objects.put(key(s, d), new Uint8Array([37, 80, 68, 70]));
    }
    t.comparison_results.push({ session_id: s, result_json: { rows: [] } });
    t.extraction_jobs.push({ id: `${s}-job-1`, session_id: s, document_id: "doc-1", result_json: { facts: ["synthetic printed words"] } });
  }
  return t;
}

const saved = { ...process.env };
let tables: Tables;
let objects: MemoryObjects;
let failures: Set<string>;

beforeEach(() => {
  Object.assign(process.env, {
    SUPABASE_URL: "https://supabase.example",
    SUPABASE_SECRET_KEY: "test-secret",
    SUPABASE_STORAGE_BUCKET: "test-bucket",
  });
  objects = new MemoryObjects();
  setDefaultObjectStore(objects);
  tables = seed(objects);
  failures = new Set();
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => fakePostgrest(tables, [], failures)(input, init));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...saved };
  resetDefaultObjectStore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const close = (sessionId: string, capability?: string) =>
  DELETE(
    new NextRequest(`http://localhost/api/upload?sessionId=${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
      headers: capability ? { "x-session-capability": capability } : {},
    }),
  );
const of = (t: string, s: string) =>
  tables[t].filter((r) => r.session_id === s || r.owner_session === s || String(r.document_id ?? "").startsWith(`${s}--`));
const sessionRow = (s: string) => tables.sessions.find((r) => r.id === s)!;

function expectAllGone(s: string) {
  expect(objects.keysOf(s), "PDF objects").toEqual([]);
  for (const t of ["extraction_jobs", "documents", "pages", "chunks", "comparison_results"]) expect(of(t, s), t).toEqual([]);
  expect(sessionRow(s)).toMatchObject({ status: "DELETED", context_json: {} });
  expect(sessionRow(s).deleted_at).toEqual(expect.any(String));
}

function expectUntouched(s: string) {
  expect(objects.keysOf(s)).toHaveLength(2);
  expect(of("documents", s)).toHaveLength(2);
  expect(of("pages", s)).toHaveLength(2);
  expect(of("chunks", s)).toHaveLength(2);
  expect(of("comparison_results", s)).toHaveLength(1);
  expect(of("extraction_jobs", s)).toEqual([expect.objectContaining({ result_json: { facts: ["synthetic printed words"] } })]);
  expect(sessionRow(s)).toMatchObject({ status: "READY", context_json: { age: "30", visaOrStatus: "F-1" } });
}

describe("DELETE /api/upload (durable store configured)", () => {
  it("on a cold instance removes PDFs, job results, every DB row and the context answers; the other session stays", async () => {
    expect(getSession(A)).toBeUndefined(); // no instance cache: keys come from the documents rows
    const res = await close(A, CAP[A]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expectAllGone(A);
    expectUntouched(B);
  });

  it("answers 200 again when the session is already gone, and changes nothing", async () => {
    await close(A, CAP[A]);
    const again = await close(A, CAP[A]);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ deleted: true });
    expectAllGone(A);
    expectUntouched(B);
  });

  for (const [what, fail] of [
    ["the object store", () => (objects.failDeletes = 1)],
    ["the document rows", () => failures.add("DELETE documents")],
    ["the job rows", () => failures.add("DELETE extraction_jobs")],
  ] as const) {
    it(`a failure in ${what} answers 503 retryable, leaves DELETING (unreadable), and a retry finishes`, async () => {
      fail();
      const res = await close(A, CAP[A]);
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: { code: "INTERNAL_ERROR", retryable: true } });
      expect(sessionRow(A).status).toBe("DELETING");
      // the identifiers needed to finish are still durable
      expect(of("documents", A).map((d) => d.object_key).sort()).toEqual([key(A, "doc-1"), key(A, "doc-2")].sort());
      expect(await loadSession(A)).toBeUndefined();

      const retry = await close(A, CAP[A]);
      expect(retry.status).toBe(200);
      expectAllGone(A);
      expectUntouched(B);
    });
  }

  it("a wrong, foreign or missing capability deletes nothing", async () => {
    expect((await close(A, "not-the-capability-0123456789")).status).toBe(401);
    expect((await close(A, CAP[B])).status).toBe(401);
    expect((await close(A)).status).toBe(401);
    expect((await close("sess-never-existed", CAP[A])).status).toBe(401);
    expectUntouched(A);
    expectUntouched(B);
  });

  it("the owner can still close a session past its 24-hour lifetime", async () => {
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    objects = new MemoryObjects();
    setDefaultObjectStore(objects);
    tables = seed(objects, old);
    const res = await close(A, CAP[A]);
    expect(res.status).toBe(200);
    expectAllGone(A);
  });
});
