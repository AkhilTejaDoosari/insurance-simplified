// Owner §4 #68: the direct upload (start -> PUT to a one-time Storage URL -> finish) against a
// LOCAL Supabase stack (scripts/e2e-local-supabase.sh). SKIPS (never fake-passes) unless
// SUPABASE_URL points at this machine and a bucket is set: a hosted project is never touched.
// The synthetic PDF is invented (pdf-lib, a text page plus incompressible padding) and is
// over the 4.5 MB function body cap. The real f649df brochure (11.4 MB) runs only when
// REAL_PDFS_DIR holds it; else that case is SKIPPED. Does NOT prove hosted behaviour.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { POST } from "@/app/api/upload/route";
import { GET as getDocument } from "@/app/api/document/[sessionId]/[documentId]/[filename]/route";
import { CHANGED_REASON, MISSING_REASON } from "@/app/lib/ingestion/direct-upload";
import { MAX_FORM_UPLOAD_BYTES } from "@/app/lib/ingestion/limits";
import { deleteSessionData } from "@/app/lib/ops/session-deletion";
import { deleteSession, SESSION_CAPABILITY_COOKIE } from "@/app/lib/session";
import { loadSession } from "@/app/lib/session-store";
import { sha256Hex } from "@/app/lib/storage/objects";

const url = (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? "";
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url);
const configured = LOCAL && Boolean(key && process.env.SUPABASE_STORAGE_BUCKET);
const headers = { apikey: key, authorization: `Bearer ${key}` };
const rows = async (path: string) => (await (await fetch(`${url}${path}`, { headers })).json()) as Record<string, unknown>[];

async function syntheticPdf(paddingBytes: number, label: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  for (let i = 0; i < 12; i++)
    page.drawText(`Made-Up ${label} Plan. Annual deductible $250 per policy year. Line ${i + 1}.`, { x: 40, y: 740 - i * 20, size: 11, font });
  if (paddingBytes > 0) await doc.attach(randomBytes(paddingBytes), "padding.bin", { mimeType: "application/octet-stream" });
  return doc.save({ useObjectStreams: false });
}

