// Which database the app talks to, and how a request reaches it (app/lib/db/rest.ts, D-149).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { databaseFetch, DatabaseRequestError, isAmplify, MAX_REQUEST_BYTES, resolveDatabase } from "@/app/lib/db/rest";
import { pageRequests, PersistenceError } from "@/app/lib/rag/persist-session";
import { postgrestDeletionPorts } from "@/app/lib/ops/session-deletion";

const SUPABASE = { SUPABASE_URL: "https://s.example/", SUPABASE_SECRET_KEY: "k" };
const AMPLIFY = { DATABASE_PROVIDER: "amplify", AMPLIFY_BACKEND_URL: "https://b.example/", AWS_REGION: "us-east-2" };

describe("resolveDatabase", () => {
  it("is Supabase unless told otherwise, and never falls back from one to the other", () => {
    expect(resolveDatabase(SUPABASE)).toEqual({ url: "https://s.example", serviceKey: "k" });
    expect(resolveDatabase({ ...SUPABASE, DATABASE_PROVIDER: "supabase" })).not.toBeNull();
    expect(resolveDatabase({ ...SUPABASE, ...AMPLIFY })).toEqual({ provider: "amplify", url: "https://b.example", region: "us-east-2" });
    for (const broken of [
      { AMPLIFY_BACKEND_URL: "" }, { AWS_REGION: "" }, { AMPLIFY_BACKEND_URL: "http://b.example" },
      { AMPLIFY_BACKEND_URL: "http://localhost.evil.example" }, { DATABASE_PROVIDER: "amplfy" },
    ]) expect(resolveDatabase({ ...SUPABASE, ...AMPLIFY, ...broken })).toBeNull();
    expect(resolveDatabase({})).toBeNull();
  });
});

describe("databaseFetch", () => {
  beforeEach(() => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", "TESTACCESSKEY");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test-secret-not-real");
    vi.stubEnv("AWS_SESSION_TOKEN", "test-session");
  });
  afterEach(() => vi.unstubAllEnvs());
  const amplify = resolveDatabase(AMPLIFY)!;
  const answers = (...list: Response[]) => vi.fn(async (_url: string, _init?: RequestInit) => list.shift()!);

  it("Supabase: the address as given, with the key", async () => {
    const f = answers(new Response("[]"));
    await databaseFetch(resolveDatabase(SUPABASE)!, "/rest/v1/pages?id=eq.1", {}, f);
    expect(f.mock.calls[0]).toEqual(["https://s.example/rest/v1/pages?id=eq.1", { headers: { apikey: "k", authorization: "Bearer k" } }]);
  });

  it("Amplify: no version in the path, signed, and no key", async () => {
    expect(isAmplify(amplify)).toBe(true);
    const f = answers(new Response("[]"));
    await databaseFetch(amplify, "/rest/v1/pages?id=eq.1", { headers: { prefer: "return=minimal" } }, f);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://b.example/rest/pages?id=eq.1");
    const headers = init!.headers as Record<string, string>;
    expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=TESTACCESSKEY\/\d{8}\/us-east-2\/amplifygen3\//);
    expect(headers).not.toHaveProperty("apikey");
  });

  it("Amplify: sends again only when AWS says it did not take the request, at most twice", async () => {
    const busy = () => new Response("", { status: 503, headers: { "retry-after": "0.001" } });
    const twice = answers(busy(), busy(), new Response("[]"));
    expect((await databaseFetch(amplify, "/rest/v1/pages", { method: "POST", body: "[]" }, twice)).status).toBe(200);
    const always = answers(busy(), busy(), busy(), busy());
    expect((await databaseFetch(amplify, "/rest/v1/pages", {}, always)).status).toBe(503);
    expect(always).toHaveBeenCalledTimes(3);
    const unknown = answers(new Response("", { status: 503 }), new Response("[]"));
    expect((await databaseFetch(amplify, "/rest/v1/pages", { method: "POST", body: "[]" }, unknown)).status).toBe(503);
    expect(unknown).toHaveBeenCalledTimes(1);
  });

  it("Amplify: refuses a body AWS would refuse, before sending it", async () => {
    const f = answers();
    await expect(databaseFetch(amplify, "/rest/v1/pages", { method: "POST", body: "x".repeat(MAX_REQUEST_BYTES + 1) }, f)).rejects.toThrow(DatabaseRequestError);
    expect(f).not.toHaveBeenCalled();
  });

  it("deleting a session asks the AWS database for no chunks, and Supabase as before", async () => {
    for (const [config, chunks] of [[amplify, 0], [resolveDatabase(SUPABASE)!, 1]] as const) {
      const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));
      await postgrestDeletionPorts({ config, fetchImpl: f as unknown as typeof fetch }).deleteDerived("sess-1", ["sess-1--d"]);
      expect(f.mock.calls.filter(([u]) => u.includes("/chunks?"))).toHaveLength(chunks);
      expect(f.mock.calls.filter(([u]) => u.includes("/pages?"))).toHaveLength(1);
    }
  });
});

describe("pageRequests", () => {
  const rows = ["a", "b"].flatMap((d) => [1, 2, 3].map((p) => ({ document_id: d, page_number: p, text: "é".repeat(100) })));

  it("is one request while it fits", () => {
    expect(pageRequests(rows)).toEqual([JSON.stringify(rows)]);
  });

  it("splits a longer upload: every row once, every part within the limit, all first pages last", () => {
    const parts = pageRequests(rows, 600);
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts) expect(Buffer.byteLength(p)).toBeLessThanOrEqual(600);
    const parsed = parts.map((p) => JSON.parse(p) as typeof rows);
    expect(parsed.at(-1)).toEqual(rows.filter((r) => r.page_number === 1));
    expect(parsed.slice(0, -1).flat()).toEqual(rows.filter((r) => r.page_number !== 1));
  });

  it("refuses what cannot be saved without showing half an upload", () => {
    expect(() => pageRequests(rows, 300)).toThrow(PersistenceError);
  });
});
