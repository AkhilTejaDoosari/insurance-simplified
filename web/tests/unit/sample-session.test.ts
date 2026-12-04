/**
 * "Try a sample comparison" (owner order 2026-12-04, demo-first), with fakes: a read-only
 * template outside `sessions/`, and a brand-new normal session per visitor. Made-up PDFs
 * (tests/fixtures) and made-up results only. The real-stack run is
 * tests/integration/sample-session.db.test.ts.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createSampleSession, type SampleSessionDeps } from "@/app/lib/samples/create-session";
import { decodeSampleTemplate, parseSampleTemplate, serializeSampleTemplate } from "@/app/lib/samples/template";
import { SAMPLE_TEMPLATE_KEY, SAMPLES_FOLDER, samplePdfKey, supabaseSampleObjects } from "@/app/lib/storage/sample-objects";
import { sessionObjectKeyFor } from "@/app/lib/storage/objects";
import { durableDocumentId } from "@/app/lib/rag/persist-session";
import { toV2Documents } from "@/app/lib/engine/client";
import { deleteSessionData, type SessionDeletionPorts } from "@/app/lib/ops/session-deletion";
import { buildSampleTemplate, bucketAcceptsJson, writeSampleTemplate } from "@/scripts/seed-demo/seed-lib";
import { fixturePdf, madeUpExtraction, MemoryBucket, sha } from "./helpers/sample-fixtures";

const A = fixturePdf("plan-a.pdf");
const B = fixturePdf("plan-b.pdf");
const seedDocs = () => [
  { bytes: A, filename: "acme-plan-a.pdf", extraction: madeUpExtraction(sha(A), 2, "$100, waived if admitted.", "Acme Preferred Provider Network") },
  { bytes: B, filename: "acme-plan-b.pdf", extraction: madeUpExtraction(sha(B), 2, "$250 per visit.", "Acme Preferred Provider Network") },
];

/** The database, in memory: what an upload + read writes, per session. */
class World {
  bucket = new MemoryBucket();
  sessions = new Map<string, { capability: string; status: string }>();
  documents = new Map<string, { owner: string; objectKey: string }>();
  pages = new Map<string, string[]>();
  results = new Map<string, { extractions: string[] }>();
  order: string[] = [];
  n = 0;
  failPages = false;

  deps(): SampleSessionDeps {
    return {
      samples: this.bucket.sampleStore(),
      durable: () => true,
      createSession: async () => {
        const sessionId = `sess-test-${++this.n}`;
        const capability = `cap-${this.n}-${Math.random().toString(36).slice(2)}`;
        this.sessions.set(sessionId, { capability, status: "DRAFT" });
        return { sessionId, capability };
      },
      recordDocumentRow: async (sessionId, d) => {
        const objectKey = sessionObjectKeyFor(sessionId, d.documentId, d.sha256);
        this.order.push(`row ${d.documentId}`);
        this.documents.set(durableDocumentId(sessionId, d.documentId), { owner: sessionId, objectKey });
        return { objectKey };
      },
      writeSessionPages: async (sessionId, docs) => {
        if (this.failPages) throw new Error("pages failed");
        this.order.push(`pages ${docs.length}`);
        for (const d of docs) this.pages.set(durableDocumentId(sessionId, d.documentId), d.pages);
      },
      markReady: async (sessionId) => {
        this.sessions.get(sessionId)!.status = "READY";
      },
      saveResults: async (sessionId, documents, _ctx, extractions) => {
        this.results.set(sessionId, { extractions: [...extractions.keys()] });
        return toV2Documents(documents, extractions);
      },
      cleanUp: async (sessionId) => {
        await deleteSessionData(sessionId, this.deletionPorts());
      },
    };
  }

