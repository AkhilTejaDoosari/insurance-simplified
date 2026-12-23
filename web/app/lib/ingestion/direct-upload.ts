// Direct upload to the object store, Supabase Storage or S3 (owner §4 #68, 2026-12-02). A Vercel function takes a
// request body of at most 4.5 MB (https://vercel.com/docs/functions/limitations#request-body-size);
// the 20 MiB opt-in needs the Performance (4 GB) memory setting, which Hobby doesn't have.
// So a PDF never passes through a function body: POST /api/upload "start" checks what it
// can without the bytes, writes the session and one `documents` row per file (the row
// names the object key BEFORE the object exists, docs/operations.md §2), and returns a
// one-time upload URL per file; the browser PUTs each file to its URL; "finish" (session
// capability first) reads every stored object back and runs every server check on its
// bytes (ingestion/read-upload.ts, the same as the form path). Only then are the pages
// written: a session is rebuilt only from documents with pages (session-db), so nothing of
// an unfinished or refused upload is ever served. Any refusal or failure deletes the session
// in the documented order (deleteSessionData), like a failed form upload.

import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/app/lib/api-errors";
import { MAX_FILE_BYTES, MAX_FILES } from "@/app/lib/ingestion/limits";
import { REASONS } from "@/app/demo/lib/pdf-check";
import { readUploadedPdf, type ReadUpload } from "@/app/lib/ingestion/read-upload";
import { requireScopeId } from "@/app/lib/rag/ownership";
import { requireSessionCapability } from "@/app/lib/session-auth";
import {
  claimSessionStatusDb,
  createSessionDb,
  getSessionDb,
  listSessionDocumentRowsDb,
  SESSION_CAPABILITY_COOKIE,
  updateSessionStatusDb,
} from "@/app/lib/session-db";
import { restoreSession, saveDocumentFile, type SessionDocument } from "@/app/lib/session";
import { getDocumentBytes, isSha256Hex, sha256Hex, signDocumentUpload } from "@/app/lib/storage/objects";
import { SESSION_LIFETIME_SECONDS } from "@/app/lib/ops/session-lifetime";
import { timeAsync } from "@/app/lib/observability/timing";

/** The answers the upload form may carry (kept with the session). */
export const UPLOAD_CONTEXT_FIELDS = ["age", "countryOrResidency", "visaOrStatus", "location", "coverageDates"] as const;

export interface DeclaredFile {
  name: string;
  size: number;
  /** sha256 of the file's bytes, hex, computed in the browser; finish checks it. */
  sha256: string;
  type?: string;
}
export type DirectUploadBody =
  | { step: "start"; files: DeclaredFile[]; context?: Record<string, unknown> }
  | { step: "finish"; sessionId: string };

export function isDirectUploadBody(b: unknown): b is DirectUploadBody {
  if (!b || typeof b !== "object") return false;
  const o = b as Record<string, unknown>;
  if (o.step === "start") return Array.isArray(o.files);
  if (o.step === "finish") return typeof o.sessionId === "string" && o.sessionId.length > 0;
  return false;
}

/** A file refused after the bytes were stored: it never finished arriving. */
export const MISSING_REASON = "This file didn't finish uploading, so it was not read. Please try again.";
/** The stored bytes are not the file that was declared. */
export const CHANGED_REASON = "This file changed while it was uploading, so it was not read. Please try again.";

/**
 * The checks that need no bytes, on what the browser declared: count, type (name or
 * type), size, duplicates (same bytes). The bytes are checked again at finish (size,
 * %PDF- header, password, pages, text layer), so a wrong declaration only refuses itself.
 */
