// Every paid engine attempt reserves against the web's daily spend cap (P8,
// docs/operations.md "Daily spend cap"), not only the first one queued by /api/extract:
//   - POST /api/jobs/[sessionId]/retry reserves one engine document for each consented
//     job it will start again (failed or cancelled), BEFORE the jobs are reset; at the cap
//     it answers "busy" and resets nothing;
//   - the worker's claim of a consented job whose lease expired (attempt 2+, the engine
//     reads it again) reserves one engine document; at the cap the job is ended as failed
//     with the busy code and never handed to the worker (no paid read starts).
// A job's first claim is already reserved (by /api/extract or by the retry above).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createSession, deleteSession, SESSION_CAPABILITY_COOKIE } from "@/app/lib/session";
import { jobStore, type Job, type JobStore } from "@/app/lib/jobs/store";
import { BUSY_MESSAGE } from "@/app/lib/ops/spend-cap";

vi.mock("@/app/lib/jobs/store", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/jobs/store")>()),
  jobStore: vi.fn(),
}));
const order: string[] = [];
vi.mock("@/app/lib/ops/spend-cap", async (orig) => {
  const actual = await orig<typeof import("@/app/lib/ops/spend-cap")>();
  return {
    ...actual,
    reservePaidCall: vi.fn(async (...args: Parameters<typeof actual.reservePaidCall>) => {
      order.push(`reserve:${args[0]}:${args[1] ?? 1}`);
      return actual.reservePaidCall(...args);
    }),
  };
});

import { POST as retry } from "@/app/api/jobs/[sessionId]/retry/route";
import { POST as claim } from "@/app/api/internal/jobs/claim/route";
import { reservePaidCall } from "@/app/lib/ops/spend-cap";
import { JOB_BUSY_CODE, readingEndedMessage } from "@/app/lib/jobs/busy";

const TOKEN = "service-token-for-tests-0123456789";
const job = (o: Partial<Job> = {}): Job => ({
  id: "job-1",
  sessionId: "sess-x",
  documentId: "doc-1",
  status: "failed",
  cloudConsent: true,
  attempts: 3,
  maxAttempts: 3,
  cancelRequested: false,
  errorCode: "failed",
  leaseOwner: null,
  result: null,
  ...o,
});
const store = {
  list: vi.fn<JobStore["list"]>(),
  retry: vi.fn<JobStore["retry"]>(),
  claim: vi.fn<JobStore["claim"]>(),
  finish: vi.fn<JobStore["finish"]>(),
};
const created: string[] = [];

function seed() {
  const { session, capability } = createSession(
    [
      { documentId: "doc-1", filename: "a.pdf", pageCount: 1, pages: ["A"] },
      { documentId: "doc-2", filename: "b.pdf", pageCount: 1, pages: ["B"] },
      { documentId: "doc-3", filename: "c.pdf", pageCount: 1, pages: ["C"] },
    ],
    {},
  );
  created.push(session.sessionId);
  return { sid: session.sessionId, capability };
}

const retryReq = (sid: string, capability: string) =>
  retry(
    new NextRequest(`http://localhost/api/jobs/${sid}/retry`, {
      method: "POST",
      headers: { cookie: `${SESSION_CAPABILITY_COOKIE}=${capability}` },
    }),
    { params: Promise.resolve({ sessionId: sid }) },
  );
const claimReq = () =>
  claim(
    new NextRequest("http://localhost/api/internal/jobs/claim", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ worker: "w1" }),
    }),
  );

