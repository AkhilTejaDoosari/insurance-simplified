// P4 session database repository: durable session persistence behind a
// provider-neutral seam. Replaces tmpdir-based session store (app/lib/session.ts)
// for restart-safe, cross-request authoritative session state.
//
// LAZINESS: importing this module never touches the network or environment.
// Credentials resolve at call time; without SUPABASE_URL / SUPABASE_SECRET_KEY
// the async methods throw SessionDbUnconfiguredError (callers treat that as
// the honest-skip signal — tmpdir store remains the fallback).
//
// SCHEMA: expects db/migrations/0004_sessions.sql applied (sessions table with
// capability_hash, status, context_json, owner_user_id).

import { createHash } from "node:crypto";
import { generateCapability, hashCapability, verifyCapability } from "@/app/lib/session-capability";
import { requireScopeId } from "@/app/lib/rag/ownership";
import { sessionExpired } from "@/app/lib/ops/session-lifetime";

export interface SessionRow {
  id: string;
  status: "DRAFT" | "PROCESSING" | "READY" | "PARTIAL" | "FAILED" | "DELETING" | "DELETED";
  context_json: Record<string, unknown>;
  capability_hash: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  owner_user_id: string | null;
}

export interface CreateSessionInput {
  context: Record<string, string>;
  capability?: string; // if omitted, generated
}

export interface UpdateSessionContextInput {
  context: Record<string, string>;
}

/** Thrown when database persistence is invoked without credentials. */
export class SessionDbUnconfiguredError extends Error {
  constructor() {
    super(
      "SessionDb: SUPABASE_URL and SUPABASE_SECRET_KEY are unset — skipping persistence",
    );
    this.name = "SessionDbUnconfiguredError";
  }
}

export interface SessionDbConfig {
  url: string;
  serviceKey: string;
}

function resolveSessionDbConfig(): SessionDbConfig | null {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) return null;
  return { url: url.replace(/\/$/, ""), serviceKey };
}

export function isSessionDbConfigured(): boolean {
  return resolveSessionDbConfig() !== null;
}

function restHeaders(config: SessionDbConfig): Record<string, string> {
  return {
    apikey: config.serviceKey,
    authorization: `Bearer ${config.serviceKey}`,
    "content-type": "application/json",
  };
}

