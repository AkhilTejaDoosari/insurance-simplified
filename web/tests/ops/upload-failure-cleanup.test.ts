// A failed POST /api/upload leaves nothing behind (docs/operations.md §2), against an
// in-memory PostgREST and object store (fake-supabase.ts). The real route, the real
// session repository, persistSessionUpload and deleteSessionData run; only PDF parsing is
// replaced by synthetic pages (no real PDFs).
//
// Proves: a failure at each step of the upload (session row, parsing, documents row, PDF
// object, pages, chunks, a later document) answers its error without a cookie and leaves
// no PDF object, no document/page/chunk/job/comparison row and no context answers (the
// session row stays as a DELETED tombstone with context_json {}); a retry then uploads
// normally. Each `documents` row is written before its object. When the cleanup itself
// fails, the session stays DELETING with its keys durable and the sweep finishes it.
// The crash window: the object is written and the request never returns (no cleanup
// runs); the 24-hour sweep finds the object through the documents row and deletes it.
// Real Postgres/PostgREST/Storage: upload-failure-cleanup.db.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/app/lib/pdf/extract-pages", () => ({
  extractPages: vi.fn(async () => ({
    pageCount: 2,
    pages: ["Annual deductible is $250 in network. ".repeat(12), "Emergency room copay is $100. ".repeat(12)],
    tables: [],
  })),
}));

import { POST } from "@/app/api/upload/route";
import { extractPages } from "@/app/lib/pdf/extract-pages";
import { loadSession } from "@/app/lib/session-store";
import { deleteSession } from "@/app/lib/session";
import { SESSION_CAPABILITY_COOKIE } from "@/app/lib/session-capability";
import { expireSessions, STUCK_DELETING_MS } from "@/app/lib/ops/session-expiry";
import { resetDefaultObjectStore, setDefaultObjectStore } from "@/app/lib/storage/objects";
import { fakePostgrest, MemoryObjects, type Tables } from "./fake-supabase";

const HOUR = 60 * 60 * 1000;

/** MemoryObjects plus put faults: refuse the n-th put, or write and then never answer
 *  (the process died). Every put is logged. */
class FaultyObjects extends MemoryObjects {
  puts = 0;
  failPutAt = 0;
  hangAfterWrite = false;
  constructor(private readonly log: string[]) {
    super();
  }
  override async put(key: string, bytes: Uint8Array) {
    this.puts++;
    if (this.puts === this.failPutAt) {
      this.log.push("put object (failed)");
      throw new Error("storage unavailable (test)");
    }
    await super.put(key, bytes);
    this.log.push("put object");
    if (this.hangAfterWrite) await new Promise<never>(() => {});
  }
}

const saved = { ...process.env };
let tables: Tables;
let objects: FaultyObjects;
let failures: Set<string>;
let log: string[];
const created: string[] = [];

