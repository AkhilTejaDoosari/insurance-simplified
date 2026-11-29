// The 24-hour expiry sweep (app/lib/ops/session-expiry.ts): deletes sessions older than
// their lifetime, and retries deletions left DELETING, at most EXPIRY_BATCH_SIZE per run.
//
// Called hourly by the GitHub Actions workflow .github/workflows/expire-sessions.yml
// (POST with `Authorization: Bearer <CRON_SECRET>`; Vercel Hobby allows daily crons only);
// GET does the same for a scheduler that can only send GET. The secret is compared in constant time (as SHA-256 digests, so its length
// is not revealed) and never logged. No CRON_SECRET configured -> 503: the route never
// runs unauthenticated. The answer carries counts only.
import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { errorResponse, logFailure, newRequestId } from "@/app/lib/api-errors";
import { expireSessions } from "@/app/lib/ops/session-expiry";

export const dynamic = "force-dynamic";

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

function cronSecretError(request: NextRequest, requestId: string): NextResponse | null {
  const expected = process.env.CRON_SECRET ?? "";
  if (!expected) {
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, message: "Expiry sweep not configured." });
  }
  const header = request.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!given || !timingSafeEqual(digest(given), digest(expected))) {
    return errorResponse("SESSION_AUTH_REQUIRED", 401, { requestId, message: "Cron secret required." });
  }
  return null;
}

async function sweep(request: NextRequest): Promise<NextResponse> {
  const requestId = newRequestId();
  const denied = cronSecretError(request, requestId);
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
