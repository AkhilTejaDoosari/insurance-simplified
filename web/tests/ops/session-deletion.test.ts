// P8 verified session deletion (docs/operations.md §2) with the real PostgREST ports and
// object-store helpers against an in-memory PostgREST fake and an in-memory object store.
//
// Proves: the documented order (DELETING -> derived rows/vectors -> objects -> remaining
// metadata -> DELETED); everything of the session is gone afterwards (chunks with their
// vectors, pages, engine job results, comparison result, value reports, PDFs, document rows, context);
// another session is untouched; a failure at ANY step leaves DELETING (or the prior
// state) with a retryable result, and running it again finishes from durable state alone.
// Does NOT prove: real Supabase/PostgREST semantics (see session-deletion.db.test.ts, run
// against a local stack), Supabase Storage, or the DELETE /api/upload route (upload-delete-route*.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETION_STEPS, deleteSessionData, postgrestDeletionPorts, type DeletionStep } from "@/app/lib/ops/session-deletion";
import type { ObjectStore } from "@/app/lib/storage/objects";
import { FakeS3 } from "../unit/helpers/fake-s3";

const A = "sess-delete-a";
const B = "sess-keep-b";
const KEY = (s: string, d: string) => `sessions/${s}/documents/${d}/ab/${"ab".padEnd(64, "0")}.pdf`;

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

function seed(): Tables {
  const docs = (s: string) => [
    { id: `${s}--doc-1`, owner_session: s, object_key: KEY(s, "doc-1"), status: "active" },
    { id: `${s}--doc-2`, owner_session: s, object_key: KEY(s, "doc-2"), status: "superseded" },
  ];
  const perDoc = (s: string, table: "pages" | "chunks") =>
    docs(s).flatMap((d) => [1, 2].map((n) => (table === "pages" ? { document_id: d.id, page_number: n } : { document_id: d.id, chunk_id: `${d.id}-c${n}`, embedding: [0.1] })));
  return {
    sessions: [A, B].map((id) => ({ id, status: "READY", context_json: { age: "30", visaOrStatus: "F-1" }, deleted_at: null })),
    documents: [...docs(A), ...docs(B)],
    pages: [...perDoc(A, "pages"), ...perDoc(B, "pages")],
    chunks: [...perDoc(A, "chunks"), ...perDoc(B, "chunks")],
    comparison_results: [{ session_id: A }, { session_id: B }],
    extraction_jobs: [{ session_id: A, document_id: "doc-1", result_json: { facts: ["printed words"] } }, { session_id: B, document_id: "doc-1", result_json: {} }],
    value_reports: [{ session_id: A, fact_key: "doc-1|ded", shown_state: "verified" }, { session_id: B, fact_key: "doc-1|ded", shown_state: "verified" }],
  };
}

/** The PostgREST subset the ports use: eq/in filters; GET, PATCH, DELETE. */
function fakePostgrest(tables: Tables, log: string[], failures: Set<string>) {
  const matches = (row: Row, params: URLSearchParams) =>
    [...params.entries()].every(([col, expr]) => {
      if (col === "select") return true;
      if (expr.startsWith("eq.")) return String(row[col]) === expr.slice(3);
      const inMatch = /^in\.\((.*)\)$/.exec(expr);
      if (inMatch) return inMatch[1].split(",").map((v) => v.replace(/^"|"$/g, "")).includes(String(row[col]));
      throw new Error(`unsupported filter ${expr}`);
    });
  return async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    const table = url.pathname.replace("/rest/v1/", "");
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Row) : undefined;
    const label = `${method} ${table}${table === "sessions" && body ? ` ${Object.keys(body).filter((k) => k !== "updated_at").sort().join(",")}${body.status ? `=${String(body.status)}` : ""}` : ""}`;
    if (failures.has(label)) {
      failures.delete(label);
      return new Response("", { status: 500 });
    }
    const rows = tables[table];
    if (!rows) return new Response("", { status: 404 });
    log.push(label);
    if (method === "GET") return new Response(JSON.stringify(rows.filter((r) => matches(r, url.searchParams))), { status: 200 });
    if (method === "PATCH") {
      for (const r of rows) if (matches(r, url.searchParams)) Object.assign(r, body);
      return new Response(null, { status: 204 });
    }
    if (method === "DELETE") {
      tables[table] = rows.filter((r) => !matches(r, url.searchParams));
      return new Response(null, { status: 204 });
    }
    return new Response("", { status: 405 });
  };
}

class MemoryObjects implements ObjectStore {
  readonly objects = new Map<string, Uint8Array>();
  failDeletes = 0;
  constructor(private readonly log: string[]) {}
  async put(key: string, bytes: Uint8Array) {
    this.objects.set(key, bytes);
  }
  async get(key: string) {
    return this.objects.get(key);
  }
  async exists(key: string) {
    return this.objects.has(key);
  }
  async delete(key: string) {
    if (this.failDeletes > 0) {
      this.failDeletes--;
      throw new Error("storage unavailable (test)");
    }
    this.log.push(`DELETE object ${key.split("/")[1]}`);
    return this.objects.delete(key);
  }
}

