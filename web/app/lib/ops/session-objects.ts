// Every object under a session's `sessions/<id>/` prefix goes with the session (D-076
// follow-up, docs/operations.md §2). Since D-076 the browser PUTs a set over 4 MB straight
// to Storage with one-time upload URLs (valid 2 hours). A PUT can land after its session
// was refused or closed and deleted: no `documents` row names that object, so deleting by
// the rows' keys would leave it for ever. Two places therefore work on the prefix:
//   1. deleteSessionData (session-deletion.ts), step "objects": after the keyed deletes, it
//      lists and deletes whatever else is under `sessions/<id>/`;
//   2. the hourly sweep (session-expiry.ts) calls sweepOrphanObjects: it lists the session
//      folders under `sessions/`, looks their sessions up, and empties the folder of every
//      session that is DELETED or has no row at all. A live session (any other status,
//      including a DRAFT whose upload is in progress) is never touched; it is deleted
//      whole when it expires. The session row is written before any upload URL is signed,
//      so a folder never exists before its row.
// An object that lands after the last deletion is therefore removed by the next hourly
// run (URLs expire 2 hours after "start", so at most ~3 hours after the session began).
//
// Prefix operations are not on the ObjectStore seam (app/lib/storage/objects.ts, lane B):
// Supabase Storage is driven here over its REST API (POST /object/list/{bucket}, DELETE
// /object/{bucket} with the exact names), the local disk store (development) over the file
// system. The S3 store (app/lib/storage/s3-objects.ts) brings its own prefix operations. Logs counts only: never session ids, object keys or filenames.

import { readdir, unlink } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { isOpaqueScopeId, requireScopeId } from "@/app/lib/rag/ownership";
import { resolvePostgresConfig, type PostgresConfig } from "@/app/lib/rag/postgres-vector";
import {
  getDefaultObjectStore,
  isSessionFileKey,
  isSessionPrefix,
  LocalFileObjectStore,
  resolveSupabaseStorageConfig,
  SupabaseStorageAdapter,
  SupabaseStorageUnconfiguredError,
  type ObjectStore,
  type SupabaseStorageConfig,
} from "@/app/lib/storage/objects";

/** Folder of all session-owned objects (sessionObjectKeyFor). */
export const SESSIONS_FOLDER = "sessions";

/** Orphan session folders emptied per sweep run at most. */
export const ORPHAN_BATCH_SIZE = 25;

/** Session folders read per sweep run at most (live sessions are at most a day's uploads). */
export const ORPHAN_SCAN_LIMIT = 10_000;

/** Objects under one session prefix, at most (5 PDFs per session; anything more is odd). */
const MAX_KEYS_PER_PREFIX = 1_000;
const LIST_PAGE = 1_000;

