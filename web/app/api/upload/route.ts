// PDF intake + validation (FR-001, FR-018, FR-019).
// Accepts 1–5 English PDFs per set; rejects anything else per-file with a
// stated reason. Creates a durable session in the database with a high-entropy
// capability cookie (see app/lib/session-db.ts, app/lib/session-auth.ts).

import { NextRequest, NextResponse } from "next/server";
import {
  attachDocumentObjectMetadata,
  createSession,
  deleteSession,
  getSession,
  saveDocumentFile,
} from "@/app/lib/session";
import {
  deleteDocumentObjects,
  getDefaultObjectStore,
  objectStoreProvider,
} from "@/app/lib/storage/objects";
import { readUploadedPdf, type ReadUpload } from "@/app/lib/ingestion/read-upload";
import {
  finishDirectUpload,
  isDirectUploadBody,
  setCapabilityCookie,
  startDirectUpload,
  UPLOAD_CONTEXT_FIELDS,
} from "@/app/lib/ingestion/direct-upload";
import { createSessionDb } from "@/app/lib/session-db";
import { errorResponse, newRequestId } from "@/app/lib/api-errors";
import { timeAsync } from "@/app/lib/observability/timing";
import { deleteSessionData } from "@/app/lib/ops/session-deletion";

const MIN_FILES = 1;
const MAX_FILES = 5;

/**
 * A failed upload deletes everything it stored, in the documented order
 * (docs/operations.md §2): PDF objects, document and page rows and the context
 * answers; the session ends DELETED. persistSessionUpload writes each `documents` row
 * before its object, so the keys are always found from durable rows. If the cleanup
 * itself fails the session stays DELETING (never served) and the expiry sweep retries
 * it. The answer to the user is the upload's own error either way.
 */
async function cleanUpFailedUpload(sessionId: string, requestId: string): Promise<void> {
  let step: string | undefined;
  try {
    const result = await deleteSessionData(sessionId);
    if (result.ok) return;
    step = result.step;
  } catch {
    // deleteSessionData reports failures as a result; this only guards the unexpected
  }
  console.error("[UPLOAD] failed-upload cleanup did not finish; the sweep retries it", { requestId, step });
}


export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  // Owner §4 #68: a PDF larger than a function request body (Vercel: 4.5 MB) goes straight
  // to Storage. The browser asks here first ("start": the same count, size, type and
  // duplicate checks, a session, a durable row per file, then a one-time upload URL per
  // file), sends each file to its URL, then asks here again ("finish": every server check
  // on the stored bytes). A small set still comes as one form below.
  if ((request.headers.get("content-type") ?? "").startsWith("application/json")) {
    const body = (await request.json().catch(() => null)) as unknown;
    if (!isDirectUploadBody(body)) {
      return errorResponse("VALIDATION_ERROR", 400, { requestId, message: "Unknown upload request." });
    }
    return body.step === "start"
      ? startDirectUpload(body, requestId, cleanUpFailedUpload)
      : finishDirectUpload(request, body, requestId, cleanUpFailedUpload);
  }
  const form = await request.formData();
  const files = form.getAll("documents").filter(
    (f): f is File => f instanceof File
  );

  if (files.length < MIN_FILES || files.length > MAX_FILES) {
    return errorResponse("VALIDATION_ERROR", 400, {
      requestId,
      message: `Upload 1–5 PDF documents (received ${files.length}).`,
    });
  }

  const userContext: Record<string, string> = {};
  for (const field of UPLOAD_CONTEXT_FIELDS) {
    const value = form.get(field);
    if (typeof value === "string" && value.trim()) {
      userContext[field] = value.trim();
    }
  }

  // 1. Require durable storage before accepting any document. The local
  // session remains a cache, never a fallback for unavailable persistence.
  const { isDurableConfigured, persistSessionUpload } = await import(
    "@/app/lib/rag/persist-session"
  );
  if (!isDurableConfigured()) {
    return errorResponse("INTERNAL_ERROR", 503, {
      requestId,
      retryable: true,
      message: "Durable storage is unavailable; upload was not saved.",
    });
  }

  let sessionId: string;
  let capability: string;
  try {
    const created = await timeAsync("upload.createSessionDb", () =>
      createSessionDb({ context: userContext })
    );
    sessionId = created.sessionId;
    capability = created.capability;
  } catch {
    console.error("[UPLOAD] createSessionDb failed", { requestId });
    return errorResponse("INTERNAL_ERROR", 503, { requestId, retryable: true });
  }

  // 2. Process files and extract pages (the shared server checks, ingestion/read-upload.ts)
  const documents: ReadUpload[] = [];
  const rawFiles = new Map<string, Uint8Array>();
  const failures: { filename: string; reason: string }[] = [];

  await Promise.all(
    files.map(async (file, i) => {
      const documentId = `doc-${i + 1}`;
      const buffer = await file.arrayBuffer();
      const read = await readUploadedPdf(buffer, file.name, documentId, requestId);
      if (!read.ok) {
        failures.push({ filename: read.filename, reason: read.reason });
        return;
      }
      documents.push(read.document);
      rawFiles.set(documentId, new Uint8Array(buffer));
    })
  );

  // Never produce a silent partial comparison: any failure fails the set.
  if (failures.length > 0) {
    // No document was stored; the session row still holds the context answers.
    await cleanUpFailedUpload(sessionId, requestId);
    failures.sort((a, b) => a.filename.localeCompare(b.filename));
    return errorResponse("UNPROCESSABLE_DOCUMENTS", 422, {
      requestId,
      message: "One or more files could not be processed.",
      extra: {
        failures: failures.map(({ filename, reason }) => ({ filename, reason })),
      },
    });
  }

  documents.sort((a, b) => a.documentId.localeCompare(b.documentId));

  // 3. Persist documents, pages and bytes before creating any local
  // cache. A failed write must never become a tmpdir-only successful upload.
  let persisted;
  try {
    persisted = await timeAsync("upload.persistSessionUpload", () =>
      persistSessionUpload(
        sessionId,
        documents.map((d) => ({
          documentId: d.documentId,
          filename: d.filename,
          pages: d.pages,
          bytes: rawFiles.get(d.documentId) ?? new Uint8Array(),
        }))
      )
    );
  } catch (err) {
    // Which step failed and the driver's error code (e.g. 42P01 missing table,
    // 28P01 bad password, ECONNREFUSED, ENOTFOUND, 404 bucket). Never the message:
    // it can carry a connection string, a URL or document text.
    const e = err as { step?: string; name?: string; code?: string; status?: number; cause?: { code?: string } };
    console.error("[UPLOAD] persistSessionUpload failed", {
      requestId,
      step: e?.step,
      name: e?.name,
      code: e?.code ?? e?.cause?.code,
      status: e?.status,
    });
    // A cleanup failure must not mask the retryable persistence failure.
    await cleanUpFailedUpload(sessionId, requestId);
    return errorResponse("INTERNAL_ERROR", 503, {
      requestId,
      retryable: true,
      message: "Durable persistence failed; upload was not saved.",
    });
  }

  // 4. Populate the existing instance cache using the durable identity and
  // capability. Reloads can rebuild it from the successfully persisted data.
  const { session } = createSession(documents, userContext, capability, sessionId);
  for (const meta of persisted) {
    attachDocumentObjectMetadata(session.sessionId, meta.documentId, meta);
  }
  for (const [documentId, bytes] of rawFiles) {
    saveDocumentFile(session.sessionId, documentId, bytes);
  }

  // 5. Return response with capability cookie
  const response = NextResponse.json(
    {
      sessionId,
      documents: documents.map(({ documentId, filename, pageCount }) => ({
        documentId,
        filename,
        pageCount,
      })),
    },
    { status: 201 },
  );

  setCapabilityCookie(response, capability);

  return response;
}