const saved = { ...process.env };
let tables: Tables;
let log: string[];
let failures: Set<string>;
let objects: MemoryObjects;

beforeEach(() => {
  process.env.SUPABASE_URL = "https://supabase.example";
  process.env.SUPABASE_SECRET_KEY = "test-secret";
  tables = seed();
  log = [];
  failures = new Set();
  objects = new MemoryObjects(log);
  for (const s of [A, B]) for (const d of ["doc-1", "doc-2"]) void objects.put(KEY(s, d), new Uint8Array([37, 80, 68, 70]));
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => fakePostgrest(tables, log, failures)(input, init));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...saved };
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ports = () => postgrestDeletionPorts({ store: objects });
const of = (t: string, s: string) =>
  tables[t].filter((r) => r.session_id === s || r.owner_session === s || r.id === s || String(r.document_id ?? "").startsWith(`${s}--`));

function expectSessionGone() {
  for (const t of ["documents", "pages", "chunks", "comparison_results", "extraction_jobs", "value_reports"]) expect(of(t, A), t).toEqual([]);
  expect([...objects.objects.keys()].filter((k) => k.includes(A))).toEqual([]);
  const row = tables.sessions.find((r) => r.id === A)!;
  expect(row.status).toBe("DELETED");
  expect(row.deleted_at).toEqual(expect.any(String));
  expect(row.context_json).toEqual({});
}

function expectOtherSessionUntouched() {
  expect(of("documents", B)).toHaveLength(2);
  expect(of("pages", B)).toHaveLength(4);
  expect(of("chunks", B)).toHaveLength(4);
  expect(of("comparison_results", B)).toHaveLength(1);
  expect(of("extraction_jobs", B)).toHaveLength(1);
  expect(of("value_reports", B)).toHaveLength(1);
  expect([...objects.objects.keys()].filter((k) => k.includes(B))).toHaveLength(2);
  expect(tables.sessions.find((r) => r.id === B)).toMatchObject({ status: "READY", context_json: { age: "30", visaOrStatus: "F-1" } });
}

describe("deleteSessionData", () => {
  it("deletes everything of the session in the documented order", async () => {
    expect(await deleteSessionData(A, ports())).toEqual({ ok: true, documents: 2, objects: 2 });
    expect(log).toEqual([
      "PATCH sessions status=DELETING", // 1. mark DELETING
      "GET documents", //                  read object keys while the rows still exist
      "DELETE chunks", //                  2. derived rows and vectors
      "DELETE pages",
      "DELETE extraction_jobs",
      "DELETE comparison_results",
      "DELETE value_reports",
      `DELETE object ${A}`, //             3. storage objects
      `DELETE object ${A}`,
      "DELETE documents", //               4. remaining metadata
      "PATCH sessions context_json",
      "PATCH sessions deleted_at,status=DELETED", // 5. mark DELETED
    ]);
    expectSessionGone();
    expectOtherSessionUntouched();
  });

  it("is idempotent: deleting again changes nothing and still succeeds", async () => {
    await deleteSessionData(A, ports());
    expect(await deleteSessionData(A, ports())).toEqual({ ok: true, documents: 0, objects: 0 });
    expectSessionGone();
    expectOtherSessionUntouched();
  });

  // One failure per step; the status after it, and a retry that finishes the job.
  const cases: { step: DeletionStep; fail: () => void; statusAfter: string }[] = [
    { step: "mark_deleting", fail: () => failures.add("PATCH sessions status=DELETING"), statusAfter: "READY" },
    { step: "derived", fail: () => failures.add("GET documents"), statusAfter: "DELETING" },
    { step: "derived", fail: () => failures.add("DELETE pages"), statusAfter: "DELETING" },
    { step: "derived", fail: () => failures.add("DELETE extraction_jobs"), statusAfter: "DELETING" },
    { step: "objects", fail: () => (objects.failDeletes = 1), statusAfter: "DELETING" },
    { step: "metadata", fail: () => failures.add("DELETE documents"), statusAfter: "DELETING" },
    { step: "mark_deleted", fail: () => failures.add("PATCH sessions deleted_at,status=DELETED"), statusAfter: "DELETING" },
  ];

  it("covers every step", () => {
    expect(new Set(cases.map((c) => c.step))).toEqual(new Set(DELETION_STEPS));
  });

  for (const c of cases) {
    it(`a failure in "${c.step}" leaves ${c.statusAfter}, retryable; the retry finishes`, async () => {
      c.fail();
      expect(await deleteSessionData(A, ports())).toEqual({ ok: false, step: c.step, retryable: true });
      expect(tables.sessions.find((r) => r.id === A)?.status).toBe(c.statusAfter);
      if (c.step === "objects" || c.step === "derived") {
        // the identifiers needed to finish are still durable: document rows with object keys
        expect(of("documents", A).map((d) => d.object_key)).toEqual([KEY(A, "doc-1"), KEY(A, "doc-2")]);
      }
      expect(await deleteSessionData(A, ports())).toMatchObject({ ok: true });
      expectSessionGone();
      expectOtherSessionUntouched();
    });
  }

  it("objects are deleted before the document rows that name them", async () => {
    objects.failDeletes = 1;
    await deleteSessionData(A, ports());
    expect(log).not.toContain("DELETE documents");
    expect([...objects.objects.keys()].filter((k) => k.includes(A))).toHaveLength(2);
  });

  it("refuses an unscoped or malformed session id before any request", async () => {
    await expect(deleteSessionData("", ports())).rejects.toThrow();
    await expect(deleteSessionData("sess a; drop", ports())).rejects.toThrow();
    expect(log).toEqual([]);
  });

  it("logs step names and counts only (no session id, keys or context)", async () => {
    const warn = vi.mocked(console.warn);
    failures.add("DELETE documents");
    await deleteSessionData(A, ports());
    await deleteSessionData(A, ports());
    const text = warn.mock.calls.map((c) => String(c[0])).join("\n");
    expect(text).toContain('"event":"session.deletion_failed","step":"metadata"');
    expect(text).toContain('"event":"session.deleted"');
    expect(text).not.toContain(A);
    expect(text).not.toContain("F-1");
  });
});

