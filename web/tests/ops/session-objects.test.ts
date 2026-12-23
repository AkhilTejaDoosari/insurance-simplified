// D-076 follow-up (b): every object under a session's `sessions/<id>/` prefix is deleted,
// not only the keys its `documents` rows name. A browser PUT to a one-time upload URL (valid
// 2 hours) can land after its session was refused and deleted; no row names that object.
//
// Proves, against the in-memory PostgREST and object store (fake-supabase.ts):
// - deleteSessionData also removes an unnamed object under the session's prefix, never
//   another session's;
// - the hourly sweep removes objects under the prefix of a DELETED session (the late PUT)
//   and of a folder no session row owns, and keeps a live session's objects (any status but
//   DELETED, younger than 24 hours);
// - a failing prefix clean-up makes the sweep answer failed (503 from the route) and the next
//   run finishes it; logs carry counts only;
// - the local disk store (development) supports the same prefix operations.
// Real Supabase Storage (list + bulk delete): session-objects.db.test.ts.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteSessionData } from "@/app/lib/ops/session-deletion";
import { expireSessions } from "@/app/lib/ops/session-expiry";
import { prefixObjectsFor, sweepOrphanObjects } from "@/app/lib/ops/session-objects";
import {
  LocalFileObjectStore,
  resetDefaultObjectStore,
  sessionObjectKeyFor,
  setDefaultObjectStore,
  type ObjectStore,
} from "@/app/lib/storage/objects";
import { FakeS3 } from "../unit/helpers/fake-s3";
import { fakePostgrest, MemoryObjects, type Tables } from "./fake-supabase";

const HOUR = 60 * 60 * 1000;
const SHA = "ef".padEnd(64, "0");
const LATE = "9a".padEnd(64, "1");
const PDF = new Uint8Array([37, 80, 68, 70]);
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

let tables: Tables;
let objects: MemoryObjects;
let failures: Set<string>;
const saved = { ...process.env };

function addSession(s: string, ageMs: number, status = "READY", withRow = true) {
  tables.sessions.push({ id: s, status, context_json: {}, created_at: iso(ageMs), updated_at: iso(ageMs), deleted_at: status === "DELETED" ? iso(ageMs) : null });
  const key = sessionObjectKeyFor(s, "doc-1", SHA);
  if (withRow) tables.documents.push({ id: `${s}--doc-1`, owner_session: s, object_key: key, uploaded_at: iso(ageMs), sha256: SHA });
  void objects.put(key, PDF);
  return key;
}

