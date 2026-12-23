// P3-A durable object-storage adapter: persistent PDF bytes behind a
// provider-neutral seam. ADDITIVE ONLY — session-temp files
// (app/lib/session.ts saveDocumentFile/readDocumentFile) are untouched and
// remain the fallback; nothing in the verifier/refusal/provenance path or
// the PDF.js viewer changes.
//
// DURABILITY GAP: session files live under os.tmpdir() and do not survive
// process restarts / tmp eviction. This module stores ORIGINAL bytes in a
// durable object store (local directory by default, Supabase Storage when
// configured, S3 when OBJECT_STORE_PROVIDER=s3: s3-objects.ts) keyed by content hash, while the DB/session metadata stays
// authoritative for object_key + sha256.
//
// TRANSPORT: no new vendor — Supabase is already the chosen platform, so the
// Supabase adapter talks Storage over plain fetch (same pattern as the PostgREST
// calls in app/lib/rag/persist-session.ts). No Supabase SDK,
// no `pg` dependency.
//
// LAZINESS: importing this module never touches the network, the filesystem,
// or the environment. Credentials/directories resolve at call time; without
// SUPABASE_URL / SUPABASE_SECRET_KEY / SUPABASE_STORAGE_BUCKET the factory
// falls back to the local store (unit tests assert this). No secrets in code.
//
// BUCKETS ARE NEVER PUBLIC: the Supabase adapter uses the secret key
// server-side only and never generates public URLs — reads go through the
// authenticated app route (app/api/document/...), never a public bucket URL.

import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { requireScopeId } from "@/app/lib/rag/ownership";
import { resolveS3Config, S3ObjectStore, type SignedUpload } from "@/app/lib/storage/s3-objects";

// ------------------------------------------------------------------ hashing
/** Full lowercase hex sha256 of raw bytes (DB `documents.sha256` format). */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** True for a 64-char lowercase hex sha256. */
export function isSha256Hex(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

/**
 * Legacy content-addressed key derived only from the document sha256.
 * New session-owned uploads use `sessionObjectKeyFor` so cleanup cannot remove
 * another session's reference to the same PDF.
 */
export function objectKeyFor(sha256: string): string {
  if (!isSha256Hex(sha256)) {
    throw new Error("objectKeyFor: sha256 must be 64-char lowercase hex");
  }
  return `docs/${sha256.slice(0, 2)}/${sha256}.pdf`;
}

/** Session/document-owned key: identical bytes never share cleanup ownership. */
export function sessionObjectKeyFor(sessionId: string, documentId: string, sha256: string): string {
  const scope = requireScopeId(sessionId, "sessionObjectKeyFor");
  if (!/^[A-Za-z0-9][A-Za-z0-9-_]{0,127}$/.test(documentId)) {
    throw new Error("sessionObjectKeyFor: invalid documentId");
  }
  if (!isSha256Hex(sha256)) {
    throw new Error("sessionObjectKeyFor: sha256 must be 64-char lowercase hex");
  }
  return `sessions/${scope}/documents/${documentId}/${sha256.slice(0, 2)}/${sha256}.pdf`;
}

/** True for legacy keys or keys derived for one opaque session. */
const OBJECT_KEY_PATTERN = /^(?:docs\/[0-9a-f]{2}|sessions\/[A-Za-z0-9][A-Za-z0-9-_]{0,127}\/documents\/[A-Za-z0-9][A-Za-z0-9-_]{0,127}\/[0-9a-f]{2})\/[0-9a-f]{64}\.pdf$/;
export function isObjectKey(value: unknown): value is string {
  return typeof value === "string" && OBJECT_KEY_PATTERN.test(value);
}

function requireObjectKey(key: unknown, caller: string): string {
  if (!isObjectKey(key)) {
    throw new Error(`${caller}: invalid object key`);
  }
  return key;
}

/** True for `sessions` or one session's folder: the only places the prefix operations work. */
export function isSessionPrefix(value: unknown): value is string {
  return typeof value === "string" && /^sessions(?:\/[A-Za-z0-9][A-Za-z0-9-_]{0,127})?$/.test(value);
}

/** True for any file in one session's folder, also one no row names (the sweep deletes those too). */
export function isSessionFileKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^sessions\/[A-Za-z0-9][A-Za-z0-9-_]{0,127}\/./.test(value)) return false;
  return value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

