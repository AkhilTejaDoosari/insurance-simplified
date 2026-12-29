// One visitor's daily allowance of documents read with AI (owner 2026-12-21).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { CounterStore } from "@/app/lib/ops/counter-store";
import { DEFAULT_AI_DOCUMENTS_PER_VISITOR, aiDocumentsPerVisitor, visitorAiLimit } from "@/app/lib/ops/visitor-limit";
import { SpendCapError, reservePaidCall } from "@/app/lib/ops/spend-cap";

const NOW = Date.UTC(2026, 11, 21, 12);
class Memory implements CounterStore {
  data = new Map<string, number>();
  async hit(key: string, amount: number, limit: number) {
    const v = (this.data.get(key) ?? 0) + amount;
    if (v > limit) return { allowed: false, value: v - amount };
    this.data.set(key, v);
    return { allowed: true, value: v };
  }
  async read(key: string) {
    return this.data.get(key) ?? 0;
  }
}
const from = (ip: string, madeUp = "") => new Headers({ "cloudfront-viewer-address": `${ip}:50412`, "x-forwarded-for": `${madeUp}${ip}, 192.0.2.1`, "x-real-ip": madeUp.slice(0, -2) });

beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => undefined));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.doUnmock("@/app/lib/ops/counter-store");
  vi.resetModules();
});

describe("documents one visitor can have read with AI per day", () => {
  it("default 5; a bad setting never means unlimited", () => {
    expect(DEFAULT_AI_DOCUMENTS_PER_VISITOR).toBe(5);
    for (const bad of [undefined, "", "0", "-1", "lots", "1.5", "Infinity"])
      expect(aiDocumentsPerVisitor({ OPS_AI_DOCUMENTS_PER_VISITOR_PER_DAY: bad })).toBe(5);
    expect(aiDocumentsPerVisitor({ OPS_AI_DOCUMENTS_PER_VISITOR_PER_DAY: "3" })).toBe(3);
  });

  it("stops one visitor at the limit, not the next one, and starts again the next UTC day", async () => {
    const d = { env: {}, store: new Memory(), nowMs: NOW };
    expect(await visitorAiLimit(from("203.0.113.1"), 3, d)).toBeNull();
    const over = await visitorAiLimit(from("203.0.113.1"), 3, d);
    expect(over?.status).toBe(429);
    expect(Number(over?.headers.get("retry-after"))).toBe(12 * 3600);
    expect((await visitorAiLimit(from("203.0.113.1", "198.51.100.9, "), 3, d))?.status).toBe(429); // a made-up address gives nothing new
    expect((await over!.json()).error).toMatchObject({ code: "RATE_LIMITED", message: expect.stringContaining("up to 5 documents a day") });
    expect(await visitorAiLimit(from("203.0.113.1"), 2, d)).toBeNull(); // a refusal counts nothing
    expect(await visitorAiLimit(from("203.0.113.2"), 5, d)).toBeNull();
    expect(await visitorAiLimit(from("203.0.113.1"), 5, { ...d, nowMs: NOW + 12 * 3600 * 1000 })).toBeNull();
  });

  it("never keeps the address itself, and fails closed when the store fails", async () => {
    const store = new Memory();
    await visitorAiLimit(from("203.0.113.1"), 1, { env: {}, store, nowMs: NOW });
    expect([...store.data.keys()].join()).not.toContain("203.0.113.1");
    const broken = { hit: async () => Promise.reject(new Error("down")), read: async () => 0 };
    await expect(visitorAiLimit(from("203.0.113.1"), 1, { env: {}, store: broken, nowMs: NOW })).rejects.toBeInstanceOf(SpendCapError);
  });

  it("$2 a day at the $0.20 document ceiling admits 10 documents, then no paid call", async () => {
    const d = { env: { OPS_DAILY_SPEND_CAP_USD: "2", OPS_MONTHLY_SPEND_CAP_USD: "5", OPS_COST_ENGINE_DOCUMENT_USD: "0.20" }, store: new Memory(), nowMs: NOW };
    for (let i = 0; i < 10; i++) await reservePaidCall("engine", 1, d);
    await expect(reservePaidCall("engine", 1, d)).rejects.toMatchObject({ reason: "cap_reached" });
  });
});

