// The sample comparison's read-only TEMPLATE (owner order 2026-12-04, demo-first): public
// plan PDFs and their saved engine results, written once at deploy time by
// scripts/seed-demo/seed.ts, read by POST /api/sample to make a brand-new normal session.
//
// Where it lives: the app's own private bucket, under `samples/<set>/` - OUTSIDE `sessions/`,
// so neither session deletion (deleteSessionData: keys from a session's own rows, then that
// session's `sessions/<id>/` prefix) nor the hourly sweep (folders under `sessions/` only)
// ever touches it. A visitor never reads these keys: /api/sample COPIES each PDF into the
// new session's own `sessions/<id>/documents/...` key (Storage server-side copy, no bytes
// through the function) and every later read goes through that session's rows.
//
//   samples/<set>/documents/<sha256>.pdf   application/pdf   (create-only, content-addressed)
//   samples/<set>/template.json            application/json  (the template, see app/lib/samples)
//
// The bucket must accept application/json for template.json (seed.ts checks and stops,
// naming the setting; owner/lane D). Same transport as objects.ts: plain fetch, service key,
// server only, never a public or signed download URL. Errors carry an operation and status,
// never a key, URL or body.

import {
  getDefaultObjectStore,
  isObjectKey,
  isObjectStoreConfigured,
  isSha256Hex,
  objectStoreProvider,
  resolveSupabaseStorageConfig,
  type SupabaseStorageConfig,
} from "@/app/lib/storage/objects";
import { S3ObjectStore } from "@/app/lib/storage/s3-objects";

/** The one sample set the app offers. */
export const SAMPLE_SET = "v1";
export const SAMPLES_FOLDER = `samples/${SAMPLE_SET}`;
export const SAMPLE_TEMPLATE_KEY = `${SAMPLES_FOLDER}/template.json`;

export function samplePdfKey(sha256: string): string {
  if (!isSha256Hex(sha256)) throw new Error("samplePdfKey: sha256 must be 64-char lowercase hex");
  return `${SAMPLES_FOLDER}/documents/${sha256}.pdf`;
}

const SAMPLE_KEY_PATTERN = /^samples\/[a-z0-9][a-z0-9-]{0,31}\/(?:documents\/[0-9a-f]{64}\.pdf|template\.json)$/;
export function isSampleObjectKey(value: unknown): value is string {
  return typeof value === "string" && SAMPLE_KEY_PATTERN.test(value);
}

export class SampleStoreError extends Error {
  readonly status?: number;
  constructor(operation: string, status?: number) {
    super(`sample objects ${operation} failed${status ? ` with status ${status}` : ""}`);
    this.name = "SampleStoreError";
    this.status = status;
  }
}

/** What the sample route and the seed need from Storage (fakes in tests). */
export interface SampleObjectStore {
  /** The template's bytes, or undefined when nothing was seeded. */
  getTemplate(): Promise<Uint8Array | undefined>;
  /** Write (or replace) the template. */
  putTemplate(bytes: Uint8Array): Promise<void>;
  /** A sample PDF's bytes, or undefined when absent. */
  getPdf(key: string): Promise<Uint8Array | undefined>;
  /** Create a sample PDF (never overwrites). */
  putPdf(key: string, bytes: Uint8Array): Promise<void>;
  /** Server-side copy of a sample PDF to a session-owned key (`sessions/<id>/documents/...`). */
  copyToSession(sampleKey: string, sessionKey: string): Promise<void>;
  /** Every object key under SAMPLES_FOLDER. */
  listKeys(): Promise<string[]>;
  /** Delete exactly these sample keys. */
  remove(keys: string[]): Promise<number>;
}

function requireSampleKey(key: unknown): string {
  if (!isSampleObjectKey(key)) throw new SampleStoreError("key check");
  return key;
}

/** The sample in the store OBJECT_STORE_PROVIDER names (the same one the sessions use: the copy is
 *  made inside it). Null = that store is not configured; never another one instead. */
