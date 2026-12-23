// Daily and monthly spend caps for paid model calls (P8, 002 T045, docs/operations.md §4).
//
// Every paid provider call path calls reservePaidCall() BEFORE it sends anything:
//   - llm        web/app/lib/llm/client.ts completeJson (each attempt)
//   - engine     a read with the user's cloud consent (web/app/lib/engine/client.ts
//                callEngine; web/app/api/extract/route.ts before jobs are queued)
//
// Fail closed: the call is refused (SpendCapError) unless ALL of these hold:
//   0. an LLM call does not target a free test tier or a development-only endpoint (Groq,
//      Gemini API, NVIDIA): those never see a user's document (D-045, D-036;
//      provider-policy.ts). Checked first, even for a local or unpriced setup;
//   1. OPS_DAILY_SPEND_CAP_USD is a positive number (the owner's approved daily budget;
//      the project's spending limit is $0 until the owner approves one, so unset = $0), and
//      so is OPS_MONTHLY_SPEND_CAP_USD, with the daily cap not above it,
//   2. the per-call worst-case estimate for that kind is configured,
//   3. the durable counter store is configured and answers,
//   4. today's (UTC) committed spend + this call's estimate stays within the daily cap, and
//      this UTC month's within the monthly one.
// A provider on this machine (localhost / 127.0.0.1 / ::1, e.g. a local Ollama) costs
// nothing and is not counted. Reservations are worst-case estimates and are never given
// back (conservative, like the engine's SpendLedger).
//
// The day is reserved before the month, so a full day never uses up the month. The other way
// round, a call the month refuses would keep its place in the day (a counter only goes up).
// So the month is read first: a month that is already full refuses before the day is touched.
// Only calls racing for the month's last dollars can still leave a day reservation behind;
// that only refuses more, and is gone the next UTC day.
//
// Edge-safe: no node: imports (the middleware reads the day's total for "busy").

import { resolveCounterStore, type CounterStore } from "@/app/lib/ops/counter-store";
import { isPublicDocumentsOnlyEndpoint } from "@/app/lib/ops/provider-policy";

// (No "embedding" kind: upload stopped embedding on 2026-11-29 and nothing else embeds.)
export type PaidCallKind = "llm" | "engine";

export type SpendRefusal =
  | "provider_not_allowed"
  | "cap_not_configured"
  | "daily_cap_above_monthly"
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
    super(`LLM call refused by the spend cap (${kind}: ${reason}). ${BUSY_MESSAGE}`);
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
/** A counter's lifetime starts at its first call, so this outlives the longest month. */
const MONTH_KEY_SECONDS = 33 * DAY_SECONDS;

function usd(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Integer micro-dollars (counters are integers); estimates round up, the cap down. */
const microUp = (x: number) => Math.ceil(x * 1_000_000 - 1e-6);
const microDown = (x: number) => Math.floor(x * 1_000_000 + 1e-6);

function positiveUsd(raw: string | undefined): number | null {
  const cap = usd(raw);
  return cap !== null && cap > 0 ? cap : null;
}

export function dailyCapUsd(env: Env = process.env): number | null {
  return positiveUsd(env.OPS_DAILY_SPEND_CAP_USD);
}

export function monthlyCapUsd(env: Env = process.env): number | null {
  return positiveUsd(env.OPS_MONTHLY_SPEND_CAP_USD);
}

/** Both caps, or why no paid call may run: each must be a positive number, and the daily
 *  one must fit inside the monthly one. */
export function spendCaps(
  env: Env = process.env,
): { dayUsd: number; monthUsd: number } | "cap_not_configured" | "daily_cap_above_monthly" {
  const dayUsd = dailyCapUsd(env);
  const monthUsd = monthlyCapUsd(env);
  if (dayUsd === null || monthUsd === null) return "cap_not_configured";
  return dayUsd > monthUsd ? "daily_cap_above_monthly" : { dayUsd, monthUsd };
}

/** Worst-case USD for one call of this kind; null = not configured (refuse). */
export function estimateUsd(kind: PaidCallKind, env: Env = process.env): number | null {
  if (kind === "llm") return usd(env.OPS_COST_LLM_CALL_USD);
  // Set it to the engine's ENGINE_DOCUMENT_COST_CAP_USD (its per-document ceiling);
  // unset = the largest ceiling the engine allows, a true worst case.
  return usd(env.OPS_COST_ENGINE_DOCUMENT_USD) ?? ENGINE_DOCUMENT_MAX_USD;
}

/** False only for a provider on this machine. An unparseable URL counts as paid. */
export function isPaidTarget(kind: PaidCallKind, env: Env = process.env): boolean {
  if (kind === "engine") return true; // consent = cloud models, whatever the engine's URL
  try {
    return !LOCAL_HOSTS.has(new URL(env.LLM_BASE_URL ?? "").hostname.toLowerCase());
  } catch {
    return true;
  }
}

export function spendKey(nowMs: number): string {
  return `spend:day:${new Date(nowMs).toISOString().slice(0, 10)}`;
}

export function monthSpendKey(nowMs: number): string {
  return `spend:month:${new Date(nowMs).toISOString().slice(0, 7)}`;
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

function log(event: string, fields: Record<string, unknown>): void {
  console.warn(JSON.stringify({ event, ...fields }));
}

/** Reserve the worst case of `units` paid calls of `kind` against today's and this month's budget, or
 *  throw SpendCapError. Call it immediately before the provider request. */
export async function reservePaidCall(kind: PaidCallKind, units = 1, deps: SpendDeps = {}): Promise<void> {
  const env = deps.env ?? process.env;
  const refuse = (reason: SpendRefusal): never => {
    log("ops.spend_refused", { kind, reason, units });
    throw new SpendCapError(kind, reason);
  };
  if (kind === "llm" && isPublicDocumentsOnlyEndpoint(env.LLM_BASE_URL)) return refuse("provider_not_allowed");
  if (!isPaidTarget(kind, env)) return;
  if (!Number.isSafeInteger(units) || units < 1) throw new RangeError("units must be a positive integer");

  const caps = spendCaps(env);
  if (typeof caps === "string") return refuse(caps);
  const estimate = estimateUsd(kind, env);
  if (estimate === null) return refuse("estimate_not_configured");
  const store = deps.store !== undefined ? deps.store : resolveCounterStore(env);
  if (!store) return refuse("store_unavailable");

  const nowMs = deps.nowMs ?? Date.now();
  const amount = microUp(estimate) * units;
  const monthLimit = microDown(caps.monthUsd);
  let allowed: boolean;
  try {
    allowed = (await store.read(monthSpendKey(nowMs))) + amount <= monthLimit;
    // keys live two days so a reservation near midnight is still visible to the reader
    if (allowed) ({ allowed } = await store.hit(spendKey(nowMs), amount, microDown(caps.dayUsd), 2 * DAY_SECONDS));
    if (allowed) ({ allowed } = await store.hit(monthSpendKey(nowMs), amount, monthLimit, MONTH_KEY_SECONDS));
  } catch {
    return refuse("store_unavailable");
  }
  if (!allowed) return refuse("cap_reached");
}

/** For the middleware: true when today's budget is used up (cap configured, store
 *  answers, committed >= cap). Anything uncertain returns false: the call path above
 *  still refuses on its own, this only turns a known "cap reached" into a clean 503. A
 *  used-up month is left to the call path on purpose: the middleware cannot see consent, and
 *  would also turn away free reads for the rest of the month. */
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