  /** deleteSessionData's ports over this world (the documented order, the session's own rows
   *  and its own `sessions/<id>/` prefix, like postgrestDeletionPorts). */
  deletionPorts(): SessionDeletionPorts {
    const mine = (scope: string) => [...this.documents].filter(([, d]) => d.owner === scope);
    return {
      markStatus: async (scope, status) => {
        const s = this.sessions.get(scope);
        if (s) s.status = status;
      },
      listDocuments: async (scope) => mine(scope).map(([id, d]) => ({ id, objectKey: d.objectKey })),
      deleteDerived: async (scope, ids) => {
        for (const id of ids) this.pages.delete(id);
        this.results.delete(scope);
      },
      deleteObjects: async (_scope, keys) => keys.filter((k) => this.bucket.objects.delete(k)).length,
      deleteObjectPrefix: async (scope) => {
        let n = 0;
        for (const k of [...this.bucket.objects.keys()]) if (k.startsWith(`sessions/${scope}/`) && this.bucket.objects.delete(k)) n++;
        return n;
      },
      deleteMetadata: async (scope) => {
        for (const [id] of mine(scope)) this.documents.delete(id);
      },
    };
  }

  async seed() {
    return writeSampleTemplate(this.bucket.sampleStore(), await buildSampleTemplate(seedDocs()));
  }
  templateKeys() {
    return [...this.bucket.objects.keys()].filter((k) => k.startsWith(`${SAMPLES_FOLDER}/`)).sort();
  }
}

let world: World;
beforeEach(() => {
  world = new World();
});

describe("the seed: a read-only template outside sessions/", () => {
  it("stores the PDFs and one template under samples/, read back by the app's own check", async () => {
    const counts = await world.seed();
    expect(counts).toEqual({ documents: 2, pages: 4, facts: 4, pdfUploaded: 2, pdfKept: 0, removed: 0 });
    expect(world.templateKeys()).toEqual([samplePdfKey(sha(A)), samplePdfKey(sha(B)), SAMPLE_TEMPLATE_KEY].sort());
    expect([...world.bucket.objects.keys()].some((k) => k.startsWith("sessions/"))).toBe(false);
    const t = decodeSampleTemplate(world.bucket.objects.get(SAMPLE_TEMPLATE_KEY))!;
    expect(t.documents.map((d) => [d.documentId, d.filename, d.sha256, d.pages.length])).toEqual([
      ["doc-1", "acme-plan-a.pdf", sha(A), 2],
      ["doc-2", "acme-plan-b.pdf", sha(B), 2],
    ]);
    // the upload path's own page reading
    expect(t.documents[0].pages[0]).toContain("Emergency care copay: $100, waived if admitted.");
  });

  it("is idempotent: a second run leaves the same objects and the same template bytes", async () => {
    await world.seed();
    const before = new Map(world.bucket.objects);
    const again = await world.seed();
    expect(again).toMatchObject({ pdfUploaded: 0, pdfKept: 2, removed: 0 });
    expect([...world.bucket.objects.keys()].sort()).toEqual([...before.keys()].sort());
    expect(world.bucket.objects.get(SAMPLE_TEMPLATE_KEY)).toEqual(before.get(SAMPLE_TEMPLATE_KEY));
  });

  it("a smaller set removes what is no longer in it", async () => {
    await world.seed();
    const counts = await writeSampleTemplate(world.bucket.sampleStore(), await buildSampleTemplate(seedDocs().slice(0, 1)));
    expect(counts).toMatchObject({ documents: 1, removed: 1 });
    expect(world.templateKeys()).toEqual([samplePdfKey(sha(A)), SAMPLE_TEMPLATE_KEY].sort());
  });

  it("refuses an extraction of other bytes or another page count, and a PDF the upload checks refuse", async () => {
    const [a] = seedDocs();
    await expect(buildSampleTemplate([{ ...a, extraction: madeUpExtraction(sha(B), 2, "x", "y") }])).rejects.toThrow(/other bytes/);
    await expect(buildSampleTemplate([{ ...a, extraction: madeUpExtraction(sha(A), 3, "x", "y") }])).rejects.toThrow(/page count/);
    const notPdf = new TextEncoder().encode("not a pdf at all");
    await expect(buildSampleTemplate([{ bytes: notPdf, filename: "x.pdf", extraction: madeUpExtraction(sha(notPdf), 1, "x", "y") }])).rejects.toThrow(/upload checks/);
  });

  it("checks that the bucket accepts the template's JSON (never changes it)", async () => {
    const cfg = { url: "http://127.0.0.1:1", serviceKey: "k", bucket: "b" };
    const answer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });
    expect(await bucketAcceptsJson(cfg, answer({ allowed_mime_types: ["application/pdf"] }))).toBe(false);
    expect(await bucketAcceptsJson(cfg, answer({ allowed_mime_types: ["application/pdf", "application/json"] }))).toBe(true);
    expect(await bucketAcceptsJson(cfg, answer({ allowed_mime_types: null }))).toBe(true);
    expect(await bucketAcceptsJson(cfg, answer({}, 500))).toBeNull();
  });
});

