// The app's own database code against the AWS Amplify schema (D-149): real Postgres 17 and PostgREST
// with web/migrations applied (scripts/local-amplify-database.sh). SKIPS without that stack.
//
// In front of it, this file plays AWS's door, by AWS's published rules: the path has no version, a
// request is let in as service_role only with a right signature for `amplifygen3`, a body over 1 MiB is
// refused, and a read returns at most 1,000 rows (PGRST_DB_MAX_ROWS). It does NOT prove AWS's real
// sign-in, its limits or its waking time: the launch checks do (002 T030, T031).
import { createHmac, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signRequest } from "@/app/lib/db/aws-signature";
import { databaseFetch, resolveDatabase } from "@/app/lib/db/rest";

const POSTGREST = process.env.AMPLIFY_TEST_POSTGREST ?? "";
const configured = /^http:\/\/127\.0\.0\.1:\d+$/.test(POSTGREST);
// the fixed value of the throwaway container, as in the script
const JWT_SECRET = "local-test-only-not-a-secret-0123456789";
const CREDENTIALS = { accessKeyId: "TESTACCESSKEY", secretAccessKey: "test-secret-not-real", sessionToken: "test-session" };
const SCOPE = { region: "us-east-2", service: "amplifygen3" };

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function jwt(role: string): string {
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ role, exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${head}.${createHmac("sha256", JWT_SECRET).update(head).digest("base64url")}`;
}

let door: Server;
const seen: { path: string; bytes: number; status: number }[] = [];

async function answer(method: string, path: string, headers: Record<string, string>, body: string) {
  if (!path.startsWith("/rest/") || path.startsWith("/rest/v1")) return { status: 404, body: '{"code":"PGRST125"}' };
  if (Buffer.byteLength(body) > 1024 * 1024) return { status: 413, body: '{"code":"PAYLOAD_TOO_LARGE"}' };
  const m = /SignedHeaders=([^,]+), Signature=[0-9a-f]{64}$/.exec(headers.authorization ?? "");
  if (!m) return { status: 401, body: "{}" };
  // sign the same request again with the same time: any change to it gives another signature
  const own = new Set(["host", "x-amz-date", "x-amz-content-sha256", "x-amz-security-token"]);
  const given = Object.fromEntries(m[1].split(";").filter((h) => !own.has(h)).map((h) => [h, headers[h] ?? ""]));
  const t = headers["x-amz-date"].replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z");
  const right = await signRequest({ method, url: `http://${headers.host}${path}`, headers: given, body }, CREDENTIALS, SCOPE, new Date(t));
  if (right.authorization !== headers.authorization) return { status: 403, body: "{}" };
  const res = await fetch(`${POSTGREST}${path.slice("/rest".length)}`, {
    method,
    headers: { authorization: `Bearer ${jwt("service_role")}`, ...(headers.prefer ? { prefer: headers.prefer } : {}), "content-type": "application/json" },
    ...(body ? { body } : {}),
  });
  return { status: res.status, body: await res.text() };
}

