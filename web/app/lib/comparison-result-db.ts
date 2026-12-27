// Durable validated comparison result (P2): persist the exact validated
// payload the UI rendered so /api/export serves the SAME authoritative result
// and can refuse stale/mismatched exports.
//
// Authorization stays on sessions.capability_hash (app/lib/session-auth.ts).
// This module stores NO capability or secret material — only the validated
// payload + a document-version fingerprint + timestamps + 24-hour expiry.
//
// Storage: same PostgREST seam as session-db.ts (service key, server-only).
// Fail-closed: reads/writes throw ComparisonResultError; callers decide
// degradation. Retention: rows carry expires_at = now + 24 h and are treated
// as absent once expired (the session lifetime, app/lib/ops/session-lifetime.ts);
// the expiry sweep deletes them with the rest of the session.

import { databaseFetch, resolveDatabase, type DatabaseConfig } from "@/app/lib/db/rest";
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { requireScopeId } from "@/app/lib/rag/ownership";
import {
  isSessionDbConfigured,
} from "@/app/lib/session-db";
import type { SessionDocument } from "@/app/lib/session";
import type {
  ComparisonTable,
  ProvenPlan,
  RegisteredComparisonTable,
  TableCoverage,
} from "@/app/lib/extraction/types";
import { withEvidenceId } from "@/app/lib/evidence-ids";
import type { Extraction, V2Document } from "@/app/lib/engine/client";
import { contentDigest } from "@/app/lib/evidence/canonical";
import { SESSION_LIFETIME_MS } from "@/app/lib/ops/session-lifetime";

export const COMPARISON_RESULT_TTL_MS = SESSION_LIFETIME_MS;

export type ComparisonResultStatus = "READY" | "STALE";

/** Shape persisted in comparison_results.result_json. No capability/secret. */
export interface PersistedComparisonResultPayload {
  schemaVersion: string;
  factListVersion: string;
  documents: { documentId: string; filename: string; pageCount: number }[];
  plans?: ProvenPlan[];
  rows: unknown[];
  presentationGroups?: unknown[];
  contacts?: unknown[];
  userContext: Record<string, string>;
  /** Opaque validated-result fingerprint handed back to the client; chat and
   *  export validate the client's selection against it (M5 tasks 17/19).
   *  Additive field on the existing JSON payload — no schema migration. */
  resultFingerprint?: string;
  /** Server-derived reading coverage (EC-10) when the extraction produced
   *  one. Additive JSON field — no schema migration. */
  coverage?: TableCoverage;
  /** The engine's own results (V2 screens), so a reload shows them again. Additive JSON
   *  field - no schema migration; not part of the result fingerprint. `extractions`: the
   *  engine's own extraction per document id, sent back to the engine's stateless
   *  POST /v1/compare for each selection of plans (D-070); absent in results saved before
   *  P7b-2. What the comparison shows is joined back onto `documents` after the read-back
   *  gate, so an edited extraction can never put words on screen the pages don't print. */
  engine?: { documents: V2Document[]; extractions?: Record<string, Extraction> };
}

