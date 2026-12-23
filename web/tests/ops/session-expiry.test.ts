// P8b: the 24-hour session lifetime as code, against an in-memory PostgREST and object
// store (fake-supabase.ts).
//
// Proves: a session older than 24 hours is refused on read (capability check 401,
// loadSession nothing) before any sweep runs; the sweep route (hourly GitHub Actions job) refuses a
// missing or wrong CRON_SECRET (401) and an unset one (503); an authorized run deletes
// every expired session through deleteSessionData (PDFs, job rows, DB rows, context)
// and leaves a fresh one untouched; it retries DELETING sessions, cleans document rows
// left behind by a session already marked DELETED, is bounded per run, idempotent, and
// a failed deletion stays DELETING for the next run.
// Real Postgres/PostgREST/Storage: session-expiry.db.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/internal/expire-sessions/route";
import { requireSessionCapability } from "@/app/lib/session-auth";
import { loadSession } from "@/app/lib/session-store";
import { hashCapability } from "@/app/lib/session-capability";
import { expireSessions } from "@/app/lib/ops/session-expiry";
import { SESSION_LIFETIME_MS, sessionExpired } from "@/app/lib/ops/session-lifetime";
import { resetDefaultObjectStore, sessionObjectKeyFor, setDefaultObjectStore } from "@/app/lib/storage/objects";
import { FakeS3 } from "../unit/helpers/fake-s3";
import { fakePostgrest, MemoryObjects, type Tables } from "./fake-supabase";

const HOUR = 60 * 60 * 1000;
const SECRET = "test-cron-secret-0123456789abcdef";
const SHA = "cd".padEnd(64, "0");
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
const cap = (s: string) => `capability-${s}-0123456789`;

let tables: Tables;
let objects: MemoryObjects;
let failures: Set<string>;
const saved = { ...process.env };

function addSession(s: string, ageMs: number, status = "READY") {
  tables.sessions.push({
    id: s, status, capability_hash: hashCapability(cap(s)), context_json: { age: "30" },
    created_at: iso(ageMs), updated_at: iso(ageMs), deleted_at: status === "DELETED" ? iso(ageMs) : null,
  });
  const id = `${s}--doc-1`;
  const key = sessionObjectKeyFor(s, "doc-1", SHA);
  tables.documents.push({ id, owner_session: s, object_key: key, status: "active", uploaded_at: iso(ageMs), filename: "synthetic.pdf", sha256: SHA });
  tables.pages.push({ document_id: id, page_number: 1, text: "synthetic" });
  tables.chunks.push({ document_id: id, chunk_id: `${id}-c1` });
  tables.comparison_results.push({ session_id: s });
  tables.extraction_jobs.push({ session_id: s, document_id: "doc-1", result_json: { facts: [] } });
  void objects.put(key, new Uint8Array([37, 80, 68, 70]));
}

const of = (t: string, s: string) =>
  tables[t].filter((r) => r.session_id === s || r.owner_session === s || String(r.document_id ?? "").startsWith(`${s}--`));
const status = (s: string) => tables.sessions.find((r) => r.id === s)?.status;

function expectGone(s: string) {
  expect(objects.keysOf(s), `${s} objects`).toEqual([]);
  for (const t of ["extraction_jobs", "documents", "pages", "chunks", "comparison_results"]) expect(of(t, s), `${s} ${t}`).toEqual([]);
  expect(tables.sessions.find((r) => r.id === s)).toMatchObject({ status: "DELETED", context_json: {} });
}

function expectKept(s: string) {
  expect(objects.keysOf(s)).toHaveLength(1);
  for (const t of ["extraction_jobs", "documents", "pages", "chunks", "comparison_results"]) expect(of(t, s), `${s} ${t}`).toHaveLength(1);
  expect(tables.sessions.find((r) => r.id === s)).toMatchObject({ status: "READY", context_json: { age: "30" } });
}

beforeEach(() => {
  Object.assign(process.env, {
    SUPABASE_URL: "https://supabase.example",
    SUPABASE_SECRET_KEY: "test-secret",
    SUPABASE_STORAGE_BUCKET: "test-bucket",
    CRON_SECRET: SECRET,
  });
  tables = { sessions: [], documents: [], pages: [], chunks: [], comparison_results: [], extraction_jobs: [] };
  objects = new MemoryObjects();
  setDefaultObjectStore(objects);
  failures = new Set();
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => fakePostgrest(tables, [], failures)(input, init));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...saved };
  resetDefaultObjectStore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const cron = (method: "GET" | "POST", authorization?: string) =>
  (method === "GET" ? GET : POST)(
    new NextRequest("http://localhost/api/internal/expire-sessions", {
      method,
      headers: authorization === undefined ? {} : { authorization },
    }),
  );
