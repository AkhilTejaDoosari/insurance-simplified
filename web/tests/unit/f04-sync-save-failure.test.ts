/**
 * F-04 / D-104 (evidence-integrity audit 2026-12-11): /api/extract never answers success
 * for a result it could not save, and with background jobs on (production: ENGINE_JOBS=1,
 * engine and session DB configured) the testing overrides never bypass the jobs path.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createSession, deleteSession, SESSION_CAPABILITY_COOKIE } from "@/app/lib/session";

const jobs = vi.hoisted(() => ({ on: false }));
vi.mock("@/app/lib/comparison-result-db", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/comparison-result-db")>()),
  saveComparisonResult: vi.fn(),
}));
vi.mock("@/app/lib/jobs/store", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/jobs/store")>()),
  // the session DB is not reachable from a unit test, so the flag is pinned here
  jobsEnabled: () => jobs.on,
}));
vi.mock("@/app/lib/extraction/extract", async (orig) => {
  const actual = await orig<typeof import("@/app/lib/extraction/extract")>();
  return { ...actual, extractFallback: vi.fn(actual.extractFallback), extractViaLlm: vi.fn(actual.extractViaLlm) };
});

import { POST } from "@/app/api/extract/route";
import { saveComparisonResult } from "@/app/lib/comparison-result-db";
import { extractFallback, extractViaLlm } from "@/app/lib/extraction/extract";

const created: string[] = [];
afterEach(() => {
  jobs.on = false;
  vi.unstubAllEnvs();
  vi.mocked(saveComparisonResult).mockReset();
  vi.mocked(extractFallback).mockClear();
  vi.mocked(extractViaLlm).mockClear();
  for (const id of created.splice(0)) deleteSession(id);
});

async function extract(body: Record<string, unknown>) {
  const { session, capability } = createSession(
    [{ documentId: "d1", filename: "made-up.pdf", pageCount: 1, pages: ["Annual deductible $500 per person"] }],
    {},
  );
  created.push(session.sessionId);
  const res = await POST(
    new NextRequest("http://localhost/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${SESSION_CAPABILITY_COOKIE}=${capability}` },
      body: JSON.stringify({ sessionId: session.sessionId, ...body }),
    }),
  );
  return { status: res.status, body: await res.json() };
}

describe("F-04 / D-104: /api/extract", () => {
  it("answers 503 (retryable), never success, when the result could not be saved", async () => {
    vi.mocked(saveComparisonResult).mockRejectedValue(new Error("made-up store outage"));
    const { status, body } = await extract({ engine: "fallback" });
    expect(saveComparisonResult).toHaveBeenCalledTimes(1);
    expect(status).toBe(503);
    expect(body.error).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE", retryable: true });
    expect(body).not.toHaveProperty("resultFingerprint");
    expect(body).not.toHaveProperty("rows");
  });

  it("still answers 200 when the save succeeds (control)", async () => {
    vi.mocked(saveComparisonResult).mockResolvedValue(undefined);
    const { status, body } = await extract({ engine: "fallback" });
    expect(status).toBe(200);
    expect(body).toHaveProperty("resultFingerprint");
  });

  for (const engine of ["fallback", "llm"] as const) {
    it(`with background jobs on, refuses engine "${engine}" before reading anything`, async () => {
      jobs.on = true;
      vi.stubEnv("ENGINE_URL", "https://engine.example/");
      vi.stubEnv("ENGINE_SERVICE_TOKEN", "made-up-token");
      vi.stubEnv("LLM_BASE_URL", "https://llm.example");
      vi.stubEnv("LLM_API_KEY", "made-up-key");
      const { status, body } = await extract({ engine, cloudConsent: true });
      expect(status).toBe(400);
      expect(body.error.code).toBe("VALIDATION_ERROR");
      expect(extractFallback).not.toHaveBeenCalled();
      expect(extractViaLlm).not.toHaveBeenCalled();
      expect(saveComparisonResult).not.toHaveBeenCalled();
    });
  }
});