describe("POST /api/sample's session: a brand-new normal session per visitor", () => {
  it("missing template: a clean refusal and no session, row or object", async () => {
    expect(await createSampleSession(world.deps())).toEqual({ ok: false, reason: "not_seeded" });
    expect(world.sessions.size + world.documents.size + world.bucket.objects.size).toBe(0);
  });

  it("an invalid or unreadable template, or no durable store: refusals, never a session", async () => {
    world.bucket.objects.set(SAMPLE_TEMPLATE_KEY, new TextEncoder().encode('{"version":1,"documents":[]}'));
    expect(await createSampleSession(world.deps())).toEqual({ ok: false, reason: "not_seeded" });
    world.bucket.failGetTemplate = true;
    expect(await createSampleSession(world.deps())).toEqual({ ok: false, reason: "failed" });
    expect(await createSampleSession({ ...world.deps(), durable: () => false })).toEqual({ ok: false, reason: "unconfigured" });
    expect(await createSampleSession({ ...world.deps(), samples: null })).toEqual({ ok: false, reason: "unconfigured" });
    expect(world.sessions.size).toBe(0);
  });

  it("copies the template into the session's own keys, rows first, pages in one write, results saved", async () => {
    await world.seed();
    const r = await createSampleSession(world.deps());
    if (!r.ok) throw new Error("expected a session");
    expect(world.sessions.get(r.sessionId)).toMatchObject({ capability: r.capability, status: "READY" });
    const keys = [sessionObjectKeyFor(r.sessionId, "doc-1", sha(A)), sessionObjectKeyFor(r.sessionId, "doc-2", sha(B))];
    expect(r.documents.map((d) => d.objectKey)).toEqual(keys);
    for (const k of keys) expect(k.startsWith(`sessions/${r.sessionId}/`)).toBe(true);
    expect(world.bucket.objects.get(keys[0])).toEqual(A);
    // each row names its key before the object exists; one pages write for the whole set
    expect(world.order).toEqual(["row doc-1", "row doc-2", "pages 2"]);
    expect(world.bucket.log.filter((l) => l.startsWith("copy"))).toEqual(keys.map((k) => `copy ${k}`));
    expect(world.results.get(r.sessionId)).toEqual({ extractions: ["doc-1", "doc-2"] });
    expect(r.engineDocuments.map((d) => [d.documentId, d.facts.length])).toEqual([
      ["doc-1", 2],
      ["doc-2", 2],
    ]);
  });

  it("two visitors get two separate sessions; deleting one leaves the template and the other", async () => {
    await world.seed();
    const template = new Map([...world.bucket.objects].filter(([k]) => k.startsWith("samples/")));
    const one = await createSampleSession(world.deps());
    const two = await createSampleSession(world.deps());
    if (!one.ok || !two.ok) throw new Error("expected sessions");
    expect(one.sessionId).not.toBe(two.sessionId);
    expect(one.capability).not.toBe(two.capability);
    expect(one.documents.map((d) => d.objectKey)).not.toEqual(two.documents.map((d) => d.objectKey));

    // closing the first session (DELETE /api/upload and the sweep both run deleteSessionData)
    expect(await deleteSessionData(one.sessionId, world.deletionPorts())).toMatchObject({ ok: true, documents: 2 });
    expect(world.sessions.get(one.sessionId)!.status).toBe("DELETED");
    expect([...world.bucket.objects.keys()].some((k) => k.startsWith(`sessions/${one.sessionId}/`))).toBe(false);
    expect(world.results.has(one.sessionId)).toBe(false);
    // the other visitor's session is whole
    for (const d of two.documents) expect(world.bucket.objects.has(d.objectKey!)).toBe(true);
    expect([...world.documents.values()].filter((d) => d.owner === two.sessionId)).toHaveLength(2);
    expect(world.results.has(two.sessionId)).toBe(true);
    // the template is untouched, and a third visitor still gets a session
    expect(new Map([...world.bucket.objects].filter(([k]) => k.startsWith("samples/")))).toEqual(template);
    expect((await createSampleSession(world.deps())).ok).toBe(true);
  });

  it("a failure after the session row exists deletes the session in the documented order; the template stays", async () => {
    await world.seed();
    world.failPages = true;
    const r = await createSampleSession(world.deps());
    expect(r).toEqual({ ok: false, reason: "failed", step: "pages" });
    const [id] = [...world.sessions.keys()];
    expect(world.sessions.get(id)!.status).toBe("DELETED");
    expect(world.documents.size).toBe(0);
    expect([...world.bucket.objects.keys()].some((k) => k.startsWith("sessions/"))).toBe(false);
    expect(world.templateKeys()).toHaveLength(3);

    world.failPages = false;
    world.bucket.failCopy = true;
    expect(await createSampleSession(world.deps())).toEqual({ ok: false, reason: "failed", step: "objects" });
    expect(world.documents.size).toBe(0);
  });
});

