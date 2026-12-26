// Retry the session's background reads (idempotent: a second call changes nothing).
// Requires valid session capability. Session ID alone is insufficient for authorization.
//
// P8 spend caps: every consented job started again is a paid engine read, so one
// engine document is reserved for each before any job is reset; at the cap the answer is
// "busy" and nothing is reset. Jobs without consent read locally and cost nothing.

import { NextRequest, NextResponse } from "next/server";
import { PUBLIC_MESSAGES, errorResponse, logFailure, newRequestId } from "@/app/lib/api-errors";
import { requireSessionCapability } from "@/app/lib/session-auth";
import { loadSession } from "@/app/lib/session-store";
import { jobStore, jobView } from "@/app/lib/jobs/store";
import { BUSY_MESSAGE, SpendCapError } from "@/app/lib/ops/spend-cap";

export async function POST(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
  const requestId = newRequestId();
  const { sessionId } = await params;
  const auth = await requireSessionCapability(request, sessionId);
  if (!auth.ok) return auth.errorResponse!;
  const session = await loadSession(sessionId);
  if (!session) return errorResponse("NOT_FOUND", 404, { requestId, message: PUBLIC_MESSAGES.UNKNOWN_SESSION });
  try {
    const store = jobStore();
    // the jobs retry_extraction_jobs starts again: failed or cancelled (0008)
    const paid = (await store.list(sessionId)).filter(
      (j) => j.cloudConsent && (j.status === "failed" || j.status === "cancelled"),
    ).length;
    if (paid > 0) {
      const over = await (await import("@/app/lib/ops/visitor-limit")).visitorAiLimit(request.headers, paid);
      if (over) return over;
      await (await import("@/app/lib/ops/spend-cap")).reservePaidCall("engine", paid);
    }
    const jobs = await store.retry(sessionId);
    const names = new Map(session.documents.map((d) => [d.documentId, d.filename] as const));
    return NextResponse.json({ sessionId, jobs: jobs.map((j) => jobView(j, names.get(j.documentId) ?? j.documentId)) });
  } catch (err) {
    logFailure(requestId, "jobs.retry", err);
    if (err instanceof SpendCapError) {
      return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true, message: BUSY_MESSAGE });
    }
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true });
  }
}