const capRequest = (s: string) =>
  new NextRequest(`http://localhost/api/results/${s}`, { headers: { "x-session-capability": cap(s) } });

describe("24-hour lifetime on the read path (before any sweep)", () => {
  it("sessionExpired: 24 hours or older, unparseable or far-future timestamps are expired", () => {
    const now = Date.UTC(2026, 10, 29, 12);
    expect(sessionExpired(new Date(now - SESSION_LIFETIME_MS + 1000).toISOString(), now)).toBe(false);
    expect(sessionExpired(new Date(now - SESSION_LIFETIME_MS).toISOString(), now)).toBe(true);
    expect(sessionExpired(new Date(now + 60_000).toISOString(), now)).toBe(false); // clock skew
    expect(sessionExpired(new Date(now + HOUR).toISOString(), now)).toBe(true);
    expect(sessionExpired("not a date", now)).toBe(true);
    expect(sessionExpired(null, now)).toBe(true);
  });

  it("an expired session is refused (401, nothing loaded); a fresh one is served", async () => {
    addSession("sess-old", 25 * HOUR);
    addSession("sess-new", 1 * HOUR);
    const refused = await requireSessionCapability(capRequest("sess-old"), "sess-old");
    expect(refused.ok).toBe(false);
    expect(refused.errorResponse?.status).toBe(401);
    expect(await loadSession("sess-old")).toBeUndefined();

    expect((await requireSessionCapability(capRequest("sess-new"), "sess-new")).ok).toBe(true);
    expect((await loadSession("sess-new"))?.documents.map((d) => d.documentId)).toEqual(["doc-1"]);
    // nothing was deleted by reading
    expect(of("documents", "sess-old")).toHaveLength(1);
  });
});

