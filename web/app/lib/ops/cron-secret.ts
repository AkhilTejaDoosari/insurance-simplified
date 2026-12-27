// The shared secret of the scheduled jobs (the route passes its CRON_SECRET), compared in constant time (as SHA-256 digests,
// so its length is not revealed) and never logged. Not configured -> 503: a job route never runs open.
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/app/lib/api-errors";

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

export function cronSecretError(
  request: NextRequest,
  expected: string | undefined,
  requestId: string,
  notConfigured: string,
): NextResponse | null {
  if (!expected) return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, message: notConfigured });
  const header = request.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!given || !timingSafeEqual(digest(given), digest(expected))) {
    return errorResponse("SESSION_AUTH_REQUIRED", 401, { requestId, message: "Cron secret required." });
  }
  return null;
}
