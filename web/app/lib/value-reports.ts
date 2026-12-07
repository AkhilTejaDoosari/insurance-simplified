// "Report a wrong value" (sprint item 8, migration 0011): one row per fact a user marked
// wrong in their own session. Counts only: the fact's key (document id + benefit key) and
// the state the user saw - never printed words, a value, free text or a filename.
// Authorization is the caller's (session capability, POST /api/reports/[sessionId]).
// Deleted with the session (session-deletion.ts, step "derived"; the table also cascades).
//
// Storage: Supabase (service key, server only). Without Supabase (local dev and tests) the
// rows live in a file next to the local session store - never authoritative in production.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { requireScopeId } from "@/app/lib/rag/ownership";

export const FACT_KEY = /^[A-Za-z0-9][A-Za-z0-9_.:~|-]{0,199}$/;
export const SHOWN_STATES = [
  "verified",
  "not_covered",
  "couldnt_confirm",
  "conflicting",
] as const;
export type ShownState = (typeof SHOWN_STATES)[number];

export class ValueReportError extends Error {
  constructor(what: string, status?: number) {
    super(
      `value report ${what} failed${status ? ` with status ${status}` : ""}`,
    );
    this.name = "ValueReportError";
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function config(): { url: string; serviceKey: string } | null {
  const url = process.env.SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY;
  return url && serviceKey ? { url: url.replace(/\/$/, ""), serviceKey } : null;
}

function localPath(scope: string): string {
  const dir = join(tmpdir(), "insurance-simplified-sessions");
  mkdirSync(dir, { recursive: true });
  return join(dir, `${scope}.reports.json`);
}

function readLocal(scope: string): Record<string, ShownState> {
  try {
    const v = JSON.parse(readFileSync(localPath(scope), "utf8")) as unknown;
    return v && typeof v === "object" ? (v as Record<string, ShownState>) : {};
  } catch {
    return {};
  }
}

/** Record that the user marked one fact wrong. Idempotent per (session, fact). */
export async function recordValueReport(
  sessionId: string,
  factKey: string,
  shownState: ShownState,
  fetchImpl: FetchLike = (i, init) => fetch(i, init),
): Promise<void> {
  const scope = requireScopeId(sessionId, "recordValueReport");
  if (!FACT_KEY.test(factKey)) throw new ValueReportError("fact key");
  if (!SHOWN_STATES.includes(shownState)) throw new ValueReportError("state");
  const c = config();
  if (!c) {
    writeFileSync(
      localPath(scope),
      JSON.stringify({ ...readLocal(scope), [factKey]: shownState }),
    );
    return;
  }
  const res = await fetchImpl(
    `${c.url}/rest/v1/value_reports?on_conflict=session_id,fact_key`,
    {
      method: "POST",
      headers: {
        apikey: c.serviceKey,
        authorization: `Bearer ${c.serviceKey}`,
        "content-type": "application/json",
        prefer: "resolution=ignore-duplicates,return=minimal",
      },
      body: JSON.stringify({
        session_id: scope,
        fact_key: factKey,
        shown_state: shownState,
      }),
    },
  ).catch(() => {
    throw new ValueReportError("insert");
  });
  if (!res.ok) throw new ValueReportError("insert", res.status);
}

/** Delete every report of a session (verified session deletion, step "derived"). */
export async function deleteValueReports(
  sessionId: string,
  fetchImpl: FetchLike = (i, init) => fetch(i, init),
): Promise<void> {
  const scope = requireScopeId(sessionId, "deleteValueReports");
  rmSync(localPath(scope), { force: true });
  const c = config();
  if (!c) return;
  const res = await fetchImpl(
    `${c.url}/rest/v1/value_reports?session_id=eq.${encodeURIComponent(scope)}`,
    {
      method: "DELETE",
      headers: {
        apikey: c.serviceKey,
        authorization: `Bearer ${c.serviceKey}`,
        prefer: "return=minimal",
      },
    },
  ).catch(() => {
    throw new ValueReportError("delete");
  });
  // 404: the table is not migrated yet (0011), so there is nothing to delete; any other
  // failure stops the deletion, which stays retryable
  if (!res.ok && res.status !== 404)
    throw new ValueReportError("delete", res.status);
}