export interface PrefixObjects {
  /** Names of the folders directly under `prefix` (no slashes), at most `limit`. */
  folders(prefix: string, limit: number): Promise<string[]>;
  /** Every object key under `prefix` + "/", at any depth. */
  keys(prefix: string): Promise<string[]>;
  /** Delete exactly these keys; returns how many were deleted. */
  remove(keys: string[]): Promise<number>;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

class PrefixStoreError extends Error {
  constructor(operation: string, status?: number) {
    // operation and status only: never a key, URL or response body
    super(`object prefix ${operation} failed${status ? ` with status ${status}` : ""}`);
    this.name = "PrefixStoreError";
  }
}

/** Refused before any request: a listing outside `sessions/`, or a key no session folder holds. */
export function requireSessionPrefix(prefix: string): string {
  if (!isSessionPrefix(prefix)) throw new PrefixStoreError("prefix check");
  return prefix;
}
export function requireSessionFileKeys(keys: string[]): string[] {
  if (!keys.every(isSessionFileKey)) throw new PrefixStoreError("key check");
  return keys;
}

function isPrefixObjects(value: unknown): value is PrefixObjects {
  const v = value as Partial<PrefixObjects> | null;
  return !!v && typeof v.folders === "function" && typeof v.keys === "function" && typeof v.remove === "function";
}

/** Supabase Storage over REST (service key, server only). */
export function supabasePrefixObjects(config: SupabaseStorageConfig, fetchImpl: FetchLike = (i, n) => fetch(i, n)): PrefixObjects {
  const headers = {
    apikey: config.serviceKey,
    authorization: `Bearer ${config.serviceKey}`,
    "content-type": "application/json",
  };
  const bucket = encodeURIComponent(config.bucket);
  type Entry = { name?: unknown; id?: unknown };

  /** One folder level: files (id set) and folders (id null), all pages. */
  async function listLevel(prefix: string, cap: number): Promise<Entry[]> {
    const out: Entry[] = [];
    for (let offset = 0; out.length < cap; offset += LIST_PAGE) {
      const res = await fetchImpl(`${config.url}/storage/v1/object/list/${bucket}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ prefix, limit: LIST_PAGE, offset, sortBy: { column: "name", order: "asc" } }),
      }).catch(() => {
        throw new PrefixStoreError("list");
      });
      if (!res.ok) throw new PrefixStoreError("list", res.status);
      const page = (await res.json().catch(() => null)) as Entry[] | null;
      if (!Array.isArray(page)) throw new PrefixStoreError("list");
      out.push(...page);
      if (page.length < LIST_PAGE) break;
    }
    return out;
  }
  const name = (e: Entry): string | null =>
    typeof e.name === "string" && e.name !== "" && !e.name.includes("/") && e.name !== "." && e.name !== ".." ? e.name : null;

  return {
    async folders(prefix, limit) {
      const entries = await listLevel(requireSessionPrefix(prefix), limit);
      return entries
        .filter((e) => e.id === null || e.id === undefined)
        .map(name)
        .filter((n): n is string => n !== null)
        .slice(0, limit);
    },
    async keys(prefix) {
      const keys: string[] = [];
      const pending = [requireSessionPrefix(prefix)];
      while (pending.length > 0) {
        const dir = pending.shift()!;
        for (const e of await listLevel(dir, MAX_KEYS_PER_PREFIX)) {
          const n = name(e);
          if (n === null) continue;
          if (e.id === null || e.id === undefined) pending.push(`${dir}/${n}`);
          else keys.push(`${dir}/${n}`);
          if (keys.length + pending.length > MAX_KEYS_PER_PREFIX) throw new PrefixStoreError("keys (too many)");
        }
      }
      return keys;
    },
    async remove(keys) {
      if (requireSessionFileKeys(keys).length === 0) return 0;
      const res = await fetchImpl(`${config.url}/storage/v1/object/${bucket}`, {
        method: "DELETE",
        headers,
        body: JSON.stringify({ prefixes: keys }),
      }).catch(() => {
        throw new PrefixStoreError("remove");
      });
      if (!res.ok) throw new PrefixStoreError("remove", res.status);
      const deleted = (await res.json().catch(() => null)) as unknown[] | null;
      if (!Array.isArray(deleted)) throw new PrefixStoreError("remove");
      return deleted.length;
    },
  };
}

/** The local disk store (development): the same operations on its root directory. */
export function localPrefixObjects(rootDir: string): PrefixObjects {
  const root = resolve(rootDir);
  const inside = (p: string): string => {
    const full = resolve(join(root, ...p.split("/")));
    const rel = relative(root, full);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new PrefixStoreError("path");
    return full;
  };
  const missing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === "ENOENT";
  // Node's own file errors hold the path: only the operation is passed on
  return {
    async folders(prefix, limit) {
      const dir = inside(requireSessionPrefix(prefix));
      try {
        const entries = await readdir(dir, { withFileTypes: true });
        return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort().slice(0, limit);
      } catch (err) {
        if (missing(err)) return [];
        throw new PrefixStoreError("list");
      }
    },
    async keys(prefix) {
      const dir = inside(requireSessionPrefix(prefix));
      try {
        const entries = await readdir(dir, { recursive: true, withFileTypes: true });
        return entries
          .filter((e) => e.isFile())
          .map((e) => relative(root, join(e.parentPath, e.name)).split(/[\\/]/).join("/"));
      } catch (err) {
        if (missing(err)) return [];
        throw new PrefixStoreError("list");
      }
    },
    async remove(keys) {
      let n = 0;
      for (const file of requireSessionFileKeys(keys).map(inside)) {
        try {
          await unlink(file);
          n++;
        } catch (err) {
          if (!missing(err)) throw new PrefixStoreError("remove");
        }
      }
      return n;
    },
  };
}

/** Prefix operations for the store that holds the objects (S3: the store itself); null when it has none (a
 *  store this module does not know: deletion by key still works). */
export function prefixObjectsFor(
  store: ObjectStore,
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: FetchLike } = {},
): PrefixObjects | null {
  if (store instanceof SupabaseStorageAdapter) {
    const config = resolveSupabaseStorageConfig(options.env ?? process.env);
    if (!config) throw new SupabaseStorageUnconfiguredError();
    return supabasePrefixObjects(config, options.fetchImpl);
  }
  if (store instanceof LocalFileObjectStore) return localPrefixObjects(store.rootDir);
  if (isPrefixObjects(store)) return store;
  return null;
}

/** Delete every object under `sessions/<scope>/`; returns how many were deleted. */
export async function deleteSessionPrefix(scopeId: unknown, prefix: PrefixObjects | null): Promise<number> {
  const scope = requireScopeId(scopeId, "deleteSessionPrefix");
  if (!prefix) return 0;
  const keys = (await prefix.keys(`${SESSIONS_FOLDER}/${scope}`)).filter((k) => k.startsWith(`${SESSIONS_FOLDER}/${scope}/`));
  return prefix.remove(keys);
}

export interface OrphanSweepDeps {
  store?: ObjectStore;
  config?: PostgresConfig | null;
  fetchImpl?: FetchLike;
  limit?: number;
}

export interface OrphanSweep {
  /** Orphan session folders emptied. */
  folders: number;
  /** Objects deleted from them. */
  objects: number;
}

/** Session ids among `ids` whose row is DELETED or missing (PostgREST, service key). */
async function orphanIds(ids: string[], config: PostgresConfig, fetchImpl: FetchLike): Promise<string[]> {
  const known = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const res = await fetchImpl(
      `${config.url}/rest/v1/sessions?id=in.(${batch.map((id) => `"${id}"`).join(",")})&select=id,status`,
      { headers: { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}` }, cache: "no-store" },
    ).catch(() => {
      throw new PrefixStoreError("sessions lookup");
    });
    if (!res.ok) throw new PrefixStoreError("sessions lookup", res.status);
    const rows = (await res.json().catch(() => null)) as { id?: unknown; status?: unknown }[] | null;
    if (!Array.isArray(rows)) throw new PrefixStoreError("sessions lookup");
    for (const r of rows) if (typeof r.id === "string") known.set(r.id, String(r.status));
  }
  return ids.filter((id) => !known.has(id) || known.get(id) === "DELETED");
}

/** One bounded pass over `sessions/`: empties the folders of DELETED or unknown sessions.
 *  Throws when listing, the lookup or a deletion fails (the sweep counts it as failed and
 *  the next run retries; everything is idempotent). */
export async function sweepOrphanObjects(deps: OrphanSweepDeps = {}): Promise<OrphanSweep> {
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((i, n) => fetch(i, n));
  const prefix = prefixObjectsFor(deps.store ?? getDefaultObjectStore(), { fetchImpl: deps.fetchImpl });
  if (!prefix) return { folders: 0, objects: 0 };
  const folders = (await prefix.folders(SESSIONS_FOLDER, ORPHAN_SCAN_LIMIT)).filter(isOpaqueScopeId);
  if (folders.length === 0) return { folders: 0, objects: 0 };
  const config = deps.config !== undefined ? deps.config : resolvePostgresConfig();
  if (!config) throw new PrefixStoreError("sessions lookup (not configured)");
  const orphans = (await orphanIds(folders, config, fetchImpl)).slice(0, deps.limit ?? ORPHAN_BATCH_SIZE);
  let objects = 0;
  for (const id of orphans) objects += await deleteSessionPrefix(id, prefix);
  return { folders: orphans.length, objects };
}