export interface ComparisonResultRecord {
  sessionId: string;
  status: ComparisonResultStatus;
  documentFingerprint: string;
  payload: PersistedComparisonResultPayload;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export class ComparisonResultError extends Error {
  readonly step: string;
  constructor(step: string, message: string) {
    super(`comparison-result ${step}: ${message}`);
    this.name = "ComparisonResultError";
    this.step = step;
  }
}

/** Missing table in development = not migrated yet; fall back to local. */
export class ComparisonResultUnconfiguredError extends Error {
  constructor() {
    super("ComparisonResult: comparison_results table is not migrated yet");
    this.name = "ComparisonResultUnconfiguredError";
  }
}

/**
 * Document-version fingerprint: sha256 over ordered document identities.
 * Uses content sha256 when present (durable uploads), else page-count + a
 * stable hash of extracted page text. Any re-upload that changes bytes or
 * page text yields a different fingerprint, so stale results are refused.
 */
export function documentFingerprint(
  documents: ReadonlyArray<Pick<SessionDocument, "documentId" | "filename" | "pageCount" | "pages" | "sha256">>,
): string {
  const canonical = [...documents]
    .sort((a, b) => a.documentId.localeCompare(b.documentId))
    .map((d) => ({
      documentId: d.documentId,
      filename: d.filename,
      pageCount: d.pageCount,
      content:
        d.sha256 ??
        createHash("sha256").update(d.pages.join("\u0000"), "utf8").digest("hex"),
    }));
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

/** The verified-table content a result fingerprint binds. */
export interface FingerprintedTable {
  schemaVersion: string;
  factListVersion: string;
  documents: { documentId: string; filename: string; pageCount: number }[];
  plans?: unknown;
  coverage?: TableCoverage;
  rows: unknown[];
}

/** Opaque validated-result fingerprint over canonical content (key order and
 *  JSON round-trips through Postgres jsonb do not change it). Issued to the
 *  client at extraction; on read-back the stored content must reproduce it,
 *  so a stored result altered after issue no longer matches (AT-PERSIST). */
export function resultFingerprintFor(input: {
  documentFingerprint: string;
  table: FingerprintedTable;
  context: Record<string, string>;
}): string {
  const { schemaVersion, factListVersion, documents, plans, coverage, rows } = input.table;
  return contentDigest({
    v: 2,
    documents: input.documentFingerprint,
    table: { schemaVersion, factListVersion, documents, plans, coverage, rows },
    context: input.context,
  });
}

/** Shared reader of the persisted payload as the validated comparison table
 *  (M5: chat scope validation and the export snapshot must consume the SAME
 *  stored result — no competing reconstruction of validated facts). */
export function comparisonTableFromPayload(
  record: ComparisonResultRecord,
): RegisteredComparisonTable {
  const payload = record.payload;
  return {
    schemaVersion: payload.schemaVersion as "v1",
    factListVersion: payload.factListVersion,
    documents: payload.documents,
    ...(payload.resultFingerprint ? { resultFingerprint: payload.resultFingerprint } : {}),
    ...(payload.plans ? { plans: payload.plans } : {}),
    ...(payload.coverage !== undefined ? { coverage: payload.coverage } : {}),
    presentationGroups: (payload.presentationGroups ?? []) as RegisteredComparisonTable["presentationGroups"],
    rows: (payload.rows as ComparisonTable["rows"]).map((row) => ({
      ...row,
      values: row.values.map((value) => ({
        ...value,
        evidence: value.evidence.map((e) => withEvidenceId(e)),
      })),
    })),
  };
}

function resolveConfig(): DatabaseConfig | null {
  return isSessionDbConfigured() ? resolveDatabase() : null;
}

// Local fallback (dev/tests without Supabase): mirrors the session store's
// tmpdir layout. Same record shape, same 24-hour expiry, same fail-closed
// reads. Never authoritative in production — Supabase is the durable owner.
function resultDir(): string {
  const dir = join(tmpdir(), "insurance-simplified-sessions");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function localPath(sessionId: string): string {
  return join(resultDir(), `${sessionId}.result.json`);
}

function saveLocal(record: ComparisonResultRecord): void {
  writeFileSync(localPath(record.sessionId), JSON.stringify(record));
}

function loadLocal(sessionId: string, now: number): ComparisonResultRecord | null {
  try {
    const record = JSON.parse(
      readFileSync(localPath(sessionId), "utf8"),
    ) as ComparisonResultRecord;
    if (!record || typeof record.sessionId !== "string") return null;
    if (record.status !== "READY") return null;
    return isUsable(record, now) ? record : null;
  } catch {
    return null;
  }
}

async function rest(
  config: DatabaseConfig,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const res = await databaseFetch(config, path, {
    ...init,
    headers: { "content-type": "application/json", ...((init?.headers ?? {}) as Record<string, string>) },
  });
  if (!res.ok) {
    if (
      res.status === 404 &&
      path.startsWith("/rest/v1/comparison_results") &&
      process.env.NODE_ENV !== "production"
    ) {
      throw new ComparisonResultUnconfiguredError();
    }
    throw new ComparisonResultError(
      "postgrest",
      `${init?.method ?? "GET"} ${path} failed with status ${res.status}`,
    );
  }
  return res;
}

/** AWS takes at most 1 MB per request, and 4 or 5 plans can be more. A large result is stored packed (it
 *  shrinks to about a tenth), still in one request: saved whole or not at all. */
const PACK_ABOVE_CHARS = 256 * 1024;
interface PackedResult {
  packed: "gzip-base64";
  data: string;
}

export function packResult(payload: PersistedComparisonResultPayload): PersistedComparisonResultPayload | PackedResult {
  const json = JSON.stringify(payload);
  return json.length > PACK_ABOVE_CHARS ? { packed: "gzip-base64", data: gzipSync(json).toString("base64") } : payload;
}

export function unpackResult(stored: PersistedComparisonResultPayload | PackedResult): PersistedComparisonResultPayload {
  if (!("packed" in stored)) return stored;
  return JSON.parse(gunzipSync(Buffer.from(stored.data, "base64")).toString("utf8")) as PersistedComparisonResultPayload;
}

interface DbRow {
  session_id: string;
  status: ComparisonResultStatus;
  document_fingerprint: string;
  result_json: PersistedComparisonResultPayload | PackedResult;
  created_at: string;
  updated_at: string;
  expires_at: string;
}

/** True when the record is present and not expired. */
export function isUsable(record: ComparisonResultRecord, now = Date.now()): boolean {
  const expires = Date.parse(record.expiresAt);
  return Number.isFinite(expires) && now < expires;
}

/** Upsert the validated result for a session (READY, fresh 24-hour expiry). */
export async function saveComparisonResult(input: {
  sessionId: string;
  documentFingerprint: string;
  payload: PersistedComparisonResultPayload;
}): Promise<void> {
  const scope = requireScopeId(input.sessionId, "saveComparisonResult");
  if (!/^[0-9a-f]{64}$/.test(input.documentFingerprint)) {
    throw new ComparisonResultError("fingerprint", "invalid document fingerprint");
  }
  const now = new Date();
  const expiresAt = new Date(now.getTime() + COMPARISON_RESULT_TTL_MS).toISOString();
  const record: ComparisonResultRecord = {
    sessionId: scope,
    status: "READY",
    documentFingerprint: input.documentFingerprint,
    payload: input.payload,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    expiresAt,
  };
  const config = resolveConfig();
  if (!config) {
    saveLocal(record);
    return;
  }
  try {
    await rest(config, "/rest/v1/comparison_results", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify([
        {
          session_id: scope,
          status: "READY",
          document_fingerprint: input.documentFingerprint,
          result_json: packResult(input.payload),
          created_at: record.createdAt,
          updated_at: record.updatedAt,
          expires_at: expiresAt,
        },
      ]),
    });
  } catch (err) {
    if (err instanceof ComparisonResultUnconfiguredError) {
      saveLocal(record);
      return;
    }
    throw err;
  }
  /** Opportunistic retention sweep: physical rows outlive their 24-hour
   *  expiry without a scheduled job, so piggyback expired-row removal on
   *  each save. Best-effort only — a sweep failure must never fail the
   *  save itself (the new row above is the priority). */
  try {
    await rest(
      config,
      `/rest/v1/comparison_results?expires_at=lt.${encodeURIComponent(now.toISOString())}`,
      { method: "DELETE", headers: { Prefer: "return=minimal" } },
    );
  } catch {
    // Expired rows remain load-bearing-absent (isUsable treats them as gone);
    // the next save retries the sweep.
  }
}

/** Load a session's READY result; null when absent/expired/STALE (fail closed). */
export async function loadComparisonResult(
  sessionId: string,
  now = Date.now(),
): Promise<ComparisonResultRecord | null> {
  const scope = requireScopeId(sessionId, "loadComparisonResult");
  const config = resolveConfig();
  if (!config) return loadLocal(scope, now);
  let rows: DbRow[];
  try {
    const res = await rest(
      config,
      `/rest/v1/comparison_results?session_id=eq.${encodeURIComponent(scope)}&select=*`,
    );
    rows = (await res.json()) as DbRow[];
  } catch (err) {
    if (err instanceof ComparisonResultUnconfiguredError) return loadLocal(scope, now);
    throw err;
  }
  const row = rows[0];
  if (!row) return null;
  const record: ComparisonResultRecord = {
    sessionId: row.session_id,
    status: row.status,
    documentFingerprint: row.document_fingerprint,
    payload: unpackResult(row.result_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
  };
  if (record.status !== "READY") return null;
  return isUsable(record, now) ? record : null;
}

/** Remove a session's stored result from both local and durable stores. */
export async function deleteComparisonResult(sessionId: string): Promise<void> {
  const scope = requireScopeId(sessionId, "deleteComparisonResult");
  try {
    rmSync(localPath(scope), { force: true });
  } catch {
    // Local removal is best-effort; the durable delete below is authoritative.
  }
  const config = resolveConfig();
  if (!config) return;
  try {
    await rest(
      config,
      `/rest/v1/comparison_results?session_id=eq.${encodeURIComponent(scope)}`,
      { method: "DELETE", headers: { Prefer: "return=minimal" } },
    );
  } catch (err) {
    if (err instanceof ComparisonResultUnconfiguredError) return;
    throw err;
  }
}
