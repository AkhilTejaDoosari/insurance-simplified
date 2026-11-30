// Supabase PostgREST configuration for the durable session store (server only).
//
// The pgvector store that used to live here (upsert, cosine top-K over the match_chunks
// RPC, the in-memory staging seam) was removed on 2026-11-29 with the embedding step on
// upload: the V2 chat answers from saved engine facts with no retrieval (D-057), so no
// vector is written or read. What stays is what upload persistence
// (app/lib/rag/persist-session.ts), session deletion (app/lib/ops/session-deletion.ts)
// and the 24-hour sweep (app/lib/ops/session-expiry.ts) need: the lazily resolved
// credentials, and the legacy whole-session row delete of DELETE /api/upload.
// The `chunks.embedding` column and the match_chunks RPC stay in the database until an
// approved migration drops them; deletion still removes old rows (deleteSessionData).
//
// TRANSPORT: package.json has no `pg` (and no Supabase SDK) on purpose: plain fetch.
// LAZINESS: importing this module never touches the network or the environment.
// Credentials resolve at call time from SUPABASE_URL / SUPABASE_SECRET_KEY (legacy
// fallback SUPABASE_SERVICE_KEY).

import { requireScopeId } from "@/app/lib/rag/ownership";

/** Thrown when Postgres persistence is invoked without credentials. */
export class PostgresUnconfiguredError extends Error {
  constructor() {
    super("Postgres persistence: SUPABASE_URL and SUPABASE_SECRET_KEY are unset");
    this.name = "PostgresUnconfiguredError";
  }
}

export interface PostgresConfig {
  url: string;
  serviceKey: string;
}

/** Null when unconfigured — the honest-skip signal. Lazy: call, don't cache at import. */
export function resolvePostgresConfig(): PostgresConfig | null {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) return null;
  return { url: url.replace(/\/$/, ""), serviceKey };
}

export function isPostgresConfigured(): boolean {
  return resolvePostgresConfig() !== null;
}

/**
 * Delete every `documents` row of one session scope (pages and chunks cascade via
 * ON DELETE CASCADE, db/schema.sql). Only the legacy temp-only branch of
 * DELETE /api/upload uses this; the durable path runs deleteSessionData, which deletes
 * in the documented order (docs/operations.md §2). The scope must be an opaque session id.
 */
export async function deleteSessionDocumentRows(sessionId: string): Promise<void> {
  const scope = requireScopeId(sessionId, "deleteSessionDocumentRows");
  const config = resolvePostgresConfig();
  if (!config) throw new PostgresUnconfiguredError();
  const path = `/rest/v1/documents?owner_session=eq.${encodeURIComponent(scope)}`;
  const res = await fetch(`${config.url}${path}`, {
    method: "DELETE",
    headers: {
      apikey: config.serviceKey,
      authorization: `Bearer ${config.serviceKey}`,
      "content-type": "application/json",
    },
  });
  if (!res.ok) {
    throw new Error(`Supabase REST DELETE /rest/v1/documents failed with status ${res.status}`);
  }
}
