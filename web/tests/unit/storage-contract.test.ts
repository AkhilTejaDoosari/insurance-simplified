// The rules every storage adapter keeps (specs/002-aws-launch/contracts/storage.md), one suite
// for all of them. No network and no account: Supabase Storage is an in-memory REST fake;
// S3 is a local HTTP server that checks signatures, called through the real AWS SDK.
// The local disk store (development) has no signed upload and no sample; its suite says so.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localPrefixObjects, supabasePrefixObjects, type PrefixObjects } from "@/app/lib/ops/session-objects";
import { LocalFileObjectStore, sessionObjectKeyFor, sha256Hex, SupabaseStorageAdapter, type ObjectStore } from "@/app/lib/storage/objects";
import { SAMPLE_TEMPLATE_KEY, samplePdfKey, supabaseSampleObjects, type SampleObjectStore } from "@/app/lib/storage/sample-objects";
import { UPLOAD_SECONDS } from "@/app/lib/storage/s3-objects";
import { FakeS3, S3_TEST_CONFIG } from "./helpers/fake-s3";
import { FakeSupabaseStorage, SUPABASE_TEST_CONFIG } from "./helpers/fake-supabase-storage";

const MB = 1024 * 1024;
const pdf = (label: string) => new TextEncoder().encode(`%PDF-1.7 made-up ${label}`);
const A = "sess-contract-a";
const keyOf = (session: string, doc: string, bytes: Uint8Array) => sessionObjectKeyFor(session, doc, sha256Hex(bytes));

interface SignedUpload {
  sign(key: string, size: number): Promise<{ url: string; headers: Record<string, string> }>;
  /** What the browser does; returns the store's status. */
  send(url: string, headers: Record<string, string>, body: Uint8Array): Promise<number>;
  /** Move the store's clock. */
  later(ms: number): void;
  lifetimeMs: number;
}

interface Harness {
  store: ObjectStore;
  prefix: PrefixObjects;
  samples?: SampleObjectStore;
  upload?: SignedUpload;
  /** Requests sent so far. */
  requests(): number;
  /** Every later operation fails; the raw failure holds the key and the address. */
  breakIt(how: "status" | "network"): Promise<void> | void;
  /** Text that must never be in an error. */
  secrets: string[];
  close(): Promise<void> | void;
}