describe("POST /api/extract", () => {
  const run = async (cap: string, consent = true, month = "1000", list = async () => [] as { documentId: string }[]) => {
    vi.resetModules();
    const store = new Memory();
    vi.doMock("@/app/lib/ops/counter-store", async (orig) => ({
      ...(await orig<typeof import("@/app/lib/ops/counter-store")>()),
      resolveCounterStore: () => store,
    }));
    for (const [k, v] of Object.entries({
      ENGINE_URL: "http://127.0.0.1:9", ENGINE_SERVICE_TOKEN: "t".repeat(32), ENGINE_JOBS: "1",
      OPS_DAILY_SPEND_CAP_USD: cap, OPS_MONTHLY_SPEND_CAP_USD: month, OPS_COST_ENGINE_DOCUMENT_USD: "0.20", OPS_AI_DOCUMENTS_PER_VISITOR_PER_DAY: "2",
      SUPABASE_URL: "", SUPABASE_SECRET_KEY: "",
    })) vi.stubEnv(k, v);
    const enqueue = vi.fn(async () => []);
    vi.doMock("@/app/lib/jobs/store", async (orig) => ({
      ...(await orig<typeof import("@/app/lib/jobs/store")>()),
      jobsEnabled: () => true,
      jobStore: () => ({ enqueue, list }),
    }));
    const { createSession, SESSION_CAPABILITY_COOKIE } = await import("@/app/lib/session");
    const { POST } = await import("@/app/api/extract/route");
    const { session, capability } = createSession([{ documentId: "doc-1", filename: "a.pdf", pageCount: 1, pages: ["A"] }], {});
    const post = () =>
      POST(new NextRequest("http://localhost/api/extract", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "203.0.113.9", cookie: `${SESSION_CAPABILITY_COOKIE}=${capability}` },
        body: JSON.stringify({ sessionId: session.sessionId, cloudConsent: consent }),
      }));
    return { post, enqueue, store };
  };
  afterEach(() => vi.doUnmock("@/app/lib/jobs/store"));

  it("over the visitor's limit: 429 in plain words, and nothing is read", async () => {
    const { post, enqueue } = await run("2");
    expect((await post()).status).toBe(202);
    expect((await post()).status).toBe(202);
    const over = await post();
    expect(over.status).toBe(429);
    expect((await over.json()).error.message).toContain("up to 2 documents a day");
    expect(enqueue).toHaveBeenCalledTimes(2);
  });

  it("asking again for a document that already has a job counts and reserves nothing", async () => {
    const list = vi.fn(async () => [] as { documentId: string }[]);
    const { post, enqueue, store } = await run("0.20", true, undefined, list); // room for one document
    expect((await post()).status).toBe(202);
    list.mockResolvedValue([{ documentId: "doc-1" }]);
    const hit = vi.spyOn(store, "hit");
    for (let i = 0; i < 4; i++) expect((await post()).status).toBe(202);
    expect(hit).not.toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledTimes(5);
  });

  it("over the site's daily cap: asks to come back later, and nothing is read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { post, enqueue } = await run("0.10");
    const r = await post();
    expect(r.status).toBe(503);
    expect((await r.json()).error.message).toBe("We're busy right now. Please try again later.");
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("over the site's monthly cap, or with none set: the same busy answer, and nothing is read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [day, month] of [["0.30", "0.30"], ["2", ""]]) {
      vi.setSystemTime(Date.UTC(2027, 0, 10, 23, 30));
      const { post, enqueue } = await run(day, true, month);
      if (month) expect((await post()).status).toBe(202); // $0.20 of the month's $0.30
      enqueue.mockClear();
      vi.setSystemTime(Date.UTC(2027, 0, 11, 0, 30)); // a new day: only the month can refuse
      const r = await post();
      expect(r.status).toBe(503);
      expect((await r.json()).error.message).toBe("We're busy right now. Please try again later.");
      expect(enqueue).not.toHaveBeenCalled();
      vi.useRealTimers();
    }
  });

  it("without consent nothing is paid, so nothing is counted", async () => {
    const { post } = await run("0.10", false);
    for (let i = 0; i < 4; i++) expect((await post()).status).toBe(202);
  });
});
