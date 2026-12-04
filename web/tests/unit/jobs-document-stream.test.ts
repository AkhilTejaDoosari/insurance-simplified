// Owner §4 #68: the engine worker's GET /api/internal/jobs/{jobId}/document passes a plan
// PDF of up to 20 MB. A function response holds at most 4.5 MB unless it is streamed
// (https://vercel.com/docs/functions/limitations#request-body-size), so the route streams
// the session's stored object (scope checked first) instead of answering one buffer, and
// works on an instance that never cached the file. Invented bytes; job store stubbed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { jobStore, type Job, type JobStore } from "@/app/lib/jobs/store";
import type { Session } from "@/app/lib/session";

vi.mock("@/app/lib/jobs/store", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/jobs/store")>()),
  jobStore: vi.fn(),
}));
vi.mock("@/app/lib/session-store", () => ({ loadSession: vi.fn() }));

import { GET as document } from "@/app/api/internal/jobs/[jobId]/document/route";
import { loadSession } from "@/app/lib/session-store";
import { resetDefaultObjectStore, sessionObjectKeyFor, setDefaultObjectStore, sha256Hex } from "@/app/lib/storage/objects";
import { MemoryObjects } from "../ops/fake-supabase";

const TOKEN = "service-token-for-tests-0123456789";
const SESSION = "sess-stream-test-0001";
const job: Job = {
  id: "job-1",
  sessionId: SESSION,
  documentId: "doc-1",
  status: "parsing",
  cloudConsent: true,
  attempts: 1,
  maxAttempts: 3,
  cancelRequested: false,
  errorCode: null,
  leaseOwner: "w1",
  result: null,
};
let objects: MemoryObjects;

beforeEach(() => {
  vi.stubEnv("ENGINE_SERVICE_TOKEN", TOKEN);
  vi.mocked(jobStore).mockReturnValue({ get: vi.fn(async () => job) } as unknown as JobStore);
  objects = new MemoryObjects();
  setDefaultObjectStore(objects);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  resetDefaultObjectStore();
});

const get = () =>
  document(
    new NextRequest("http://localhost/api/internal/jobs/job-1/document?worker=w1", {
      headers: { authorization: `Bearer ${TOKEN}` },
    }),
    { params: Promise.resolve({ jobId: "job-1" }) },
  );

describe("engine worker document (owner #68)", () => {
  it("streams a PDF over 4.5 MB from the session's stored object, byte for byte", async () => {
    const bytes = new Uint8Array(6 * 1024 * 1024).map((_, i) => (i * 31) % 251);
    bytes.set(new TextEncoder().encode("%PDF-1.7"));
    const objectKey = sessionObjectKeyFor(SESSION, "doc-1", sha256Hex(bytes));
    await objects.put(objectKey, bytes);
    vi.mocked(loadSession).mockResolvedValue({
      sessionId: SESSION,
      documents: [{ documentId: "doc-1", filename: "x.pdf", pageCount: 1, pages: ["x"], objectKey }],
    } as unknown as Session);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(sha256Hex(new Uint8Array(await res.arrayBuffer()))).toBe(sha256Hex(bytes));
  });

  it("a document the session doesn't hold is 404, and another session's key is never read", async () => {
    const otherKey = sessionObjectKeyFor("sess-someone-else-0002", "doc-1", "b".repeat(64));
    await objects.put(otherKey, new TextEncoder().encode("%PDF-1.7 other"));
    vi.mocked(loadSession).mockResolvedValue({
      sessionId: SESSION,
      documents: [{ documentId: "doc-1", filename: "x.pdf", pageCount: 1, pages: ["x"], objectKey: otherKey }],
    } as unknown as Session);
    expect((await get()).status).toBe(404);
    vi.mocked(loadSession).mockResolvedValue({ sessionId: SESSION, documents: [] } as unknown as Session);
    expect((await get()).status).toBe(404);
  });
});
