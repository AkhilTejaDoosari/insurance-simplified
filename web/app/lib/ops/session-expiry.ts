// The 24-hour expiry sweep (docs/v2/scope.md "Data"; docs/operations.md §2), run by
// /api/internal/expire-sessions (hourly from .github/workflows/expire-sessions.yml). Each run:
//   1. finds sessions to delete, from durable state only:
//      - sessions left DELETING (a deletion that failed earlier; any age) and untouched
//        for STUCK_DELETING_MS, so a deletion still in flight is not raced: retried first,
//      - sessions created more than 24 hours ago that are not DELETED yet,
//      - sessions owning document rows uploaded more than 24 hours ago (whatever the
//        session's status: e.g. an upload whose cleanup only marked the session),
//   2. runs deleteSessionData on each (the verified order; idempotent),
//   3. empties the `sessions/<id>/` folder of every DELETED or unknown session
//      (sweepOrphanObjects, session-objects.ts: a direct-upload PUT that landed after its
//      session was deleted, D-076); a failure there counts as one failed deletion,
// at most `limit` sessions per run, so one run stays short. Every step of
// deleteSessionData is idempotent, so a repeated or overlapping run is harmless: two
// deletions of one session both end DELETED (one may briefly re-mark DELETING while the
// other has finished). What a run leaves is picked up by the next one. The read path
// already refuses an expired session (session-lifetime.ts), so a late or missed run
// delays the physical deletion only, never the refusal.
//
// Logs counts only: never session ids, object keys or filenames.

import { resolvePostgresConfig, type PostgresConfig } from "@/app/lib/rag/postgres-vector";
import { isOpaqueScopeId } from "@/app/lib/rag/ownership";
import { deleteSessionData, type DeletionResult } from "@/app/lib/ops/session-deletion";
import { expiryCutoff } from "@/app/lib/ops/session-lifetime";
import { sweepOrphanObjects, type OrphanSweep } from "@/app/lib/ops/session-objects";

/** Sessions deleted per run at most (each is a handful of small requests). */
export const EXPIRY_BATCH_SIZE = 25;

/** A DELETING session not updated for this long is treated as a failed deletion and
 *  retried (a deletion takes seconds; each step updates `updated_at`). */
export const STUCK_DELETING_MS = 15 * 60 * 1000;

export interface ExpiryCandidates {
  ids: string[];
  /** True when a query returned a full page: more may wait for the next run. */
  more: boolean;
}

export interface ExpiryPorts {
  /** `cutoffIso`: created/uploaded before this is expired; `stuckBeforeIso`: a DELETING
   *  session last updated before this is retried. */
  findExpired(cutoffIso: string, limit: number, stuckBeforeIso: string): Promise<ExpiryCandidates>;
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
    async findExpired(cutoffIso, limit, stuckBeforeIso) {
      const before = encodeURIComponent(cutoffIso);
      const stuck = encodeURIComponent(stuckBeforeIso);
      const lists = [
        await get("sessions", `status=eq.DELETING&updated_at=lt.${stuck}&select=id&order=updated_at.asc&limit=${limit}`, "id"),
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
  sweepOrphans?: () => Promise<OrphanSweep>;
  nowMs?: number;
  limit?: number;
}

/** One bounded sweep. Throws only when the candidate lookup itself fails. */
export async function expireSessions(deps: ExpiryDeps = {}): Promise<ExpiryRun> {
  const ports = deps.ports ?? postgrestExpiryPorts();
  const remove = deps.deleteSession ?? ((id: string) => deleteSessionData(id));
  const limit = deps.limit ?? EXPIRY_BATCH_SIZE;
  const nowMs = deps.nowMs ?? Date.now();
  const { ids, more } = await ports.findExpired(expiryCutoff(nowMs), limit, new Date(nowMs - STUCK_DELETING_MS).toISOString());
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
  try {
    const orphans = await (deps.sweepOrphans ?? (() => sweepOrphanObjects()))();
    if (orphans.folders > 0) log("session.orphan_objects", { ...orphans });
  } catch {
    // stays for the next run; the run answers failed so the scheduler shows it
    log("session.orphan_objects_failed", {});
    failed++;
  }
  const run: ExpiryRun = { found: ids.length, deleted, failed, more };
  log("session.expiry_run", { ...run });
  return run;
}
