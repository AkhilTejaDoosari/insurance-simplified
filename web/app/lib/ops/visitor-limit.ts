// How many documents one visitor can have read with AI per UTC day (owner 2026-12-21), on top
// of the per-10-minutes request limits (rate-limit.ts) and the whole site's daily spend cap
// (spend-cap.ts): one visitor cannot use up everyone's budget. Counted per client IP, hashed
// like every other counter key and never logged. Checked after the session capability and
// before the spend is reserved or any provider is called. A read without consent costs
// nothing and is not counted.

import { NextResponse } from "next/server";
import { resolveCounterStore, type CounterStore } from "@/app/lib/ops/counter-store";
import { clientIp, opaqueKey } from "@/app/lib/ops/rate-limit";
import { SpendCapError, secondsUntilUtcMidnight } from "@/app/lib/ops/spend-cap";

/** One full comparison (an upload holds at most 5 documents). */
export const DEFAULT_AI_DOCUMENTS_PER_VISITOR = 5;

type Env = Record<string, string | undefined>;

/** Anything missing or invalid keeps the default: never "unlimited" by typo. */
export function aiDocumentsPerVisitor(env: Env = process.env): number {
  const n = Number(env.OPS_AI_DOCUMENTS_PER_VISITOR_PER_DAY?.trim() || NaN);
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_AI_DOCUMENTS_PER_VISITOR;
}

export interface VisitorLimitDeps {
  env?: Env;
  store?: CounterStore | null;
  nowMs?: number;
}

/** Counts `documents` against the visitor's day. Null: go on. A response: over the limit,
 *  nothing counted. Throws SpendCapError when the store fails (fail closed); with no store
 *  configured the spend reservation that follows refuses the paid call itself. */
export async function visitorAiLimit(headers: Headers, documents: number, deps: VisitorLimitDeps = {}): Promise<NextResponse | null> {
  const env = deps.env ?? process.env;
  const store = deps.store !== undefined ? deps.store : resolveCounterStore(env);
  if (!store) return null;
  const nowMs = deps.nowMs ?? Date.now();
  const limit = aiDocumentsPerVisitor(env);
  const who = await opaqueKey(`ip:${clientIp(headers) ?? "unknown"}`, env.OPS_COUNTER_KEY_SALT);
  let allowed: boolean;
  try {
    ({ allowed } = await store.hit(`ai:day:${new Date(nowMs).toISOString().slice(0, 10)}:ip:${who}`, documents, limit, 2 * 24 * 60 * 60));
  } catch {
    throw new SpendCapError("engine", "store_unavailable");
  }
  if (allowed) return null;
  console.warn(JSON.stringify({ event: "ops.visitor_ai_limited", documents }));
  const retry = secondsUntilUtcMidnight(nowMs);
  return NextResponse.json(
    {
      error: {
        code: "RATE_LIMITED",
        message: `Each visitor can have up to ${limit} documents a day read with AI, and this would go over that. Please try again tomorrow. The sample plans still work.`,
        retryable: true,
        requestId: crypto.randomUUID(),
      },
    },
    { status: 429, headers: { "retry-after": String(retry) } },
  );
}
