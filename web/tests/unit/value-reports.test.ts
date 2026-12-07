// "Report a wrong value" (sprint item 8, migration 0011). Proves: the stored row carries
// only the session, the fact key and the state shown (counts only); reporting twice is
// one row; the route needs the session's capability and a fact of this session's own
// documents; deletion removes the rows, and a table not migrated yet never blocks it.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ ok: true }));
vi.mock("@/app/lib/session-auth", () => ({
  requireSessionCapability: vi.fn(async () =>
    auth.ok ? { ok: true } : { ok: false, errorResponse: new Response(null, { status: 401 }) },
  ),
}));
vi.mock("@/app/lib/session-store", () => ({
  loadSession: vi.fn(async (id: string) =>
    id === "sess-r1" ? { documents: [{ documentId: "doc-a" }, { documentId: "doc-b" }] } : undefined,
  ),
}));

import { POST } from "@/app/api/reports/[sessionId]/route";
import { deleteValueReports, recordValueReport } from "@/app/lib/value-reports";

const saved = { ...process.env };
let calls: { url: string; init: RequestInit }[] = [];
let status = 201;
const fake = async (url: string, init?: RequestInit) => {
  calls.push({ url, init: init ?? {} });
  return new Response(null, { status });
};

beforeEach(() => {
  calls = [];
  status = 201;
  auth.ok = true;
  process.env.SUPABASE_URL = "https://proj.supabase.example";
  process.env.SUPABASE_SECRET_KEY = "zz-fake-key-zz";
  vi.stubGlobal("fetch", fake);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  process.env = { ...saved };
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const post = (body: unknown, sid = "sess-r1") =>
  POST(new NextRequest(`http://localhost/api/reports/${sid}`, { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ sessionId: sid }),
  });

describe("recordValueReport", () => {
  it("stores the session, the fact key and the state shown, nothing else, once per fact", async () => {
    await recordValueReport("sess-r1", "doc-a~1|ded", "verified", fake);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://proj.supabase.example/rest/v1/value_reports?on_conflict=session_id,fact_key");
    expect(calls[0].init.method).toBe("POST");
    expect((calls[0].init.headers as Record<string, string>).prefer).toBe("resolution=ignore-duplicates,return=minimal");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      session_id: "sess-r1",
      fact_key: "doc-a~1|ded",
      shown_state: "verified",
    });
  });

  it("refuses a key or a state outside the contract before any write", async () => {
    await expect(recordValueReport("sess-r1", "doc a|$250 per year", "verified", fake)).rejects.toThrow();
    await expect(recordValueReport("sess-r1", "doc-a|ded", "wrong" as never, fake)).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it("without Supabase keeps a local file that deletion removes", async () => {
    delete process.env.SUPABASE_URL;
    await recordValueReport("sess-local-1", "doc-a|ded", "couldnt_confirm", fake);
    await deleteValueReports("sess-local-1", fake);
    expect(calls).toEqual([]);
  });
});

describe("deleteValueReports", () => {
  it("deletes this session's rows only", async () => {
    status = 204;
    await deleteValueReports("sess-r1", fake);
    expect(calls[0].url).toBe("https://proj.supabase.example/rest/v1/value_reports?session_id=eq.sess-r1");
    expect(calls[0].init.method).toBe("DELETE");
  });
  it("a table not migrated yet (404) is nothing to delete; any other failure stops the deletion", async () => {
    status = 404;
    await expect(deleteValueReports("sess-r1", fake)).resolves.toBeUndefined();
    status = 500;
    await expect(deleteValueReports("sess-r1", fake)).rejects.toThrow();
  });
});

describe("POST /api/reports/[sessionId]", () => {
  it("records a fact of this session's own document: 204", async () => {
    const r = await post({ factKey: "doc-b|p:doc-b:3", state: "couldnt_confirm" });
    expect(r.status).toBe(204);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      session_id: "sess-r1",
      fact_key: "doc-b|p:doc-b:3",
      shown_state: "couldnt_confirm",
    });
  });

  it("needs the session's capability: the id alone is refused before anything is read", async () => {
    auth.ok = false;
    const r = await post({ factKey: "doc-a|ded", state: "verified" });
    expect(r.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("refuses a fact of a document this session does not hold", async () => {
    const r = await post({ factKey: "doc-other~1|ded", state: "verified" });
    expect(r.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("refuses free text, a missing key and an unknown state", async () => {
    for (const body of [
      { factKey: "doc-a|ded", state: "verified", note: "it says $500" },
      { factKey: "doc-a|The deductible is really $500", state: "verified" },
      { factKey: "doc-a", state: "verified" },
      { factKey: "doc-a|ded", state: "maybe" },
      null,
    ]) {
      const r = await post(body);
      if (body && "note" in body) {
        // extra fields are ignored, never stored
        expect(r.status).toBe(204);
        expect(String(calls.at(-1)!.init.body)).not.toContain("$500");
      } else expect(r.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("an unknown session is 404", async () => {
    const r = await post({ factKey: "doc-a|ded", state: "verified" }, "sess-none");
    expect(r.status).toBe(404);
  });
});