function requireSessionOwnedKey(scope: string, key: string, caller: string): string {
  const valid = requireObjectKey(key, caller);
  const match = valid.match(/^sessions\/([^/]+)\//);
  if (match && match[1] !== scope) {
    throw new Error(`${caller}: object key is outside the authorized session`);
  }
  return valid;
}

// -------------------------------------------------------------------- seam
/** A store operation failed. Names the operation and status only: never a key, address or body. */
export class ObjectStoreError extends Error {
  readonly status?: number;
  readonly code?: string;
  constructor(operation: string, detail: { status?: number; code?: string } = {}) {
    super(`${operation} failed${detail.status ? ` with status ${detail.status}` : ""}`);
    this.name = "ObjectStoreError";
    this.status = detail.status;
    this.code = detail.code;
  }
}

/** Provider-neutral durable byte store for ORIGINAL PDF bytes. */
export interface ObjectStore {
  /** Create bytes only when absent; an existing object must never be overwritten. */
  put(key: string, bytes: Uint8Array): Promise<void>;
  /** Fetch bytes, or undefined when the object does not exist. */
  get(key: string): Promise<Uint8Array | undefined>;
  /** True when the object exists. */
  exists(key: string): Promise<boolean>;
  /** Remove the object; missing keys are a no-op (returns false). */
  delete(key: string): Promise<boolean>;
}

// ------------------------------------------------------- local file store
/** Node's own file errors hold the path, and the path holds the key. */
function localError(operation: string, err: unknown): ObjectStoreError {
  return new ObjectStoreError(`LocalFileObjectStore.${operation}`, { code: (err as NodeJS.ErrnoException)?.code });
}

/**
 * Durable local directory store. Root resolves (in order) from:
 *   1. explicit `dir` constructor option (tests),
 *   2. `OBJECT_STORE_DIR` env (call time, never import time),
 *   3. `<cwd>/data/object-store` (persistent repo data dir).
 *
 * NEVER os.tmpdir(): constructor throws when the resolved root lives inside
 * the system temp directory, so a `/tmp` configuration fails closed instead
 * of silently re-creating the durability gap.
 */
export class LocalFileObjectStore implements ObjectStore {
  private readonly dir: string;

  constructor(dir?: string) {
    const root = resolve(dir ?? process.env.OBJECT_STORE_DIR ?? join(process.cwd(), "data", "object-store"));
    const tmp = resolve(tmpdir());
    if (root === tmp || root.startsWith(tmp + sep)) {
      throw new Error(
        `LocalFileObjectStore: refusing tmp-backed root ${root} — ` +
          "object storage must be durable (outside os.tmpdir())",
      );
    }
    this.dir = root;
  }

  /** Resolved root (tests / diagnostics; no secrets). */
  get rootDir(): string {
    return this.dir;
  }

  private pathFor(key: string, caller: string): string {
    const valid = requireObjectKey(key, caller);
    const full = resolve(join(this.dir, ...valid.split("/")));
    const rel = relative(this.dir, full);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      throw new Error(`${caller}: object key escapes store root`);
    }
    return full;
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    const full = this.pathFor(key, "LocalFileObjectStore.put");
    try {
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, bytes, { flag: "wx" });
    } catch (err) {
      throw localError("put", err);
    }
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    const { readFile } = await import("node:fs/promises");
    const full = this.pathFor(key, "LocalFileObjectStore.get");
    let buf: Buffer;
    try {
      buf = await readFile(full);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
      throw localError("get", err);
    }
    return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  }

  async exists(key: string): Promise<boolean> {
    return (await this.get(key)) !== undefined;
  }

  async delete(key: string): Promise<boolean> {
    const { unlink } = await import("node:fs/promises");
    const full = this.pathFor(key, "LocalFileObjectStore.delete");
    try {
      await unlink(full);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return false;
      throw localError("delete", err);
    }
  }
}

// ------------------------------------------------- supabase storage adapter
/** Thrown when Supabase Storage is invoked without full configuration. */
export class SupabaseStorageUnconfiguredError extends Error {
  constructor() {
    super(
      "SupabaseStorageAdapter: SUPABASE_URL, SUPABASE_SECRET_KEY and " +
        "SUPABASE_STORAGE_BUCKET are all required — falling back to local storage",
    );
    this.name = "SupabaseStorageUnconfiguredError";
  }
}

export interface SupabaseStorageConfig {
  url: string;
  serviceKey: string;
  bucket: string;
}

