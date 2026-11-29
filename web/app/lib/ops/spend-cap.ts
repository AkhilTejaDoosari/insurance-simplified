// Daily spend cap for paid model calls (P8, docs/operations.md §4).
//
// Every paid provider call path calls reservePaidCall() BEFORE it sends anything:
//   - llm        web/app/lib/llm/client.ts completeJson (each attempt)
//   - embedding  web/app/lib/rag/embeddings.ts postBatch (each attempt)
//   - engine     a read with the user's cloud consent (web/app/lib/engine/client.ts
//                callEngine; web/app/api/extract/route.ts before jobs are queued)
//
// Fail closed: the call is refused (SpendCapError) unless ALL of these hold:
//   1. OPS_DAILY_SPEND_CAP_USD is a positive number (the owner's approved daily budget;
//      the project's spending limit is $0 until the owner approves one, so unset = $0),
//   2. the per-call worst-case estimate for that kind is configured,
//   3. the durable counter store is configured and answers,
//   4. today's (UTC) committed spend + this call's estimate stays within the cap.
// A provider on this machine (localhost / 127.0.0.1 / ::1, e.g. a local Ollama) costs
// nothing and is not counted. Reservations are worst-case estimates and are never given
// back (conservative, like the engine's SpendLedger).
//
// Edge-safe: no node: imports (the middleware reads the day's total for "busy").

import { resolveCounterStore, type CounterStore } from "@/app/lib/ops/counter-store";

export type PaidCallKind = "llm" | "embedding" | "engine";

export type SpendRefusal =
  | "cap_not_configured"
  | "estimate_not_configured"
  | "store_unavailable"
  | "cap_reached";

/** User-facing text for every refusal (also the middleware's "busy" body). */
export const BUSY_MESSAGE = "We're busy right now. Please try again later.";

export class SpendCapError extends Error {
  readonly reason: SpendRefusal;
  readonly kind: PaidCallKind;
  constructor(kind: PaidCallKind, reason: SpendRefusal) {
    // Starts with "LLM" on purpose: the extract route already maps "LLM…" errors to a
    // retryable 503 instead of a 500. Kind and reason only: no amounts, keys or URLs.
    super(`LLM call refused by the daily spend cap (${kind}: ${reason}). ${BUSY_MESSAGE}`);
    this.name = "SpendCapError";
    this.reason = reason;
    this.kind = kind;
  }
}

type Env = Record<string, string | undefined>;

/** The engine never spends more than this per document (engine/app/api/extract.py
 *  MAX_DOCUMENT_COST_USD, owner decision 2026-11-27): a known worst case. */
export const ENGINE_DOCUMENT_MAX_USD = 1.0;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const DAY_SECONDS = 24 * 60 * 60;

function usd(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Integer micro-dollars (counters are integers); estimates round up, the cap down. */
const microUp = (x: number) => Math.ceil(x * 1_000_000 - 1e-6);
const microDown = (x: number) => Math.floor(x * 1_000_000 + 1e-6);

export function dailyCapUsd(env: Env = process.env): number | null {
  const cap = usd(env.OPS_DAILY_SPEND_CAP_USD);
  return cap !== null && cap > 0 ? cap : null;
}

/** Worst-case USD for one call of this kind; null = not configured (refuse). */
export function estimateUsd(kind: PaidCallKind, env: Env = process.env): number | null {
  if (kind === "llm") return usd(env.OPS_COST_LLM_CALL_USD);
  if (kind === "embedding") return usd(env.OPS_COST_EMBEDDING_CALL_USD);
  // Set it to the engine's ENGINE_DOCUMENT_COST_CAP_USD (its per-document ceiling);
  // unset = the largest ceiling the engine allows, a true worst case.
  return usd(env.OPS_COST_ENGINE_DOCUMENT_USD) ?? ENGINE_DOCUMENT_MAX_USD;
}

/** False only for a provider on this machine. An unparseable URL counts as paid. */
export function isPaidTarget(kind: PaidCallKind, env: Env = process.env): boolean {
  if (kind === "engine") return true; // consent = cloud models, whatever the engine's URL
  const raw = kind === "llm" ? env.LLM_BASE_URL : env.EMBEDDING_BASE_URL;
  try {
    return !LOCAL_HOSTS.has(new URL(raw ?? "").hostname.toLowerCase());
  } catch {
    return true;
  }
}

export function spendKey(nowMs: number): string {
  return `spend:day:${new Date(nowMs).toISOString().slice(0, 10)}`;
}

export function secondsUntilUtcMidnight(nowMs: number): number {
  const s = Math.ceil((DAY_SECONDS * 1000 - (nowMs % (DAY_SECONDS * 1000))) / 1000);
  return Math.max(1, s);
}

export interface SpendDeps {
  env?: Env;
  store?: CounterStore | null;
  nowMs?: number;
}

/** Vitest runs the existing provider tests against mocked fetch with no budget
 *  configured; they are not spend tests. Never true outside vitest (NODE_ENV=test and
 *  VITEST=true both required); tests/ops set OPS_SPEND_GUARD=enforce to test the guard. */
function vitestBypass(env: Env): boolean {
  return env.VITEST === "true" && env.NODE_ENV === "test" && env.OPS_SPEND_GUARD !== "enforce";
}

function log(event: string, fields: Record<string, unknown>): void {
  console.warn(JSON.stringify({ event, ...fields }));
}

/** Reserve the worst case of `units` paid calls of `kind` against today's budget, or
 *  throw SpendCapError. Call it immediately before the provider request. */
export async function reservePaidCall(kind: PaidCallKind, units = 1, deps: SpendDeps = {}): Promise<void> {
  const env = deps.env ?? process.env;
  if (deps.env === undefined && vitestBypass(env)) return;
  if (!isPaidTarget(kind, env)) return;
  if (!Number.isSafeInteger(units) || units < 1) throw new RangeError("units must be a positive integer");

  const refuse = (reason: SpendRefusal): never => {
    log("ops.spend_refused", { kind, reason, units });
    throw new SpendCapError(kind, reason);
  };
  const cap = dailyCapUsd(env);
  if (cap === null) return refuse("cap_not_configured");
  const estimate = estimateUsd(kind, env);
  if (estimate === null) return refuse("estimate_not_configured");
  const store = deps.store !== undefined ? deps.store : resolveCounterStore(env);
  if (!store) return refuse("store_unavailable");

  const nowMs = deps.nowMs ?? Date.now();
  let allowed: boolean;
  try {
    // keys live two days so a reservation near midnight is still visible to the reader
    ({ allowed } = await store.hit(spendKey(nowMs), microUp(estimate) * units, microDown(cap), 2 * DAY_SECONDS));
  } catch {
    return refuse("store_unavailable");
  }
  if (!allowed) return refuse("cap_reached");
}

/** For the middleware: true when today's budget is used up (cap configured, store
 *  answers, committed >= cap). Anything uncertain returns false: the call path above
 *  still refuses on its own, this only turns a known "cap reached" into a clean 503. */
export async function dailyBudgetExhausted(deps: SpendDeps = {}): Promise<boolean> {
  const env = deps.env ?? process.env;
  const cap = dailyCapUsd(env);
  const store = deps.store !== undefined ? deps.store : resolveCounterStore(env);
  if (cap === null || !store) return false;
  try {
    return (await store.read(spendKey(deps.nowMs ?? Date.now()))) >= microDown(cap);
  } catch {
    return false;
  }
}
