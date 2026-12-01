// A user's upload never reaches a model without the user's consent (docs/operations.md
// "Where an upload can go"): POST /api/extract with LLM_BASE_URL/LLM_API_KEY set, or with
// the explicit `engine: "llm"` override, sends no request to the LLM host unless the body
// carries `cloudConsent: true`. Checked at the network edge: fetch is stubbed and every
// requested URL is recorded; the real LLM client, extraction and grouping code run.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createSession, deleteSession, SESSION_CAPABILITY_COOKIE } from "@/app/lib/session";

// The engine path is the only part replaced: its PDF read goes over node:http, not fetch.
vi.mock("@/app/lib/engine/client", async (orig) => {
  const actual = await orig<typeof import("@/app/lib/engine/client")>();
  return {
    ...actual,
    runEngine: vi.fn(async () => ({
      table: {
        schemaVersion: "v1",
        factListVersion: "v1",
        documents: [{ documentId: "doc-1", filename: "plan.pdf", pageCount: 1 }],
        rows: [{
          factName: "annual-deductible",
          verdict: "SUPPORTED",
          values: [{
            documentId: "doc-1",
            display: "$250",
            qualifiers: {},
            evidence: [{ documentId: "doc-1", page: 1, quote: "Annual deductible $250." }],
          }],
        }],
      },
      documents: [],
    })),
  };
});

import { POST } from "@/app/api/extract/route";
import { runEngine } from "@/app/lib/engine/client";

const LLM_HOST = "llm.consent-test.example";
const created: string[] = [];
let requested: string[] = [];

function seed() {
  const { session, capability } = createSession(
    [{ documentId: "doc-1", filename: "plan.pdf", pageCount: 1, pages: ["Annual deductible $250."] }],
    {},
  );
  created.push(session.sessionId);
  return { session, capability };
}

function post(sessionId: string, capability: string, body: Record<string, unknown> = {}) {
  return POST(
    new NextRequest("http://localhost/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${SESSION_CAPABILITY_COOKIE}=${capability}` },
      body: JSON.stringify({ sessionId, ...body }),
    }),
  );
}

const llmRequests = () => requested.filter((u) => new URL(u).hostname === LLM_HOST);

beforeEach(() => {
  requested = [];
  vi.stubEnv("LLM_BASE_URL", `https://${LLM_HOST}/v1`);
  vi.stubEnv("LLM_API_KEY", "llm-consent-test-key");
  vi.stubEnv("ENGINE_URL", "");
  vi.stubEnv("ENGINE_SERVICE_TOKEN", "");
  vi.stubEnv("ENGINE_JOBS", "");
  // Every request is recorded; the LLM answers 400 (not retried), so a call that does
  // happen surfaces as a provider error instead of hanging or retrying.
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    requested.push(String(input instanceof Request ? input.url : input));
    return new Response("{}", { status: 400 });
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  for (const id of created.splice(0)) deleteSession(id);
});

describe("POST /api/extract: no model call without consent", () => {
  it("LLM configured, no engine field, no consent: local reading only, nothing sent to the LLM host", async () => {
    const { session, capability } = seed();
    const res = await post(session.sessionId, capability);
    expect(res.status).toBe(200);
    expect(llmRequests()).toEqual([]);
  });

  it("cloudConsent false is the same as no consent", async () => {
    const { session, capability } = seed();
    const res = await post(session.sessionId, capability, { cloudConsent: false });
    expect(res.status).toBe(200);
    expect(llmRequests()).toEqual([]);
  });

  it('an explicit engine: "llm" without consent is refused with a clear 4xx before any model call', async () => {
    const { session, capability } = seed();
    for (const cloudConsent of [undefined, false, "yes", 1]) {
      const res = await post(session.sessionId, capability, { engine: "llm", ...(cloudConsent === undefined ? {} : { cloudConsent }) });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.code).toBe("VALIDATION_ERROR");
      expect(body.error.message).toMatch(/consent/i);
      expect(body.rows).toBeUndefined();
    }
    expect(llmRequests()).toEqual([]);
  });

  it("the engine path sends no grouping request (document quotes) to the LLM host without consent", async () => {
    vi.stubEnv("ENGINE_URL", "http://engine.consent-test.example");
    vi.stubEnv("ENGINE_SERVICE_TOKEN", "engine-token");
    const { session, capability } = seed();
    const res = await post(session.sessionId, capability);
    expect(res.status).toBe(200);
    expect(runEngine).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runEngine).mock.calls[0][2]).toEqual({ cloudConsent: false });
    expect(llmRequests()).toEqual([]);
  });

  it("with consent the LLM is used (the recorder sees model calls when they happen)", async () => {
    const { session, capability } = seed();
    await post(session.sessionId, capability, { cloudConsent: true });
    expect(llmRequests().length).toBeGreaterThan(0);
    requested = [];
    const second = seed();
    await post(second.session.sessionId, second.capability, { engine: "llm", cloudConsent: true });
    expect(llmRequests().length).toBeGreaterThan(0);
  });

  it("with consent on the engine path the grouping request goes out (control)", async () => {
    vi.stubEnv("ENGINE_URL", "http://engine.consent-test.example");
    vi.stubEnv("ENGINE_SERVICE_TOKEN", "engine-token");
    const { session, capability } = seed();
    const res = await post(session.sessionId, capability, { cloudConsent: true });
    expect(res.status).toBe(200);
    expect(llmRequests().length).toBeGreaterThan(0);
  });
});