async function restRequest(
  config: SessionDbConfig,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const res = await fetch(`${config.url}${path}`, {
    ...init,
    headers: { ...restHeaders(config), ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    // In development, treat missing sessions table (404) as unconfigured
    // so local dev can fall back to tmpdir without running migrations.
    // In production, fail explicitly — missing table is a deployment error.
    if (
      res.status === 404 &&
      path.startsWith("/rest/v1/sessions") &&
      process.env.NODE_ENV !== "production"
    ) {
      throw new SessionDbUnconfiguredError();
    }
    throw new Error(
      `SessionDb ${init?.method ?? "GET"} ${path} failed with status ${res.status}`,
    );
  }
  return res;
}

/** Generate a new session ID (opaque, non-sequential). */
export function generateSessionId(): string {
  return `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Create a new session with a high-entropy capability and persist to DB. */
export async function createSessionDb(input: CreateSessionInput): Promise<{
  sessionId: string;
  capability: string;
  status: "DRAFT";
}> {
  const config = resolveSessionDbConfig();
  if (!config) throw new SessionDbUnconfiguredError();

  const sessionId = generateSessionId();
  const capability = input.capability ?? generateCapability();
  const capabilityHash = hashCapability(capability);
  const now = new Date().toISOString();

  await restRequest(config, "/rest/v1/sessions", {
    method: "POST",
    body: JSON.stringify([
      {
        id: sessionId,
        status: "DRAFT",
        context_json: input.context,
        capability_hash: capabilityHash,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        owner_user_id: null,
      },
    ]),
  });

  return { sessionId, capability, status: "DRAFT" };
}

/** Fetch a session by ID (requires valid capability verification by caller). */
export async function getSessionDb(sessionId: string): Promise<SessionRow | null> {
  const config = resolveSessionDbConfig();
  if (!config) throw new SessionDbUnconfiguredError();

  requireScopeId(sessionId, "SessionDb.getSessionDb");
  const res = await restRequest(
    config,
    `/rest/v1/sessions?id=eq.${encodeURIComponent(sessionId)}&select=*`,
  );
  const rows = (await res.json()) as SessionRow[];
  return rows[0] ?? null;
}

export interface DurableSessionDocument {
  durableId: string;
  filename: string;
  sha256: string;
  objectKey: string | null;
  /** Page texts in page order (index 0 = page 1). */
  pages: string[];
}

/** Active documents owned by this session, with their stored page texts.
 *  Scoped by owner_session before any read; never by a caller-chosen
 *  document id. */
export async function loadSessionDocumentsDb(sessionId: string): Promise<DurableSessionDocument[]> {
  const config = resolveSessionDbConfig();
  if (!config) throw new SessionDbUnconfiguredError();
  const scope = requireScopeId(sessionId, "SessionDb.loadSessionDocumentsDb");
  const docsRes = await restRequest(
    config,
    `/rest/v1/documents?owner_session=eq.${encodeURIComponent(scope)}&status=eq.active&select=id,filename,sha256,object_key&order=id`,
  );
  const docs = (await docsRes.json()) as { id: string; filename: string; sha256: string; object_key: string | null }[];
  const out: DurableSessionDocument[] = [];
  for (const doc of docs) {
    // A document id outside this session's scope is never read.
    if (!doc.id.startsWith(`${scope}--`)) continue;
    const pagesRes = await restRequest(
      config,
      `/rest/v1/pages?document_id=eq.${encodeURIComponent(doc.id)}&select=page_number,text&order=page_number`,
    );
    const rows = (await pagesRes.json()) as { page_number: number; text: string }[];
    // Page numbers must be exactly 1..n: a gap would shift every citation.
    if (rows.length === 0 || rows.some((r, i) => r.page_number !== i + 1)) continue;
    out.push({ durableId: doc.id, filename: doc.filename, sha256: doc.sha256, objectKey: doc.object_key, pages: rows.map((r) => r.text) });
  }
  return out;
}

/** Every active `documents` row of this session, with or without pages (a direct upload
 *  not finished yet has rows and no pages; owner §4 #68). Scoped by owner_session; a row
 *  whose id is outside the session's scope is never returned. */
export async function listSessionDocumentRowsDb(
  sessionId: string,
): Promise<{ durableId: string; filename: string; sha256: string; objectKey: string | null; hasPages: boolean }[]> {
  const config = resolveSessionDbConfig();
  if (!config) throw new SessionDbUnconfiguredError();
  const scope = requireScopeId(sessionId, "SessionDb.listSessionDocumentRowsDb");
  const docsRes = await restRequest(
    config,
    `/rest/v1/documents?owner_session=eq.${encodeURIComponent(scope)}&status=eq.active&select=id,filename,sha256,object_key&order=id`,
  );
  const docs = (await docsRes.json()) as { id: string; filename: string; sha256: string; object_key: string | null }[];
  const out = [];
  for (const doc of docs) {
    if (!doc.id.startsWith(`${scope}--`)) continue;
    const pagesRes = await restRequest(
      config,
      `/rest/v1/pages?document_id=eq.${encodeURIComponent(doc.id)}&select=page_number&limit=1`,
    );
    const hasPages = ((await pagesRes.json()) as unknown[]).length > 0;
    out.push({ durableId: doc.id, filename: doc.filename, sha256: doc.sha256, objectKey: doc.object_key, hasPages });
  }
  return out;
}

/** Move the session from one status to another only if it is still in `from` (one
 *  conditional UPDATE). True when this call made the move: two requests racing for the
 *  same step get exactly one true (the direct upload's finish, owner §4 #68). */
export async function claimSessionStatusDb(
  sessionId: string,
  from: SessionRow["status"],
  to: SessionRow["status"],
): Promise<boolean> {
  const config = resolveSessionDbConfig();
  if (!config) throw new SessionDbUnconfiguredError();
  requireScopeId(sessionId, "SessionDb.claimSessionStatusDb");
  const res = await restRequest(
    config,
    `/rest/v1/sessions?id=eq.${encodeURIComponent(sessionId)}&status=eq.${encodeURIComponent(from)}`,
    {
      method: "PATCH",
      headers: { prefer: "return=representation" },
      body: JSON.stringify({ status: to, updated_at: new Date().toISOString() }),
    },
  );
  const rows = (await res.json()) as unknown[];
  return Array.isArray(rows) && rows.length === 1;
}

/** Update session context (merges with existing context_json). */
export async function updateSessionContextDb(
  sessionId: string,
  input: UpdateSessionContextInput,
): Promise<void> {
  const config = resolveSessionDbConfig();
  if (!config) throw new SessionDbUnconfiguredError();

  requireScopeId(sessionId, "SessionDb.updateSessionContextDb");
  const now = new Date().toISOString();
  await restRequest(config, `/rest/v1/sessions?id=eq.${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    body: JSON.stringify({
      context_json: input.context,
      updated_at: now,
    }),
  });
}

/** Update session status. */
export async function updateSessionStatusDb(
  sessionId: string,
  status: SessionRow["status"],
): Promise<void> {
  const config = resolveSessionDbConfig();
  if (!config) throw new SessionDbUnconfiguredError();

  requireScopeId(sessionId, "SessionDb.updateSessionStatusDb");
  const now = new Date().toISOString();
  await restRequest(config, `/rest/v1/sessions?id=eq.${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    body: JSON.stringify({
      status,
      updated_at: now,
      ...(status === "DELETED" ? { deleted_at: now } : {}),
    }),
  });
}

/** Verify a presented capability against the stored hash for a session. A session older
 *  than the 24-hour lifetime (app/lib/ops/session-lifetime.ts) no longer authorizes
 *  anything, even before the expiry sweep has deleted it; only deletion passes
 *  `allowExpired` so a user can still close an expired session. */
export async function verifySessionCapability(
  sessionId: string,
  presentedCapability: string,
  options: { allowExpired?: boolean } = {},
): Promise<boolean> {
  const config = resolveSessionDbConfig();
  if (!config) throw new SessionDbUnconfiguredError();

  requireScopeId(sessionId, "SessionDb.verifySessionCapability");
  const res = await restRequest(
    config,
    `/rest/v1/sessions?id=eq.${encodeURIComponent(sessionId)}&select=capability_hash,created_at`,
  );
  const rows = (await res.json()) as { capability_hash: string; created_at?: string }[];
  if (rows.length === 0) return false;
  if (!verifyCapability(presentedCapability, rows[0].capability_hash)) return false;
  return options.allowExpired === true || !sessionExpired(rows[0].created_at);
}

/** Delete a session (marks DELETED, retains capability_hash for idempotency). */
export async function deleteSessionDb(sessionId: string): Promise<boolean> {
  const config = resolveSessionDbConfig();
  if (!config) throw new SessionDbUnconfiguredError();

  requireScopeId(sessionId, "SessionDb.deleteSessionDb");
  const now = new Date().toISOString();
  await restRequest(config, `/rest/v1/sessions?id=eq.${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    body: JSON.stringify({
      status: "DELETED",
      deleted_at: now,
      updated_at: now,
    }),
  });
  return true;
}

/** Extract capability from request (cookie, Authorization: Bearer, x-session-capability). */
export { generateCapability, hashCapability, verifyCapability, extractCapability, SESSION_CAPABILITY_COOKIE, ConflictingCapabilityError } from "@/app/lib/session-capability";