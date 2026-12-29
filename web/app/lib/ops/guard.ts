// Request guard run by web/middleware.ts before the costly public routes
// (P8, docs/operations.md §4): rate limits per IP and per session, then, for reading, a "busy" answer
// once today's spend cap is used up. Returns a response to send instead of the route,
// or null to let the request through.
//
// Store not configured: in production every guarded request gets 503 "busy" (fail
// closed: no unlimited public uploads); in development and tests the guard is off so
// local work and e2e run without the proposed counters table. Store errors always fail
// closed. Edge-safe.

import { NextResponse, type NextRequest } from "next/server";
import { resolveCounterStore, type CounterStore } from "@/app/lib/ops/counter-store";
import {
  CAPABILITY_COOKIE,
  addressShape,
  bucketFor,
  checkRateLimit,
  clientIp,
  presentedCapability,
  rateRulesFromEnv,
  requestUnits,
  type RateBucket,
  type RateRule,
} from "@/app/lib/ops/rate-limit";
import { BUSY_MESSAGE, dailyBudgetExhausted, secondsUntilUtcMidnight } from "@/app/lib/ops/spend-cap";

export const RATE_LIMITED_MESSAGE = "Too many requests. Please wait a few minutes and try again.";

export interface GuardDeps {
  store: CounterStore | null;
  production: boolean;
  rules: Record<RateBucket, RateRule>;
  salt?: string;
  env: Record<string, string | undefined>;
  nowMs: () => number;
}

export function defaultGuardDeps(env: Record<string, string | undefined> = process.env): GuardDeps {
  return {
    store: resolveCounterStore(env),
    production: env.NODE_ENV === "production",
    rules: rateRulesFromEnv(env),
    salt: env.OPS_COUNTER_KEY_SALT || undefined,
    env,
    nowMs: () => Date.now(),
  };
}

function requestId(): string {
  return crypto.randomUUID();
}

/** Same body shape as app/lib/api-errors.ts ({ error: { code, message, retryable, requestId } }). */
export function rateLimitedResponse(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    { error: { code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE, retryable: true, requestId: requestId() } },
    { status: 429, headers: { "retry-after": String(retryAfterSeconds) } },
  );
}

export function busyResponse(retryAfterSeconds?: number): NextResponse {
  return NextResponse.json(
    { error: { code: "DEPENDENCY_UNAVAILABLE", message: BUSY_MESSAGE, retryable: true, requestId: requestId() } },
    { status: 503, headers: retryAfterSeconds ? { "retry-after": String(retryAfterSeconds) } : {} },
  );
}

function log(event: string, fields: Record<string, unknown>): void {
  // bucket / scope / reason only: never IPs, capabilities, session ids or paths with ids
  console.warn(JSON.stringify({ event, ...fields }));
}

export async function opsGuard(request: NextRequest, deps: GuardDeps = defaultGuardDeps()): Promise<NextResponse | null> {
  const bucket = bucketFor(request.method, request.nextUrl.pathname);
  if (!bucket) return null;

  // TEMPORARY (D-162): reads and calls nothing, so it is not counted; one whole address only
  const claimed = request.headers.get("x-address-check");
  if (bucket === "chat" && claimed && /^(\d{1,3}(\.\d{1,3}){3}|(?=(.*:){2})[0-9A-Fa-f:]{3,39})$/.test(claimed)) {
    return NextResponse.json(addressShape(request.headers, claimed), { headers: { "cache-control": "no-store" } });
  }

  if (!deps.store) {
    if (!deps.production) return null;
    log("ops.guard_refused", { bucket, reason: "counter_store_not_configured" });
    return busyResponse();
  }

  const nowMs = deps.nowMs();
  try {
    const decision = await checkRateLimit(
      {
        bucket,
        ip: clientIp(request.headers),
        capability: presentedCapability(request.headers, request.cookies.get(CAPABILITY_COOKIE)?.value),
        nowMs,
        units: requestUnits(bucket, request.headers.get("content-type")),
      },
      { store: deps.store, rules: deps.rules, salt: deps.salt },
    );
    if (!decision.ok) {
      log("ops.rate_limited", { bucket, scope: decision.scope });
      return rateLimitedResponse(decision.retryAfterSeconds);
    }
  } catch {
    log("ops.guard_refused", { bucket, reason: "counter_store_error" });
    return busyResponse();
  }

  // Uploads and comparisons are not refused for spend here: an upload makes no paid call
  // (no model call, and no embedding call since 2026-11-29), and the engine comparison is
  // model-free (engine/app/api/compare.py). A sample session (D-081) copies a seeded template:
  // no engine or model call. Chat answers from saved facts with no model; if one is ever configured,
  // lib/llm/client.ts reserves its cost itself. A wake is no model call either: comparisons need the engine too.
  if (bucket === "extract" && (await dailyBudgetExhausted({ env: deps.env, store: deps.store, nowMs }))) {
    log("ops.spend_busy", { bucket });
    return busyResponse(secondsUntilUtcMidnight(nowMs));
  }
  return null;
}