describe("sample template and keys", () => {
  it("parsing fails closed", async () => {
    const t = (await buildSampleTemplate(seedDocs())).template;
    const round = () => JSON.parse(new TextDecoder().decode(serializeSampleTemplate(t)));
    expect(parseSampleTemplate(round())).not.toBeNull();
    const bad = [
      (x: any) => (x.version = 2),
      (x: any) => (x.documents[0].documentId = "doc-2"),
      (x: any) => (x.documents[1].sha256 = x.documents[0].sha256),
      (x: any) => (x.documents[0].filename = "../x.pdf"),
      (x: any) => (x.documents[0].pages = []),
      (x: any) => (x.documents[0].extraction.pages = 9),
      (x: any) => (x.documents[0].extraction.document_sha256 = "0".repeat(64)),
      (x: any) => delete x.documents[0].extraction.facts,
    ];
    for (const change of bad) {
      const x = round();
      change(x);
      expect(parseSampleTemplate(x)).toBeNull();
    }
  });

  it("the Storage adapter only reads sample keys and only copies into a session's key", async () => {
    const calls: { url: string; body?: string }[] = [];
    const store = supabaseSampleObjects({ url: "http://127.0.0.1:1", serviceKey: "k", bucket: "b" }, async (url, init) => {
      calls.push({ url, body: init?.body as string | undefined });
      return new Response("{}", { status: 200 });
    })!;
    await expect(store.getPdf("sessions/s1/documents/doc-1/aa/" + "a".repeat(64) + ".pdf")).rejects.toThrow();
    await expect(store.copyToSession(samplePdfKey("a".repeat(64)), "docs/aa/" + "a".repeat(64) + ".pdf")).rejects.toThrow();
    await expect(store.copyToSession(SAMPLE_TEMPLATE_KEY, sessionObjectKeyFor("s1", "doc-1", "a".repeat(64)))).rejects.toThrow();
    await store.copyToSession(samplePdfKey("a".repeat(64)), sessionObjectKeyFor("s1", "doc-1", "a".repeat(64)));
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0].body!)).toEqual({
      bucketId: "b",
      sourceKey: samplePdfKey("a".repeat(64)),
      destinationKey: sessionObjectKeyFor("s1", "doc-1", "a".repeat(64)),
    });
  });
});
