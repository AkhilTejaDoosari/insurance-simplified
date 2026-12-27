import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/ready/route";
import { setEngineServerControl, wakeEngine, type EngineServer } from "@/app/lib/engine/wake";

const VARS = [
  "SUPABASE_URL",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_SERVICE_KEY",
  "SUPABASE_STORAGE_BUCKET",
  "EMBEDDING_BASE_URL",
  "EMBEDDING_API_KEY",
  "LLM_BASE_URL",
  "LLM_API_KEY",
  "ENGINE_URL",
] as const;

const CONFIG = {
  SUPABASE_URL: "https://xyz.supabase.co",
  SUPABASE_SECRET_KEY: "sk-test",
  SUPABASE_STORAGE_BUCKET: "b",
  EMBEDDING_BASE_URL: "https://embedding.test/v1",
  EMBEDDING_API_KEY: "embedding-test",
  LLM_BASE_URL: "https://llm.test/v1",
  LLM_API_KEY: "llm-test",
  ENGINE_URL: "https://engine.test",
} as const;

function snapshot(): Record<string, string | undefined> {
  return Object.fromEntries(VARS.map((k) => [k, process.env[k]]));
}

function restore(prev: Record<string, string | undefined>): void {
  for (const k of VARS) {
    delete process.env[k];
    if (prev[k] !== undefined) process.env[k] = prev[k];
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/ready", () => {
  it("fails closed when required dependencies are unconfigured", async () => {
    const prev = snapshot();
    for (const k of VARS) delete process.env[k];
    try {
      const res = await GET();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        ready: false,
        checks: {
          supabase: "unconfigured",
          storage: "unconfigured",
          engine: "unconfigured",
          llm: "off",
        },
      });
    } finally {
      restore(prev);
    }
  });

  it("reports 503 with no secrets or data when configured dependencies are unreachable", async () => {
    const prev = snapshot();
    Object.assign(process.env, CONFIG);
    vi.stubGlobal("fetch", async () => {
      throw new Error("down");
    });
    try {
      const res = await GET();
      expect(res.status).toBe(503);
      const body = (await res.json()) as { ready: boolean; checks: Record<string, string> };
      expect(body).toEqual({
        ready: false,
        checks: {
          supabase: "unreachable",
          storage: "unreachable",
          engine: "unreachable",
          llm: "unreachable",
        },
      });
      expect(JSON.stringify(body)).not.toContain("sk-test");
    } finally {
      restore(prev);
    }
  });

  it("reports ready only when every authenticated, non-mutating dependency probe succeeds", async () => {
    const prev = snapshot();
    Object.assign(process.env, CONFIG);
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response("[]", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const res = await GET();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        ready: true,
        checks: {
          supabase: "reachable",
          storage: "reachable",
          engine: "reachable",
          llm: "reachable",
        },
      });
      const requests = fetchMock.mock.calls.map(([input, init]) => ({
        url: String(input),
        method: init?.method ?? "GET",
      }));
      // EMBEDDING_* is set in CONFIG but is no dependency: nothing is sent to it.
      expect(requests.some(({ url }) => url.includes("embedding.test"))).toBe(false);
      expect(requests.some(({ url }) => url === "https://llm.test/v1/models")).toBe(true);
      expect(requests.every(({ method }) => method === "GET")).toBe(true);
    } finally {
      restore(prev);
    }
  });

  it("does not report ready when one required provider credential is missing", async () => {
    const prev = snapshot();
    Object.assign(process.env, CONFIG);
    delete process.env.LLM_API_KEY;
    vi.stubGlobal("fetch", async () => new Response("[]", { status: 200 }));
    try {
      const res = await GET();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        ready: false,
        checks: {
          supabase: "reachable",
          storage: "reachable",
          engine: "reachable",
          llm: "unconfigured",
        },
      });
    } finally {
      restore(prev);
    }
  });

  // Owner order E (2026-12-05): the demo runs with the AI model off on purpose (light mode).
  function lightMode(): void {
    Object.assign(process.env, CONFIG);
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_API_KEY;
  }

  it("is ready when the AI model is intentionally off and every other dependency answers", async () => {
    const prev = snapshot();
    lightMode();
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response("[]", { status: 200 });
    });
    try {
      const res = await GET();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        ready: true,
        checks: { supabase: "reachable", storage: "reachable", engine: "reachable", llm: "off" },
      });
      expect(urls).toContain("https://engine.test/ready");
      expect(urls.some((u) => u.includes("llm.test"))).toBe(false);
    } finally {
      restore(prev);
    }
  });

  it.each([
    ["supabase", "/rest/v1/"],
    ["storage", "/storage/v1/"],
    ["engine", "engine.test"],
  ])("with the AI model off, a down %s is still 503", async (name, marker) => {
    const prev = snapshot();
    lightMode();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
      new Response("[]", { status: String(input).includes(marker) ? 503 : 200 }),
    );
    try {
      const res = await GET();
      expect(res.status).toBe(503);
      const body = (await res.json()) as { ready: boolean; checks: Record<string, string> };
      expect(body.ready).toBe(false);
      expect(body.checks[name]).toBe("unreachable");
      expect(body.checks.llm).toBe("off");
    } finally {
      restore(prev);
    }
  });

  it("a missing engine URL is never ready", async () => {
    const prev = snapshot();
    lightMode();
    delete process.env.ENGINE_URL;
    vi.stubGlobal("fetch", async () => new Response("[]", { status: 200 }));
    try {
      const res = await GET();
      expect(res.status).toBe(503);
      expect((await res.json()).checks.engine).toBe("unconfigured");
    } finally {
      restore(prev);
    }
  });

  // 002 (FR-023, FR-026): the engine's server sleeps when unused
  it("a sleeping engine is ready and is not woken; a wake not answered within 10 minutes is not ready", async () => {
    const prev = snapshot();
    lightMode();
    vi.stubEnv("ENGINE_SLEEPS", "1");
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (String(input).includes("engine.test")) throw new TypeError("fetch failed");
      return new Response("[]", { status: 200 });
    });
    const server: EngineServer = { id: "i-made-up", phase: "stopped", launchedAt: Date.now() - 90 * 60_000 };
    const start = vi.fn(async () => true);
    setEngineServerControl({ find: async () => server, start });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const engine = async () => {
        const res = await GET();
        return [res.status, (await res.json()).checks.engine];
      };
      expect(await engine()).toEqual([200, "asleep"]);
      expect(start).not.toHaveBeenCalled();
      await wakeEngine(new Headers());
      Object.assign(server, { phase: "running", launchedAt: Date.now() });
      expect(await engine()).toEqual([200, "waking"]);
      vi.setSystemTime(Date.now() + 11 * 60_000);
      expect(await engine()).toEqual([503, "wake_failed"]);
      expect(start).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      setEngineServerControl(undefined);
      vi.unstubAllEnvs();
      restore(prev);
    }
  });
});

describe("GET /api/ready on the AWS database (D-149)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const ask = async (backend: string) => {
    for (const k of VARS) vi.stubEnv(k, "");
    vi.stubEnv("DATABASE_PROVIDER", "amplify");
    vi.stubEnv("AMPLIFY_BACKEND_URL", backend);
    vi.stubEnv("AWS_REGION", "us-east-2");
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(String(url));
      return new Response("{}");
    });
    return { checks: (await (await GET()).json()).checks, calls };
  };

  it("does not wake the sleeping database: the hourly job checks it", async () => {
    const { checks, calls } = await ask("https://backend.test");
    expect(checks.database).toBe("checked_hourly");
    expect(checks).not.toHaveProperty("supabase");
    expect(calls.filter((u) => u.includes("backend.test"))).toEqual([]);
  });

  it("is not ready when its settings are missing", async () => {
    expect((await ask("")).checks.database).toBe("unconfigured");
  });
});