export function resolveSampleObjects(): SampleObjectStore | null {
  if (!isObjectStoreConfigured()) return null;
  if (objectStoreProvider() !== "s3") return supabaseSampleObjects();
  const store = getDefaultObjectStore();
  return store instanceof S3ObjectStore ? store.samples() : null;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Supabase Storage over REST (service key). Null config = not configured. */
export function supabaseSampleObjects(
  config: SupabaseStorageConfig | null = resolveSupabaseStorageConfig(),
  fetchImpl: FetchLike = (i, n) => fetch(i, n),
): SampleObjectStore | null {
  if (!config) return null;
  const auth = { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}` };
  const bucket = encodeURIComponent(config.bucket);
  const objectUrl = (key: string) => `${config.url}/storage/v1/object/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const call = async (operation: string, url: string, init: RequestInit): Promise<Response> => {
    try {
      return await fetchImpl(url, { ...init, cache: "no-store" });
    } catch {
      throw new SampleStoreError(operation);
    }
  };
  async function get(key: string): Promise<Uint8Array | undefined> {
    const res = await call("get", objectUrl(requireSampleKey(key)), { headers: auth });
    if (res.status === 404) return undefined;
    if (res.status === 400 && (await res.clone().text().catch(() => "")).includes("NoSuchKey")) return undefined;
    if (!res.ok) throw new SampleStoreError("get", res.status);
    return new Uint8Array(await res.arrayBuffer());
  }
  async function put(key: string, bytes: Uint8Array, contentType: string, upsert: boolean): Promise<void> {
    const res = await call("put", objectUrl(requireSampleKey(key)), {
      method: "POST",
      headers: { ...auth, "content-type": contentType, "x-upsert": upsert ? "true" : "false" },
      body: new Uint8Array(bytes) as unknown as BodyInit,
    });
    if (!res.ok) throw new SampleStoreError("put", res.status);
  }
  return {
    getTemplate: () => get(SAMPLE_TEMPLATE_KEY),
    putTemplate: (bytes) => put(SAMPLE_TEMPLATE_KEY, bytes, "application/json", true),
    getPdf: (key) => get(key),
    putPdf: (key, bytes) => put(key, bytes, "application/pdf", false),
    async copyToSession(sampleKey, sessionKey) {
      const source = requireSampleKey(sampleKey);
      if (!source.endsWith(".pdf") || !isObjectKey(sessionKey) || !sessionKey.startsWith("sessions/")) {
        throw new SampleStoreError("copy key check");
      }
      const res = await call("copy", `${config.url}/storage/v1/object/copy`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ bucketId: config.bucket, sourceKey: source, destinationKey: sessionKey }),
      });
      if (!res.ok) throw new SampleStoreError("copy", res.status);
    },
    async listKeys() {
      const keys: string[] = [];
      const pending = [SAMPLES_FOLDER];
      while (pending.length) {
        const dir = pending.shift()!;
        const res = await call("list", `${config.url}/storage/v1/object/list/${bucket}`, {
          method: "POST",
          headers: { ...auth, "content-type": "application/json" },
          body: JSON.stringify({ prefix: dir, limit: 1000, offset: 0, sortBy: { column: "name", order: "asc" } }),
        });
        if (!res.ok) throw new SampleStoreError("list", res.status);
        const entries = (await res.json().catch(() => null)) as { name?: unknown; id?: unknown }[] | null;
        if (!Array.isArray(entries)) throw new SampleStoreError("list");
        for (const e of entries) {
          if (typeof e.name !== "string" || !e.name || e.name.includes("/") || e.name.startsWith(".")) continue;
          if (e.id === null || e.id === undefined) pending.push(`${dir}/${e.name}`);
          else keys.push(`${dir}/${e.name}`);
        }
        if (keys.length + pending.length > 1000) throw new SampleStoreError("list (too many)");
      }
      return keys;
    },
    async remove(keys) {
      if (!keys.length) return 0;
      const valid = keys.map(requireSampleKey);
      const res = await call("remove", `${config.url}/storage/v1/object/${bucket}`, {
        method: "DELETE",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ prefixes: valid }),
      });
      if (!res.ok) throw new SampleStoreError("remove", res.status);
      const deleted = (await res.json().catch(() => null)) as unknown[] | null;
      return Array.isArray(deleted) ? deleted.length : 0;
    },
  };
}
