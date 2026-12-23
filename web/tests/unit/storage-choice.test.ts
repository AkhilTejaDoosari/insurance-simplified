// OBJECT_STORE_PROVIDER picks the store (002 T015): s3, supabase, or unset (as before). A named
// store that is unknown or lacks a name is refused with 503, never swapped for another one, even
// when Supabase is fully configured next to it. With S3 chosen the real routes run against a local
// fake S3 server through the real AWS SDK; the database is the in-memory PostgREST.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/app/lib/pdf/extract-pages", () => ({
  extractPages: vi.fn(async () => ({ pageCount: 1, pages: ["Made-up annual deductible $250. ".repeat(10)], tables: [] })),
}));

import { GET as ready } from "@/app/api/ready/route";
import { POST as sample } from "@/app/api/sample/route";
import { DELETE, POST } from "@/app/api/upload/route";
import { GET as getDocument } from "@/app/api/document/[sessionId]/[documentId]/[filename]/route";
import { uploadFiles } from "@/app/demo/lib/upload-files";
import { MAX_FORM_UPLOAD_BYTES } from "@/app/lib/ingestion/limits";
import { deleteSession } from "@/app/lib/session";
import { SESSION_CAPABILITY_COOKIE } from "@/app/lib/session-capability";
import {
  isObjectStoreConfigured,
  LocalFileObjectStore,
  ObjectStoreChoiceError,
  resetDefaultObjectStore,
  resolveObjectStore,
  setDefaultObjectStore,
  SupabaseStorageAdapter,
} from "@/app/lib/storage/objects";
import { resolveSampleObjects } from "@/app/lib/storage/sample-objects";
import { S3ObjectStore } from "@/app/lib/storage/s3-objects";
import { fakePostgrest, type Tables } from "../ops/fake-supabase";
import { FakeS3 } from "./helpers/fake-s3";

const SUPABASE = { SUPABASE_URL: "https://supabase.example", SUPABASE_SECRET_KEY: "test-secret", SUPABASE_STORAGE_BUCKET: "test-bucket" };
const S3 = { OBJECT_STORE_PROVIDER: "s3", S3_BUCKET: "test-uploads", AWS_REGION: "us-east-2", AWS_ROLE_ARN: "arn:aws:iam::111122223333:role/insurance-app-web" };
const NAMES = [...Object.keys(SUPABASE), ...Object.keys(S3), "SUPABASE_SERVICE_KEY", "ENGINE_URL", "LLM_BASE_URL", "LLM_API_KEY"];

const saved = { ...process.env };
let tables: Tables;
let outside: string[];
let fake: FakeS3;
const realFetch = globalThis.fetch;
const created: string[] = [];

function use(env: Record<string, string>) {
  for (const n of NAMES) delete process.env[n];
  Object.assign(process.env, env);
  resetDefaultObjectStore();
}