beforeEach(() => {
  Object.assign(process.env, {
    SUPABASE_URL: "https://supabase.example",
    SUPABASE_SECRET_KEY: "test-secret",
    SUPABASE_STORAGE_BUCKET: "test-bucket",
  });
  delete process.env.EMBEDDING_BASE_URL;
  delete process.env.EMBEDDING_API_KEY;
  tables = { sessions: [], documents: [], pages: [], chunks: [], comparison_results: [], extraction_jobs: [] };
  log = [];
  objects = new FaultyObjects(log);
  setDefaultObjectStore(objects);
  failures = new Set();
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => fakePostgrest(tables, log, failures)(input, init));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  for (const s of created.splice(0)) deleteSession(s); // instance cache of successful uploads
  process.env = { ...saved };
  resetDefaultObjectStore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function upload(files = 1) {
  const form = new FormData();
  for (let i = 0; i < files; i++) form.append("documents", new File([`%PDF-synthetic-${i}`], `synthetic-${i}.pdf`, { type: "application/pdf" }));
  form.append("age", "30");
  form.append("visaOrStatus", "F-1");
  return POST(new NextRequest("http://localhost/api/upload", { method: "POST", body: form }));
}

const of = (t: string, s: string) =>
  tables[t].filter((r) => r.session_id === s || r.owner_session === s || String(r.document_id ?? "").startsWith(`${s}--`));
const sessionRow = (s: string) => tables.sessions.find((r) => r.id === s);

function expectNothingLeft(s: string) {
  expect(objects.keysOf(s), "PDF objects").toEqual([]);
  for (const t of ["documents", "pages", "chunks", "extraction_jobs", "comparison_results"]) expect(of(t, s), t).toEqual([]);
  expect(sessionRow(s)).toMatchObject({ status: "DELETED", context_json: {} });
}

async function expectRetryWorks(files = 1) {
  failures.clear();
  objects.failPutAt = 0;
  const res = await upload(files);
  expect(res.status).toBe(201);
  expect(res.headers.get("set-cookie")).toContain(`${SESSION_CAPABILITY_COOKIE}=`);
  const { sessionId } = (await res.json()) as { sessionId: string };
  created.push(sessionId);
  const docs = of("documents", sessionId);
  expect(docs).toHaveLength(files);
  for (const d of docs) expect(await objects.exists(String(d.object_key))).toBe(true);
  expect(of("pages", sessionId)).toHaveLength(files * 2);
  expect(of("chunks", sessionId).length).toBeGreaterThan(0);
  expect(sessionRow(sessionId)).toMatchObject({ context_json: { age: "30", visaOrStatus: "F-1" } });
  return sessionId;
}

describe("POST /api/upload failure cleanup (durable store configured)", () => {
  it("writes each documents row before its PDF object", async () => {
    await expectRetryWorks(2);
    const order = log.filter((l) => l === "POST documents" || l === "put object");
    expect(order).toEqual(["POST documents", "put object", "POST documents", "put object"]);
  });

  for (const [step, files, status, inject] of [
    ["parsing (422)", 1, 422, () => vi.mocked(extractPages).mockRejectedValueOnce(new Error("not a PDF"))],
    ["the documents row", 1, 503, () => failures.add("POST documents")],
    ["the PDF object", 1, 503, () => (objects.failPutAt = 1)],
    ["the pages rows", 1, 503, () => failures.add("POST pages")],
    ["the chunks rows", 1, 503, () => failures.add("POST chunks")],
    ["the second document, after the first was fully stored", 2, 503, () => (objects.failPutAt = 2)],
  ] as const) {
    it(`a failure at ${step} answers ${status}, leaves no object, row or context answer; a retry works`, async () => {
      inject();
      const res = await upload(files);
      expect(res.status).toBe(status);
      expect(res.headers.has("set-cookie")).toBe(false);
      expect(tables.sessions).toHaveLength(1);
      const failed = String(tables.sessions[0].id);
      expectNothingLeft(failed);
      expect(objects.objects.size).toBe(0);
      expect(await loadSession(failed)).toBeUndefined();

      const retried = await expectRetryWorks(files);
      expect(retried).not.toBe(failed);
      expectNothingLeft(failed);
    });
  }

  it("a failure creating the session row stores nothing; a retry works", async () => {
    failures.add("POST sessions");
    const res = await upload();
    expect(res.status).toBe(503);
    expect(res.headers.has("set-cookie")).toBe(false);
    expect(tables.sessions).toEqual([]);
    expect(tables.documents).toEqual([]);
    expect(objects.objects.size).toBe(0);
    await expectRetryWorks();
  });

  it("when the cleanup itself fails, the session stays DELETING with its keys durable and the sweep finishes it", async () => {
    failures.add("POST pages");
    objects.failDeletes = 1;
    const res = await upload();
    expect(res.status).toBe(503);
    const failed = String(tables.sessions[0].id);
    expect(sessionRow(failed)?.status).toBe("DELETING");
    const [doc] = of("documents", failed);
    expect(await objects.exists(String(doc.object_key))).toBe(true); // still named by its row
    expect(await loadSession(failed)).toBeUndefined();

    const run = await expireSessions({ nowMs: Date.now() + STUCK_DELETING_MS + 60_000 });
    expect(run).toMatchObject({ found: 1, deleted: 1, failed: 0 });
    expectNothingLeft(failed);
  });

  it("crash window: the object is written and the request dies; the sweep finds it through the documents row", async () => {
    objects.hangAfterWrite = true;
    void upload(); // never answers: no cleanup runs, as if the process died here
    await vi.waitFor(() => expect(objects.objects.size).toBe(1));
    const failed = String(tables.sessions[0].id);
    const [key] = objects.keysOf(failed);
    // the durable record of the key existed before the object did
    expect(of("documents", failed).map((d) => d.object_key)).toEqual([key]);
    expect(sessionRow(failed)?.status).toBe("DRAFT");

    const run = await expireSessions({ nowMs: Date.now() + 25 * HOUR });
    expect(run).toMatchObject({ found: 1, deleted: 1, failed: 0 });
    expect(await objects.exists(key)).toBe(false);
    expectNothingLeft(failed);
  });
});