/** Null when unconfigured — the honest-skip/fallback signal. Lazy: call, don't cache at import. */
export function resolveSupabaseStorageConfig(env: NodeJS.ProcessEnv = process.env): SupabaseStorageConfig | null {
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_KEY;
  const bucket = env.SUPABASE_STORAGE_BUCKET;
  if (!url || !serviceKey || !bucket) return null;
  return { url: url.replace(/\/$/, ""), serviceKey, bucket };
}

export function isSupabaseStorageConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveSupabaseStorageConfig(env) !== null;
}

function storageHeaders(config: SupabaseStorageConfig): Record<string, string> {
  return {
    apikey: config.serviceKey,
    authorization: `Bearer ${config.serviceKey}`,
  };
}

/**
 * Supabase Storage reports a missing object as HTTP 400 with a
 * `NoSuchKey` payload (not HTTP 404) on the download endpoint. Treat only
 * that precise shape as "missing" — any other 400 still throws.
 */
async function isMissingObject(res: Response): Promise<boolean> {
  try {
    const body = await res.clone().text();
    return body.includes("NoSuchKey");
  } catch {
    return false;
  }
}

/**
 * Supabase Storage adapter over plain fetch (no SDK). Bucket MUST stay
 * private — this adapter never creates public URLs or signed download URLs;
 * bytes are served to authorized callers only via the app document route.
 * The one signed URL it makes is a write-once UPLOAD URL for a key the
 * session's `documents` row already names (owner §4 #68, `signUpload`).
 * Importing this module never throws when unconfigured; methods throw
 * SupabaseStorageUnconfiguredError (callers treat that as local-fallback).
 */
export class SupabaseStorageAdapter implements ObjectStore {
  private readonly injectedConfig?: SupabaseStorageConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: { config?: SupabaseStorageConfig; fetchImpl?: typeof fetch } = {}) {
    this.injectedConfig = opts.config;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private config(): SupabaseStorageConfig {
    if (this.injectedConfig) return this.injectedConfig;
    const resolved = resolveSupabaseStorageConfig();
    if (!resolved) throw new SupabaseStorageUnconfiguredError();
    return resolved;
  }

  /** fetch's own error can hold the address: only the operation is passed on. */
  private async call(operation: string, url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(url, init);
    } catch {
      throw new ObjectStoreError(`SupabaseStorageAdapter.${operation}`);
    }
  }

  private objectPath(key: string): { config: SupabaseStorageConfig; path: string } {
    const valid = requireObjectKey(key, "SupabaseStorageAdapter");
    const config = this.config();
    return {
      config,
      path: `/storage/v1/object/${encodeURIComponent(config.bucket)}/${valid
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`,
    };
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const { config, path } = this.objectPath(key);
    const body = new Uint8Array(bytes);
    const res = await this.call("put", `${config.url}${path}`, {
      method: "POST",
      headers: {
        ...storageHeaders(config),
        "content-type": "application/pdf",
        "x-upsert": "false",
      },
      body: body as unknown as BodyInit,
    });
    if (!res.ok) {
      throw new ObjectStoreError("SupabaseStorageAdapter.put", { status: res.status });
    }
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    const { config, path } = this.objectPath(key);
    const res = await this.call("get", `${config.url}${path}`, {
      headers: storageHeaders(config),
    });
    if (res.status === 404) return undefined;
    if (res.status === 400 && (await isMissingObject(res))) return undefined;
    if (!res.ok) {
      throw new ObjectStoreError("SupabaseStorageAdapter.get", { status: res.status });
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  async exists(key: string): Promise<boolean> {
    return (await this.get(key)) !== undefined;
  }

  /**
   * A one-time upload URL for exactly this key (Supabase `createSignedUploadUrl`, REST
   * `POST /storage/v1/object/upload/sign/{bucket}/{path}`): valid 2 hours, write-once
   * (no upsert: an existing object is never overwritten), bound to this path. Owner §4 #68:
   * the browser sends the PDF straight to Storage, never through a function body. The URL
   * holds a token: it is returned to the uploader only, never logged.
   */
  async signUpload(key: string): Promise<string> {
    const valid = requireObjectKey(key, "SupabaseStorageAdapter.signUpload");
    const config = this.config();
    const path = `/storage/v1/object/upload/sign/${encodeURIComponent(config.bucket)}/${valid
      .split("/")
      .map(encodeURIComponent)
      .join("/")}`;
    const res = await this.call("signUpload", `${config.url}${path}`, {
      method: "POST",
      headers: { ...storageHeaders(config), "content-type": "application/json" },
      body: "{}",
    });
    if (!res.ok) throw new ObjectStoreError("SupabaseStorageAdapter.signUpload", { status: res.status });
    const url = ((await res.json()) as { url?: unknown }).url;
    if (typeof url !== "string" || !url.startsWith("/object/upload/sign/")) {
      throw new Error("SupabaseStorageAdapter.signUpload: unexpected answer");
    }
    return `${config.url}/storage/v1${url}`;
  }

  /** The object's bytes as a stream (undefined when missing): the document route passes it
   *  on without holding the whole PDF (owner §4 #68, response size). */
  async stream(key: string): Promise<ReadableStream<Uint8Array> | undefined> {
    const { config, path } = this.objectPath(key);
    const res = await this.call("stream", `${config.url}${path}`, { headers: storageHeaders(config) });
    if (res.status === 404) return undefined;
    if (res.status === 400 && (await isMissingObject(res))) return undefined;
    if (!res.ok || !res.body) {
      throw new ObjectStoreError("SupabaseStorageAdapter.stream", { status: res.status });
    }
    return res.body;
  }

  async delete(key: string): Promise<boolean> {
    const { config, path } = this.objectPath(key);
    const res = await this.call("delete", `${config.url}${path}`, {
      method: "DELETE",
      headers: storageHeaders(config),
    });
    if (res.status === 404) return false;
    if (res.status === 400 && (await isMissingObject(res))) return false;
    if (!res.ok) {
      throw new ObjectStoreError("SupabaseStorageAdapter.delete", { status: res.status });
    }
    return true;
  }
}

// ---------------------------------------------------------------- factory
let defaultStore: ObjectStore | undefined;

/** What OBJECT_STORE_PROVIDER says. Anything but the two known names is "unknown", never a guess. */
export function objectStoreProvider(env: NodeJS.ProcessEnv = process.env): "s3" | "supabase" | "unset" | "unknown" {
  const value = env.OBJECT_STORE_PROVIDER;
  if (!value) return "unset";
  return value === "s3" || value === "supabase" ? value : "unknown";
}

/** True when the chosen durable store has every name it needs; uploads answer 503 otherwise. */
export function isObjectStoreConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  switch (objectStoreProvider(env)) {
    case "s3":
      return resolveS3Config(env) !== null;
    case "unknown":
      return false;
    default:
      return isSupabaseStorageConfigured(env);
  }
}

