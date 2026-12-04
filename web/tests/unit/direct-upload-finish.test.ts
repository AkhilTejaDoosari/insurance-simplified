/**
 * Owner §4 #68, "finish" of the direct upload, against an in-memory PostgREST and object
 * store (tests/ops/fake-supabase.ts). PDF parsing is replaced by synthetic pages; the bytes
 * are invented. The capability cookie is issued at "start", before any page exists, so:
 *  - every document's pages are written in ONE request (one INSERT: all or none), never a
 *    session that shows some of its documents while the rest are still being written;
 *  - a second finish of the same upload (a retry, a double click) is refused 409 and never
 *    deletes the upload the first finish completed;
 *  - nothing a refusal logs names a file.
 * The real-stack proof is tests/integration/upload-direct.db.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/app/lib/pdf/extract-pages", () => ({
  extractPages: vi.fn(async (bytes: Uint8Array) => {
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") throw new Error("Invalid PDF structure");
    return { pageCount: 2, pages: ["Made-up annual deductible $250. ".repeat(10), "Made-up copay $20. ".repeat(10)], tables: [] };
  }),
}));

import { POST } from "@/app/api/upload/route";
import { createSessionDb, SESSION_CAPABILITY_COOKIE } from "@/app/lib/session-db";
import { recordDocumentRow } from "@/app/lib/rag/persist-session";
import { deleteSession } from "@/app/lib/session";
import { resetDefaultObjectStore, setDefaultObjectStore, sha256Hex } from "@/app/lib/storage/objects";
import { fakePostgrest, MemoryObjects, type Tables } from "../ops/fake-supabase";

const saved = { ...process.env };
let tables: Tables;
let objects: MemoryObjects;
let requests: { method: string; path: string; body: string }[];
const created: string[] = [];

beforeEach(() => {
  Object.assign(process.env, {
    SUPABASE_URL: "https://supabase.example",
    SUPABASE_SECRET_KEY: "test-secret",
    SUPABASE_STORAGE_BUCKET: "test-bucket",
  });
  tables = { sessions: [], documents: [], pages: [], chunks: [], comparison_results: [], extraction_jobs: [] };
  objects = new MemoryObjects();
  setDefaultObjectStore(objects);
  requests = [];
  const postgrest = fakePostgrest(tables);
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    requests.push({ method, path: url.pathname, body: init?.body ? String(init.body) : "" });
    // PostgREST `Prefer: return=representation` on PATCH: the rows the update changed
    const prefer = new Headers(init?.headers).get("prefer") ?? "";
    if (method === "PATCH" && prefer.includes("return=representation")) {
      const table = url.pathname.replace("/rest/v1/", "");
      // one conditional UPDATE: the fake runs both calls synchronously, with no await between
      const matched = postgrest(String(input), { method: "GET" });
      const patched = postgrest(String(input), init);
      const before = (await (await matched).json()) as { id: string }[];
      await patched;
      const ids = new Set(before.map((r) => r.id));
      return new Response(JSON.stringify(tables[table].filter((r) => ids.has(String(r.id)))), { status: 200 });
    }
    return postgrest(String(input), init);
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  for (const s of created.splice(0)) deleteSession(s);
  process.env = { ...saved };
  resetDefaultObjectStore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const pdf = (label: string) => new TextEncoder().encode(`%PDF-1.7 made-up ${label}`);

/** What "start" plus the browser's PUTs leave behind: a session, its rows, its objects. */
async function started(files: { name: string; bytes: Uint8Array | null }[]) {
  const { sessionId, capability } = await createSessionDb({ context: {} });
  created.push(sessionId);
  for (const [i, f] of files.entries()) {
    const bytes = f.bytes ?? pdf(`declared-${i}`);
    const { objectKey } = await recordDocumentRow(sessionId, { documentId: `doc-${i + 1}`, filename: f.name, sha256: sha256Hex(bytes) });
    if (f.bytes) await objects.put(objectKey, f.bytes);
  }
  return { sessionId, cookie: `${SESSION_CAPABILITY_COOKIE}=${capability}` };
}

const finish = (sessionId: string, cookie: string) =>
  POST(
    new NextRequest("http://localhost/api/upload", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ step: "finish", sessionId }),
    }),
  );

describe("direct upload finish (owner #68)", () => {
  it("writes the pages of every document in one request, after every check passed", async () => {
    const { sessionId, cookie } = await started([
      { name: "alpha-plan.pdf", bytes: pdf("alpha") },
      { name: "beta-plan.pdf", bytes: pdf("beta") },
    ]);
    const res = await finish(sessionId, cookie);
    expect(res.status).toBe(201);
    const pageWrites = requests.filter((r) => r.method === "POST" && r.path === "/rest/v1/pages");
    expect(pageWrites).toHaveLength(1);
    const written = JSON.parse(pageWrites[0].body) as { document_id: string; page_number: number }[];
    expect(written.map((p) => `${p.document_id.slice(sessionId.length + 2)}:${p.page_number}`)).toEqual([
      "doc-1:1",
      "doc-1:2",
      "doc-2:1",
      "doc-2:2",
    ]);
  });

  it("a second finish of the same upload is refused 409 and the finished upload is kept", async () => {
    const { sessionId, cookie } = await started([{ name: "alpha-plan.pdf", bytes: pdf("alpha") }]);
    const [a, b] = await Promise.all([finish(sessionId, cookie), finish(sessionId, cookie)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const session = tables.sessions.find((s) => s.id === sessionId);
    expect(session?.status).not.toBe("DELETED");
    expect(session?.status).not.toBe("DELETING");
    expect(tables.pages).toHaveLength(2);
    expect(objects.keysOf(sessionId)).toHaveLength(1);
    expect((await finish(sessionId, cookie)).status).toBe(409);
  });

  it("a refusal deletes the session and logs no filename", async () => {
    const { sessionId, cookie } = await started([
      { name: "secret-name-one.pdf", bytes: new TextEncoder().encode("not a pdf at all") },
      { name: "secret-name-two.pdf", bytes: null },
    ]);
    const res = await finish(sessionId, cookie);
    expect(res.status).toBe(422);
    expect(tables.sessions.find((s) => s.id === sessionId)?.status).toBe("DELETED");
    expect(tables.documents).toHaveLength(0);
    expect(tables.pages).toHaveLength(0);
    expect(objects.keysOf(sessionId)).toHaveLength(0);
    const logged = [console.error, console.warn, console.log, console.info]
      .flatMap((fn) => (fn as unknown as { mock: { calls: unknown[][] } }).mock.calls)
      .map((c) => JSON.stringify(c))
      .join("\n");
    expect(logged).not.toMatch(/secret-name/);
  });
});
