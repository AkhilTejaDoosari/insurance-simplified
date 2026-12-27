// Verified session deletion in the documented order (docs/operations.md §2):
//
//   1. mark DELETING                       sessions.status
//   2. derived rows and vectors            chunks (embeddings), pages, comparison_results,
//                                          extraction_jobs (engine facts, printed words),
//                                          value_reports ("Report a wrong value")
//   3. storage objects                     the original PDF bytes (keys from the rows),
//                                          then anything else under sessions/<id>/ (D-076:
//                                          a direct-upload PUT no row names; session-objects.ts)
//   4. remaining metadata                  documents rows; the session's context_json
//   5. mark DELETED                        sessions.status + deleted_at
//
// Any failure stops at that step and leaves the session DELETING with a retryable
// error. Every step is idempotent and the document rows (which hold the object keys)
// are removed only after the objects, so running deleteSessionData again finishes the
// job from durable state alone: no instance cache, no identifiers kept in memory.
//
// The session row itself stays (status DELETED, capability_hash kept) so a repeated
// delete stays authorized and idempotent; its context values are cleared in step 4.
//
// Callers: DELETE /api/upload (the user closes a session) and the 24-hour expiry sweep
// (app/lib/ops/session-expiry.ts, /api/internal/expire-sessions).

import { requireScopeId } from "@/app/lib/rag/ownership";
import { databaseFetch, isAmplify } from "@/app/lib/db/rest";
import { resolvePostgresConfig, type PostgresConfig } from "@/app/lib/rag/postgres-vector";
import { deleteDocumentObjects, getDefaultObjectStore, type ObjectStore } from "@/app/lib/storage/objects";
import { deleteComparisonResult } from "@/app/lib/comparison-result-db";
import { deleteValueReports } from "@/app/lib/value-reports";
import { deleteSessionPrefix, prefixObjectsFor } from "@/app/lib/ops/session-objects";

export const DELETION_STEPS = ["mark_deleting", "derived", "objects", "metadata", "mark_deleted"] as const;
export type DeletionStep = (typeof DELETION_STEPS)[number];

export type DeletionResult =
  | { ok: true; documents: number; objects: number }
  | { ok: false; step: DeletionStep; retryable: true };

export interface SessionDocumentRef {
  id: string;
  objectKey: string | null;
}

/** What each step does; the default is PostgREST + the configured object store. */
export interface SessionDeletionPorts {
  markStatus(scope: string, status: "DELETING" | "DELETED"): Promise<void>;
  listDocuments(scope: string): Promise<SessionDocumentRef[]>;
  deleteDerived(scope: string, documentIds: string[]): Promise<void>;
  deleteObjects(scope: string, objectKeys: string[]): Promise<number>;
  /** Every other object under `sessions/<scope>/` (optional: stores without prefix
   *  operations delete by key only). */
  deleteObjectPrefix?(scope: string): Promise<number>;
  deleteMetadata(scope: string): Promise<void>;
}

function log(event: string, fields: Record<string, unknown>): void {
  // step names and counts only: never the session id, object keys or filenames
  console.warn(JSON.stringify({ event, ...fields }));
}