/** A store was named in OBJECT_STORE_PROVIDER and cannot be used: never replaced by another one. */
export class ObjectStoreChoiceError extends Error {
  constructor() {
    super("OBJECT_STORE_PROVIDER names a store that is unknown or not fully configured");
    this.name = "ObjectStoreChoiceError";
  }
}

/**
 * The store OBJECT_STORE_PROVIDER names, or an error when it cannot be used (no silent change to
 * another store). Unset: Supabase Storage ONLY when SUPABASE_URL + SERVICE_KEY +
 * SUPABASE_STORAGE_BUCKET are all set, otherwise the durable local store.
 * Auth-before-retrieval and scope gating live with the callers (routes pass
 * requireScopeId-checked session ids before touching bytes).
 */
export function resolveObjectStore(): ObjectStore {
  const provider = objectStoreProvider();
  if (provider !== "unset" && !isObjectStoreConfigured()) throw new ObjectStoreChoiceError();
  if (provider === "s3") return new S3ObjectStore();
  if (isSupabaseStorageConfigured()) return new SupabaseStorageAdapter();
  return new LocalFileObjectStore();
}

/** Lazy singleton for route handlers (resettable in tests). */
export function getDefaultObjectStore(): ObjectStore {
  if (!defaultStore) defaultStore = resolveObjectStore();
  return defaultStore;
}

/** Test seam: clear the cached singleton (no production effect). */
export function resetDefaultObjectStore(): void {
  defaultStore = undefined;
}

/** Test seam: inject a fake store (no production effect). */
export function setDefaultObjectStore(store: ObjectStore | undefined): void {
  defaultStore = store;
}

/**
 * Store ORIGINAL bytes durably and return the stable metadata the DB/session
 * stays authoritative for: content sha256 + derived object key.
 */
