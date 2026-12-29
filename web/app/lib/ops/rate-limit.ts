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

export type RateBucket = "upload" | "extract" | "chat" | "compare" | "sample" | "wake" | "report";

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
  // a whole new session copied from the seeded template (D-081): the same allowance as an upload
  sample: { perIp: 10, perSession: 5, windowSeconds: 600 },
  // starts the sleeping engine (002): asked when files are chosen, when they are read, and again
  // while it wakes; the real starts have their own daily limit (app/lib/engine/wake.ts)
  wake: { perIp: 40, perSession: 20, windowSeconds: 600 },
  // "this looks wrong" (writes a row) and the PDF export (builds a file)
  report: { perIp: 60, perSession: 30, windowSeconds: 600 },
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
  // makes a whole session from the sample template (D-081)
  if (path === "/api/sample") return "sample";
  // may start the engine's server (002 US2); GET only looks and is not counted
  if (path === "/api/engine/wake") return "wake";
  if (path === "/api/export" || /^\/api\/reports\/[^/]+$/.test(path)) return "report";
  return null;
}

/** How many counter units one whole upload is. A set up to 4 MB is one form POST to
 *  /api/upload (UPLOAD_UNITS_PER_SET units); a larger set is a direct upload (D-076): two
 *  JSON POSTs, "start" and "finish", one unit each. The middleware gets no request body,
 *  so it tells the two apart by content type only, the same test the route uses. Limits
 *  are multiplied by this, so OPS_RATE_UPLOAD_* still mean "uploads per window" on both
 *  paths. A caller sending only "start" steps gets at most twice as many starts as form
 *  uploads; a start writes rows and signs URLs but carries no PDF bytes. */
export const UPLOAD_UNITS_PER_SET = 2;

/** Counter units of one request: half an upload for a JSON step, else a whole request. */
export function requestUnits(bucket: RateBucket, contentType: string | null): number {
  if (bucket !== "upload") return 1;
  // mirrors app/api/upload/route.ts: JSON = a direct-upload step, anything else = a form
  return (contentType ?? "").startsWith("application/json") ? 1 : UPLOAD_UNITS_PER_SET;
}

/** Units per allowed request of a bucket (the multiplier applied to its limits). */
function unitsPerRequest(bucket: RateBucket): number {
  return bucket === "upload" ? UPLOAD_UNITS_PER_SET : 1;
}

const IP_SHAPE = /^[0-9A-Fa-f:.]{2,45}$/;

/** The client IP as AWS reports it in `x-forwarded-for`. Two addresses are added at the end, after
 *  anything the visitor sent: the visitor's own, then the one of AWS's delivery server, which changes
 *  from request to request. So it is the entry BEFORE the last; an entry further left and `x-real-ip`
 *  can be made up to get a fresh allowance and are not read (D-162). With one entry only (no delivery
 *  server in front) that one counts.
 *  Null when absent or not IP-shaped: such requests share one "unknown" allowance. */
export function clientIp(headers: Headers): string | null {
  const entries = (headers.get("x-forwarded-for") ?? "").split(",").map((entry) => entry.trim());
  const ip = entries.at(-2) ?? entries[0];
  return IP_SHAPE.test(ip) ? ip : null;
}

/** What the host passes on about the caller's address, for the check that D-162 asks for. The caller
 *  names its own address; the answer says only which entry equals it, each entry's kind, and the names of
 *  headers about addresses. Never an address, and nothing about anyone else. TEMPORARY: it goes with the
 *  release that follows the check. */
export function addressShape(headers: Headers, claimed: string) {
  const kind = (value: string) => ({
    kind: /^\d+(\.\d+){3}$/.test(value) ? "v4" : /^\d+(\.\d+){3}:\d+$/.test(value) ? "v4+port" : /^[0-9A-Fa-f:.]+$/.test(value) ? "v6" : "other",
    // the whole address, with or without a port: no guessing piece by piece
    yours: value === claimed || (value.startsWith(`${claimed}:`) && /^\d+$/.test(value.slice(claimed.length + 1))),
  });
  const about = [...headers.keys()].filter((name) => /addr|forward|viewer|client|real-?ip|source/i.test(name));
  return {
    forwarded: (headers.get("x-forwarded-for") ?? "").split(",").map((entry) => kind(entry.trim())),
    headers: Object.fromEntries(about.filter((n) => n !== "x-forwarded-for").map((n) => [n, kind(headers.get(n) ?? "")])),
  };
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
  /** Counter units of this request (requestUnits); default: one whole request. */
  units?: number;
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
  const scale = unitsPerRequest(input.bucket);
  const units = input.units ?? scale;

  const ipPart = await opaqueKey(`ip:${input.ip ?? "unknown"}`, deps.salt);
  const ipHit = await deps.store.hit(`rl:${input.bucket}:ip:${ipPart}:${windowIndex}`, units, rule.perIp * scale, ttl);
  if (!ipHit.allowed) return { ok: false, scope: "ip", retryAfterSeconds };

  if (input.capability) {
    const sessPart = await opaqueKey(`cap:${input.capability}`, deps.salt);
    const sessHit = await deps.store.hit(`rl:${input.bucket}:sess:${sessPart}:${windowIndex}`, units, rule.perSession * scale, ttl);
    if (!sessHit.allowed) return { ok: false, scope: "session", retryAfterSeconds };
  }
  return { ok: true };
}