describe.skipIf(!configured)("the app on the AWS Amplify schema", () => {
  const A = `sess-amp-a-${randomUUID().slice(0, 8)}`;
  const B = `sess-amp-b-${randomUUID().slice(0, 8)}`;
  const SHA = "ab".padEnd(64, "2");

  beforeAll(async () => {
    door = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", async () => {
        const body = Buffer.concat(chunks);
        const out = await answer(req.method!, req.url!, req.headers as Record<string, string>, body.toString("utf8"));
        seen.push({ path: req.url!, bytes: body.length, status: out.status });
        res.writeHead(out.status, { "content-type": "application/json" });
        res.end([204, 304].includes(out.status) ? undefined : out.body);
      });
    });
    await new Promise<void>((r) => door.listen(0, "127.0.0.1", r));
    vi.stubEnv("DATABASE_PROVIDER", "amplify");
    vi.stubEnv("AMPLIFY_BACKEND_URL", `http://127.0.0.1:${(door.address() as AddressInfo).port}`);
    vi.stubEnv("AWS_REGION", SCOPE.region);
    vi.stubEnv("AWS_ACCESS_KEY_ID", CREDENTIALS.accessKeyId);
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", CREDENTIALS.secretAccessKey);
    vi.stubEnv("AWS_SESSION_TOKEN", CREDENTIALS.sessionToken);
    vi.stubEnv("OPS_COUNTER_STORE", "postgrest");
    // no Supabase setting: anything that still asks for one fails here
    for (const k of ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_KEY"]) vi.stubEnv(k, "");
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await new Promise((r) => door.close(r));
  });

  const rows = async (path: string) => {
    const res = await databaseFetch(resolveDatabase()!, `/rest/v1/${path}`);
    expect(res.status).toBe(200);
    return (await res.json()) as Record<string, unknown>[];
  };

  async function seed(id: string) {
    const db = await import("@/app/lib/session-db");
    const { recordDocumentRow } = await import("@/app/lib/rag/persist-session");
    const now = new Date().toISOString();
    const res = await databaseFetch(resolveDatabase()!, "/rest/v1/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([{ id, status: "DRAFT", context_json: { age: "30" }, capability_hash: "x".repeat(64), created_at: now, updated_at: now, deleted_at: null, owner_user_id: null }]),
    });
    expect(res.status).toBe(201);
    for (const d of ["doc-1", "doc-2"]) await recordDocumentRow(id, { documentId: d, filename: `${d}.pdf`, sha256: SHA });
    return db;
  }

  it("creates a session, checks its capability, and refuses a wrong one", async () => {
    const db = await import("@/app/lib/session-db");
    const s = await db.createSessionDb({ context: { age: "30" } });
    expect((await db.getSessionDb(s.sessionId))?.status).toBe("DRAFT");
    expect(await db.verifySessionCapability(s.sessionId, s.capability)).toBe(true);
    expect(await db.verifySessionCapability(s.sessionId, "wrong")).toBe(false);
    expect(await db.claimSessionStatusDb(s.sessionId, "DRAFT", "PROCESSING")).toBe(true);
    expect(await db.claimSessionStatusDb(s.sessionId, "DRAFT", "PROCESSING")).toBe(false);
    await db.deleteSessionDb(s.sessionId);
  });

  it("saves 2.5 MB of pages in parts, shows nothing before the last part, then all of it", async () => {
    const db = await seed(A);
    const { writeSessionPages, pageRequests } = await import("@/app/lib/rag/persist-session");
    const text = (d: number, p: number) => `document ${d} page ${p} é " \\ `.padEnd(12_000, "x");
    const docs = [1, 2].map((d) => ({ documentId: `doc-${d}`, pages: Array.from({ length: 100 }, (_, i) => text(d, i + 1)) }));

    // everything but the last request: the upload stays invisible
    const all = docs.flatMap(({ documentId, pages }) =>
      pages.map((t, i) => ({ document_id: `${A}--${documentId}`, page_number: i + 1, text: t, text_hash: "h" })));
    const parts = pageRequests(all);
    expect(parts.length).toBeGreaterThan(2);
    for (const body of parts.slice(0, -1)) {
      const res = await databaseFetch(resolveDatabase()!, "/rest/v1/pages", { method: "POST", headers: { "content-type": "application/json" }, body });
      expect(res.status).toBe(201);
    }
    expect(await db.loadSessionDocumentsDb(A)).toEqual([]);
    expect((await db.listSessionDocumentRowsDb(A)).map((r) => r.hasPages)).toEqual([false, false]);

    await databaseFetch(resolveDatabase()!, `/rest/v1/pages?document_id=in.("${A}--doc-1","${A}--doc-2")`, { method: "DELETE" });
    seen.length = 0;
    await writeSessionPages(A, docs);
    expect(seen.filter((r) => r.path === "/rest/pages").every((r) => r.status === 201 && r.bytes <= 1024 * 1024)).toBe(true);
    const loaded = await db.loadSessionDocumentsDb(A);
    expect(loaded.map((d) => d.pages)).toEqual(docs.map((d) => d.pages));
    expect((await db.listSessionDocumentRowsDb(A)).map((r) => r.hasPages)).toEqual([true, true]);
  });

  it("runs a job from start to finish, once per document, and counts within a limit", async () => {
    await seed(B);
    const { databaseJobStore } = await import("@/app/lib/jobs/store");
    const store = databaseJobStore();
    await store.enqueue(B, ["doc-1"], false);
    expect(await store.enqueue(B, ["doc-1"], false)).toHaveLength(1);
    const job = await store.claim("worker-1", 60);
    expect(job).toMatchObject({ sessionId: B, status: "parsing", attempts: 1 });
    expect(await store.claim("worker-2", 60)).toBeNull();
    expect((await store.progress(job!.id, "worker-1", "extracting", 60))?.status).toBe("extracting");
    expect(await store.finish(job!.id, "worker-2", "completed", {} as never, null)).toBeNull();
    expect((await store.finish(job!.id, "worker-1", "completed", { facts: [] } as never, null))?.status).toBe("completed");

    const { resolveCounterStore } = await import("@/app/lib/ops/counter-store");
    const counters = resolveCounterStore()!;
    const key = `rl:test:${randomUUID()}`;
    const hits = await Promise.all(Array.from({ length: 8 }, () => counters.hit(key, 1, 5, 60)));
    expect(hits.filter((h) => h.allowed)).toHaveLength(5);
    expect(await counters.read(key)).toBe(5);
  });

  it("keeps one report per fact and one result per session", async () => {
    const { recordValueReport } = await import("@/app/lib/value-reports");
    await recordValueReport(B, "doc-1|deductible", "verified");
    await recordValueReport(B, "doc-1|deductible", "conflicting");
    expect(await rows(`value_reports?session_id=eq.${B}&select=shown_state`)).toEqual([{ shown_state: "verified" }]);
    const { saveComparisonResult } = await import("@/app/lib/comparison-result-db");
    for (const f of ["1", "2"]) {
      await saveComparisonResult({ sessionId: B, documentFingerprint: f.repeat(64), payload: { rows: [] } as never });
    }
    expect(await rows(`comparison_results?session_id=eq.${B}&select=document_fingerprint`)).toEqual([{ document_fingerprint: "2".repeat(64) }]);
  });

  it("deletes everything of an expired session and nothing of another", async () => {
    const { deleteSessionData, postgrestDeletionPorts } = await import("@/app/lib/ops/session-deletion");
    const { postgrestExpiryPorts } = await import("@/app/lib/ops/session-expiry");
    const { MemoryObjects } = await import("./fake-supabase");
    const later = new Date(Date.now() + 60_000).toISOString();
    expect((await postgrestExpiryPorts().findExpired(later, 25, later)).ids).toEqual(expect.arrayContaining([A, B]));

    const ports = postgrestDeletionPorts({ store: new MemoryObjects() });
    expect(await deleteSessionData(B, ports)).toMatchObject({ ok: true, documents: 2 });
    for (const q of [
      `documents?owner_session=eq.${B}`, `pages?document_id=in.("${B}--doc-1","${B}--doc-2")`, `extraction_jobs?session_id=eq.${B}`,
      `comparison_results?session_id=eq.${B}`, `value_reports?session_id=eq.${B}`,
    ]) expect(await rows(q), q).toEqual([]);
    expect(await rows(`sessions?id=eq.${B}&select=status,context_json`)).toEqual([{ status: "DELETED", context_json: {} }]);
    expect(await rows(`documents?owner_session=eq.${A}&select=id`)).toHaveLength(2);
    expect(await deleteSessionData(A, ports)).toMatchObject({ ok: true });
  });

  it("shuts everybody else out: no signature, a changed request, anon and authenticated", async () => {
    const base = process.env.AMPLIFY_BACKEND_URL!;
    expect((await fetch(`${base}/rest/sessions`)).status).toBe(401);
    const url = `${base}/rest/sessions?id=eq.${A}`;
    const signed = await signRequest({ method: "GET", url, headers: {}, body: "" }, CREDENTIALS, SCOPE);
    expect((await fetch(url, { headers: signed })).status).toBe(200);
    expect((await fetch(`${base}/rest/sessions?id=neq.${A}`, { headers: signed })).status).toBe(403);
    for (const role of ["anon", "authenticated"]) {
      const headers = { authorization: `Bearer ${jwt(role)}`, "content-type": "application/json" };
      for (const t of ["sessions", "documents", "pages", "comparison_results", "value_reports", "extraction_jobs", "ops_counters"]) {
        expect([401, 403], `${role} ${t}`).toContain((await fetch(`${POSTGREST}/${t}?limit=1`, { headers })).status);
      }
      const rpc = await fetch(`${POSTGREST}/rpc/claim_extraction_job`, { method: "POST", headers, body: '{"p_worker":"x","p_lease_seconds":60}' });
      expect([401, 403, 404], role).toContain(rpc.status);
    }
  });
});
