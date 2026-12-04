// "Try a sample comparison" end to end on a LOCAL Supabase stack (scripts/e2e-local-supabase.sh:
// Postgres + PostgREST + Storage, db/migrations applied). SKIPS (never fake-passes) unless
// SUPABASE_URL points at this machine and a bucket is set: a hosted project is never touched.
// Made-up data only: the synthetic tests/fixtures PDFs and made-up engine extractions.
//
// Proves: the REAL seed script (scripts/seed-demo/seed.ts, run as the owner runs it) stops on
// a bucket that refuses JSON, seeds a bucket that accepts it, and a second run leaves the same
// state; before seeding POST /api/sample refuses (404, no cookie, no session); POST /api/sample gives two visitors two separate
// normal sessions (HttpOnly capability cookie) whose results, original PDF and chat work
// through the normal routes on a cold instance, a stranger gets 401; closing one session
// (DELETE /api/upload) and the expiry sweep leave the template and the other session whole.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { fixturePdf, madeUpExtraction, sha } from "../unit/helpers/sample-fixtures";

const url = (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? "";
const STACK_BUCKET = process.env.SUPABASE_STORAGE_BUCKET ?? "";
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url);
const configured = LOCAL && Boolean(key && STACK_BUCKET);
const auth = { apikey: key, authorization: `Bearer ${key}` };
const BUCKET = `e2e-samples-${randomUUID().slice(0, 8)}`;
// its own PDF-only bucket: the stack's bucket also accepts the template JSON since D-081
const PDF_ONLY_BUCKET = `e2e-pdfonly-${randomUUID().slice(0, 8)}`;

const A = fixturePdf("plan-a.pdf");
const B = fixturePdf("plan-b.pdf");
let dir = "";
const made: string[] = [];