export async function DELETE(request: NextRequest) {
  const requestId = newRequestId();
  const { searchParams } = new URL(request.url);
  const sessionId = searchParams.get("sessionId");
  if (!sessionId) {
    return errorResponse("VALIDATION_ERROR", 400, { requestId, message: "sessionId required" });
  }

  // Verify capability before allowing deletion (an expired session may still be closed)
  const { requireSessionCapability } = await import("@/app/lib/session-auth");
  const auth = await requireSessionCapability(request, sessionId, { allowExpired: true });
  if (!auth.ok) {
    return auth.errorResponse!;
  }

  const { deleteSession } = await import("@/app/lib/session");

  // Durable deletion (docs/operations.md §2): DELETING -> derived rows and vectors ->
  // PDF objects -> document rows and context -> DELETED. The object keys come from the
  // durable `documents` rows, so this works on any instance (no cache needed), and a
  // second call finishes a deletion an earlier one left DELETING. An already deleted
  // session still verifies (its capability hash is kept) and deletes again as a no-op.
  const { isDurableConfigured } = await import("@/app/lib/rag/persist-session");
  // A store that is named but not usable goes this way too: the deletion stops at the files and
  // answers 503 (the sweep retries it), never "deleted" while they are still there.
  if (isDurableConfigured() || objectStoreProvider() !== "unset") {
    const { deleteSessionData } = await import("@/app/lib/ops/session-deletion");
    const result = await deleteSessionData(sessionId);
    if (!result.ok) {
      return errorResponse("INTERNAL_ERROR", 503, {
        requestId,
        retryable: true,
        message: "Session deletion did not finish. Please try again.",
      });
    }
    deleteSession(sessionId); // this instance's cache, if it has one
    return NextResponse.json({ deleted: true });
  }

  // Legacy temp-only path (no durable store): the instance cache is the only copy.
  const snapshot = getSession(sessionId)?.documents ?? [];
  const objectKeys = snapshot
    .map((d) => d.objectKey)
    .filter((k): k is string => typeof k === "string");

  if (!deleteSession(sessionId)) {
    return errorResponse("NOT_FOUND", 404, { requestId, message: "Unknown session" });
  }

  // Object + row deletes stay best-effort so a store outage never masks the
  // authoritative metadata delete above.
  try {
    await deleteDocumentObjects(sessionId, objectKeys, getDefaultObjectStore());
  } catch {
    // Authoritative metadata delete above already succeeded.
  }
  try {
    const { deleteSessionDocumentRows, isPostgresConfigured } = await import(
      "@/app/lib/rag/postgres-vector"
    );
    if (isPostgresConfigured()) {
      // documents rows; their pages and chunks (and any old vectors) cascade
      await deleteSessionDocumentRows(sessionId);
    }
  } catch {
    // Row cleanup is best-effort; session metadata is already gone.
  }
  return NextResponse.json({ deleted: true });
}
