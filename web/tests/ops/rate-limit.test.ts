// P8 rate limits: per client IP and per session capability, clear 429, fail closed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { SESSION_CAPABILITY_COOKIE } from "@/app/lib/session-capability";
import {
  CAPABILITY_COOKIE,
  DEFAULT_RATE_RULES,
  bucketFor,
  checkRateLimit,
  clientIp,
  opaqueKey,
  presentedCapability,
  rateRulesFromEnv,
  requestUnits,
  UPLOAD_UNITS_PER_SET,
} from "@/app/lib/ops/rate-limit";
import { RATE_LIMITED_MESSAGE, opsGuard, type GuardDeps } from "@/app/lib/ops/guard";
import { BUSY_MESSAGE, spendKey } from "@/app/lib/ops/spend-cap";
import { config as middlewareConfig } from "@/middleware";
import { MemoryCounterStore } from "./memory-counter-store";

const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);

function req(path: string, init: { method?: string; ip?: string; cookie?: string; bearer?: string; contentType?: string } = {}) {
  const headers = new Headers();
  if (init.contentType) headers.set("content-type", init.contentType);
  if (init.ip) headers.set("x-forwarded-for", `10.0.0.1, ${init.ip}, 192.0.2.1`);
  if (init.cookie) headers.set("cookie", `${SESSION_CAPABILITY_COOKIE}=${init.cookie}`);
  if (init.bearer) headers.set("authorization", `Bearer ${init.bearer}`);
  return new NextRequest(`http://localhost${path}`, { method: init.method ?? "POST", headers });
}