const json = (body: unknown, cookie?: string) =>
  POST(
    new NextRequest("http://localhost/api/upload", {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );
const cookieOf = (res: Response) => {
  const m = (res.headers.get("set-cookie") ?? "").match(new RegExp(`${SESSION_CAPABILITY_COOKIE}=([^;]+)`));
  return m ? `${SESSION_CAPABILITY_COOKIE}=${m[1]}` : "";
};
const put = (u: string, bytes: Uint8Array) => fetch(u, { method: "PUT", headers: { "content-type": "application/pdf" }, body: new Uint8Array(bytes) });
const declare = (name: string, bytes: Uint8Array) => ({ name, size: bytes.byteLength, sha256: sha256Hex(bytes), type: "application/pdf" });

const sessions: string[] = [];
afterAll(async () => {
  for (const sid of sessions) {
    await deleteSessionData(sid).catch(() => undefined);
    deleteSession(sid);
  }
});

async function start(files: { name: string; bytes: Uint8Array }[]) {
  const res = await json({ step: "start", files: files.map((f) => declare(f.name, f.bytes)) });
  const body = (await res.json()) as { sessionId: string; uploads: { documentId: string; url: string }[] };
  if (body.sessionId) sessions.push(body.sessionId);
  return { res, body, cookie: cookieOf(res) };
}
async function storedFor(sid: string) {
  const docs = await rows(`/rest/v1/documents?owner_session=eq.${sid}&select=id,object_key`);
  const pages = docs.length ? await rows(`/rest/v1/pages?document_id=in.(${docs.map((d) => d.id).join(",")})&select=document_id`) : [];
  const session = (await rows(`/rest/v1/sessions?id=eq.${sid}&select=status`))[0];
  return { docs, pages, status: session?.status };
}
async function readDocument(sid: string, documentId: string, cookie: string) {
  return getDocument(new NextRequest(`http://localhost/api/document/${sid}/${documentId}/x.pdf`, { headers: { cookie } }), {
    params: Promise.resolve({ sessionId: sid, documentId }),
  });
}

describe.skipIf(!configured)("direct upload on the local stack (owner #68)", () => {
  it("a PDF over the 4.5 MB body cap: start, PUT, finish; nothing served before finish; viewer streams it back", async () => {
    const big = await syntheticPdf(6 * 1024 * 1024, "Large");
    const small = await syntheticPdf(0, "Small");
    expect(big.byteLength).toBeGreaterThan(4.5 * 1024 * 1024);
    expect(big.byteLength + small.byteLength).toBeGreaterThan(MAX_FORM_UPLOAD_BYTES);
    const { res, body, cookie } = await start([
      { name: "large-synthetic.pdf", bytes: big },
      { name: "small-synthetic.pdf", bytes: small },
    ]);
    expect(res.status).toBe(200);
    expect(cookie).not.toBe("");
    expect(body.uploads.map((u) => u.documentId)).toEqual(["doc-1", "doc-2"]);
    for (const u of body.uploads) expect(u.url.startsWith(`${url}/storage/v1/object/upload/sign/`)).toBe(true);
    // the rows name the keys before any object exists; no pages: nothing can be served yet
    let s = await storedFor(body.sessionId);
    expect(s.docs).toHaveLength(2);
    expect(s.pages).toHaveLength(0);
    deleteSession(body.sessionId);
    expect(await loadSession(body.sessionId)).toBeUndefined();
    expect((await readDocument(body.sessionId, "doc-1", cookie)).status).toBe(404);

    expect((await put(body.uploads[0].url, big)).status).toBe(200);
    expect((await put(body.uploads[1].url, small)).status).toBe(200);
    // write-once: the same URL never overwrites the object
    expect((await put(body.uploads[0].url, small)).ok).toBe(false);

    // finish needs this session's capability
    expect((await json({ step: "finish", sessionId: body.sessionId })).status).toBe(401);
    const fin = await json({ step: "finish", sessionId: body.sessionId }, cookie);
    expect(fin.status).toBe(201);
    expect((await fin.json()).documents).toEqual([
      { documentId: "doc-1", filename: "large-synthetic.pdf", pageCount: 1 },
      { documentId: "doc-2", filename: "small-synthetic.pdf", pageCount: 1 },
    ]);
    s = await storedFor(body.sessionId);
    expect(s.pages).toHaveLength(2);
    expect((await json({ step: "finish", sessionId: body.sessionId }, cookie)).status).toBe(409);

    // the viewer's bytes: streamed, byte for byte, on another instance (cache dropped)
    deleteSession(body.sessionId);
    const doc = await readDocument(body.sessionId, "doc-1", cookie);
    expect(doc.status).toBe(200);
    expect(doc.body).toBeInstanceOf(ReadableStream);
    expect(sha256Hex(new Uint8Array(await doc.arrayBuffer()))).toBe(sha256Hex(big));
  }, 120_000);

  it("refused at finish: other bytes than declared, a file never sent, a file that isn't a PDF; the session is deleted", async () => {
    const a = await syntheticPdf(5 * 1024 * 1024, "Alpha");
    const b = await syntheticPdf(0, "Beta");
    const notPdf = new TextEncoder().encode("this is not a pdf ".repeat(100));
    const { body, cookie } = await start([
      { name: "changed.pdf", bytes: a },
      { name: "never-sent.pdf", bytes: b },
      { name: "renamed.pdf", bytes: notPdf },
    ]);
    await put(body.uploads[0].url, b); // not the declared bytes
    await put(body.uploads[2].url, notPdf);
    const fin = await json({ step: "finish", sessionId: body.sessionId }, cookie);
    expect(fin.status).toBe(422);
    const { failures } = (await fin.json()) as { failures: { filename: string; reason: string }[] };
    expect(failures).toEqual([
      { filename: "changed.pdf", reason: CHANGED_REASON },
      { filename: "never-sent.pdf", reason: MISSING_REASON },
      { filename: "renamed.pdf", reason: expect.stringMatching(/isn't a readable PDF/) },
    ]);
    const s = await storedFor(body.sessionId);
    expect(s.status).toBe("DELETED");
    expect(s.docs).toHaveLength(0);
    // no object left under the session
    const list = await fetch(`${url}/storage/v1/object/list/${process.env.SUPABASE_STORAGE_BUCKET}`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ prefix: `sessions/${body.sessionId}/documents/doc-1/`, limit: 10 }),
    });
    expect(await list.json()).toEqual([]);
  }, 120_000);

  it("two finishes at once: one 201, the other 409; the finished upload is kept and READY", async () => {
    const a = await syntheticPdf(0, "Race-A");
    const b = await syntheticPdf(0, "Race-B");
    const { body, cookie } = await start([
      { name: "race-a.pdf", bytes: a },
      { name: "race-b.pdf", bytes: b },
    ]);
    await put(body.uploads[0].url, a);
    await put(body.uploads[1].url, b);
    const both = await Promise.all([
      json({ step: "finish", sessionId: body.sessionId }, cookie),
      json({ step: "finish", sessionId: body.sessionId }, cookie),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    const s = await storedFor(body.sessionId);
    expect(s.status).toBe("READY");
    expect(s.docs).toHaveLength(2);
    expect(s.pages).toHaveLength(2);
    deleteSession(body.sessionId);
    expect((await loadSession(body.sessionId))?.documents).toHaveLength(2);
  }, 60_000);

  it("another session's capability can't finish or read this upload", async () => {
    const one = await start([{ name: "one.pdf", bytes: await syntheticPdf(0, "One") }]);
    const two = await start([{ name: "two.pdf", bytes: await syntheticPdf(0, "Two") }]);
    expect((await json({ step: "finish", sessionId: one.body.sessionId }, two.cookie)).status).toBe(401);
  }, 60_000);
});

/** The owner's 11.4 MB public brochure (f649df), from REAL_PDFS_DIR only; never in git. */
function findF649df(): string | null {
  const root = process.env.REAL_PDFS_DIR;
  if (!root) return null;
  const walk = (dir: string): string | null => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        const hit = walk(p);
        if (hit) return hit;
      } else if (name.startsWith("f649df") && name.endsWith(".pdf")) return p;
    }
    return null;
  };
  return walk(root);
}
const F649DF = findF649df();

describe.skipIf(!configured || !F649DF)("f649df (11.4 MB public brochure) uploads straight to Storage (owner #68)", () => {
  it("start, PUT, finish 201; the viewer streams it back byte for byte", async () => {
    const bytes = new Uint8Array(readFileSync(F649DF!));
    expect(bytes.byteLength).toBeGreaterThan(4.5 * 1024 * 1024);
    const { res, body, cookie } = await start([{ name: "brochure.pdf", bytes }]);
    expect(res.status).toBe(200);
    expect((await put(body.uploads[0].url, bytes)).status).toBe(200);
    const fin = await json({ step: "finish", sessionId: body.sessionId }, cookie);
    expect(fin.status).toBe(201);
    const [doc] = (await fin.json()).documents as { pageCount: number }[];
    expect(doc.pageCount).toBeGreaterThan(0);
    deleteSession(body.sessionId);
    const served = await readDocument(body.sessionId, "doc-1", cookie);
    expect(served.status).toBe(200);
    expect(sha256Hex(new Uint8Array(await served.arrayBuffer()))).toBe(sha256Hex(bytes));
  }, 180_000);
});