beforeEach(async () => {
  fake = await FakeS3.start();
  tables = { sessions: [], documents: [], pages: [], chunks: [], comparison_results: [], extraction_jobs: [], value_reports: [] };
  outside = [];
  const postgrest = fakePostgrest(tables);
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.href.startsWith(fake.url)) return realFetch(url, init); // the browser's PUT
    outside.push(`${url.host}${url.pathname}`);
    if (url.host === "engine.test") return new Response("{}");
    if (url.pathname === "/rest/v1/") return new Response("{}");
    const res = await postgrest(url, init);
    if (init?.method === "PATCH" && new Headers(init.headers).get("prefer")?.includes("representation")) return new Response(JSON.stringify([{ id: "x" }]));
    return res;
  });
  for (const m of ["warn", "error", "log", "info"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(async () => {
  for (const s of created.splice(0)) deleteSession(s);
  process.env = { ...saved };
  resetDefaultObjectStore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await fake.stop();
});

const formUpload = () => {
  const form = new FormData();
  form.append("documents", new File(["%PDF-made-up"], "made-up.pdf", { type: "application/pdf" }));
  return POST(new NextRequest("http://localhost/api/upload", { method: "POST", body: form }));
};
const jsonUpload = (body: unknown, cookie?: string) =>
  POST(
    new NextRequest("http://localhost/api/upload", {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );
const start = () => jsonUpload({ step: "start", files: [{ name: "made-up.pdf", size: 10, sha256: "a".repeat(64), type: "application/pdf" }] });

describe("which store", () => {
  it("unset or empty: exactly as before", () => {
    use({});
    expect(resolveObjectStore()).toBeInstanceOf(LocalFileObjectStore);
    use({ ...S3, OBJECT_STORE_PROVIDER: "" }); // the S3 names alone choose nothing
    expect(resolveObjectStore()).toBeInstanceOf(LocalFileObjectStore);
    expect(isObjectStoreConfigured()).toBe(false);
    use(SUPABASE);
    expect(resolveObjectStore()).toBeInstanceOf(SupabaseStorageAdapter);
    expect(isObjectStoreConfigured()).toBe(true);
  });

  it("a known name with all its settings", () => {
    use({ ...SUPABASE, ...S3 });
    expect(resolveObjectStore()).toBeInstanceOf(S3ObjectStore);
    expect(resolveSampleObjects()).not.toBeNull();
    use({ ...SUPABASE, ...S3, OBJECT_STORE_PROVIDER: "supabase" });
    expect(resolveObjectStore()).toBeInstanceOf(SupabaseStorageAdapter);
  });
});

const BROKEN: [string, Record<string, string>][] = [
  ["s3 without S3_BUCKET", { ...SUPABASE, ...S3, S3_BUCKET: "" }],
  ["s3 without AWS_REGION", { ...SUPABASE, ...S3, AWS_REGION: "" }],
  ["s3 without AWS_ROLE_ARN", { ...SUPABASE, ...S3, AWS_ROLE_ARN: "" }],
  ["an unknown name", { ...SUPABASE, ...S3, OBJECT_STORE_PROVIDER: "S3 " }],
  ["supabase without its bucket", { ...SUPABASE, ...S3, OBJECT_STORE_PROVIDER: "supabase", SUPABASE_STORAGE_BUCKET: "" }],
];

describe.each(BROKEN)("%s", (_name, env) => {
  beforeEach(() => use(env));

  it("never becomes another store", () => {
    expect(() => resolveObjectStore()).toThrow(ObjectStoreChoiceError);
    expect(resolveSampleObjects()).toBeNull();
  });

  it("uploads and the sample answer 503 before anything is written", async () => {
    for (const res of [await formUpload(), await start(), await sample()]) {
      expect(res.status).toBe(503);
      expect(res.headers.has("set-cookie")).toBe(false);
    }
    expect(tables.sessions).toEqual([]);
    expect(outside).toEqual([]);
    expect(fake.log).toEqual([]);
  });

  it("/api/ready says the store is not configured", async () => {
    process.env.ENGINE_URL = "https://engine.test";
    const res = await ready();
    expect(res.status).toBe(503);
    expect((await res.json()).checks).toMatchObject({ supabase: "reachable", storage: "unconfigured", engine: "reachable" });
  });
});

describe("s3 chosen", () => {
  beforeEach(() => {
    use({ ...SUPABASE, ...S3, ENGINE_URL: "https://engine.test" });
    setDefaultObjectStore(fake.store());
  });

  const big = () => new File([new TextEncoder().encode("%PDF-"), new Uint8Array(MAX_FORM_UPLOAD_BYTES)], "big.pdf", { type: "application/pdf" });

  /** The browser's own code; its calls to /api/upload go to the real route. */
  async function browserUpload(tamper: (init: RequestInit) => RequestInit = (i) => i) {
    let cookie = "";
    const answer = await uploadFiles([big()], (async (url: string, init: RequestInit) => {
      if (url !== "/api/upload") return fetch(url, tamper(init));
      const res = await POST(new NextRequest("http://localhost/api/upload", { method: "POST", headers: { ...(init.headers as Record<string, string>), cookie }, body: init.body as string }));
      cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      return res;
    }) as unknown as typeof fetch);
    const sessionId = String(tables.sessions[0]?.id);
    created.push(sessionId);
    return { answer, sessionId, cookie };
  }

  it("a large file goes from the browser straight to S3; the app serves it back only to its session; closing deletes it", async () => {
    const { answer, sessionId, cookie } = await browserUpload();
    expect(answer.status).toBe(201);
    expect(fake.keysOf(sessionId)).toHaveLength(1);
    expect(outside.some((u) => u.includes("/storage/v1/"))).toBe(false);

    const read = (headers: Record<string, string>) =>
      getDocument(new NextRequest(`http://localhost/api/document/${sessionId}/doc-1/big.pdf`, { headers }), {
        params: Promise.resolve({ sessionId, documentId: "doc-1" }),
      });
    const close = (headers: Record<string, string>) => DELETE(new NextRequest(`http://localhost/api/upload?sessionId=${sessionId}`, { method: "DELETE", headers }));
    // the session check comes before any storage call
    const before = fake.log.length;
    expect((await read({})).status).toBe(401);
    expect((await close({ cookie: `${SESSION_CAPABILITY_COOKIE}=wrong-capability-0123456789` })).status).toBe(401);
    expect((await jsonUpload({ step: "finish", sessionId })).status).toBe(401);
    expect(fake.log).toHaveLength(before);

    const mine = await read({ cookie });
    expect(mine.status).toBe(200);
    expect((await mine.arrayBuffer()).byteLength).toBe(big().size);
    expect((await close({ cookie })).status).toBe(200);
    expect(fake.objects.size).toBe(0);
  });

  it("a file of another size than declared is refused by S3, and the upload leaves nothing", async () => {
    const { answer, sessionId } = await browserUpload((init) => ({ ...init, body: new Uint8Array(12) }));
    expect(answer.status).toBe(422);
    expect(fake.keysOf(sessionId)).toEqual([]);
    expect(tables.sessions[0].status).toBe("DELETED");
  });

  it("/api/ready asks S3, not Supabase Storage", async () => {
    const ok = await ready();
    expect(ok.status).toBe(200);
    expect((await ok.json()).checks.storage).toBe("reachable");
    expect(fake.count("ListObjectsV2")).toBe(1);
    expect(outside.some((u) => u.includes("/storage/v1/"))).toBe(false);
    fake.failStatus = 403;
    const down = await ready();
    expect(down.status).toBe(503);
    const text = await down.text();
    expect(JSON.parse(text).checks.storage).toBe("unreachable");
    expect(text).not.toContain("test-uploads");
  });

  it("/api/ready does not wait longer than 3 seconds for S3", async () => {
    fake.before = () => new Promise(() => {});
    const began = Date.now();
    expect((await (await ready()).json()).checks.storage).toBe("unreachable");
    expect(Date.now() - began).toBeLessThan(4_500);
  });

  it("closing a session when S3 lost a setting is 503, never 'deleted' with the file still there", async () => {
    const { sessionId, cookie } = await browserUpload();
    delete process.env.S3_BUCKET;
    resetDefaultObjectStore();
    const res = await DELETE(new NextRequest(`http://localhost/api/upload?sessionId=${sessionId}`, { method: "DELETE", headers: { cookie } }));
    expect(res.status).toBe(503);
    expect(tables.sessions[0].status).toBe("DELETING");
    expect(tables.documents).toHaveLength(1); // still names the key
    expect(fake.keysOf(sessionId)).toHaveLength(1);
  });
});