function deps(store: MemoryCounterStore | null, over: Partial<GuardDeps> = {}): GuardDeps {
  return {
    store,
    production: true,
    rules: {
      upload: { perIp: 3, perSession: 2, windowSeconds: 600 },
      extract: { perIp: 3, perSession: 2, windowSeconds: 600 },
      chat: { perIp: 4, perSession: 2, windowSeconds: 600 },
      compare: { perIp: 3, perSession: 2, windowSeconds: 600 },
      sample: { perIp: 3, perSession: 2, windowSeconds: 600 },
      wake: { perIp: 3, perSession: 2, windowSeconds: 600 },
      report: { perIp: 3, perSession: 2, windowSeconds: 600 },
    },
    env: {},
    nowMs: () => NOW,
    ...over,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("which requests are limited", () => {
  it("counts POST uploads, extraction, job retries, chat, reports and the export; nothing else", () => {
    expect(bucketFor("POST", "/api/upload")).toBe("upload");
    expect(bucketFor("POST", "/api/extract")).toBe("extract");
    expect(bucketFor("POST", "/api/jobs/sess-abc/retry")).toBe("extract");
    expect(bucketFor("POST", "/api/chat/")).toBe("chat");
    expect(bucketFor("DELETE", "/api/upload")).toBeNull(); // closing a session is never limited
    expect(bucketFor("GET", "/api/jobs/sess-abc")).toBeNull();
    expect(bucketFor("POST", "/api/jobs/sess-abc/cancel")).toBeNull();
    // audit 2026-12-26: these two write a row or build a file, so they are limited too
    expect(bucketFor("POST", "/api/export")).toBe("report");
    expect(bucketFor("POST", "/api/reports/sess-abc")).toBe("report");
  });

  it("the middleware matcher covers exactly the limited routes", () => {
    // owner §4 #66 (2026-12-02): /api/compare joined the limited routes
    // owner 2026-12-04 (demo-first, D-081): /api/sample makes a whole session like an upload
    // 002 T041 (FR-026): /api/engine/wake may start the engine's server
    expect(middlewareConfig.matcher).toEqual([
      "/api/upload",
      "/api/extract",
      "/api/chat",
      "/api/jobs/:sessionId/retry",
      "/api/compare",
      "/api/sample",
      "/api/engine/wake",
      "/api/reports/:sessionId",
      "/api/export",
    ]);
  });

  it("counts POST /api/engine/wake in its own bucket; looking (GET) is not limited, and a used-up AI budget does not stop a wake", async () => {
    expect(bucketFor("POST", "/api/engine/wake")).toBe("wake");
    expect(bucketFor("GET", "/api/engine/wake")).toBeNull();
    const store = new MemoryCounterStore(() => NOW);
    await store.hit(spendKey(NOW), 5_000_000, 5_000_000, 86_400);
    const d = deps(store, { env: { OPS_DAILY_SPEND_CAP_USD: "1" } });
    const ask = () => opsGuard(req("/api/engine/wake", { ip: "203.0.113.9" }), d);
    for (let i = 0; i < 3; i++) expect(await ask()).toBeNull();
    expect((await ask())?.status).toBe(429);
  });

  it("counts POST /api/sample in its own bucket with upload's allowance (D-081); other methods are not limited", () => {
    expect(bucketFor("POST", "/api/sample")).toBe("sample");
    expect(bucketFor("POST", "/api/sample/")).toBe("sample");
    expect(bucketFor("GET", "/api/sample")).toBeNull();
    expect(DEFAULT_RATE_RULES.sample).toEqual(DEFAULT_RATE_RULES.upload);
    const rules = rateRulesFromEnv({ OPS_RATE_SAMPLE_PER_IP: "4" });
    expect(rules.sample).toEqual({ perIp: 4, perSession: DEFAULT_RATE_RULES.sample.perSession, windowSeconds: 600 });
  });

  it("counts POST /api/compare in its own bucket (owner #66); other methods are not limited", () => {
    expect(bucketFor("POST", "/api/compare")).toBe("compare");
    expect(bucketFor("POST", "/api/compare/")).toBe("compare");
    expect(bucketFor("GET", "/api/compare")).toBeNull();
    expect(DEFAULT_RATE_RULES.compare).toEqual({ perIp: 60, perSession: 30, windowSeconds: 600 });
    const rules = rateRulesFromEnv({ OPS_RATE_COMPARE_PER_IP: "7", OPS_RATE_COMPARE_PER_SESSION: "x" });
    expect(rules.compare).toEqual({ perIp: 7, perSession: DEFAULT_RATE_RULES.compare.perSession, windowSeconds: 600 });
  });

  it("reads the capability from the same cookie name as the session code", () => {
    expect(CAPABILITY_COOKIE).toBe(SESSION_CAPABILITY_COOKIE);
    const h = new Headers({ authorization: "Bearer cap-b", "x-session-capability": "cap-x" });
    expect(presentedCapability(h, "cap-c")).toBe("cap-c");
    expect(presentedCapability(h, undefined)).toBe("cap-b");
    expect(presentedCapability(new Headers({ "x-session-capability": "cap-x" }), undefined)).toBe("cap-x");
    expect(presentedCapability(new Headers(), undefined)).toBeNull();
  });

  it("takes the platform-set client IP, ignoring anything not IP-shaped", () => {
    expect(clientIp(new Headers({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "203.0.113.8, 198.51.100.1, 192.0.2.1" }))).toBe("198.51.100.1");
    // the delivery server's address changes; the visitor stays the same visitor
    expect(clientIp(new Headers({ "x-forwarded-for": "198.51.100.1, 192.0.2.2" }))).toBe("198.51.100.1");
    expect(clientIp(new Headers({ "x-real-ip": "203.0.113.7" }))).toBeNull(); // a visitor can send it
    expect(clientIp(new Headers({ "x-forwarded-for": "2001:db8::1" }))).toBe("2001:db8::1");
    expect(clientIp(new Headers({ "x-forwarded-for": "<script>" }))).toBeNull();
    expect(clientIp(new Headers())).toBeNull();
  });

  it("the address check names no address: only which entry is the caller's own", async () => {
    const headers = new Headers({ "x-forwarded-for": "203.0.113.8, 198.51.100.1, 192.0.2.1:443", "x-real-ip": "203.0.113.8", cookie: "a=b", "x-address-check": "198.51.100.1" });
    const answer = await opsGuard(new NextRequest("http://localhost/api/chat", { method: "POST", headers }), deps(null));
    const body = await answer!.text();
    expect(JSON.parse(body).forwarded.map((e: { kind: string; yours: boolean }) => [e.kind, e.yours])).toEqual([["v4", false], ["v4", true], ["v4+port", false]]);
    expect(body).not.toMatch(/\d+\.\d+\.\d+/);
    expect(body).not.toContain("a=b");
    headers.set("x-address-check", "198.51.100."); // a piece of an address gets no answer
    expect((await opsGuard(new NextRequest("http://localhost/api/chat", { method: "POST", headers }), deps(null)))?.status).toBe(503); // treated like any other
  });

  it("configuration can tighten or loosen limits, but a typo never means unlimited", () => {
    const rules = rateRulesFromEnv({
      OPS_RATE_CHAT_PER_IP: "5",
      OPS_RATE_CHAT_PER_SESSION: "abc",
      OPS_RATE_UPLOAD_PER_IP: "0",
      OPS_RATE_WINDOW_SECONDS: "-3",
    });
    expect(rules.chat).toEqual({ perIp: 5, perSession: DEFAULT_RATE_RULES.chat.perSession, windowSeconds: 600 });
    expect(rules.upload.perIp).toBe(DEFAULT_RATE_RULES.upload.perIp);
  });
});

describe("per IP and per session counting", () => {
  it("refuses the request after the per-IP allowance, then allows it in the next window", async () => {
    const store = new MemoryCounterStore(() => NOW);
    const d = { store, rules: deps(store).rules };
    const one = { bucket: "chat" as const, ip: "203.0.113.7", capability: null, nowMs: NOW };
    for (let i = 0; i < 4; i++) expect((await checkRateLimit(one, d)).ok).toBe(true);
    const refused = await checkRateLimit(one, d);
    expect(refused).toEqual({ ok: false, scope: "ip", retryAfterSeconds: 600 - ((NOW / 1000) % 600) });
    // another IP has its own allowance
    expect((await checkRateLimit({ ...one, ip: "203.0.113.8" }, d)).ok).toBe(true);
    // next window
    expect((await checkRateLimit({ ...one, nowMs: NOW + 600_000 }, d)).ok).toBe(true);
  });

  it("limits one session across IPs (capability hash, not the caller-named session id)", async () => {
    const store = new MemoryCounterStore(() => NOW);
    const d = { store, rules: deps(store).rules };
    const base = { bucket: "extract" as const, capability: "cap-secret-1", nowMs: NOW };
    expect((await checkRateLimit({ ...base, ip: "203.0.113.1" }, d)).ok).toBe(true);
    expect((await checkRateLimit({ ...base, ip: "203.0.113.2" }, d)).ok).toBe(true);
    expect(await checkRateLimit({ ...base, ip: "203.0.113.3" }, d)).toMatchObject({ ok: false, scope: "session" });
    // a different capability (another user) is not affected
    expect((await checkRateLimit({ ...base, capability: "cap-secret-2", ip: "203.0.113.4" }, d)).ok).toBe(true);
  });

  it("never stores a raw IP or capability in a counter key", async () => {
    const store = new MemoryCounterStore(() => NOW);
    await checkRateLimit({ bucket: "chat", ip: "203.0.113.7", capability: "cap-secret-1", nowMs: NOW }, { store, rules: deps(store).rules });
    const keys = [...store.values.keys()].join(" ");
    expect(keys).not.toContain("203.0.113.7");
    expect(keys).not.toContain("cap-secret-1");
    expect(keys).toMatch(/^rl:chat:ip:[0-9a-f]{32}:\d+ rl:chat:sess:[0-9a-f]{32}:\d+$/);
    expect(await opaqueKey("x", "salt-a")).not.toBe(await opaqueKey("x", "salt-b"));
  });
});

describe("the middleware guard", () => {
  it("answers 429 RATE_LIMITED with Retry-After and the standard error body", async () => {
    const store = new MemoryCounterStore(() => NOW);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 3; i++) expect(await opsGuard(req("/api/upload", { ip: "203.0.113.7" }), deps(store))).toBeNull();
    const res = await opsGuard(req("/api/upload", { ip: "203.0.113.7" }), deps(store));
    expect(res?.status).toBe(429);
    expect(Number(res?.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = await res!.json();
    expect(body.error).toMatchObject({ code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE, retryable: true });
    expect(typeof body.error.requestId).toBe("string");
    // the log names the bucket and scope only
    const logged = warn.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain('"event":"ops.rate_limited"');
    expect(logged).not.toContain("203.0.113.7");
  });

  it("limits per session even when the IP changes", async () => {
    const store = new MemoryCounterStore(() => NOW);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await opsGuard(req("/api/chat", { ip: "203.0.113.1", cookie: "cap-1" }), deps(store))).toBeNull();
    expect(await opsGuard(req("/api/chat", { ip: "203.0.113.2", bearer: "cap-1" }), deps(store))).toBeNull();
    const res = await opsGuard(req("/api/chat", { ip: "203.0.113.3", cookie: "cap-1" }), deps(store));
    expect(res?.status).toBe(429);
  });

  it("lets other methods and routes through untouched", async () => {
    const store = new MemoryCounterStore(() => NOW);
    expect(await opsGuard(req("/api/upload", { method: "DELETE" }), deps(store))).toBeNull();
    expect(await opsGuard(req("/api/health", { method: "GET" }), deps(store))).toBeNull();
    expect(store.values.size).toBe(0);
  });

  it("fails closed in production: no counter store, or a failing one, is 503 busy", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const none = await opsGuard(req("/api/upload", { ip: "203.0.113.7" }), deps(null));
    expect(none?.status).toBe(503);
    expect((await none!.json()).error).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE", message: BUSY_MESSAGE, retryable: true });

    const failing = new MemoryCounterStore(() => NOW);
    failing.failNext = 1;
    expect((await opsGuard(req("/api/chat", { ip: "203.0.113.7" }), deps(failing)))?.status).toBe(503);
  });

  it("is off in development when no store is configured (local work and e2e)", async () => {
    expect(await opsGuard(req("/api/upload"), deps(null, { production: false }))).toBeNull();
  });

  it("answers busy for extraction once today's spend cap is used up; chat, which uses no model, goes on", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new MemoryCounterStore(() => NOW);
    const env = { OPS_DAILY_SPEND_CAP_USD: "2" };
    await store.hit(spendKey(NOW), 2_000_000, 2_000_000, 172_800);
    const chat = await opsGuard(req("/api/chat", { ip: "203.0.113.7" }), deps(store, { env }));
    expect(chat).toBeNull(); // audit 2026-12-26: it was refused, although it costs nothing
    const extract = await opsGuard(req("/api/extract", { ip: "203.0.113.7" }), deps(store, { env }));
    expect(extract?.status).toBe(503);
    expect((await extract!.json()).error.message).toBe(BUSY_MESSAGE);
    expect(Number(extract?.headers.get("retry-after"))).toBe(12 * 3600); // until 00:00 UTC
    // uploads still go through (an upload makes no paid call)
    expect(await opsGuard(req("/api/upload", { ip: "203.0.113.7" }), deps(store, { env }))).toBeNull();
  });

  describe("a direct upload (D-076: start + finish) counts as one upload", () => {
    // upload rule in deps(): 3 per IP, 2 per session
    const form = (ip: string, cookie?: string) => req("/api/upload", { ip, cookie, contentType: "multipart/form-data; boundary=x" });
    const step = (ip: string, cookie?: string) => req("/api/upload", { ip, cookie, contentType: "application/json" });

    it("three direct uploads (six JSON steps) pass where three form uploads pass; the next step is refused", async () => {
      const store = new MemoryCounterStore(() => NOW);
      vi.spyOn(console, "warn").mockImplementation(() => {});
      for (let i = 0; i < 6; i++) expect(await opsGuard(step("203.0.113.7"), deps(store)), `step ${i + 1}`).toBeNull();
      const res = await opsGuard(step("203.0.113.7"), deps(store));
      expect(res?.status).toBe(429);
      expect(Number(res?.headers.get("retry-after"))).toBeGreaterThan(0);
      // and form uploads still allow exactly three
      const other = new MemoryCounterStore(() => NOW);
      for (let i = 0; i < 3; i++) expect(await opsGuard(form("203.0.113.8"), deps(other))).toBeNull();
      expect((await opsGuard(form("203.0.113.8"), deps(other)))?.status).toBe(429);
    });

    it("mixes: one form upload and two direct uploads use the allowance; a fourth upload of either kind is refused", async () => {
      const store = new MemoryCounterStore(() => NOW);
      vi.spyOn(console, "warn").mockImplementation(() => {});
      expect(await opsGuard(form("203.0.113.7"), deps(store))).toBeNull();
      for (let i = 0; i < 4; i++) expect(await opsGuard(step("203.0.113.7"), deps(store))).toBeNull();
      expect((await opsGuard(form("203.0.113.7"), deps(store)))?.status).toBe(429);
      expect((await opsGuard(step("203.0.113.7"), deps(store)))?.status).toBe(429);
    });

    it("per session: two direct finishes with one capability pass where two form uploads would; the third is refused", async () => {
      const store = new MemoryCounterStore(() => NOW);
      vi.spyOn(console, "warn").mockImplementation(() => {});
      for (const n of [1, 2, 3, 4]) expect(await opsGuard(step(`203.0.113.${n}`, "cap-7"), deps(store))).toBeNull();
      expect((await opsGuard(step("203.0.113.5", "cap-7"), deps(store)))?.status).toBe(429);
      const other = new MemoryCounterStore(() => NOW);
      for (const n of [1, 2]) expect(await opsGuard(form(`203.0.113.${n}`, "cap-8"), deps(other))).toBeNull();
      expect((await opsGuard(form("203.0.113.3", "cap-8"), deps(other)))?.status).toBe(429);
    });

    it("only the upload route's JSON steps count half; any other upload request counts as a whole upload", () => {
      expect(requestUnits("upload", "application/json")).toBe(1);
      expect(requestUnits("upload", "application/json; charset=utf-8")).toBe(1);
      expect(requestUnits("upload", "multipart/form-data; boundary=x")).toBe(UPLOAD_UNITS_PER_SET);
      expect(requestUnits("upload", null)).toBe(UPLOAD_UNITS_PER_SET);
      expect(requestUnits("upload", "Application/JSON")).toBe(UPLOAD_UNITS_PER_SET); // the route treats it as a form
      for (const b of ["extract", "chat", "compare"] as const) expect(requestUnits(b, "application/json")).toBe(1);
    });
  });

  it("limits POST /api/compare like the other heavy routes: 429 with Retry-After, per IP and per session", async () => {
    const store = new MemoryCounterStore(() => NOW);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 3; i++) expect(await opsGuard(req("/api/compare", { ip: "203.0.113.7" }), deps(store))).toBeNull();
    const res = await opsGuard(req("/api/compare", { ip: "203.0.113.7" }), deps(store));
    expect(res?.status).toBe(429);
    expect(Number(res?.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await res!.json()).error).toMatchObject({ code: "RATE_LIMITED", retryable: true });
    expect(warn.mock.calls.map((c) => String(c[0])).join("\n")).toContain('"bucket":"compare"');
    // its own allowance: chat from the same IP is not used up by comparisons
    expect(await opsGuard(req("/api/chat", { ip: "203.0.113.7" }), deps(store))).toBeNull();
    // per session across IPs
    expect(await opsGuard(req("/api/compare", { ip: "203.0.113.1", cookie: "cap-9" }), deps(store))).toBeNull();
    expect(await opsGuard(req("/api/compare", { ip: "203.0.113.2", cookie: "cap-9" }), deps(store))).toBeNull();
    expect((await opsGuard(req("/api/compare", { ip: "203.0.113.3", cookie: "cap-9" }), deps(store)))?.status).toBe(429);
  });

  it("limits POST /api/sample per IP (429 with Retry-After) and fails closed in production without a store", async () => {
    const store = new MemoryCounterStore(() => NOW);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 3; i++) expect(await opsGuard(req("/api/sample", { ip: "203.0.113.8" }), deps(store))).toBeNull();
    const res = await opsGuard(req("/api/sample", { ip: "203.0.113.8" }), deps(store));
    expect(res?.status).toBe(429);
    expect(Number(res?.headers.get("retry-after"))).toBeGreaterThan(0);
    // its own allowance: uploads from the same IP are not used up by samples
    expect(await opsGuard(req("/api/upload", { ip: "203.0.113.8" }), deps(store))).toBeNull();
    const none = await opsGuard(req("/api/sample", { ip: "203.0.113.8" }), deps(null));
    expect(none?.status).toBe(503);
  });

  it("fails closed for /api/compare in production: no counter store, or a failing one, is 503 busy", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const none = await opsGuard(req("/api/compare", { ip: "203.0.113.7" }), deps(null));
    expect(none?.status).toBe(503);
    expect((await none!.json()).error).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE", message: BUSY_MESSAGE, retryable: true });
    const failing = new MemoryCounterStore(() => NOW);
    failing.failNext = 1;
    expect((await opsGuard(req("/api/compare", { ip: "203.0.113.7" }), deps(failing)))?.status).toBe(503);
  });

  it("does not answer busy for /api/compare when the spend cap is used up (the engine comparison is model-free)", async () => {
    const store = new MemoryCounterStore(() => NOW);
    await store.hit(spendKey(NOW), 2_000_000, 2_000_000, 172_800);
    expect(await opsGuard(req("/api/compare", { ip: "203.0.113.7" }), deps(store, { env: { OPS_DAILY_SPEND_CAP_USD: "2" } }))).toBeNull();
  });

  it("does not answer busy for /api/sample when the spend cap is used up (a sample session makes no paid call, D-081)", async () => {
    const store = new MemoryCounterStore(() => NOW);
    await store.hit(spendKey(NOW), 2_000_000, 2_000_000, 172_800);
    expect(await opsGuard(req("/api/sample", { ip: "203.0.113.7" }), deps(store, { env: { OPS_DAILY_SPEND_CAP_USD: "2" } }))).toBeNull();
  });

  it("does not answer busy while budget remains", async () => {
    const store = new MemoryCounterStore(() => NOW);
    await store.hit(spendKey(NOW), 1_999_999, 2_000_000, 172_800);
    expect(await opsGuard(req("/api/chat", { ip: "203.0.113.7" }), deps(store, { env: { OPS_DAILY_SPEND_CAP_USD: "2" } }))).toBeNull();
  });
});
