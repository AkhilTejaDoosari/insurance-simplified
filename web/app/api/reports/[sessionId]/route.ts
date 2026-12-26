// "Report a wrong value" (sprint item 8, migration 0011): the user marks one fact of their
// own session as wrong. Body: { factKey: "<planId>|<benefit key>", state: <shown state> }.
//
// Requires valid session capability (cookie / Authorization: Bearer / x-session-capability);
// the session id alone is never enough. The fact must belong to one of this session's own
// documents. Stores counts only (value-reports.ts): no printed words, value or free text.
// Answers 204; reporting the same fact again is the same row.

import { NextRequest, NextResponse } from "next/server";
import { PUBLIC_MESSAGES, errorResponse, logFailure, newRequestId } from "@/app/lib/api-errors";
import { requireScopeId } from "@/app/lib/rag/ownership";
import { requireSessionCapability } from "@/app/lib/session-auth";
import { loadSession } from "@/app/lib/session-store";
import {
  FACT_KEY,
  SHOWN_STATES,
  recordValueReport,
  type ShownState,
} from "@/app/lib/value-reports";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const requestId = newRequestId();
  const { sessionId } = await params;
  const auth = await requireSessionCapability(request, sessionId);
  if (!auth.ok) return auth.errorResponse!;
  try {
    requireScopeId(sessionId, "POST /api/reports");
  } catch {
    return errorResponse("NOT_FOUND", 404, {
      requestId,
      message: PUBLIC_MESSAGES.UNKNOWN_SESSION,
    });
  }
  const body = (await request.json().catch(() => null)) as {
    factKey?: unknown;
    state?: unknown;
  } | null;
  const factKey = typeof body?.factKey === "string" ? body.factKey : "";
  const state = typeof body?.state === "string" ? body.state : "";
  if (
    !FACT_KEY.test(factKey) ||
    !factKey.includes("|") ||
    !SHOWN_STATES.includes(state as ShownState)
  ) {
    return errorResponse("VALIDATION_ERROR", 400, {
      requestId,
      message: "Unknown fact",
    });
  }
  const session = await loadSession(sessionId);
  if (!session)
    return errorResponse("NOT_FOUND", 404, {
      requestId,
      message: PUBLIC_MESSAGES.UNKNOWN_SESSION,
    });
  // "<documentId>~<level>|<key>" or "<documentId>|<key>": the document must be this session's
  const documentId = factKey.split("|")[0].split("~")[0];
  if (!session.documents.some((d) => d.documentId === documentId)) {
    return errorResponse("VALIDATION_ERROR", 400, {
      requestId,
      message: "Unknown fact",
    });
  }
  try {
    await recordValueReport(sessionId, factKey, state as ShownState);
    return new NextResponse(null, {
      status: 204,
      headers: { "cache-control": "no-store" },
    });
  } catch (err) {
    logFailure(requestId, "reports.record", err);
    return errorResponse("INTERNAL_ERROR", 500, { requestId });
  }
}
