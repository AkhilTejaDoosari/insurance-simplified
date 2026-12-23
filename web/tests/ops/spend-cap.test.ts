// P8 daily spend cap: every paid model call path reserves its worst case against
// today's budget before calling the provider; no cap, no estimate, no store or a full
// budget refuses the call (fail closed) and the provider is never contacted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/lib/engine/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/engine/http")>();
  return { ...actual, postToEngine: vi.fn() };
});

import {
  BUSY_MESSAGE,
  ENGINE_DOCUMENT_MAX_USD,
  SpendCapError,
  dailyBudgetExhausted,
  estimateUsd,
  isPaidTarget,
  monthSpendKey,
  reservePaidCall,
  secondsUntilUtcMidnight,
  spendKey,
} from "@/app/lib/ops/spend-cap";
import { PostgrestCounterStore } from "@/app/lib/ops/counter-store";
import { completeJson } from "@/app/lib/llm/client";
import { callEngine } from "@/app/lib/engine/client";
import { postToEngine } from "@/app/lib/engine/http";
import { MemoryCounterStore } from "./memory-counter-store";

const NOW = Date.UTC(2026, 10, 29, 18, 30, 0);
const PAID = { OPS_DAILY_SPEND_CAP_USD: "1", OPS_MONTHLY_SPEND_CAP_USD: "1000", OPS_COST_LLM_CALL_USD: "0.30", OPS_COST_ENGINE_DOCUMENT_USD: "0.001", LLM_BASE_URL: "https://llm.example/v1" };

describe("reservePaidCall (explicit configuration)", () => {
  it("refuses every paid call when no daily cap is configured ($0 until the owner approves)", async () => {
    const store = new MemoryCounterStore(() => NOW);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const cap of [undefined, "", "0", "-1", "abc"]) {
      const env = { ...PAID, OPS_DAILY_SPEND_CAP_USD: cap };
      await expect(reservePaidCall("llm", 1, { env, store, nowMs: NOW })).rejects.toMatchObject({ reason: "cap_not_configured" });
    }
    await expect(reservePaidCall("engine", 1, { env: {}, store, nowMs: NOW })).rejects.toBeInstanceOf(SpendCapError);
    expect(store.values.size).toBe(0);
  });

  it("refuses when the per-call estimate or the durable store is missing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new MemoryCounterStore(() => NOW);
    await expect(reservePaidCall("llm", 1, { env: { ...PAID, OPS_COST_LLM_CALL_USD: undefined }, store, nowMs: NOW }))
      .rejects.toMatchObject({ reason: "estimate_not_configured" });
    await expect(reservePaidCall("llm", 1, { env: PAID, store: null, nowMs: NOW })).rejects.toMatchObject({ reason: "store_unavailable" });
    const failing = new MemoryCounterStore(() => NOW);
    failing.failNext = 1;
    await expect(reservePaidCall("llm", 1, { env: PAID, store: failing, nowMs: NOW })).rejects.toMatchObject({ reason: "store_unavailable" });
  });

  it("admits calls while the worst case fits today's cap, then refuses", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new MemoryCounterStore(() => NOW);
    const d = { env: PAID, store, nowMs: NOW };
    await reservePaidCall("llm", 1, d);
    await reservePaidCall("llm", 1, d);
    await reservePaidCall("llm", 1, d); // 0.90 of 1.00
    await expect(reservePaidCall("llm", 1, d)).rejects.toMatchObject({ reason: "cap_reached", kind: "llm" });
    await reservePaidCall("engine", 1, d); // a smaller call still fits
    expect(await store.read(spendKey(NOW))).toBe(901_000);
    // a new UTC day has a new budget
    await reservePaidCall("llm", 1, { ...d, nowMs: NOW + secondsUntilUtcMidnight(NOW) * 1000 });
  });

  it("reserves the engine's per-document ceiling per consented document", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(estimateUsd("engine", {})).toBe(ENGINE_DOCUMENT_MAX_USD);
    expect(estimateUsd("engine", { OPS_COST_ENGINE_DOCUMENT_USD: "0.05" })).toBe(0.05);
    const store = new MemoryCounterStore(() => NOW);
    const env = { OPS_DAILY_SPEND_CAP_USD: "2.5", OPS_MONTHLY_SPEND_CAP_USD: "1000" };
    await reservePaidCall("engine", 2, { env, store, nowMs: NOW });
    await expect(reservePaidCall("engine", 1, { env, store, nowMs: NOW })).rejects.toMatchObject({ reason: "cap_reached" });
  });

  it("does not count a provider on this machine (local Ollama)", async () => {
    expect(isPaidTarget("llm", { LLM_BASE_URL: "http://127.0.0.1:11434/v1" })).toBe(false);
    expect(isPaidTarget("llm", { LLM_BASE_URL: "https://llm.example/v1" })).toBe(true);
    expect(isPaidTarget("llm", { LLM_BASE_URL: "not a url" })).toBe(true);
    expect(isPaidTarget("engine", { LLM_BASE_URL: "http://127.0.0.1" })).toBe(true);
    await reservePaidCall("llm", 1, { env: { LLM_BASE_URL: "http://127.0.0.1:11434/v1" }, store: null });
  });

  it("the refusal tells the user to come back later and leaks nothing", () => {
    const err = new SpendCapError("llm", "cap_reached");
    expect(err.message).toContain(BUSY_MESSAGE);
    expect(err.message.startsWith("LLM")).toBe(true); // extract route maps it to a retryable 503
    expect(err.message).not.toMatch(/https?:|\$|\d+\.\d+/);
  });

  it("dailyBudgetExhausted is true only for a known, used-up budget", async () => {
    const store = new MemoryCounterStore(() => NOW);
    const env = { OPS_DAILY_SPEND_CAP_USD: "1" };
    expect(await dailyBudgetExhausted({ env, store, nowMs: NOW })).toBe(false);
    await store.hit(spendKey(NOW), 1_000_000, 1_000_000, 100);
    expect(await dailyBudgetExhausted({ env, store, nowMs: NOW })).toBe(true);
    expect(await dailyBudgetExhausted({ env: {}, store, nowMs: NOW })).toBe(false); // the call path refuses instead
  });
});