function seed(bucket: string): { status: number; out: string } {
  try {
    const out = execFileSync(
      join(process.cwd(), "node_modules/.bin/tsx"),
      [
        "scripts/seed-demo/seed.ts",
        "--pdf-dir", join(dir, "pdf"),
        "--extraction-dir", join(dir, "x"),
        "--doc", `${sha(A).slice(0, 10)}=acme-plan-a.pdf`,
        "--doc", `${sha(B).slice(0, 10)}=acme-plan-b.pdf`,
      ],
      { env: { ...process.env, SUPABASE_STORAGE_BUCKET: bucket }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return { status: 0, out };
  } catch (err) {
    const e = err as { status: number; stdout: string; stderr: string };
    return { status: e.status, out: `${e.stdout}${e.stderr}` };
  }
}

async function rows(path: string) {
  const res = await fetch(`${url}${path}`, { headers: auth });
  if (!res.ok) throw new Error(`GET ${path.split("?")[0]} -> ${res.status}`);
  return (await res.json()) as Record<string, unknown>[];
}
async function listAll(prefix: string): Promise<string[]> {
  const out: string[] = [];
  const pending = [prefix];
  while (pending.length) {
    const p = pending.shift()!;
    const res = await fetch(`${url}/storage/v1/object/list/${BUCKET}`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ prefix: p, limit: 1000, offset: 0 }),
    });
    for (const e of (await res.json()) as { name: string; id: string | null }[]) (e.id ? out : pending).push(`${p}/${e.name}`);
  }
  return out.sort();
}
const cookieOf = (res: Response) => /sid_cap=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1] ?? "";
const withCap = (path: string, cap: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  new NextRequest(`http://localhost${path}`, { ...init, headers: { ...init.headers, "x-session-capability": cap } });

describe.skipIf(!configured)("sample comparison on a local Supabase stack", () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "sample-db-test-"));
    for (const d of ["pdf", "x"]) execFileSync("mkdir", ["-p", join(dir, d)]);
    for (const [bytes, quote] of [
      [A, "$100, waived if admitted."],
      [B, "$250 per visit."],
    ] as const) {
      writeFileSync(join(dir, "pdf", `${sha(bytes)}.pdf`), bytes);
      writeFileSync(join(dir, "x", `${sha(bytes)}.json`), JSON.stringify(madeUpExtraction(sha(bytes), 2, quote, "Acme Preferred Provider Network")));
    }
    // a bucket like the app's, which also accepts the template's JSON (the setting the seed needs)
    const res = await fetch(`${url}/storage/v1/bucket`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false, file_size_limit: 20971520, allowed_mime_types: ["application/pdf", "application/json"] }),
    });
    expect(res.ok).toBe(true);
    const pdfOnly = await fetch(`${url}/storage/v1/bucket`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ id: PDF_ONLY_BUCKET, name: PDF_ONLY_BUCKET, public: false, file_size_limit: 20971520, allowed_mime_types: ["application/pdf"] }),
    });
    expect(pdfOnly.ok).toBe(true);
    vi.stubEnv("SUPABASE_STORAGE_BUCKET", BUCKET);
    vi.stubEnv("CRON_SECRET", `cron-${randomUUID()}`);
    (await import("@/app/lib/storage/objects")).resetDefaultObjectStore();
  });

  afterAll(async () => {
    if (!configured) return;
    for (const s of made) {
      await fetch(`${url}/rest/v1/documents?owner_session=eq.${s}`, { method: "DELETE", headers: auth }).catch(() => {});
      await fetch(`${url}/rest/v1/sessions?id=eq.${s}`, { method: "DELETE", headers: auth }).catch(() => {});
    }
    const keys = [...(await listAll("samples")), ...(await listAll("sessions"))];
    if (keys.length)
      await fetch(`${url}/storage/v1/object/${BUCKET}`, { method: "DELETE", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ prefixes: keys }) });
    await fetch(`${url}/storage/v1/bucket/${BUCKET}`, { method: "DELETE", headers: auth });
    await fetch(`${url}/storage/v1/bucket/${PDF_ONLY_BUCKET}`, { method: "DELETE", headers: auth });
    vi.unstubAllEnvs();
    (await import("@/app/lib/storage/objects")).resetDefaultObjectStore();
    rmSync(dir, { recursive: true, force: true });
  });

  it("the seed stops on a bucket that refuses JSON, then seeds and re-seeds to the same state", async () => {
    const { POST } = await import("@/app/api/sample/route");
    const sessionsBefore = (await rows("/rest/v1/sessions?select=id")).length;
    const none = await POST(); // nothing seeded yet
    expect(none.status).toBe(404);
    expect(none.headers.get("set-cookie")).toBeNull();
    expect((await rows("/rest/v1/sessions?select=id")).length).toBe(sessionsBefore);

    const refused = seed(PDF_ONLY_BUCKET);
    expect(refused.status).toBe(3);
    expect(refused.out).toContain("allowed_mime_types");

    const first = seed(BUCKET);
    expect(first).toEqual({ status: 0, out: "seed-demo: documents=2 pages=4 facts=4 pdf_uploaded=2 pdf_kept=0 removed=0\n" });
    const keys = await listAll("samples");
    const template = await (await fetch(`${url}/storage/v1/object/${BUCKET}/samples/v1/template.json`, { headers: auth })).arrayBuffer();
    const again = seed(BUCKET);
    expect(again).toEqual({ status: 0, out: "seed-demo: documents=2 pages=4 facts=4 pdf_uploaded=0 pdf_kept=2 removed=0\n" });
    expect(await listAll("samples")).toEqual(keys);
    const template2 = await (await fetch(`${url}/storage/v1/object/${BUCKET}/samples/v1/template.json`, { headers: auth })).arrayBuffer();
    expect(Buffer.from(template2).equals(Buffer.from(template))).toBe(true);
    expect(keys).toHaveLength(3);
  });

  it("two visitors, two normal sessions; results, PDF and chat work; close and sweep leave the template and the other", async () => {
    const { POST } = await import("@/app/api/sample/route");
    const { GET: results } = await import("@/app/api/results/[sessionId]/route");
    const { GET: document } = await import("@/app/api/document/[sessionId]/[documentId]/[filename]/route");
    const { DELETE: close } = await import("@/app/api/upload/route");
    const { POST: chat } = await import("@/app/api/chat/route");
    const { POST: sweep } = await import("@/app/api/internal/expire-sessions/route");
    const { deleteSession } = await import("@/app/lib/session");
    const template = await listAll("samples");

    const visits = [];
    for (let i = 0; i < 2; i++) {
      const res = await POST();
      expect(res.status).toBe(201);
      expect(res.headers.get("set-cookie")).toMatch(/sid_cap=[^;]+;.*HttpOnly/i);
      const body = (await res.json()) as { sessionId: string; documents: unknown[]; engine: { documents: { facts: { state: string; quote: string }[] }[] } };
      made.push(body.sessionId);
      expect(body.documents).toEqual([
        { documentId: "doc-1", filename: "acme-plan-a.pdf", pageCount: 2 },
        { documentId: "doc-2", filename: "acme-plan-b.pdf", pageCount: 2 },
      ]);
      // the read-back gate kept the verified made-up values the pages print
      expect(body.engine.documents[0].facts.find((f) => f.quote === "$100, waived if admitted.")?.state).toBe("verified");
      visits.push({ id: body.sessionId, cap: cookieOf(res) });
    }
    const [one, two] = visits;
    expect(one.id).not.toBe(two.id);
    expect(one.cap && two.cap && one.cap !== two.cap).toBe(true);
    expect((await rows(`/rest/v1/sessions?id=eq.${one.id}&select=status`))[0].status).toBe("READY");
    expect(await rows(`/rest/v1/documents?owner_session=eq.${one.id}&select=object_key&order=id`)).toEqual([
      { object_key: expect.stringMatching(new RegExp(`^sessions/${one.id}/documents/doc-1/`)) },
      { object_key: expect.stringMatching(new RegExp(`^sessions/${one.id}/documents/doc-2/`)) },
    ]);
    expect((await rows(`/rest/v1/comparison_results?session_id=eq.${one.id}&select=expires_at`)).length).toBe(1);

    // a cold instance: no local cache, everything from the durable rows
    for (const v of visits) deleteSession(v.id);
    const params = (sessionId: string) => ({ params: Promise.resolve({ sessionId }) });
    const saved = await results(withCap(`/api/results/${one.id}`, one.cap), params(one.id));
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { engine: { documents: unknown[] } }).engine.documents).toHaveLength(2);
    expect((await results(new NextRequest(`http://localhost/api/results/${one.id}`), params(one.id))).status).toBe(401);
    expect((await results(withCap(`/api/results/${one.id}`, two.cap), params(one.id))).status).toBe(401);
    const pdf = await document(withCap(`/api/document/${one.id}/doc-1/acme-plan-a.pdf`, one.cap), {
      params: Promise.resolve({ sessionId: one.id, documentId: "doc-1", filename: "acme-plan-a.pdf" }),
    });
    expect(pdf.status).toBe(200);
    expect(Buffer.from(await pdf.arrayBuffer()).equals(Buffer.from(A))).toBe(true);
    const answer = await chat(
      withCap("/api/chat", one.cap, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: one.id, question: "What is the emergency care copay?" }) }),
    );
    expect(answer.status).toBe(200);

    // closing the first session
    expect((await close(withCap(`/api/upload?sessionId=${one.id}`, one.cap, { method: "DELETE" }))).status).toBe(200);
    expect((await rows(`/rest/v1/sessions?id=eq.${one.id}&select=status`))[0].status).toBe("DELETED");
    expect(await rows(`/rest/v1/documents?owner_session=eq.${one.id}&select=id`)).toEqual([]);
    expect(await rows(`/rest/v1/comparison_results?session_id=eq.${one.id}&select=session_id`)).toEqual([]);
    expect(await listAll(`sessions/${one.id}`)).toEqual([]);
    // the sweep (expired sessions and orphan session folders) runs too
    const swept = await sweep(new NextRequest("http://localhost/api/internal/expire-sessions", { method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }));
    expect(swept.status).toBe(200);
    // the template and the other visitor's session are whole
    expect(await listAll("samples")).toEqual(template);
    expect(await listAll(`sessions/${two.id}`)).toHaveLength(2);
    expect((await results(withCap(`/api/results/${two.id}`, two.cap), params(two.id))).status).toBe(200);
    // and a third visitor still gets a session
    const three = await POST();
    expect(three.status).toBe(201);
    made.push(((await three.json()) as { sessionId: string }).sessionId);
  });
});