export async function deleteSessionData(
  sessionId: string,
  ports: SessionDeletionPorts = postgrestDeletionPorts(),
): Promise<DeletionResult> {
  const scope = requireScopeId(sessionId, "deleteSessionData");
  let step: DeletionStep = "mark_deleting";
  try {
    log("session.deletion_started", {});
    await ports.markStatus(scope, "DELETING");

    step = "derived";
    // Read the durable document rows first: they carry the object keys for step 3.
    const documents = await ports.listDocuments(scope);
    await ports.deleteDerived(
      scope,
      documents.map((d) => d.id),
    );

    step = "objects";
    const keys = documents.map((d) => d.objectKey).filter((k): k is string => typeof k === "string" && k !== "");
    let objects = await ports.deleteObjects(scope, keys);
    if (ports.deleteObjectPrefix) objects += await ports.deleteObjectPrefix(scope);

    step = "metadata";
    await ports.deleteMetadata(scope);

    step = "mark_deleted";
    await ports.markStatus(scope, "DELETED");
    log("session.deleted", { documents: documents.length, objects });
    return { ok: true, documents: documents.length, objects };
  } catch {
    log("session.deletion_failed", { step });
    return { ok: false, step, retryable: true };
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

class DeletionStoreError extends Error {
  constructor(method: string, table: string, status?: number) {
    super(`session deletion ${method} ${table} failed${status ? ` with status ${status}` : ""}`);
    this.name = "DeletionStoreError";
  }
}

const DOCUMENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/;

function inList(ids: string[]): string {
  return `in.(${ids.map((id) => `"${id}"`).join(",")})`;
}

/** Ports over PostgREST (service key, server only) and the object store. */
export function postgrestDeletionPorts(
  options: { config?: PostgresConfig | null; store?: ObjectStore; fetchImpl?: FetchLike } = {},
): SessionDeletionPorts {
  const doFetch: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const config = (): PostgresConfig => {
    const c = options.config !== undefined ? options.config : resolvePostgresConfig();
    if (!c) throw new DeletionStoreError("config", "supabase");
    return c;
  };
  const rest = async (method: string, table: string, query: string, body?: unknown): Promise<Response> => {
    const c = config();
    const res = await databaseFetch(c, `/rest/v1/${table}?${query}`, {
      method,
      headers: {
        "content-type": "application/json",
        prefer: "return=minimal",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, doFetch).catch(() => {
      throw new DeletionStoreError(method, table);
    });
    if (!res.ok) throw new DeletionStoreError(method, table, res.status);
    return res;
  };
  const eq = (v: string) => `eq.${encodeURIComponent(v)}`;

  return {
    async markStatus(scope, status) {
      const now = new Date().toISOString();
      await rest("PATCH", "sessions", `id=${eq(scope)}`, {
        status,
        updated_at: now,
        ...(status === "DELETED" ? { deleted_at: now } : {}),
      });
    },
    async listDocuments(scope) {
      // every status (active and superseded): all of them are this session's data
      const res = await rest("GET", "documents", `owner_session=${eq(scope)}&select=id,object_key`);
      const rows = (await res.json()) as { id: unknown; object_key: unknown }[];
      if (!Array.isArray(rows)) throw new DeletionStoreError("GET", "documents");
      return rows.map((r) => {
        // ids go into an in.(...) filter: anything unexpected stops the deletion
        if (typeof r.id !== "string" || !DOCUMENT_ID.test(r.id)) throw new DeletionStoreError("GET", "documents");
        return { id: r.id, objectKey: typeof r.object_key === "string" ? r.object_key : null };
      });
    },
    async deleteDerived(scope, documentIds) {
      if (documentIds.length > 0) {
        // the AWS database never had this table; the old one may still hold rows
        if (!isAmplify(config())) await rest("DELETE", "chunks", `document_id=${inList(documentIds)}`);
        await rest("DELETE", "pages", `document_id=${inList(documentIds)}`);
      }
      await rest("DELETE", "extraction_jobs", `session_id=${eq(scope)}`);
      // local cache file + durable row (comparison-result-db owns both)
      await deleteComparisonResult(scope);
      // "Report a wrong value" rows (migration 0011; value-reports owns them)
      await deleteValueReports(scope, doFetch);
    },
    async deleteObjects(scope, objectKeys) {
      const { deleted } = await deleteDocumentObjects(scope, objectKeys, options.store ?? getDefaultObjectStore());
      return deleted;
    },
    async deleteObjectPrefix(scope) {
      return deleteSessionPrefix(scope, prefixObjectsFor(options.store ?? getDefaultObjectStore(), { fetchImpl: options.fetchImpl }));
    },
    async deleteMetadata(scope) {
      await rest("DELETE", "documents", `owner_session=${eq(scope)}`);
      await rest("PATCH", "sessions", `id=${eq(scope)}`, { context_json: {}, updated_at: new Date().toISOString() });
    },
  };
}
