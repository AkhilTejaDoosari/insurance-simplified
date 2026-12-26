// The 24-hour expiry sweep (app/lib/ops/session-expiry.ts): deletes sessions older than
// their lifetime, and retries deletions left DELETING, at most EXPIRY_BATCH_SIZE per run.
//
// Called hourly by the GitHub Actions workflow .github/workflows/expire-sessions.yml
// (POST with `Authorization: Bearer <CRON_SECRET>`; Vercel Hobby allows daily crons only);
// GET does the same for a scheduler that can only send GET. Secret: app/lib/ops/cron-secret.ts.
// The answer carries counts only.
import { NextRequest, NextResponse } from "next/server";
import { errorResponse, logFailure, newRequestId } from "@/app/lib/api-errors";
import { cronSecretError } from "@/app/lib/ops/cron-secret";
import { expireSessions } from "@/app/lib/ops/session-expiry";

export const dynamic = "force-dynamic";

async function sweep(request: NextRequest): Promise<NextResponse> {
  const requestId = newRequestId();
  const denied = cronSecretError(request, process.env.CRON_SECRET, requestId, "Expiry sweep not configured.");
  if (denied) return denied;
  try {
    const run = await expireSessions();
    // Some deletions failed: they stay DELETING and the next run retries them. A non-2xx
    // marks this run as failed in the scheduler's log.
    return NextResponse.json(run, { status: run.failed > 0 ? 503 : 200, headers: { "cache-control": "no-store" } });
  } catch (err) {
    logFailure(requestId, "ops.expire_sessions", err);
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true });
  }
}

export const GET = sweep;
export const POST = sweep;