export function checkDeclaredFiles(files: unknown[]): { failures: { filename: string; reason: string }[]; countError?: string } {
  if (files.length < 1 || files.length > MAX_FILES) return { failures: [], countError: `Upload 1–5 PDF documents (received ${files.length}).` };
  const failures: { filename: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const raw of files) {
    const f = (raw ?? {}) as Partial<DeclaredFile>;
    const filename = typeof f.name === "string" && f.name.trim() ? f.name : "(unnamed file)";
    if (typeof f.name !== "string" || (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf")) failures.push({ filename, reason: REASONS.type });
    else if (typeof f.size !== "number" || !Number.isInteger(f.size) || f.size <= 0 || f.size > MAX_FILE_BYTES)
      failures.push({ filename, reason: REASONS.size });
    else if (!isSha256Hex(f.sha256)) failures.push({ filename, reason: REASONS.type });
    else if (seen.has(f.sha256)) failures.push({ filename, reason: REASONS.duplicate });
    else seen.add(f.sha256);
  }
  return { failures };
}

function unprocessable(requestId: string, failures: { filename: string; reason: string }[]) {
  failures.sort((a, b) => a.filename.localeCompare(b.filename));
  return errorResponse("UNPROCESSABLE_DOCUMENTS", 422, {
    requestId,
    message: "One or more files could not be processed.",
    extra: { failures: failures.map(({ filename, reason }) => ({ filename, reason })) },
  });
}

/** The session's capability cookie, as the form upload sets it. */
export function setCapabilityCookie(response: NextResponse, capability: string): NextResponse {
  response.cookies.set(SESSION_CAPABILITY_COOKIE, capability, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_LIFETIME_SECONDS, // 24 h, like everything else of the session
  });
  return response;
}

type Cleanup = (sessionId: string, requestId: string) => Promise<void>;

export async function startDirectUpload(
  body: Extract<DirectUploadBody, { step: "start" }>,
  requestId: string,
  cleanUp: Cleanup,
): Promise<NextResponse> {
  const { failures, countError } = checkDeclaredFiles(body.files);
  if (countError) return errorResponse("VALIDATION_ERROR", 400, { requestId, message: countError });
  if (failures.length) return unprocessable(requestId, failures);
  const files = body.files as DeclaredFile[];

  const { isDurableConfigured, recordDocumentRow } = await import("@/app/lib/rag/persist-session");
  if (!isDurableConfigured()) {
    return errorResponse("INTERNAL_ERROR", 503, {
      requestId,
      retryable: true,
      message: "Durable storage is unavailable; upload was not saved.",
    });
  }
  const context: Record<string, string> = {};
  for (const field of UPLOAD_CONTEXT_FIELDS) {
    const v = body.context?.[field];
    if (typeof v === "string" && v.trim()) context[field] = v.trim();
  }
  let sessionId: string;
  let capability: string;
  try {
    ({ sessionId, capability } = await timeAsync("upload.createSessionDb", () => createSessionDb({ context })));
  } catch {
    console.error("[UPLOAD] createSessionDb failed", { requestId });
    return errorResponse("INTERNAL_ERROR", 503, { requestId, retryable: true });
  }
  const uploads: { documentId: string; filename: string; url: string; headers?: Record<string, string> }[] = [];
  try {
    for (const [i, f] of files.entries()) {
      const documentId = `doc-${i + 1}`;
      // the row first: it names the key before the browser can write the object
      const { objectKey } = await recordDocumentRow(sessionId, { documentId, filename: f.name, sha256: f.sha256 });
      uploads.push({ documentId, filename: f.name, ...(await signDocumentUpload(sessionId, objectKey, f.size)) });
    }
  } catch (err) {
    // never the message or a URL: it can hold a token
    const e = err as { step?: string; name?: string };
    console.error("[UPLOAD] direct upload start failed", { requestId, step: e?.step, name: e?.name });
    await cleanUp(sessionId, requestId);
    return errorResponse("INTERNAL_ERROR", 503, {
      requestId,
      retryable: true,
      message: "Durable persistence failed; upload was not saved.",
    });
  }
  const response = NextResponse.json({ sessionId, uploads }, { headers: { "cache-control": "no-store" } });
  return setCapabilityCookie(response, capability);
}

export async function finishDirectUpload(
  request: NextRequest,
  body: Extract<DirectUploadBody, { step: "finish" }>,
  requestId: string,
  cleanUp: Cleanup,
): Promise<NextResponse> {
  // session capability before any read of rows or objects
  const auth = await requireSessionCapability(request, body.sessionId);
  if (!auth.ok) return auth.errorResponse!;
  let sessionId: string;
  try {
    sessionId = requireScopeId(body.sessionId, "POST /api/upload finish");
  } catch {
    return errorResponse("NOT_FOUND", 404, { requestId, message: "Unknown session" });
  }
  const { writeSessionPages } = await import("@/app/lib/rag/persist-session");
  let row;
  let rows;
  try {
    row = await getSessionDb(sessionId);
    rows = await listSessionDocumentRowsDb(sessionId);
  } catch {
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true });
  }
  if (!row || row.status === "DELETING" || row.status === "DELETED" || rows.length === 0) {
    return errorResponse("NOT_FOUND", 404, { requestId, message: "Unknown upload" });
  }
  const alreadyFinished = () => errorResponse("STATE_CONFLICT", 409, { requestId, message: "This upload was already finished." });
  if (rows.some((r) => r.hasPages)) return alreadyFinished();
  // One finish per upload: a retry or a second click racing this one gets 409 and never
  // reaches the cleanup below, which would delete the upload the first finish completed.
  let claimed: boolean;
  try {
    claimed = await claimSessionStatusDb(sessionId, "DRAFT", "PROCESSING");
  } catch {
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true });
  }
  if (!claimed) return alreadyFinished();

  const failures: { filename: string; reason: string }[] = [];
  const read: (ReadUpload & { sha256: string; objectKey: string; bytes: Uint8Array })[] = [];
  try {
    await Promise.all(
      rows.map(async (r) => {
        const documentId = r.durableId.slice(sessionId.length + 2);
        const bytes = r.objectKey ? await getDocumentBytes(sessionId, r.objectKey) : undefined;
        if (!bytes || !r.objectKey) return void failures.push({ filename: r.filename, reason: MISSING_REASON });
        if (sha256Hex(bytes) !== r.sha256) return void failures.push({ filename: r.filename, reason: CHANGED_REASON });
        const one = await readUploadedPdf(bytes, r.filename, documentId, requestId);
        if (!one.ok) return void failures.push({ filename: one.filename, reason: one.reason });
        read.push({ ...one.document, sha256: r.sha256, objectKey: r.objectKey, bytes });
      }),
    );
  } catch (err) {
    const e = err as { name?: string };
    console.error("[UPLOAD] direct upload finish failed", { requestId, name: e?.name });
    await cleanUp(sessionId, requestId);
    return errorResponse("INTERNAL_ERROR", 503, { requestId, retryable: true, message: "Upload failed; nothing was saved." });
  }
  // Never a silent partial comparison: any refusal refuses the set.
  if (failures.length) {
    await cleanUp(sessionId, requestId);
    return unprocessable(requestId, failures);
  }
  read.sort((a, b) => a.documentId.localeCompare(b.documentId));
  try {
    // every document's pages in one INSERT: the session shows all of them or none
    await writeSessionPages(sessionId, read.map(({ documentId, pages }) => ({ documentId, pages })));
  } catch (err) {
    const e = err as { step?: string; name?: string };
    console.error("[UPLOAD] direct upload pages failed", { requestId, step: e?.step, name: e?.name });
    await cleanUp(sessionId, requestId);
    return errorResponse("INTERNAL_ERROR", 503, {
      requestId,
      retryable: true,
      message: "Durable persistence failed; upload was not saved.",
    });
  }
  try {
    await updateSessionStatusDb(sessionId, "READY");
  } catch {
    // the pages are written and served; the status is informative only
    console.warn("[UPLOAD] direct upload status not marked READY", { requestId });
  }
  // this instance's cache, as the form upload fills it (other instances rebuild from rows)
  const documents: SessionDocument[] = read.map(({ documentId, filename, pageCount, pages, tables, readability, sha256, objectKey }) => ({
    documentId,
    filename,
    pageCount,
    pages,
    tables,
    ...(readability ? { readability } : {}),
    sha256,
    objectKey,
  }));
  const context = Object.fromEntries(
    Object.entries(row.context_json ?? {}).filter((e): e is [string, string] => typeof e[1] === "string"),
  );
  restoreSession(sessionId, documents, context, row.capability_hash, row.created_at);
  for (const d of read) saveDocumentFile(sessionId, d.documentId, d.bytes);
  return NextResponse.json(
    { sessionId, documents: read.map(({ documentId, filename, pageCount }) => ({ documentId, filename, pageCount })) },
    { status: 201 },
  );
}
