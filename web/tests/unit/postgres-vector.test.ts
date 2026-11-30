// The durable-store seam that stays after the pgvector store was removed (2026-11-29,
// upload no longer embeds; the V2 chat does no retrieval, D-057): credentials resolve
// lazily, an unconfigured store fails honestly (never fake success), and every write
// declares an opaque owning scope before any network call. No network, no credentials.
// The removed vector tests are mapped in tests/CHAT-V1-TEST-MAP.md.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PostgresUnconfiguredError,
  deleteSessionDocumentRows,
  isPostgresConfigured,
  resolvePostgresConfig,
} from "@/app/lib/rag/postgres-vector";
import { pageTextHash, persistSessionUpload } from "@/app/lib/rag/persist-session";
import { UnscopedQueryError } from "@/app/lib/rag/ownership";
import { createHash } from "node:crypto";

const VARS = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_KEY", "SUPABASE_STORAGE_BUCKET"] as const;
let saved: Record<string, string | undefined>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  saved = Object.fromEntries(VARS.map((k) => [k, process.env[k]]));
  for (const k of VARS) delete process.env[k];
  fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  for (const k of VARS) {
    delete process.env[k];
    if (saved[k] !== undefined) process.env[k] = saved[k];
  }
  vi.unstubAllGlobals();
});

describe("durable store configuration", () => {
  it("resolves credentials at call time and trims a trailing slash", () => {
    expect(resolvePostgresConfig()).toBeNull();
    expect(isPostgresConfigured()).toBe(false);
    process.env.SUPABASE_URL = "https://supabase.example/";
    process.env.SUPABASE_SERVICE_KEY = "legacy-key";
    expect(resolvePostgresConfig()).toEqual({ url: "https://supabase.example", serviceKey: "legacy-key" });
    process.env.SUPABASE_SECRET_KEY = "secret-key";
    expect(resolvePostgresConfig()?.serviceKey).toBe("secret-key");
  });

  it("throws PostgresUnconfiguredError without credentials (honest skip, never fake success)", async () => {
    await expect(deleteSessionDocumentRows("sess-test")).rejects.toBeInstanceOf(PostgresUnconfiguredError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("pages.text_hash", () => {
  it("is sha256 (16 hex) of the whitespace-collapsed, trimmed page text, as before", () => {
    const expected = createHash("sha256").update("Annual deductible: $250 in-network.", "utf8").digest("hex").slice(0, 16);
    expect(pageTextHash("  Annual   deductible:\n$250\tin-network.  ")).toBe(expected);
    expect(pageTextHash("Annual deductible: $250 in-network.")).toBe(expected);
    expect(pageTextHash("annual deductible: $250 in-network.")).not.toBe(expected); // case kept
  });
});

describe("writes declare an owning scope before any network call", () => {
  beforeEach(() => {
    process.env.SUPABASE_URL = "https://supabase.example";
    process.env.SUPABASE_SECRET_KEY = "test-secret";
    process.env.SUPABASE_STORAGE_BUCKET = "test-bucket";
  });

  it.each([
    ["empty", ""],
    ["free text (never PII as scope)", "my diabetes medication question"],
    ["wrong type", 42],
  ])("deleteSessionDocumentRows refuses a %s scope", async (_label, scope) => {
    await expect(
      (deleteSessionDocumentRows as (s: unknown) => Promise<void>)(scope),
    ).rejects.toBeInstanceOf(UnscopedQueryError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["empty", ""],
    ["free text (never PII as scope)", "my diabetes medication question"],
  ])("persistSessionUpload refuses a %s scope", async (_label, scope) => {
    const docs = [{ documentId: "doc-1", filename: "a.pdf", pages: ["p"], bytes: new Uint8Array([1]) }];
    await expect(persistSessionUpload(scope, docs)).rejects.toBeInstanceOf(UnscopedQueryError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deletes only the named session's documents rows", async () => {
    await deleteSessionDocumentRows("sess-owner-a-01");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://supabase.example/rest/v1/documents?owner_session=eq.sess-owner-a-01");
    expect(init.method).toBe("DELETE");
  });

  it("reports a failed delete instead of claiming success", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 500 }));
    await expect(deleteSessionDocumentRows("sess-owner-a-01")).rejects.toThrow(/status 500/);
  });
});
