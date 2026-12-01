// Migration 0010 on a LOCAL Supabase stack (scripts/e2e-local-supabase.sh applies
// db/migrations in order; CI e2e job). SKIPS unless SUPABASE_URL points at this machine.
//
// Proves through PostgREST (the app's own path): a job row inserted WITHOUT expires_at now
// expires 24 hours after it was created (0008 said 30 days; D-054 lifetime), and the
// retrieval RPCs that tests/integration still exercise stay. The indexes and the down
// migration are checked with psql on the stack (docs/operations.md, P8 evidence).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";

const url = (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? "";
const configured = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url) && Boolean(key);
const headers = { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" };
const run = randomUUID().slice(0, 8);
const SESSION = `sess-m0010-${run}`;

async function rest(path: string, init: RequestInit = {}) {
  return fetch(`${url}${path}`, { ...init, headers: { ...headers, ...(init.headers as object) } });
}

describe.skipIf(!configured)("migration 0010 (local stack)", () => {
  afterAll(async () => {
    await rest(`/rest/v1/sessions?id=eq.${SESSION}`, { method: "DELETE" }); // jobs cascade
  });

  it("a job row without expires_at expires 24 hours after it was created", async () => {
    const created = await rest("/rest/v1/sessions", {
      method: "POST",
      body: JSON.stringify({ id: SESSION, status: "READY", capability_hash: "h" }),
    });
    expect(created.status).toBe(201);
    const job = await rest("/rest/v1/extraction_jobs", {
      method: "POST",
      headers: { prefer: "return=representation" },
      // "completed": never claimable, so a parallel jobs suite never sees this row
      body: JSON.stringify({ id: `job-${run}`, session_id: SESSION, document_id: "doc-1", status: "completed" }),
    });
    expect(job.status).toBe(201);
    const [row] = (await job.json()) as { created_at: string; expires_at: string }[];
    const hours = (Date.parse(row.expires_at) - Date.parse(row.created_at)) / 3_600_000;
    expect(hours).toBeCloseTo(24, 3);
  });

  it("keeps match_chunks and fts_search_chunks (still read by tests/integration)", async () => {
    const fts = await rest("/rest/v1/rpc/fts_search_chunks", {
      method: "POST",
      body: JSON.stringify({ query_text: "x", filter_session: SESSION }),
    });
    expect(fts.status).toBe(200);
    const match = await rest("/rest/v1/rpc/match_chunks", {
      method: "POST",
      body: JSON.stringify({ query_embedding: `[${new Array(1024).fill(0).join(",")}]`, match_count: 1, filter_session: SESSION }),
    });
    expect(match.status).toBe(200);
  });
});