export async function putDocumentBytes(
  bytes: Uint8Array,
  sessionId: string,
  documentId: string,
  store: ObjectStore = getDefaultObjectStore(),
): Promise<{ sha256: string; objectKey: string }> {
  const scope = requireScopeId(sessionId, "putDocumentBytes");
  const sha256 = sha256Hex(bytes);
  const objectKey = sessionObjectKeyFor(scope, documentId, sha256);
  const existing = await store.get(objectKey);
  if (existing !== undefined) {
    if (sha256Hex(existing) !== sha256) {
      throw new Error("putDocumentBytes: existing object failed integrity verification");
    }
    return { sha256, objectKey };
  }
  try {
    await store.put(objectKey, bytes);
  } catch (putError) {
    // Another concurrent request may have won the create-only write. Reuse
    // only after reading and hashing the object; otherwise preserve the error.
    const raced = await store.get(objectKey).catch(() => undefined);
    if (raced === undefined) throw putError;
    if (sha256Hex(raced) !== sha256) {
      throw new Error("putDocumentBytes: concurrent object failed integrity verification");
    }
  }
  return { sha256, objectKey };
}

/**
 * Fetch ORIGINAL bytes by metadata. Scope (opaque session id) is validated
 * BEFORE any byte fetch — unscoped callers throw UnscopedQueryError and never
 * reach the store. Returns undefined when the object is missing.
 */
export async function getDocumentBytes(
  scopeId: unknown,
  objectKey: string,
  store: ObjectStore = getDefaultObjectStore(),
): Promise<Uint8Array | undefined> {
  const scope = requireScopeId(scopeId, "getDocumentBytes");
  return store.get(requireSessionOwnedKey(scope, objectKey, "getDocumentBytes"));
}

/**
 * A one-time upload URL for a key of this session (owner §4 #68). Scope is validated
 * BEFORE signing; the local store has no URL to give. S3 signs the declared size, the type and
 * write-once into the address, and `headers` are what the browser must then send. Supabase's
 * address fixes the key only; "finish" checks the stored bytes for both.
 */
export async function signDocumentUpload(
  scopeId: unknown,
  objectKey: string,
  size: number,
  store: ObjectStore = getDefaultObjectStore(),
): Promise<{ url: string; headers?: SignedUpload["headers"] }> {
  const scope = requireScopeId(scopeId, "signDocumentUpload");
  const key = requireSessionOwnedKey(scope, objectKey, "signDocumentUpload");
  if (!key.startsWith(`sessions/${scope}/`)) throw new Error("signDocumentUpload: key is not this session's");
  if (store instanceof S3ObjectStore) return store.signUpload(key, size);
  if (!(store instanceof SupabaseStorageAdapter)) throw new SupabaseStorageUnconfiguredError();
  return { url: await store.signUpload(key) };
}

/** A chunk size for streaming bytes already in memory (local store, legacy cache). */
const STREAM_CHUNK = 256 * 1024;

/** ORIGINAL bytes as a stream, for responses that may pass the 4.5 MB function response
 *  cap (owner §4 #68). Scope is validated BEFORE any fetch, like getDocumentBytes. */
export async function getDocumentStream(
  scopeId: unknown,
  objectKey: string,
  store: ObjectStore = getDefaultObjectStore(),
): Promise<ReadableStream<Uint8Array> | undefined> {
  const scope = requireScopeId(scopeId, "getDocumentStream");
  const key = requireSessionOwnedKey(scope, objectKey, "getDocumentStream");
  if (store instanceof SupabaseStorageAdapter || store instanceof S3ObjectStore) return store.stream(key);
  const bytes = await store.get(key);
  return bytes === undefined ? undefined : bytesStream(bytes);
}

/** Bytes in memory as a chunked stream. */
export function bytesStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + STREAM_CHUNK));
      offset += STREAM_CHUNK;
    },
  });
}

/**
 * Delete every object key in the list (missing keys are no-ops). Scope is
 * validated BEFORE any delete — unscoped callers throw and delete nothing.
 */
export async function deleteDocumentObjects(
  scopeId: unknown,
  objectKeys: Array<string | null | undefined>,
  store: ObjectStore = getDefaultObjectStore(),
): Promise<{ deleted: number }> {
  const scope = requireScopeId(scopeId, "deleteDocumentObjects");
  let deleted = 0;
  for (const key of objectKeys) {
    if (!key) continue;
    if (await store.delete(requireSessionOwnedKey(scope, key, "deleteDocumentObjects"))) deleted++;
  }
  return { deleted };
}
