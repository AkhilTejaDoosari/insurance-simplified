// /api/ready no longer reads `chunks.embedding` (§4 #37): nothing writes or reads vectors
// since D-059, so readiness must not depend on the column a later migration drops.
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/ready/route";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/ready without a vector check", () => {
  it("never probes the chunks table or its embedding column, and reports no pgvector check", async () => {
    vi.stubEnv("SUPABASE_URL", "https://xyz.supabase.co");
    vi.stubEnv("SUPABASE_SECRET_KEY", "sk-test");
    vi.stubEnv("SUPABASE_STORAGE_BUCKET", "b");
    vi.stubEnv("LLM_BASE_URL", "https://llm.test/v1");
    vi.stubEnv("LLM_API_KEY", "llm-test");
    vi.stubEnv("ENGINE_URL", "https://engine.test"); // readiness checks the engine (2026-12-05)
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response("[]", { status: 200 });
    }));
    const res = await GET();
    const body = (await res.json()) as { ready: boolean; checks: Record<string, string> };
    expect(urls.some((u) => u.includes("/rest/v1/chunks") || u.includes("embedding"))).toBe(false);
    expect(body.checks).not.toHaveProperty("pgvector");
    expect(res.status).toBe(200);
    expect(body.ready).toBe(true);
  });

  it("a down database still fails readiness through the Supabase check (no silent pass)", async () => {
    vi.stubEnv("SUPABASE_URL", "https://xyz.supabase.co");
    vi.stubEnv("SUPABASE_SECRET_KEY", "sk-test");
    vi.stubEnv("SUPABASE_STORAGE_BUCKET", "b");
    vi.stubEnv("LLM_BASE_URL", "https://llm.test/v1");
    vi.stubEnv("LLM_API_KEY", "llm-test");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
      new Response("[]", { status: String(input).includes("/rest/v1/") ? 503 : 200 }),
    ));
    const res = await GET();
    expect(res.status).toBe(503);
    expect((await res.json()).checks.supabase).toBe("unreachable");
  });
});