beforeEach(() => {
  Object.assign(process.env, { SUPABASE_URL: "https://supabase.example", SUPABASE_SECRET_KEY: "test-secret", SUPABASE_STORAGE_BUCKET: "test-bucket" });
  tables = { sessions: [], documents: [], pages: [], chunks: [], comparison_results: [], extraction_jobs: [] };
  objects = new MemoryObjects();
  setDefaultObjectStore(objects);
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

describe("deleteSessionData deletes the whole sessions/<id>/ prefix", () => {
  it("removes an object no documents row names, and only this session's", async () => {
    addSession("sess-a", HOUR);
    const other = addSession("sess-b", HOUR);
    const unnamed = sessionObjectKeyFor("sess-a", "doc-2", LATE); // e.g. a PUT whose row a refusal already removed
    await objects.put(unnamed, PDF);

    expect(await deleteSessionData("sess-a")).toEqual({ ok: true, documents: 1, objects: 2 });
    expect(objects.keysOf("sess-a")).toEqual([]);
    expect(objects.keysOf("sess-b")).toEqual([other]);
  });

  it("a failing prefix clean-up stops at the objects step, stays DELETING, and a retry finishes", async () => {
    addSession("sess-a", HOUR);
    await objects.put(sessionObjectKeyFor("sess-a", "doc-2", LATE), PDF);
    objects.failRemoves = 1;
    expect(await deleteSessionData("sess-a")).toEqual({ ok: false, step: "objects", retryable: true });
    expect(tables.sessions[0].status).toBe("DELETING");
    expect(await deleteSessionData("sess-a")).toMatchObject({ ok: true });
    expect(objects.keysOf("sess-a")).toEqual([]);
  });
});

describe("the hourly sweep removes objects that land after their session was deleted", () => {
  it("deletes a late PUT under a DELETED session and a folder without a session row; keeps live sessions", async () => {
    addSession("sess-gone", 3 * HOUR, "DELETED", false);
    const late = sessionObjectKeyFor("sess-gone", "doc-1", LATE);
    await objects.put(late, PDF); // the browser PUT that arrived after the deletion
    await objects.put(sessionObjectKeyFor("sess-norow", "doc-1", LATE), PDF);
    const live = addSession("sess-live", 1 * HOUR, "READY");
    const draft = addSession("sess-draft", 1 * HOUR, "DRAFT"); // a direct upload in progress
    const deleting = addSession("sess-deleting", 1 * HOUR, "DELETING");
    tables.sessions.find((r) => r.id === "sess-deleting")!.updated_at = iso(60_000); // in flight

    const run = await expireSessions();
    expect(run).toEqual({ found: 0, deleted: 0, failed: 0, more: false });
    expect(objects.keysOf("sess-gone")).toEqual([]);
    expect(objects.keysOf("sess-norow")).toEqual([]);
    expect(objects.keysOf("sess-live")).toEqual([live]);
    expect(objects.keysOf("sess-draft")).toEqual([draft]);
    expect(objects.keysOf("sess-deleting")).toEqual([deleting]);

    const logged = vi.mocked(console.warn).mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain('"event":"session.orphan_objects"');
    expect(logged).toContain('"folders":2,"objects":3'); // sess-gone: 2 (its PDF + the late PUT), sess-norow: 1
    expect(logged).not.toContain("sess-gone");
    expect(logged).not.toContain("sess-norow");
  });

  it("an expired session's late object goes with the session in the same run", async () => {
    addSession("sess-old", 25 * HOUR);
    await objects.put(sessionObjectKeyFor("sess-old", "doc-9", LATE), PDF);
    expect(await expireSessions()).toEqual({ found: 1, deleted: 1, failed: 0, more: false });
    expect(objects.keysOf("sess-old")).toEqual([]);
  });

  it("a failing orphan clean-up counts as a failure (the route answers 503) and the next run finishes it", async () => {
    addSession("sess-gone", 3 * HOUR, "DELETED", false);
    objects.failRemoves = 1;
    expect(await expireSessions()).toEqual({ found: 0, deleted: 0, failed: 1, more: false });
    expect(objects.keysOf("sess-gone")).toHaveLength(1);
    expect(await expireSessions()).toEqual({ found: 0, deleted: 0, failed: 0, more: false });
    expect(objects.keysOf("sess-gone")).toEqual([]);
  });

  it("a failing session lookup deletes nothing and counts as a failure", async () => {
    addSession("sess-gone", 3 * HOUR, "DELETED", false);
    const run = await sweepOrphanObjects({ fetchImpl: async () => new Response("", { status: 500 }) }).catch((e: Error) => e);
    expect(run).toBeInstanceOf(Error);
    expect(objects.keysOf("sess-gone")).toHaveLength(1);
  });

  it("removes at most `limit` orphan folders per run; the next run takes the rest", async () => {
    for (const n of [1, 2, 3]) {
      addSession(`sess-gone-${n}`, 3 * HOUR, "DELETED", false);
    }
    expect(await sweepOrphanObjects({ limit: 2 })).toEqual({ folders: 2, objects: 2 });
    expect(await sweepOrphanObjects({ limit: 2 })).toEqual({ folders: 1, objects: 1 });
    expect(await sweepOrphanObjects({ limit: 2 })).toEqual({ folders: 0, objects: 0 });
  });

  it("ignores folder names that are not opaque session ids", async () => {
    objects.objects.set("sessions/../x/documents/d/ab/k.pdf", PDF);
    expect(await sweepOrphanObjects()).toEqual({ folders: 0, objects: 0 });
    expect(objects.objects.size).toBe(1);
  });
});

describe("prefix operations per store", () => {
  it("an object store without prefix operations gets none (deletion still works by key)", async () => {
    const plain: ObjectStore = { put: async () => {}, get: async () => undefined, exists: async () => false, delete: async () => false };
    expect(prefixObjectsFor(plain)).toBeNull();
  });

  it("the local disk store (development) lists folders and keys and removes them", async () => {
    mkdirSync(join(process.cwd(), "data"), { recursive: true });
    const dir = mkdtempSync(join(process.cwd(), "data", ".test-scratch-"));
    try {
      const store = new LocalFileObjectStore(dir);
      const a = sessionObjectKeyFor("sess-x", "doc-1", SHA);
      const b = sessionObjectKeyFor("sess-x", "doc-2", LATE);
      const c = sessionObjectKeyFor("sess-y", "doc-1", SHA);
      for (const k of [a, b, c]) await store.put(k, PDF);
      const p = prefixObjectsFor(store)!;
      expect((await p.folders("sessions", 100)).sort()).toEqual(["sess-x", "sess-y"]);
      expect((await p.keys("sessions/sess-x")).sort()).toEqual([a, b].sort());
      expect(await p.remove([a, b])).toBe(2);
      expect(await p.keys("sessions/sess-x")).toEqual([]);
      expect(await store.exists(c)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// 002 T016: the prefix deletion and the hourly sweep with S3 as the store (the real adapter and AWS
// SDK against a local fake S3 server).
describe("with S3 chosen", () => {
  let s3: FakeS3;
  const file = { bytes: PDF, type: "application/pdf" };
  function addS3Session(s: string, ageMs: number, status = "READY", withRow = true) {
    const key = addSession(s, ageMs, status, withRow);
    s3.objects.set(key, file);
    return key;
  }
  beforeEach(async () => {
    s3 = await FakeS3.start();
    setDefaultObjectStore(s3.store());
  });
  afterEach(() => s3.stop());

  it("the store brings its own prefix operations", () => {
    const store = s3.store();
    expect(prefixObjectsFor(store)).toBe(store);
  });

  it("closing a session removes an object no row names, and only this session's", async () => {
    addS3Session("sess-a", HOUR);
    const other = addS3Session("sess-ab", HOUR); // an id that starts with the other one's
    s3.objects.set(sessionObjectKeyFor("sess-a", "doc-2", LATE), file);
    expect(await deleteSessionData("sess-a")).toEqual({ ok: true, documents: 1, objects: 2 });
    expect([...s3.objects.keys()]).toEqual([other]);
  });

  it("the sweep empties deleted and unknown sessions, keeps live ones and never touches the sample", async () => {
    addS3Session("sess-gone", 3 * HOUR, "DELETED", false);
    s3.objects.set(sessionObjectKeyFor("sess-gone", "doc-1", LATE), file); // a PUT that landed after the deletion
    s3.objects.set(sessionObjectKeyFor("sess-norow", "doc-1", LATE), file);
    s3.objects.set("samples/v1/template.json", { bytes: PDF, type: "application/json" });
    const live = addS3Session("sess-live", HOUR);
    const draft = addS3Session("sess-draft", HOUR, "DRAFT");
    expect(await expireSessions()).toEqual({ found: 0, deleted: 0, failed: 0, more: false });
    expect([...s3.objects.keys()].sort()).toEqual([live, draft, "samples/v1/template.json"].sort());
    const logged = vi.mocked(console.warn).mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain('"folders":2,"objects":3');
    expect(logged).not.toMatch(/sess-gone|sess-norow/);
  });

  it("a refused delete counts as a failure and the next run finishes it", async () => {
    const key = addS3Session("sess-gone", 3 * HOUR, "DELETED", false);
    s3.refuseDelete.add(key);
    expect(await expireSessions()).toEqual({ found: 0, deleted: 0, failed: 1, more: false });
    expect(s3.keysOf("sess-gone")).toEqual([key]);
    s3.refuseDelete.clear();
    expect(await expireSessions()).toEqual({ found: 0, deleted: 0, failed: 0, more: false });
    expect(s3.objects.size).toBe(0);
  });

  it("a failing listing counts as a failure and deletes nothing", async () => {
    addS3Session("sess-gone", 3 * HOUR, "DELETED", false);
    s3.failStatus = 503;
    expect(await expireSessions()).toMatchObject({ failed: 1 });
    expect(s3.objects.size).toBe(1);
  });
});
