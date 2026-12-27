// Next.js middleware (P8): rate limits and the daily spend "busy" answer in front of the
// public routes that cost work. All logic lives in app/lib/ops/guard.ts (tested in
// tests/ops); this file only wires it to the routes below.
import { NextResponse, type NextRequest } from "next/server";
import { opsGuard } from "@/app/lib/ops/guard";

export async function middleware(request: NextRequest) {
  return (await opsGuard(request)) ?? NextResponse.next();
}

// Only these paths run the middleware; the guard itself counts POST requests only.
export const config = {
  matcher: ["/api/upload", "/api/extract", "/api/chat", "/api/jobs/:sessionId/retry", "/api/compare", "/api/sample", "/api/engine/wake", "/api/reports/:sessionId", "/api/export"],
};