// 002 T016: the same promises with S3 as the store (the real adapter and AWS SDK against a local
// fake S3 server; helpers/fake-s3.ts).
describe("deleteSessionData with S3 chosen", () => {
  let s3: FakeS3;
  const s3Ports = () => postgrestDeletionPorts({ store: s3.store() });
  beforeEach(async () => {
    s3 = await FakeS3.start();
    for (const [key, bytes] of objects.objects) s3.objects.set(key, { bytes, type: "application/pdf" });
  });
  afterEach(() => s3.stop());

  const expectGone = () => {
    expect(s3.keysOf(A)).toEqual([]);
    for (const t of ["documents", "pages", "chunks", "comparison_results", "extraction_jobs", "value_reports"]) expect(of(t, A), t).toEqual([]);
    expect(tables.sessions.find((r) => r.id === A)).toMatchObject({ status: "DELETED", context_json: {} });
    // the other session keeps its files and rows
    expect(s3.keysOf(B)).toHaveLength(2);
    expect(of("documents", B)).toHaveLength(2);
    expect(tables.sessions.find((r) => r.id === B)).toMatchObject({ status: "READY" });
  };

  it("deletes the files the rows name and a file no row names, then again as a no-op", async () => {
    s3.objects.set(KEY(A, "doc-9"), { bytes: new Uint8Array([37, 80, 68, 70]), type: "application/pdf" });
    expect(await deleteSessionData(A, s3Ports())).toEqual({ ok: true, documents: 2, objects: 3 });
    expectGone();
    expect(await deleteSessionData(A, s3Ports())).toEqual({ ok: true, documents: 0, objects: 0 });
    expectGone();
  });

  for (const [name, fail] of [
    ["S3 answers an error to a delete", () => void s3.failOnce.set("DeleteObject", 500)],
    ["S3 answers an error to the listing", () => void s3.failOnce.set("ListObjectsV2", 503)],
    ["access is refused", () => void s3.failOnce.set("DeleteObject", 403)],
  ] as [string, () => void][]) {
    it(`${name}: stays DELETING with the keys durable; the retry finishes`, async () => {
      fail();
      expect(await deleteSessionData(A, s3Ports())).toEqual({ ok: false, step: "objects", retryable: true });
      expect(tables.sessions.find((r) => r.id === A)?.status).toBe("DELETING");
      expect(of("documents", A).map((d) => d.object_key)).toEqual([KEY(A, "doc-1"), KEY(A, "doc-2")]);
      expect(await deleteSessionData(A, s3Ports())).toMatchObject({ ok: true });
      expectGone();
    });
  }

  it("a file S3 refuses inside a 200 answer is a failure, not a deletion", async () => {
    const extra = KEY(A, "doc-9"); // no row names it, so it goes with the bulk delete
    s3.objects.set(extra, { bytes: new Uint8Array([37, 80, 68, 70]), type: "application/pdf" });
    s3.refuseDelete.add(extra);
    expect(await deleteSessionData(A, s3Ports())).toEqual({ ok: false, step: "objects", retryable: true });
    expect(tables.sessions.find((r) => r.id === A)?.status).toBe("DELETING");
    expect(of("documents", A)).toHaveLength(2);
    s3.refuseDelete.clear();
    expect(await deleteSessionData(A, s3Ports())).toMatchObject({ ok: true });
    expectGone();
  });

  it("a missing bucket is a failure, not an empty session", async () => {
    s3.noBucket = true;
    expect(await deleteSessionData(A, s3Ports())).toEqual({ ok: false, step: "objects", retryable: true });
    expect(of("documents", A)).toHaveLength(2);
  });
});