function local(): Harness {
  mkdirSync(join(process.cwd(), "data"), { recursive: true });
  const dir = mkdtempSync(join(process.cwd(), "data", ".test-scratch-"));
  let broken = false;
  const store = new LocalFileObjectStore(dir);
  return {
    store,
    prefix: localPrefixObjects(dir),
    requests: () => 0,
    breakIt: () => {
      // a file where the folder should be: every call fails with a path in Node's error
      if (!broken) rmSync(join(dir, "sessions"), { recursive: true, force: true });
      broken = true;
      mkdirSync(join(dir, "sessions", A, "documents"), { recursive: true });
      mkdirSync(join(dir, ...keyOf(A, "doc-1", pdf("one")).split("/")), { recursive: true });
    },
    secrets: [dir],
    close: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function supabase(): Harness {
  const fake = new FakeSupabaseStorage();
  const store = new SupabaseStorageAdapter({ config: SUPABASE_TEST_CONFIG, fetchImpl: fake.fetch });
  return {
    store,
    prefix: supabasePrefixObjects(SUPABASE_TEST_CONFIG, fake.fetch),
    samples: supabaseSampleObjects(SUPABASE_TEST_CONFIG, fake.fetch)!,
    upload: {
      sign: async (key) => ({ url: await store.signUpload(key), headers: { "content-type": "application/pdf" } }),
      send: async (url, headers, body) => (await fake.fetch(url, { method: "PUT", headers, body: body as unknown as BodyInit })).status,
      later: (ms) => (fake.nowMs += ms),
      lifetimeMs: 2 * 60 * 60 * 1000,
    },
    requests: () => fake.requests,
    breakIt: (how) => {
      if (how === "status") fake.failStatus = 503;
      else fake.offline = true;
    },
    secrets: [SUPABASE_TEST_CONFIG.url, "storage.example", SUPABASE_TEST_CONFIG.serviceKey, SUPABASE_TEST_CONFIG.bucket],
    close: () => {},
  };
}

async function s3(): Promise<Harness> {
  const fake = await FakeS3.start();
  const store = fake.store();
  let stopped = false;
  const stop = async () => {
    if (!stopped) await fake.stop();
    stopped = true;
  };
  return {
    store,
    prefix: store,
    samples: store.samples(),
    upload: {
      sign: (key, size) => store.signUpload(key, size),
      send: async (url, headers, body) => (await fetch(url, { method: "PUT", headers, body: body as unknown as BodyInit })).status,
      later: (ms) => (fake.nowMs += ms),
      lifetimeMs: UPLOAD_SECONDS * 1000,
    },
    requests: () => fake.log.length,
    breakIt: async (how) => {
      if (how === "status") fake.failStatus = 503;
      else await stop();
    },
    secrets: [fake.url, "127.0.0.1", "ECONNREFUSED", S3_TEST_CONFIG.bucket, S3_TEST_CONFIG.roleArn, "test-access"],
    close: stop,
  };
}

/** `limitsInUrl`: the signed address itself refuses another type or size. Supabase's fixes the
 *  key only and lasts 2 hours (its own fixed time); there the type and size are checked at
 *  "finish" (direct-upload-finish.test.ts), and the rule below is reported as skipped. */
const ADAPTERS: { name: string; open: () => Harness | Promise<Harness>; remote: boolean; limitsInUrl: boolean }[] = [
  { name: "local", open: local, remote: false, limitsInUrl: false },
  { name: "supabase", open: supabase, remote: true, limitsInUrl: false },
  { name: "s3", open: s3, remote: true, limitsInUrl: true },
];

describe.each(ADAPTERS)("storage contract: $name", ({ open, remote }) => {
  let h: Harness;
  beforeEach(async () => {
    h = await open();
  });
  afterEach(async () => {
    await h.close();
  });

  it("returns the bytes that were written", async () => {
    const bytes = pdf("one");
    const key = keyOf(A, "doc-1", bytes);
    await h.store.put(key, bytes);
    expect(await h.store.get(key)).toEqual(bytes);
    expect(await h.store.exists(key)).toBe(true);
  });

  it("writing an existing key does not change it", async () => {
    const key = keyOf(A, "doc-1", pdf("one"));
    await h.store.put(key, pdf("one"));
    await expect(h.store.put(key, pdf("two"))).rejects.toThrow();
    expect(await h.store.get(key)).toEqual(pdf("one"));
  });

  it("reading a missing key gives nothing, not an error", async () => {
    const key = keyOf(A, "doc-1", pdf("absent"));
    expect(await h.store.get(key)).toBeUndefined();
    expect(await h.store.exists(key)).toBe(false);
  });

  it("deleting says whether the file was there; a missing key is fine", async () => {
    const key = keyOf(A, "doc-1", pdf("one"));
    await h.store.put(key, pdf("one"));
    expect(await h.store.delete(key)).toBe(true);
    expect(await h.store.get(key)).toBeUndefined();
    expect(await h.store.delete(key)).toBe(false);
  });

  it("refuses a bad key before any request", async () => {
    const bad = ["", "../escape.pdf", `sessions/${A}/../x/documents/d/ab/${"a".repeat(64)}.pdf`, "docs/ok/not-hex.pdf", samplePdfKey("a".repeat(64))];
    for (const key of bad) {
      await expect(h.store.put(key, pdf("x")), key).rejects.toThrow();
      await expect(h.store.get(key), key).rejects.toThrow();
      await expect(h.store.exists(key), key).rejects.toThrow();
      await expect(h.store.delete(key), key).rejects.toThrow();
      if (h.upload) await expect(h.upload.sign(key, 10), key).rejects.toThrow();
    }
    for (const prefix of ["", "samples", "samples/v1", "sessions/", "sessions/..", `sessions/${A}/documents`, "docs"]) {
      await expect(h.prefix.keys(prefix), prefix).rejects.toThrow();
      await expect(h.prefix.folders(prefix, 10), prefix).rejects.toThrow();
    }
    const good = keyOf(A, "doc-1", pdf("one"));
    for (const key of ["", "sessions", `sessions/${A}`, `sessions/${A}/`, `sessions/${A}/../b/x.pdf`, SAMPLE_TEMPLATE_KEY]) {
      await expect(h.prefix.remove([good, key]), key).rejects.toThrow();
    }
    if (h.samples) {
      for (const key of ["", good, "samples/v1/../x.pdf"]) {
        await expect(h.samples.getPdf(key), key).rejects.toThrow();
        await expect(h.samples.putPdf(key, pdf("x")), key).rejects.toThrow();
        await expect(h.samples.copyToSession(key, good), key).rejects.toThrow();
        await expect(h.samples.remove([key]), key).rejects.toThrow();
      }
      await expect(h.samples.copyToSession(SAMPLE_TEMPLATE_KEY, good)).rejects.toThrow();
      await expect(h.samples.copyToSession(samplePdfKey("a".repeat(64)), samplePdfKey("b".repeat(64)))).rejects.toThrow();
    }
    expect(h.requests()).toBe(0);
  });

  it("lists every file of one session and none of another", async () => {
    const mine = ["doc-1", "doc-2", "doc-3"].map((d) => keyOf(A, d, pdf(d)));
    // ids that start with this one's, and one that sorts before it
    const others = [`${A}b`, `${A}-2`, "sess-aaa"].map((s) => keyOf(s, "doc-1", pdf("other")));
    for (const key of [...mine, ...others]) await h.store.put(key, pdf("x"));
    expect((await h.prefix.keys(`sessions/${A}`)).sort()).toEqual([...mine].sort());
    expect(await h.prefix.keys("sessions/sess-nobody")).toEqual([]);
    expect((await h.prefix.folders("sessions", 100)).sort()).toEqual([A, `${A}-2`, `${A}b`, "sess-aaa"].sort());
    expect(await h.prefix.folders("sessions", 2)).toHaveLength(2);
  });

  it("removing returns how many were removed, and removes only those", async () => {
    const [a, b, c] = ["doc-1", "doc-2", "doc-3"].map((d) => keyOf(A, d, pdf(d)));
    for (const key of [a, b, c]) await h.store.put(key, pdf("x"));
    expect(await h.prefix.remove([])).toBe(0);
    expect(await h.prefix.remove([a, b, keyOf(A, "doc-9", pdf("absent"))])).toBe(2);
    expect(await h.prefix.keys(`sessions/${A}`)).toEqual([c]);
    expect(await h.prefix.remove([a, b])).toBe(0);
  });

  it("errors name the operation and status only: never a key, address or body", async () => {
    const key = keyOf(A, "doc-1", pdf("one"));
    const hash = sha256Hex(pdf("one"));
    for (const how of ["status", "network"] as const) {
      if (how === "network" && !remote) continue;
      await h.breakIt(how);
      const calls: Promise<unknown>[] = [h.store.put(key, pdf("one")), h.store.get(key), h.store.delete(key), h.prefix.remove([key])];
      if (remote) calls.push(h.prefix.keys(`sessions/${A}`), h.prefix.folders("sessions", 5));
      if (h.samples) {
        calls.push(h.samples.getTemplate(), h.samples.putTemplate(pdf("t")), h.samples.listKeys(), h.samples.remove([samplePdfKey(hash)]));
        calls.push(h.samples.copyToSession(samplePdfKey(hash), key));
      }
      for (const result of await Promise.allSettled(calls)) {
        expect(result.status).toBe("rejected");
        const err = (result as PromiseRejectedResult).reason as Error;
        const text = [err.message, err.stack?.split("\n")[0], JSON.stringify(err), String((err as { cause?: unknown }).cause ?? "")].join("\n");
        expect(text).toContain("failed");
        for (const secret of [...h.secrets, A, hash, "sessions/", "samples/", "denied"]) expect(text).not.toContain(secret);
        if (remote && how === "status") expect(text).toContain("503");
      }
    }
  });
});

describe.each(ADAPTERS.filter((a) => a.remote))("storage contract, signed upload and sample: $name", ({ open, limitsInUrl }) => {
  let h: Harness;
  beforeEach(async () => {
    h = await open();
  });
  afterEach(async () => {
    await h.close();
  });

  it("a signed upload stores one file under one key, once", async () => {
    const bytes = pdf("upload");
    const key = keyOf(A, "doc-1", bytes);
    const { url, headers } = await h.upload!.sign(key, bytes.byteLength);
    expect(headers["content-type"]).toBe("application/pdf");

    // the same address for another key is refused
    const otherKey = keyOf(A, "doc-2", bytes);
    expect(url).toContain(key);
    expect(await h.upload!.send(url.replace(key, otherKey), headers, bytes)).toBeGreaterThanOrEqual(400);
    expect(await h.store.exists(otherKey)).toBe(false);

    expect(await h.upload!.send(url, headers, bytes)).toBe(200);
    expect(await h.store.get(key)).toEqual(bytes);
    // write-once: the address cannot swap the file after it was checked
    expect(await h.upload!.send(url, headers, pdf("UPLOAD"))).toBeGreaterThanOrEqual(400);
    expect(await h.store.get(key)).toEqual(bytes);
  });

  it("a signed upload ends after its lifetime", async () => {
    const bytes = pdf("late");
    const key = keyOf(A, "doc-1", bytes);
    const { url, headers } = await h.upload!.sign(key, bytes.byteLength);
    h.upload!.later(h.upload!.lifetimeMs + 60_000);
    expect(await h.upload!.send(url, headers, bytes)).toBeGreaterThanOrEqual(400);
    expect(await h.store.exists(key)).toBe(false);
  });

  it.runIf(limitsInUrl)("a signed upload fixes the type and the exact size, at most 20 MiB, for 10 minutes", async () => {
    expect(h.upload!.lifetimeMs).toBe(10 * 60 * 1000);
    const bytes = pdf("exact");
    const key = keyOf(A, "doc-1", bytes);
    const { url, headers } = await h.upload!.sign(key, bytes.byteLength);
    expect(await h.upload!.send(url, { ...headers, "content-type": "text/html" }, bytes)).toBe(403);
    expect(await h.upload!.send(url, headers, bytes.slice(1))).toBe(403);
    expect(await h.upload!.send(url, headers, pdf("exact and more"))).toBe(403);
    expect(await h.store.exists(key)).toBe(false);
    for (const size of [0, -1, 1.5, Number.NaN, 20 * MB + 1]) await expect(h.upload!.sign(key, size), String(size)).rejects.toThrow();
    await h.upload!.sign(key, 20 * MB);
  });

  it("copies the sample into a session on the server side, and keeps the sample", async () => {
    const bytes = pdf("sample");
    const from = samplePdfKey(sha256Hex(bytes));
    const to = keyOf(A, "doc-1", bytes);
    await h.samples!.putPdf(from, bytes);
    const before = h.requests();
    await h.samples!.copyToSession(from, to);
    expect(h.requests() - before).toBe(1); // no bytes through the app
    expect(await h.store.get(to)).toEqual(bytes);
    expect(await h.samples!.getPdf(from)).toEqual(bytes);
    await expect(h.samples!.copyToSession(samplePdfKey("a".repeat(64)), keyOf(A, "doc-2", bytes))).rejects.toThrow();
    // a session's file is never overwritten by a copy
    const other = pdf("other sample");
    await h.samples!.putPdf(samplePdfKey(sha256Hex(other)), other);
    await expect(h.samples!.copyToSession(samplePdfKey(sha256Hex(other)), to)).rejects.toThrow();
    expect(await h.store.get(to)).toEqual(bytes);
  });

  it("the template can be replaced, a sample PDF cannot; session work never reaches either", async () => {
    expect(await h.samples!.getTemplate()).toBeUndefined();
    await h.samples!.putTemplate(new TextEncoder().encode('{"v":1}'));
    await h.samples!.putTemplate(new TextEncoder().encode('{"v":2}'));
    expect(new TextDecoder().decode(await h.samples!.getTemplate())).toBe('{"v":2}');
    const bytes = pdf("sample");
    const key = samplePdfKey(sha256Hex(bytes));
    expect(await h.samples!.getPdf(key)).toBeUndefined();
    await h.samples!.putPdf(key, bytes);
    await expect(h.samples!.putPdf(key, pdf("changed"))).rejects.toThrow();
    expect(await h.samples!.getPdf(key)).toEqual(bytes);

    expect(await h.prefix.folders("sessions", 10)).toEqual([]);
    expect((await h.samples!.listKeys()).sort()).toEqual([key, SAMPLE_TEMPLATE_KEY].sort());
    expect(await h.samples!.remove([key, samplePdfKey("a".repeat(64))])).toBe(1);
    expect(await h.samples!.listKeys()).toEqual([SAMPLE_TEMPLATE_KEY]);
  });
});
