// Serves an uploaded PDF back to the browser, BYTE-FOR-BYTE as uploaded.
// Simple provenance serving: validate session/document, return the original
// file as application/pdf. No PDF rewriting, no page transformation — page
// selection belongs entirely to the app-owned citation viewer
// (app/view/...?page=N&evidence=..., see app/lib/document-url.ts), which
// renders the cited page itself with PDF.js. The filename segment is
// display-only; documentId is what selects the file. Files live only as
// long as the session (see app/lib/session.ts). Unknown sessions and
// unknown documents fail with distinct explicit 404s, never a silent
// wrong file.
//
// Requires valid session capability (cookie / Authorization: Bearer / x-session-capability).
// Session ID alone is insufficient for authorization.

import { loadSession } from "@/app/lib/session-store";
import { NextRequest, NextResponse } from "next/server";
import { readDocumentFile } from "@/app/lib/session";
import { requireScopeId } from "@/app/lib/rag/ownership";
import { bytesStream, getDocumentStream } from "@/app/lib/storage/objects";
import { requireSessionCapability } from "@/app/lib/session-auth";
import { PUBLIC_MESSAGES, errorResponse, newRequestId } from "@/app/lib/api-errors";

/** A header holds Latin letters only: a name with a curly apostrophe or a long dash made the whole answer
 *  fail. The plain name is for old browsers; `filename*` (RFC 6266) carries the real one. */
function inlineFilename(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  // toWellFormed: half of an emoji would make encodeURIComponent throw
  const real = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `inline; filename="${plain}"; filename*=UTF-8''${real}`;
}

type Params = { params: Promise<{ sessionId: string; documentId: string }> };

/** The link is opened in a browser tab too: there a refusal is its plain sentence, never the
 *  raw answer with its code (constitution VIII; live test 2026-12-29). Same status. */
export async function GET(request: NextRequest, context: Params) {
  const answer = await serve(request, context);
  if (answer.ok || !request.headers.get("accept")?.includes("text/html")) return answer;
  const body = (await answer.clone().json().catch(() => null)) as { error?: { message?: string } } | null;
  return new NextResponse(body?.error?.message ?? PUBLIC_MESSAGES.INTERNAL_ERROR, {
    status: answer.status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store" },
  });
}

async function serve(
  request: NextRequest,
  { params }: Params,
): Promise<NextResponse> {
  const requestId = newRequestId();
  const { sessionId, documentId } = await params;

  // Verify capability before accessing session data
  const auth = await requireSessionCapability(request, sessionId);
  if (!auth.ok) {
    return auth.errorResponse!;
  }

  // P3-A ownership seam: authorization/scope is checked BEFORE any byte
  // fetch — unscoped callers fail closed here and never reach the store.
  try {
    requireScopeId(sessionId, "GET /api/document");
  } catch {
    return errorResponse("NOT_FOUND", 404, { requestId, message: PUBLIC_MESSAGES.UNKNOWN_SESSION });
  }

  const session = await loadSession(sessionId);
  if (!session) {
    return errorResponse("NOT_FOUND", 404, { requestId, message: PUBLIC_MESSAGES.UNKNOWN_SESSION });
  }
  const doc = session.documents.find((d) => d.documentId === documentId);
  if (!doc) {
    return errorResponse("NOT_FOUND", 404, { requestId, message: "Unknown document" });
  }
  // P3-A: durable object store first (survives restarts), legacy
  // session-temp fallback second. Either leg returns the ORIGINAL bytes —
  // the viewer/PDF.js path stays byte-identical. Streamed (owner §4 #68): a function
  // response holds at most 4.5 MB unless it is streamed
  // (https://vercel.com/docs/functions/limitations#request-body-size), and a plan PDF can
  // be 20 MB; the Storage stream is passed on without holding the whole file.
  let body: ReadableStream<Uint8Array> | undefined;
  if (doc.objectKey) {
    try {
      body = await getDocumentStream(sessionId, doc.objectKey);
    } catch {
      body = undefined;
    }
  }
  if (!body) {
    const local = readDocumentFile(sessionId, documentId);
    if (local) body = bytesStream(new Uint8Array(local));
  }
  if (!body) {
    return errorResponse("NOT_FOUND", 404, { requestId, message: "Unknown document" });
  }
  return new NextResponse(body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": inlineFilename(doc.filename),
      "cache-control": "private, no-store",
    },
  });
}