describe("the monthly cap around the daily one (002 T045)", () => {
  const ENV = { OPS_DAILY_SPEND_CAP_USD: "2", OPS_MONTHLY_SPEND_CAP_USD: "5", OPS_COST_ENGINE_DOCUMENT_USD: "0.20" };
  const DAY = 24 * 60 * 60 * 1000;
  const JAN_1 = Date.UTC(2027, 0, 1, 12);
  let now: number;
  let store: MemoryCounterStore;
  const reserve = (units = 1, env: Record<string, string | undefined> = ENV) => reservePaidCall("engine", units, { env, store, nowMs: now });
  beforeEach(() => {
    now = JAN_1;
    store = new MemoryCounterStore(() => now);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("missing, unreadable, zero or negative: no paid call, nothing counted", async () => {
    for (const cap of [undefined, "", "0", "-1", "abc", "Infinity"])
      await expect(reserve(1, { ...ENV, OPS_MONTHLY_SPEND_CAP_USD: cap })).rejects.toMatchObject({ reason: "cap_not_configured" });
    expect(store.values.size).toBe(0);
  });

  it("a daily cap above the monthly one: no paid call; equal is allowed", async () => {
    await expect(reserve(1, { ...ENV, OPS_MONTHLY_SPEND_CAP_USD: "1.99" })).rejects.toMatchObject({ reason: "daily_cap_above_monthly" });
    expect(store.values.size).toBe(0);
    await reserve(1, { ...ENV, OPS_MONTHLY_SPEND_CAP_USD: "2" });
  });

  it("a full day does not use up the month", async () => {
    await reserve(10);
    for (let i = 0; i < 20; i++) await expect(reserve()).rejects.toMatchObject({ reason: "cap_reached" });
    expect(await store.read(monthSpendKey(now))).toBe(2_000_000);
  });

  it("$5 a month at $0.20 admits 25 documents, holds until the last day, then a new month opens", async () => {
    await reserve(10);
    now += DAY;
    await reserve(10);
    now += DAY;
    await reserve(5);
    now = Date.UTC(2027, 0, 31, 23, 59, 59); // the counter from the 1st is still alive
    expect(await store.read(monthSpendKey(now))).toBe(5_000_000);
    await expect(reserve()).rejects.toMatchObject({ reason: "cap_reached" });
    expect(await store.read(spendKey(now))).toBe(0); // the refused call did not use up the day
    now = Date.UTC(2027, 1, 1);
    await reserve(10);
    expect(await store.read(monthSpendKey(now))).toBe(2_000_000);
  });

  it("concurrent reservations cannot pass the monthly cap", async () => {
    const env = { ...ENV, OPS_DAILY_SPEND_CAP_USD: "5" };
    await reserve(24, env); // $4.80 of $5
    now += DAY; // a fresh day, so only the month can refuse
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => reserve(1, env)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await store.read(monthSpendKey(now))).toBe(5_000_000);
  });

  it("a store that fails on the month refuses the call, even after the day was counted", async () => {
    const hit = store.hit.bind(store);
    vi.spyOn(store, "hit").mockImplementation((key, ...rest) => (key.startsWith("spend:month:") ? Promise.reject(new Error("down")) : hit(key, ...rest)));
    await expect(reserve()).rejects.toMatchObject({ reason: "store_unavailable" });
  });
});

// The real call paths with process.env, the PostgREST counter store and a fake network.
// The budget the vitest setup file gives every test (tests/setup/spend-guard.ts) is
// removed below, so these see the production default: no cap, no paid call.
describe("hooks in the paid call paths (process.env, no test budget)", () => {
  const saved = { ...process.env };
  let calls: string[];
  let spentMicro: Map<string, number>;

  beforeEach(() => {
    calls = [];
    spentMicro = new Map();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.LLM_BASE_URL = "https://llm.example/v1";
    process.env.LLM_API_KEY = "test-key";
    process.env.ENGINE_URL = "https://engine.example";
    process.env.ENGINE_SERVICE_TOKEN = "test-token";
    process.env.SUPABASE_URL = "https://supabase.example";
    process.env.SUPABASE_SECRET_KEY = "test-secret";
    for (const k of ["OPS_DAILY_SPEND_CAP_USD", "OPS_COST_LLM_CALL_USD", "OPS_COUNTER_STORE"]) delete process.env[k];
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push(url.replace(/\?.*$/, ""));
      if (url.endsWith("/rest/v1/rpc/ops_counter_hit")) {
        const b = JSON.parse(String(init?.body)) as { p_key: string; p_amount: number; p_limit: number };
        const spent = spentMicro.get(b.p_key) ?? 0;
        const allowed = spent + b.p_amount <= b.p_limit;
        if (allowed) spentMicro.set(b.p_key, spent + b.p_amount);
        return new Response(JSON.stringify([{ allowed, current_value: allowed ? spent + b.p_amount : spent }]), { status: 200 });
      }
      if (url.includes("/rest/v1/ops_counters?")) {
        const value = spentMicro.get(new URL(url).searchParams.get("key")!.replace(/^eq\./, ""));
        return new Response(JSON.stringify(value === undefined ? [] : [{ value, expires_at: "2999-01-01T00:00:00Z" }]), { status: 200 });
      }
      if (url.endsWith("/chat/completions")) {
        return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });
    vi.mocked(postToEngine).mockReset();
  });

  afterEach(() => {
    process.env = { ...saved };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("has no test-only branch: under vitest with no cap configured the guard still refuses", async () => {
    expect(process.env.VITEST).toBe("true");
    expect(process.env.NODE_ENV).toBe("test");
    await expect(reservePaidCall("llm")).rejects.toMatchObject({ reason: "cap_not_configured" });
    await expect(reservePaidCall("engine")).rejects.toMatchObject({ reason: "cap_not_configured" });
  });

  it("completeJson: no cap configured -> refused, the provider is never called", async () => {
    await expect(completeJson([{ role: "user", content: "q" }])).rejects.toBeInstanceOf(SpendCapError);
    expect(calls).toEqual([]);
  });

  it("completeJson: reserves through the durable store, then calls; refuses once the cap is reached", async () => {
    Object.assign(process.env, { OPS_DAILY_SPEND_CAP_USD: "0.5", OPS_COST_LLM_CALL_USD: "0.2", OPS_COUNTER_STORE: "postgrest" });
    expect(await completeJson([{ role: "user", content: "q" }])).toEqual({ ok: true });
    expect(await completeJson([{ role: "user", content: "q" }])).toEqual({ ok: true });
    await expect(completeJson([{ role: "user", content: "q" }])).rejects.toMatchObject({ reason: "cap_reached" });
    const month = "https://supabase.example/rest/v1/ops_counters"; // read first (T045)
    const hit = "https://supabase.example/rest/v1/rpc/ops_counter_hit"; // the day, then the month
    const provider = "https://llm.example/v1/chat/completions";
    // the third call: the day refuses, so the month is not counted and the provider not called
    expect(calls).toEqual([month, hit, hit, provider, month, hit, hit, provider, month, hit]);
  });

  it("completeJson: counter store configured but unreachable -> refused", async () => {
    Object.assign(process.env, { OPS_DAILY_SPEND_CAP_USD: "5", OPS_COST_LLM_CALL_USD: "0.2", OPS_COUNTER_STORE: "postgrest" });
    vi.stubGlobal("fetch", async (input: string) => {
      calls.push(String(input));
      return new Response("", { status: 404 }); // e.g. the proposed table was never created
    });
    await expect(completeJson([{ role: "user", content: "q" }])).rejects.toMatchObject({ reason: "store_unavailable" });
    expect(calls.some((u) => u.includes("/chat/completions"))).toBe(false);
  });

  it("callEngine with cloud consent: no cap -> refused before the engine; without consent nothing is reserved", async () => {
    await expect(callEngine(new Uint8Array([1]), "plan-a", { cloudConsent: true })).rejects.toBeInstanceOf(SpendCapError);
    expect(vi.mocked(postToEngine)).not.toHaveBeenCalled();

    vi.mocked(postToEngine).mockResolvedValue({ status: 200, json: async () => ({ facts: [] }) });
    await callEngine(new Uint8Array([1]), "plan-a", { cloudConsent: false });
    expect(vi.mocked(postToEngine)).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
  });
});

describe("PostgrestCounterStore request shape", () => {
  it("calls ops_counter_hit with the service key and parses the row", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const store = new PostgrestCounterStore({ url: "https://supabase.example", serviceKey: "k" }, async (url, init) => {
      seen.push({ url, init });
      return new Response(JSON.stringify([{ allowed: true, current_value: "7" }]), { status: 200 });
    });
    expect(await store.hit("rl:chat:ip:abc:1", 1, 10, 1200)).toEqual({ allowed: true, value: 7 });
    expect(seen[0].url).toBe("https://supabase.example/rest/v1/rpc/ops_counter_hit");
    expect(JSON.parse(String(seen[0].init?.body))).toEqual({ p_key: "rl:chat:ip:abc:1", p_amount: 1, p_limit: 10, p_ttl_seconds: 1200 });
    expect((seen[0].init?.headers as Record<string, string>).authorization).toBe("Bearer k");
  });

  it("rejects malformed keys and answers, and errors carry no key or URL", async () => {
    const store = new PostgrestCounterStore({ url: "https://supabase.example", serviceKey: "k" }, async () => new Response("[]", { status: 200 }));
    await expect(store.hit("bad key", 1, 1, 1)).rejects.toBeInstanceOf(RangeError);
    const err = await store.hit("rl:chat:ip:abc:1", 1, 1, 1).catch((e: Error) => e);
    expect(String(err)).not.toContain("abc");
    expect(String(err)).not.toContain("supabase.example");
    expect(await new PostgrestCounterStore({ url: "https://s", serviceKey: "k" }, async () => new Response("[]")).read("spend:day:2026-11-29")).toBe(0);
  });
});
