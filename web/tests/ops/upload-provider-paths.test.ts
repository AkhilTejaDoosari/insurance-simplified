// P8 task 7 (web side): a user's upload never reaches a free test tier or a development-only
// endpoint (Groq, the Gemini API, NVIDIA; D-045, D-036). The web's only model path that
// carries document text is completeJson (LLM extraction); it reserves every attempt through
// reservePaidCall first, which refuses those hosts before any cap, estimate or store is
// consulted, in code (no variable turns it off). The engine side is
// engine/tests/ops/test_upload_paths.py; "busy" once the $2/day budget is used up is
// tests/ops/spend-cap.test.ts and rate-limit.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPublicDocumentsOnlyEndpoint } from "@/app/lib/ops/provider-policy";
import { BUSY_MESSAGE, SpendCapError, reservePaidCall } from "@/app/lib/ops/spend-cap";
import { completeJson } from "@/app/lib/llm/client";
import { MemoryCounterStore } from "./memory-counter-store";

const FORBIDDEN = [
  "https://api.groq.com/openai/v1",
  "https://API.GROQ.COM./openai/v1",
  "https://generativelanguage.googleapis.com/v1beta/openai",
  "https://integrate.api.nvidia.com/v1",
  "not a url",
];
const ALLOWED = ["https://gateway.kodekey.example/v1", "https://notgroq.com/v1", "https://groq.com.evil.example/v1", "http://localhost:11434/v1"];
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const BUDGET = { OPS_DAILY_SPEND_CAP_USD: "2", OPS_MONTHLY_SPEND_CAP_USD: "5", OPS_COST_LLM_CALL_USD: "0.10" };

describe("isPublicDocumentsOnlyEndpoint", () => {
  it("matches the free tiers and the development endpoint (and their subdomains), nothing else", () => {
    for (const u of FORBIDDEN) expect(isPublicDocumentsOnlyEndpoint(u), u).toBe(true);
    for (const u of ALLOWED) expect(isPublicDocumentsOnlyEndpoint(u), u).toBe(false);
    expect(isPublicDocumentsOnlyEndpoint(undefined)).toBe(true);
  });
});

describe("reservePaidCall refuses an LLM call to a public-documents-only provider", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it("before any budget is touched, whatever is configured", async () => {
    const store = new MemoryCounterStore(() => NOW);
    for (const url of FORBIDDEN) {
      await expect(reservePaidCall("llm", 1, { env: { ...BUDGET, LLM_BASE_URL: url }, store, nowMs: NOW })).rejects.toMatchObject({
        reason: "provider_not_allowed",
      });
    }
    expect(store.values.size).toBe(0);
  });

  it("admits the paid gateway within budget, and says busy once the budget is used up", async () => {
    const store = new MemoryCounterStore(() => NOW);
    const env = { ...BUDGET, LLM_BASE_URL: ALLOWED[0] };
    for (let i = 0; i < 20; i++) await reservePaidCall("llm", 1, { env, store, nowMs: NOW }); // 20 x $0.10 = $2
    const err = await reservePaidCall("llm", 1, { env, store, nowMs: NOW }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SpendCapError);
    expect((err as SpendCapError).reason).toBe("cap_reached");
    expect((err as Error).message).toContain(BUSY_MESSAGE);
  });
});

describe("completeJson never sends document text to Groq, Gemini or NVIDIA", () => {
  const saved = { ...process.env };
  let calls: string[];
  beforeEach(() => {
    calls = [];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (input: string) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 });
    });
  });
  afterEach(() => {
    process.env = { ...saved };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("refuses each forbidden base URL with no network call, even with a budget", async () => {
    for (const url of FORBIDDEN.slice(0, 4)) {
      Object.assign(process.env, BUDGET, { LLM_BASE_URL: url, LLM_API_KEY: "zz-fake" });
      await expect(completeJson([{ role: "user", content: "page text" }])).rejects.toMatchObject({ reason: "provider_not_allowed" });
    }
    expect(calls).toEqual([]);
  });

  it("still calls the approved gateway (the setup file's in-memory budget applies)", async () => {
    Object.assign(process.env, BUDGET, { LLM_BASE_URL: ALLOWED[0], LLM_API_KEY: "zz-fake" });
    expect(await completeJson([{ role: "user", content: "page text" }])).toEqual({ ok: true });
    expect(calls).toEqual(["https://gateway.kodekey.example/v1/chat/completions"]);
  });
});
