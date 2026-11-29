// One lifetime for everything a session holds (docs/v2/scope.md "Data": session data is
// deleted after 24 hours; owner decision 2026-11-29, docs/operations.md §2).
//
// Used by: the capability cookie (`maxAge`), the session read path (a session older than
// this is refused even before the sweep deletes it), the export check, the stored
// comparison result (`expires_at`), the background job rows (`extraction_jobs.expires_at`)
// and the expiry sweep (POST/GET /api/internal/expire-sessions).
//
// Edge-safe: no node: imports.

export const SESSION_LIFETIME_MS = 24 * 60 * 60 * 1000;
export const SESSION_LIFETIME_SECONDS = SESSION_LIFETIME_MS / 1000;

/** A created_at this far in the future is still accepted (clocks of two server
 *  instances); anything later is treated as corrupt and refused. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** True when a session created at `createdAt` may no longer be read. An unparseable or
 *  far-future timestamp counts as expired (fail closed). */
export function sessionExpired(createdAt: string | null | undefined, nowMs: number = Date.now()): boolean {
  const created = Date.parse(String(createdAt ?? ""));
  if (!Number.isFinite(created)) return true;
  if (created > nowMs + CLOCK_SKEW_MS) return true;
  return nowMs - created >= SESSION_LIFETIME_MS;
}

/** ISO time `SESSION_LIFETIME_MS` after `nowMs`: the `expires_at` of rows written now. */
export function lifetimeExpiresAt(nowMs: number = Date.now()): string {
  return new Date(nowMs + SESSION_LIFETIME_MS).toISOString();
}

/** Sessions created before this ISO time are expired (the sweep's cutoff). */
export function expiryCutoff(nowMs: number = Date.now()): string {
  return new Date(nowMs - SESSION_LIFETIME_MS).toISOString();
}
