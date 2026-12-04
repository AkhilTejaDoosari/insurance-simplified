// D-076 follow-ups (a) and (b) against a LOCAL Supabase stack (Postgres + PostgREST +
// Storage, db/migrations applied and the bucket made by scripts/e2e-local-supabase.sh; CI
// e2e job). SKIPS (never fake-passes) unless SUPABASE_URL points at this machine and a
// bucket is set: a hosted project is never touched.
//
// Proves on real Storage:
// (a) the bucket refuses, through a one-time upload URL (the browser's path), a file that
//     is not application/pdf and a file over 20 MiB (MAX_FILE_BYTES), and takes a PDF;
// (b) a PUT that lands after its session was deleted is removed by the sweep's orphan pass
//     (Storage list + bulk delete), and deleteSessionData removes an object under the
//     session's prefix that no row names; another live session's object stays.
// Does NOT prove hosted Supabase (same Storage API; bucket settings per infra/README.md).
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { MAX_FILE_BYTES } from "@/app/lib/ingestion/limits";
import { deleteSessionData } from "@/app/lib/ops/session-deletion";
import { sweepOrphanObjects } from "@/app/lib/ops/session-objects";
import { getDefaultObjectStore, resetDefaultObjectStore, sessionObjectKeyFor, SupabaseStorageAdapter } from "@/app/lib/storage/objects";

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

const tag = randomUUID().slice(0, 8);
const GONE = `sess-obj-gone-${tag}`;
const LIVE = `sess-obj-live-${tag}`;
const LIMITS = `sess-obj-limits-${tag}`;
const SHA = "ab".padEnd(64, "2");
const LATE = "cd".padEnd(64, "3");
const PDF = new TextEncoder().encode("%PDF-1.4 synthetic test bytes, not an insurance document");

async function seed(s: string) {
  await rest("/rest/v1/sessions", {
    method: "POST",
    body: JSON.stringify({ id: s, status: "READY", capability_hash: "x".repeat(64), context_json: {} }),
  });
  const objectKey = sessionObjectKeyFor(s, "doc-1", SHA);
  await getDefaultObjectStore().put(objectKey, PDF);
  await rest("/rest/v1/documents", {
    method: "POST",
    body: JSON.stringify({ id: `${s}--doc-1`, owner_session: s, filename: "synthetic.pdf", sha256: SHA, object_key: objectKey }),
  });
  return objectKey;
}

const put = (signedUrl: string, body: Uint8Array, type: string) =>
  fetch(signedUrl, { method: "PUT", headers: { "content-type": type }, body: body as unknown as BodyInit });

describe.skipIf(!configured)("session objects on a local Supabase stack (D-076)", () => {
  afterAll(async () => {
    if (!configured) return;
    for (const s of [GONE, LIVE, LIMITS]) {
      await deleteSessionData(s).catch(() => undefined);
      await rest(`/rest/v1/sessions?id=eq.${s}`, { method: "DELETE" }).catch(() => {});
    }
    resetDefaultObjectStore();
  });

  it("(a) the bucket refuses a non-PDF and a file over 20 MiB through a one-time upload URL; a PDF goes in", async () => {
    resetDefaultObjectStore();
    const store = new SupabaseStorageAdapter();
    const text = await put(await store.signUpload(sessionObjectKeyFor(LIMITS, "doc-1", SHA)), PDF, "text/plain");
    expect(text.ok).toBe(false);
    expect(await store.exists(sessionObjectKeyFor(LIMITS, "doc-1", SHA))).toBe(false);

    const big = new Uint8Array(MAX_FILE_BYTES + 1);
    big.set(PDF);
    const large = await put(await store.signUpload(sessionObjectKeyFor(LIMITS, "doc-2", SHA)), big, "application/pdf");
    expect(large.ok).toBe(false);
    expect(await store.exists(sessionObjectKeyFor(LIMITS, "doc-2", SHA))).toBe(false);

    const ok = await put(await store.signUpload(sessionObjectKeyFor(LIMITS, "doc-3", SHA)), PDF, "application/pdf");
    expect(ok.ok).toBe(true);
    expect(await store.exists(sessionObjectKeyFor(LIMITS, "doc-3", SHA))).toBe(true);
  });

  it("(b) a PUT that lands after its session was deleted is removed by the sweep; a live session stays", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    resetDefaultObjectStore();
    const store = getDefaultObjectStore() as SupabaseStorageAdapter;
    await seed(GONE);
    const live = await seed(LIVE);
    const lateKey = sessionObjectKeyFor(GONE, "doc-2", LATE);
    const signed = await store.signUpload(lateKey); // "start" signed it; the user's PUT is slow

    expect(await deleteSessionData(GONE)).toMatchObject({ ok: true, documents: 1 });
    expect((await put(signed, PDF, "application/pdf")).ok).toBe(true); // lands after the deletion
    expect(await store.exists(lateKey)).toBe(true);

    const swept = await sweepOrphanObjects();
    expect(swept.folders).toBeGreaterThanOrEqual(1);
    expect(await store.exists(lateKey)).toBe(false);
    expect(await store.exists(live)).toBe(true);
  });

  it("(b) deleteSessionData removes an object under the session's prefix that no row names", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    resetDefaultObjectStore();
    const store = getDefaultObjectStore();
    const unnamed = sessionObjectKeyFor(LIVE, "doc-9", LATE);
    await store.put(unnamed, PDF);
    expect(await deleteSessionData(LIVE)).toEqual({ ok: true, documents: 1, objects: 2 });
    expect(await store.exists(unnamed)).toBe(false);
    expect(await store.exists(sessionObjectKeyFor(LIVE, "doc-1", SHA))).toBe(false);
  });
});
