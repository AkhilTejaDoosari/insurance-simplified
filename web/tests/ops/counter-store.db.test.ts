// The durable counters (db/migrations/0009_ops_counters.sql) on a LOCAL Supabase stack
// through the real PostgrestCounterStore. SKIPS unless SUPABASE_URL points at this
// machine (scripts/e2e-local-supabase.sh applies every migration; CI e2e job). On a local
// stack without 0009 applied the first test fails instead of skipping.
import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { PostgrestCounterStore } from "@/app/lib/ops/counter-store";
import { monthSpendKey, reservePaidCall } from "@/app/lib/ops/spend-cap";
import { opsGuard, defaultGuardDeps } from "@/app/lib/ops/guard";

const url = (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? "";
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url) && Boolean(key);
const tableExists = LOCAL
  ? await fetch(`${url}/rest/v1/ops_counters?limit=0`, { headers: { apikey: key, authorization: `Bearer ${key}` } })
      .then((r) => r.ok)
      .catch(() => false)
  : false;

const run = randomUUID().slice(0, 8);

describe.skipIf(!LOCAL)("ops counters on local Postgres (migration 0009)", () => {
  const store = new PostgrestCounterStore({ url, serviceKey: key });

  it("migration 0009 is applied (ops_counters answers through PostgREST)", () => {
    expect(tableExists).toBe(true);
  });

  it("adds only within the limit, atomically under concurrency", async () => {
    const k = `rl:chat:ip:${run}a:1`;
    const results = await Promise.all(Array.from({ length: 25 }, () => store.hit(k, 1, 10, 600)));
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
    expect(await store.read(k)).toBe(10);
    expect(await store.read(`rl:chat:ip:${run}absent:1`)).toBe(0);
  });

  it("an expired window restarts at zero", async () => {
    const k = `rl:chat:ip:${run}b:1`;
    expect((await store.hit(k, 3, 3, 1)).allowed).toBe(true);
    expect((await store.hit(k, 1, 3, 1)).allowed).toBe(false);
    await new Promise((r) => setTimeout(r, 1200));
    expect(await store.hit(k, 1, 3, 1)).toEqual({ allowed: true, value: 1 });
  });

  it("a month's counter outlives the month", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = { OPS_DAILY_SPEND_CAP_USD: "1", OPS_MONTHLY_SPEND_CAP_USD: "1000", OPS_COST_ENGINE_DOCUMENT_USD: "0.01" };
    const nowMs = Date.UTC(2032, 0, 1) + Number.parseInt(run, 16);
    await reservePaidCall("engine", 1, { env, store, nowMs });
    const res = await fetch(`${url}/rest/v1/ops_counters?key=eq.${monthSpendKey(nowMs)}&select=expires_at`, { headers: { apikey: key!, authorization: `Bearer ${key}` } });
    const [row] = (await res.json()) as { expires_at: string }[];
    // counted from the month's first call: longer than any month
    expect(Date.parse(row.expires_at) - Date.now()).toBeGreaterThan(31 * 24 * 3600 * 1000);
  });

  it("the spend cap and the middleware guard work end to end on it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = { OPS_DAILY_SPEND_CAP_USD: "1", OPS_MONTHLY_SPEND_CAP_USD: "1000", OPS_COST_LLM_CALL_USD: "0.4", LLM_BASE_URL: "https://llm.example" };
    const nowMs = Date.UTC(2031, 0, 1, 0, 0, 0) + Number.parseInt(run, 16); // a day no other run uses
    await reservePaidCall("llm", 1, { env, store, nowMs });
    await reservePaidCall("llm", 1, { env, store, nowMs });
    await expect(reservePaidCall("llm", 1, { env, store, nowMs })).rejects.toMatchObject({ reason: "cap_reached" });

    const deps = { ...defaultGuardDeps({ NODE_ENV: "production" }), store, rules: { ...defaultGuardDeps().rules, chat: { perIp: 2, perSession: 2, windowSeconds: 600 } } };
    const req = () => new NextRequest("http://localhost/api/chat", { method: "POST", headers: { "x-real-ip": `198.51.100.${Number.parseInt(run.slice(0, 2), 16)}` } });
    expect(await opsGuard(req(), deps)).toBeNull();
    expect(await opsGuard(req(), deps)).toBeNull();
    expect((await opsGuard(req(), deps))?.status).toBe(429);
  });
});