describe("expiry sweep route (/api/internal/expire-sessions)", () => {
  it("refuses a missing or wrong secret (401) and answers 503 when CRON_SECRET is unset", async () => {
    addSession("sess-old", 25 * HOUR);
    for (const method of ["GET", "POST"] as const) {
      expect((await cron(method)).status).toBe(401);
      expect((await cron(method, `Bearer ${SECRET}x`)).status).toBe(401);
      expect((await cron(method, `Bearer ${SECRET.slice(1)}`)).status).toBe(401);
      expect((await cron(method, SECRET)).status).toBe(401); // no Bearer prefix
      expect((await cron(method, "Bearer ")).status).toBe(401);
    }
    delete process.env.CRON_SECRET;
    expect((await cron("GET", `Bearer ${SECRET}`)).status).toBe(503);
    process.env.CRON_SECRET = "";
    expect((await cron("GET", "Bearer ")).status).toBe(503);
    expect(status("sess-old")).toBe("READY"); // nothing ran
  });

  it("deletes every expired session and leaves a fresh one untouched", async () => {
    addSession("sess-old-1", 25 * HOUR);
    addSession("sess-old-2", 72 * HOUR);
    addSession("sess-new", 23 * HOUR);
    const res = await cron("GET", `Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ found: 2, deleted: 2, failed: 0, more: false });
    expectGone("sess-old-1");
    expectGone("sess-old-2");
    expectKept("sess-new");
  });

  it("is idempotent: a second run finds nothing", async () => {
    addSession("sess-old", 25 * HOUR);
    await cron("POST", `Bearer ${SECRET}`);
    const again = await cron("POST", `Bearer ${SECRET}`);
    expect(await again.json()).toEqual({ found: 0, deleted: 0, failed: 0, more: false });
    expectGone("sess-old");
  });

  it("retries a session left DELETING, whatever its age, and cleans documents of a session already marked DELETED", async () => {
    addSession("sess-stuck", 1 * HOUR, "DELETING");
    addSession("sess-marked", 30 * HOUR, "DELETED"); // e.g. an upload whose cleanup only marked it
    addSession("sess-new", 1 * HOUR);
    expect(await (await cron("GET", `Bearer ${SECRET}`)).json()).toMatchObject({ found: 2, deleted: 2, failed: 0 });
    expectGone("sess-stuck");
    expectGone("sess-marked");
    expectKept("sess-new");
  });

  it("leaves a fresh session that is DELETING right now alone (a deletion in flight is not raced)", async () => {
    addSession("sess-inflight", 1 * HOUR, "DELETING");
    tables.sessions.find((r) => r.id === "sess-inflight")!.updated_at = iso(60_000); // updated a minute ago
    expect(await (await cron("GET", `Bearer ${SECRET}`)).json()).toMatchObject({ found: 0 });
    expect(status("sess-inflight")).toBe("DELETING");
    expect(of("documents", "sess-inflight")).toHaveLength(1);
  });

  it("a failed deletion answers 503, stays DELETING and the next run finishes it", async () => {
    addSession("sess-old", 25 * HOUR);
    failures.add("DELETE documents");
    const res = await cron("GET", `Bearer ${SECRET}`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ found: 1, deleted: 0, failed: 1, more: false });
    expect(status("sess-old")).toBe("DELETING");
    const next = await cron("GET", `Bearer ${SECRET}`);
    expect(next.status).toBe(200);
    expectGone("sess-old");
  });

  it("a failing candidate lookup answers 503 and deletes nothing", async () => {
    addSession("sess-old", 25 * HOUR);
    failures.add("GET sessions");
    expect((await cron("GET", `Bearer ${SECRET}`)).status).toBe(503);
    expect(status("sess-old")).toBe("READY");
  });

  it("is bounded per run; the next run takes the rest", async () => {
    for (const n of [1, 2, 3]) addSession(`sess-old-${n}`, (24 + n) * HOUR);
    expect(await expireSessions({ limit: 2 })).toEqual({ found: 2, deleted: 2, failed: 0, more: true });
    // oldest first
    expect(["sess-old-1", "sess-old-2", "sess-old-3"].map(status)).toEqual(["READY", "DELETED", "DELETED"]);
    expect(await expireSessions({ limit: 2 })).toMatchObject({ found: 1, deleted: 1 });
    for (const n of [1, 2, 3]) expectGone(`sess-old-${n}`);
  });

  it("logs counts only, never session ids", async () => {
    addSession("sess-old-secretname", 25 * HOUR);
    await cron("GET", `Bearer ${SECRET}`);
    const text = vi.mocked(console.warn).mock.calls.map((c) => String(c[0])).join("\n");
    expect(text).toContain('"event":"session.expiry_run"');
    expect(text).not.toContain("secretname");
    expect(text).not.toContain(SECRET);
  });
});

// 002 T016: the same sweep with S3 as the store (the real adapter and AWS SDK against a local fake
// S3 server).
describe("expiry sweep with S3 chosen", () => {
  let s3: FakeS3;
  const add = (s: string, ageMs: number, state = "READY") => {
    addSession(s, ageMs, state);
    s3.objects.set(sessionObjectKeyFor(s, "doc-1", SHA), { bytes: new Uint8Array([37, 80, 68, 70]), type: "application/pdf" });
  };
  const gone = (s: string) => {
    expect(s3.keysOf(s), `${s} files`).toEqual([]);
    for (const t of ["extraction_jobs", "documents", "pages", "chunks", "comparison_results"]) expect(of(t, s), `${s} ${t}`).toEqual([]);
    expect(tables.sessions.find((r) => r.id === s)).toMatchObject({ status: "DELETED", context_json: {} });
  };
  beforeEach(async () => {
    s3 = await FakeS3.start();
    setDefaultObjectStore(s3.store());
  });
  afterEach(() => s3.stop());

  it("deletes every expired session's files and rows, retries a stuck one and leaves a fresh one", async () => {
    add("sess-old", 25 * HOUR);
    add("sess-stuck", 1 * HOUR, "DELETING");
    add("sess-new", 23 * HOUR);
    const res = await cron("POST", `Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ found: 2, deleted: 2, failed: 0, more: false });
    gone("sess-old");
    gone("sess-stuck");
    expect(s3.keysOf("sess-new")).toHaveLength(1);
    expect(of("documents", "sess-new")).toHaveLength(1);
    expect(await (await cron("POST", `Bearer ${SECRET}`)).json()).toEqual({ found: 0, deleted: 0, failed: 0, more: false });
  });

  it("when S3 does not delete, the run answers 503, the session stays DELETING and the next run finishes it", async () => {
    add("sess-old", 25 * HOUR);
    s3.failOnce.set("DeleteObject", 500);
    const res = await cron("POST", `Bearer ${SECRET}`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ found: 1, deleted: 0, failed: 1, more: false });
    expect(status("sess-old")).toBe("DELETING");
    expect(s3.keysOf("sess-old")).toHaveLength(1);
    expect((await cron("POST", `Bearer ${SECRET}`)).status).toBe(200);
    gone("sess-old");
  });

  it("without the secret nothing reaches S3", async () => {
    add("sess-old", 25 * HOUR);
    expect((await cron("POST", "Bearer wrong")).status).toBe(401);
    expect(s3.log).toEqual([]);
  });
});
