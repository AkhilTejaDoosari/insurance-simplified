// Engine worker: claim the next job (leased). 204 when there is none.
//
// P8 daily spend cap: a consented job claimed again after its lease expired (attempt 2+)
// is a new paid engine read, so one engine document is reserved before it is handed out
// (the first attempt was reserved by /api/extract or the retry route). At the cap the job
// ends as failed with the busy code (the user sees "busy, try again later" and can retry)
// and the worker gets nothing: no paid read starts.
import { NextRequest, NextResponse } from "next/server";
import { errorResponse, logFailure, newRequestId } from "@/app/lib/api-errors";
import { LEASE_SECONDS, jobStore } from "@/app/lib/jobs/store";
import { WORKER, serviceTokenError } from "@/app/lib/jobs/service-auth";
import { JOB_BUSY_CODE } from "@/app/lib/jobs/busy";
import { SpendCapError } from "@/app/lib/ops/spend-cap";

export async function POST(request: NextRequest) {
  const denied = serviceTokenError(request);
  if (denied) return denied;
  const requestId = newRequestId();
  const body = (await request.json().catch(() => null)) as { worker?: unknown } | null;
  const worker = typeof body?.worker === "string" ? body.worker : "";
  if (!WORKER.test(worker)) return errorResponse("VALIDATION_ERROR", 400, { requestId, message: "worker required" });
  try {
    const store = jobStore();
    const job = await store.claim(worker, LEASE_SECONDS);
    if (!job) return new NextResponse(null, { status: 204 });
    if (job.cloudConsent && job.attempts > 1) {
      try {
        await (await import("@/app/lib/ops/spend-cap")).reservePaidCall("engine");
      } catch (err) {
        if (!(err instanceof SpendCapError)) throw err;
        await store.finish(job.id, worker, "failed", null, JOB_BUSY_CODE);
        return new NextResponse(null, { status: 204 });
      }
    }
    return NextResponse.json({
      job: {
        id: job.id,
        sessionId: job.sessionId,
        documentId: job.documentId,
        cloudConsent: job.cloudConsent,
        attempt: job.attempts,
        leaseSeconds: LEASE_SECONDS,
      },
    });
  } catch (err) {
    logFailure(requestId, "jobs.claim", err);
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true });
  }
}