beforeEach(() => {
  order.length = 0;
  vi.stubEnv("ENGINE_SERVICE_TOKEN", TOKEN);
  vi.stubEnv("OPS_DAILY_SPEND_CAP_USD", "1000");
  vi.stubEnv("OPS_COST_ENGINE_DOCUMENT_USD", "1");
  vi.mocked(jobStore).mockReturnValue(store as unknown as JobStore);
  store.retry.mockImplementation(async () => {
    order.push("retry");
    return [];
  });
  store.finish.mockImplementation(async (id, worker, status, _r, code) => {
    order.push(`finish:${status}:${code}`);
    return job({ id, status, errorCode: code, leaseOwner: null });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  for (const id of created.splice(0)) deleteSession(id);
});

/** A cap the next engine document no longer fits in. */
const capReached = () => vi.stubEnv("OPS_DAILY_SPEND_CAP_USD", "0.5");

describe("POST /api/jobs/[sessionId]/retry reserves each consented attempt", () => {
  it("reserves one engine document per consented failed/cancelled job, before resetting them", async () => {
    const { sid, capability } = seed();
    store.list.mockResolvedValue([
      job({ documentId: "doc-1", status: "failed" }),
      job({ id: "job-2", documentId: "doc-2", status: "cancelled" }),
      job({ id: "job-3", documentId: "doc-3", status: "completed" }),
    ]);
    const res = await retryReq(sid, capability);
    expect(res.status).toBe(200);
    expect(order).toEqual(["reserve:engine:2", "retry"]);
  });

  it("at the cap: busy (503, retryable) and nothing is reset", async () => {
    capReached();
    const { sid, capability } = seed();
    store.list.mockResolvedValue([job({ status: "failed" })]);
    const res = await retryReq(sid, capability);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toMatchObject({ message: BUSY_MESSAGE, retryable: true });
    expect(store.retry).not.toHaveBeenCalled();
  });

  it("jobs without consent cost nothing: no reservation, retried even at the cap", async () => {
    capReached();
    const { sid, capability } = seed();
    store.list.mockResolvedValue([job({ cloudConsent: false, status: "failed" })]);
    const res = await retryReq(sid, capability);
    expect(res.status).toBe(200);
    expect(reservePaidCall).not.toHaveBeenCalled();
    expect(store.retry).toHaveBeenCalledTimes(1);
  });

  it("nothing to retry (completed or still running): no reservation", async () => {
    const { sid, capability } = seed();
    store.list.mockResolvedValue([job({ status: "completed" }), job({ id: "job-2", documentId: "doc-2", status: "extracting" })]);
    expect((await retryReq(sid, capability)).status).toBe(200);
    expect(reservePaidCall).not.toHaveBeenCalled();
  });
});

describe("worker claim: a consented job re-claimed after its lease expired reserves again", () => {
  it("attempt 2+ with consent reserves one engine document and hands the job out", async () => {
    store.claim.mockResolvedValueOnce(job({ status: "parsing", attempts: 2, leaseOwner: "w1", errorCode: null }));
    const res = await claimReq();
    expect(res.status).toBe(200);
    expect((await res.json()).job).toMatchObject({ id: "job-1", attempt: 2, cloudConsent: true });
    expect(order).toEqual(["reserve:engine:1"]);
  });

  it("at the cap: the job ends as failed with the busy code and is never handed out", async () => {
    capReached();
    store.claim.mockResolvedValueOnce(job({ status: "parsing", attempts: 2, leaseOwner: "w1", errorCode: null }));
    const res = await claimReq();
    expect(res.status).toBe(204);
    expect(store.finish).toHaveBeenCalledWith("job-1", "w1", "failed", null, JOB_BUSY_CODE);
  });

  it("at the cap and the job cannot be ended: 503, still never handed out", async () => {
    capReached();
    store.claim.mockResolvedValueOnce(job({ status: "parsing", attempts: 2, leaseOwner: "w1", errorCode: null }));
    store.finish.mockRejectedValueOnce(new Error("db down"));
    const res = await claimReq();
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("job-1");
  });

  it("a first claim (attempt 1) is already reserved; no consent costs nothing", async () => {
    capReached();
    store.claim
      .mockResolvedValueOnce(job({ status: "parsing", attempts: 1, leaseOwner: "w1", errorCode: null }))
      .mockResolvedValueOnce(job({ status: "parsing", attempts: 2, cloudConsent: false, leaseOwner: "w1", errorCode: null }));
    expect((await claimReq()).status).toBe(200);
    expect((await claimReq()).status).toBe(200);
    expect(reservePaidCall).not.toHaveBeenCalled();
    expect(store.finish).not.toHaveBeenCalled();
  });
});

describe("the reading screen says busy when the budget stopped the reads", () => {
  it("every job ended without a result and one was stopped by the cap: busy message", () => {
    expect(readingEndedMessage([{ status: "failed", errorCode: JOB_BUSY_CODE }, { status: "failed", errorCode: "failed" }])).toBe(BUSY_MESSAGE);
    expect(readingEndedMessage([{ status: "cancelled", errorCode: null }])).toBe("Reading was cancelled. Choose files to start again.");
    expect(readingEndedMessage([{ status: "failed", errorCode: "failed" }])).toBe("None of your documents could be read. Please try again.");
  });
});
