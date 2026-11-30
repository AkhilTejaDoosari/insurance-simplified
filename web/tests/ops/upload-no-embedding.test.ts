// POST /api/upload makes no embedding call and stores no vector or chunk row (owner
// decision 2026-11-29): the V2 chat answers from saved engine facts with no retrieval
// (D-057), so nothing reads them. This holds even when an embedding provider is configured.
//
// The real route, session repository and persistSessionUpload run against an in-memory
// PostgREST and object store (fake-supabase.ts); only PDF parsing is replaced by synthetic
// pages (no real PDFs). The configured embedding endpoint answers valid 1024-wide vectors,
// so the old upload (which embedded every chunk) would have succeeded and stored them:
// this test fails on that code for the right reason, not on a provider error.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/app/lib/pdf/extract-pages", () => ({
  extractPages: vi.fn(async () => ({
    pageCount: 2,
    pages: ["Annual deductible is $250 in network. ".repeat(12), "Emergency room copay is $100. ".repeat(12)],
    tables: [],
  })),
}));

import { POST } from "@/app/api/upload/route";
import { deleteSession } from "@/app/lib/session";
import { resetDefaultObjectStore, setDefaultObjectStore } from "@/app/lib/storage/objects";
import { fakePostgrest, MemoryObjects, type Tables } from "./fake-supabase";

const SUPABASE_HOST = "supabase.example";
const EMBEDDING_HOST = "embeddings.example";

const saved = { ...process.env };
let tables: Tables;
let requests: { host: string; path: string; body: string }[];
let embeddingCalls: number;
let objects: MemoryObjects;
const created: string[] = [];

beforeEach(() => {
  Object.assign(process.env, {
    SUPABASE_URL: `https://${SUPABASE_HOST}`,
    SUPABASE_SECRET_KEY: "test-secret",
    SUPABASE_STORAGE_BUCKET: "test-bucket",
    // A configured, paid-looking embedding provider: upload must still not call it.
    EMBEDDING_BASE_URL: `https://${EMBEDDING_HOST}/v1`,
    EMBEDDING_API_KEY: "test-embedding-key",
    EMBEDDING_MODEL: "test-embedding-model",
  });
  tables = { sessions: [], documents: [], pages: [], chunks: [], comparison_results: [], extraction_jobs: [] };
  requests = [];
  embeddingCalls = 0;
  objects = new MemoryObjects();
  setDefaultObjectStore(objects);
  const postgrest = fakePostgrest(tables);
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({ host: url.hostname, path: url.pathname, body: init?.body ? String(init.body) : "" });
    if (url.hostname === EMBEDDING_HOST) {
      embeddingCalls++;
      const { input: texts } = JSON.parse(String(init?.body ?? "{}")) as { input?: string[] };
      const data = (texts ?? []).map(() => ({ embedding: new Array<number>(1024).fill(0.01) }));
      return new Response(JSON.stringify({ data }), { status: 200 });
    }
    return postgrest(String(input), init);
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  for (const s of created.splice(0)) deleteSession(s);
  process.env = { ...saved };
  resetDefaultObjectStore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function upload(files: number) {
  const form = new FormData();
  for (let i = 0; i < files; i++) {
    form.append("documents", new File([`%PDF-synthetic-${i}`], `synthetic-${i}.pdf`, { type: "application/pdf" }));
  }
  return POST(new NextRequest("http://localhost/api/upload", { method: "POST", body: form }));
}

describe("POST /api/upload stores no embeddings", () => {
  it("makes no embedding call and writes no vector, even when EMBEDDING_* is set", async () => {
    const res = await upload(2);
    expect(res.status).toBe(201);
    const { sessionId } = (await res.json()) as { sessionId: string };
    created.push(sessionId);

    // No request reached the embedding provider, nor any host but the durable store.
    expect(embeddingCalls).toBe(0);
    expect(requests.filter((r) => r.host !== SUPABASE_HOST)).toEqual([]);
    expect(requests.some((r) => r.path.endsWith("/embeddings"))).toBe(false);

    // No stored row carries a vector, and no request body sent one.
    for (const [table, rows] of Object.entries(tables)) {
      for (const row of rows) expect(row.embedding ?? null, `${table}.embedding`).toBeNull();
    }
    for (const r of requests) expect(r.body).not.toMatch(/"embedding"\s*:\s*\[/);

    // No chunk rows either (nothing reads them); the upload itself is whole: both
    // documents and their pages are stored.
    expect(tables.chunks).toEqual([]);
    expect(requests.some((r) => r.path === "/rest/v1/chunks")).toBe(false);
    expect(tables.documents).toHaveLength(2);
    expect(tables.pages).toHaveLength(4);
    // Each PDF is stored byte-identical under the session-scoped key its row names.
    for (const row of tables.documents) {
      const i = Number(/synthetic-(\d+)\.pdf$/.exec(String(row.filename))?.[1]);
      expect(String(row.object_key)).toMatch(new RegExp(`^sessions/${sessionId}/documents/`));
      expect(await objects.get(String(row.object_key))).toEqual(new TextEncoder().encode(`%PDF-synthetic-${i}`));
    }
  });
});
