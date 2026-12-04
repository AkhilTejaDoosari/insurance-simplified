// Rate limits for the public API routes that cost work: uploads, extraction, chat and the
// engine comparison (P8, owner #66; docs/operations.md §4 "Abuse and spend controls").
//
// Fixed windows, counted twice per request: per client IP and per session. The session
// key is the hash of the presented capability (cookie / Bearer / x-session-capability),
// never the caller-supplied session id: naming someone else's session id must not use
// up their allowance, and the capability is unknown to anyone else. A request without a
// capability (the first upload) is limited per IP only. IPs and capabilities are hashed
// before they become counter keys; neither is logged.
//
// Edge-safe (middleware): Web Crypto and fetch only.

import type { CounterStore } from "@/app/lib/ops/counter-store";

export type RateBucket = "upload" | "extract" | "chat" | "compare";

export interface RateRule {
  /** Requests allowed per client IP per window. */
  perIp: number;
  /** Requests allowed per session capability per window. */
  perSession: number;
  windowSeconds: number;
}

/** Starting points; an operator changes them with OPS_RATE_* variables (names below). */
export const DEFAULT_RATE_RULES: Readonly<Record<RateBucket, RateRule>> = Object.freeze({
  upload: { perIp: 10, perSession: 5, windowSeconds: 600 },
  extract: { perIp: 20, perSession: 10, windowSeconds: 600 },
  chat: { perIp: 60, perSession: 30, windowSeconds: 600 },
  // one engine call per plan selection (the screen keeps each answer); 5 plans have 26
  // selections of 2 or more, so 30 per session covers every one of them
  compare: { perIp: 60, perSession: 30, windowSeconds: 600 },
});

/** Must equal SESSION_CAPABILITY_COOKIE (app/lib/session-capability.ts imports node:crypto,
 *  which the Edge runtime lacks; tests/ops pin the two together). */
export const CAPABILITY_COOKIE = "sid_cap";

type Env = Record<string, string | undefined>;

function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  // An invalid value keeps the default: never "unlimited" by typo.
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

/** Rules from OPS_RATE_<BUCKET>_PER_IP, OPS_RATE_<BUCKET>_PER_SESSION and
 *  OPS_RATE_WINDOW_SECONDS; anything missing or invalid keeps the default. */
export function rateRulesFromEnv(env: Env = process.env): Record<RateBucket, RateRule> {
  const window = env.OPS_RATE_WINDOW_SECONDS;
  const out = {} as Record<RateBucket, RateRule>;
  for (const bucket of Object.keys(DEFAULT_RATE_RULES) as RateBucket[]) {
    const d = DEFAULT_RATE_RULES[bucket];
    const p = bucket.toUpperCase();
    out[bucket] = {
      perIp: positiveInt(env[`OPS_RATE_${p}_PER_IP`], d.perIp),
      perSession: positiveInt(env[`OPS_RATE_${p}_PER_SESSION`], d.perSession),
      windowSeconds: positiveInt(window, d.windowSeconds),
    };
  }
  return out;
}

/** Which bucket a request counts against; null = not rate limited here. */
export function bucketFor(method: string, pathname: string): RateBucket | null {
  if (method.toUpperCase() !== "POST") return null;
  const path = pathname.replace(/\/+$/, "");
  if (path === "/api/upload") return "upload";
  if (path === "/api/extract") return "extract";
  // a retry re-runs the session's reads: same cost as an extraction
  if (/^\/api\/jobs\/[^/]+\/retry$/.test(path)) return "extract";
  if (path === "/api/chat") return "chat";
  // a synchronous engine call (POST /v1/compare) per request (owner #66)
  if (path === "/api/compare") return "compare";
  return null;
}

const IP_SHAPE = /^[0-9A-Fa-f:.]{2,45}$/;

/** The client IP as set by the hosting proxy. On Vercel `x-real-ip` / the first
 *  `x-forwarded-for` entry is written by the platform; behind any other proxy these
 *  headers are only trustworthy if that proxy overwrites them (docs/operations.md).
 *  Null when absent or not IP-shaped: such requests share one "unknown" allowance. */
export function clientIp(headers: Headers): string | null {
  const real = headers.get("x-real-ip")?.trim();
  if (real && IP_SHAPE.test(real)) return real;
  const first = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (first && IP_SHAPE.test(first)) return first;
  return null;
}

/** The presented session capability (not verified here: it only selects a counter).
 *  Same transports as app/lib/session-capability.ts extractCapability. */
export function presentedCapability(headers: Headers, cookieValue: string | undefined): string | null {
  if (cookieValue && cookieValue.trim()) return cookieValue.trim();
  const auth = headers.get("authorization");
  const bearer = auth && /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (bearer && bearer[1].trim()) return bearer[1].trim();
  const header = headers.get("x-session-capability")?.trim();
  return header ? header : null;
}

/** Opaque counter-key part: SHA-256 of salt + value, first 32 hex characters.
 *  OPS_COUNTER_KEY_SALT (optional, a server secret) stops dictionary reversal of IPs. */
export async function opaqueKey(value: string, salt = ""): Promise<string> {
  const data = new TextEncoder().encode(`${salt}\u0000${value}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  let hex = "";
  for (const b of digest) hex += b.toString(16).padStart(2, "0");
  return hex.slice(0, 32);
}

export type RateDecision =
  | { ok: true }
  | { ok: false; scope: "ip" | "session"; retryAfterSeconds: number };

export interface RateCheckInput {
  bucket: RateBucket;
  ip: string | null;
  capability: string | null;
  nowMs: number;
}

export interface RateCheckDeps {
  store: CounterStore;
  rules: Record<RateBucket, RateRule>;
  salt?: string;
}

/** Count one request against the IP allowance, then the session allowance.
 *  Throws when the store fails (the caller fails closed). */
export async function checkRateLimit(input: RateCheckInput, deps: RateCheckDeps): Promise<RateDecision> {
  const rule = deps.rules[input.bucket];
  const windowIndex = Math.floor(input.nowMs / 1000 / rule.windowSeconds);
  const retryAfterSeconds = Math.max(1, Math.ceil((windowIndex + 1) * rule.windowSeconds - input.nowMs / 1000));
  const ttl = rule.windowSeconds * 2;

  const ipPart = await opaqueKey(`ip:${input.ip ?? "unknown"}`, deps.salt);
  const ipHit = await deps.store.hit(`rl:${input.bucket}:ip:${ipPart}:${windowIndex}`, 1, rule.perIp, ttl);
  if (!ipHit.allowed) return { ok: false, scope: "ip", retryAfterSeconds };

  if (input.capability) {
    const sessPart = await opaqueKey(`cap:${input.capability}`, deps.salt);
    const sessHit = await deps.store.hit(`rl:${input.bucket}:sess:${sessPart}:${windowIndex}`, 1, rule.perSession, ttl);
    if (!sessHit.allowed) return { ok: false, scope: "session", retryAfterSeconds };
  }
  return { ok: true };
}
