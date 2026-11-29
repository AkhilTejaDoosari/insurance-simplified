// The 24-hour expiry sweep (docs/v2/scope.md "Data"; docs/operations.md §2), run by
// /api/internal/expire-sessions (Vercel Cron, web/vercel.json). Each run:
//   1. finds sessions to delete, from durable state only:
//      - sessions left DELETING (a deletion that failed earlier; any age): retried first,
//      - sessions created more than 24 hours ago that are not DELETED yet,
//      - sessions owning document rows uploaded more than 24 hours ago (whatever the
//        session's status: e.g. an upload whose cleanup only marked the session),
//   2. runs deleteSessionData on each (the verified order; idempotent),
// at most `limit` sessions per run, so one run stays short. Running it twice, or two
// runs at once, deletes nothing twice and never fails a deletion the other finished:
// every step of deleteSessionData is idempotent. What a run leaves is picked up by the
// next one. The read path already refuses an expired session (session-lifetime.ts), so
// a late or missed run delays the physical deletion only, never the refusal.
//
// Logs counts only: never session ids, object keys or filenames.

import { resolvePostgresConfig, type PostgresConfig } from "@/app/lib/rag/postgres-vector";
import { isOpaqueScopeId } from "@/app/lib/rag/ownership";
import { deleteSessionData, type DeletionResult } from "@/app/lib/ops/session-deletion";
import { expiryCutoff } from "@/app/lib/ops/session-lifetime";

/** Sessions deleted per run at most (each is a handful of small requests). */
export const EXPIRY_BATCH_SIZE = 25;

export interface ExpiryCandidates {
  ids: string[];
  /** True when a query returned a full page: more may wait for the next run. */
  more: boolean;
}

export interface ExpiryPorts {
  findExpired(cutoffIso: string, limit: number): Promise<ExpiryCandidates>;
}

export interface ExpiryRun {
  found: number;
  deleted: number;
  failed: number;
  more: boolean;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

class ExpiryStoreError extends Error {
  constructor(table: string, status?: number) {
    super(`expiry sweep GET ${table} failed${status ? ` with status ${status}` : ""}`);
    this.name = "ExpiryStoreError";
  }
}

/** Candidate lookup over PostgREST (service key, server only). */
export function postgrestExpiryPorts(options: { config?: PostgresConfig | null; fetchImpl?: FetchLike } = {}): ExpiryPorts {
  const doFetch: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const get = async (table: string, query: string, column: string): Promise<unknown[]> => {
    const c = options.config !== undefined ? options.config : resolvePostgresConfig();
    if (!c) throw new ExpiryStoreError("config");
    const res = await doFetch(`${c.url}/rest/v1/${table}?${query}`, {
      headers: { apikey: c.serviceKey, authorization: `Bearer ${c.serviceKey}` },
      cache: "no-store",
    }).catch(() => {
      throw new ExpiryStoreError(table);
    });
    if (!res.ok) throw new ExpiryStoreError(table, res.status);
    const rows = (await res.json().catch(() => null)) as Record<string, unknown>[] | null;
    if (!Array.isArray(rows)) throw new ExpiryStoreError(table);
    return rows.map((r) => r[column]);
  };

  return {
    async findExpired(cutoffIso, limit) {
      const before = encodeURIComponent(cutoffIso);
      const lists = [
        await get("sessions", `status=eq.DELETING&select=id&order=updated_at.asc&limit=${limit}`, "id"),
        await get("sessions", `created_at=lt.${before}&status=neq.DELETED&select=id&order=created_at.asc&limit=${limit}`, "id"),
        await get("documents", `uploaded_at=lt.${before}&owner_session=not.is.null&select=owner_session&order=uploaded_at.asc&limit=${limit}`, "owner_session"),
      ];
      const ids: string[] = [];
      for (const v of lists.flat()) {
        // ids feed further requests: anything that is not an opaque scope id is skipped
        if (isOpaqueScopeId(v) && !ids.includes(v)) ids.push(v);
      }
      return { ids: ids.slice(0, limit), more: ids.length > limit || lists.some((l) => l.length >= limit) };
    },
  };
}

function log(event: string, fields: Record<string, unknown>): void {
  console.warn(JSON.stringify({ event, ...fields }));
}

export interface ExpiryDeps {
  ports?: ExpiryPorts;
  deleteSession?: (sessionId: string) => Promise<DeletionResult>;
  nowMs?: number;
  limit?: number;
}

/** One bounded sweep. Throws only when the candidate lookup itself fails. */
export async function expireSessions(deps: ExpiryDeps = {}): Promise<ExpiryRun> {
  const ports = deps.ports ?? postgrestExpiryPorts();
  const remove = deps.deleteSession ?? ((id: string) => deleteSessionData(id));
  const limit = deps.limit ?? EXPIRY_BATCH_SIZE;
  const { ids, more } = await ports.findExpired(expiryCutoff(deps.nowMs ?? Date.now()), limit);
  let deleted = 0;
  let failed = 0;
  for (const id of ids) {
    let result: DeletionResult;
    try {
      result = await remove(id);
    } catch {
      result = { ok: false, step: "mark_deleting", retryable: true };
    }
    if (result.ok) deleted++;
    else failed++;
  }
  const run: ExpiryRun = { found: ids.length, deleted, failed, more };
  log("session.expiry_run", { ...run });
  return run;
}
