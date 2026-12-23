// What only the S3 adapter has to get right (the shared rules: storage-contract.test.ts), with the
// real AWS SDK against a local fake server: paging past 1,000, refusals hidden in a 200 answer, a
// missing bucket that must not look like a missing file, what an upload address really signs, and
// access that comes from Vercel's identity token only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionObjectKeyFor, sha256Hex } from "@/app/lib/storage/objects";
import { resolveS3Config, S3ObjectStore, S3UnconfiguredError } from "@/app/lib/storage/s3-objects";
import { FakeS3, S3_TEST_CONFIG } from "./helpers/fake-s3";

const provider = vi.hoisted(() => ({ calls: [] as unknown[], used: 0 }));
vi.mock("@vercel/oidc-aws-credentials-provider", () => ({
  awsCredentialsProvider: (init: unknown) => {
    provider.calls.push(init);
    return async () => {
      provider.used++;
      return { accessKeyId: "test-access-id", secretAccessKey: "test-access-secret", sessionToken: "test-session-token" };
    };
  },
}));

const PDF = new TextEncoder().encode("%PDF-1.7 made-up");
const SHA = sha256Hex(PDF);
const KEY = sessionObjectKeyFor("sess-s3", "doc-1", SHA);
const file = { bytes: PDF, type: "application/pdf" };

let fake: FakeS3;
let store: S3ObjectStore;
beforeEach(async () => {
  fake = await FakeS3.start();
  store = fake.store();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fake.stop();
});

describe("listing and bulk delete", () => {
  it("pages past 1,000 files and folders, and deletes in batches of 1,000", async () => {
    const keys = Array.from({ length: 2_345 }, (_, i) => `sessions/sess-s3/documents/doc-${i}/${SHA.slice(0, 2)}/${SHA}.pdf`);
    for (const key of keys) fake.objects.set(key, file);
    expect((await store.keys("sessions/sess-s3")).sort()).toEqual([...keys].sort());
    expect(await store.remove(keys)).toBe(2_345);
    expect(fake.count("DeleteObjects")).toBe(3);
    expect(fake.objects.size).toBe(0);

    for (let i = 0; i < 1_200; i++) fake.objects.set(sessionObjectKeyFor(`sess-${i}`, "doc-1", SHA), file);
    expect(await store.folders("sessions", 10_000)).toHaveLength(1_200);
    expect(await store.folders("sessions", 1_100)).toHaveLength(1_100);
  });

  it("a refusal inside a 200 answer is an error; the other files are still gone and a retry finishes", async () => {
    const other = sessionObjectKeyFor("sess-s3", "doc-2", SHA);
    fake.objects.set(KEY, file);
    fake.objects.set(other, file);
    fake.refuseDelete.add(KEY);
    await expect(store.remove([KEY, other])).rejects.toThrow(/^S3ObjectStore\.remove failed$/);
    expect(await store.keys("sessions/sess-s3")).toEqual([KEY]);
    fake.refuseDelete.clear();
    expect(await store.remove([KEY, other])).toBe(1);
  });
});

describe("answers that must not be mistaken", () => {
  it("a missing bucket is an error, never a missing file", async () => {
    fake.noBucket = true;
    const calls: (() => Promise<unknown>)[] = [
      () => store.get(KEY),
      () => store.exists(KEY),
      () => store.delete(KEY),
      () => store.stream(KEY),
      () => store.keys("sessions/sess-s3"),
      () => store.samples().getTemplate(),
      () => store.check(),
    ];
    for (const call of calls) await expect(call()).rejects.toThrow(/failed with status 404$/);
  });

  it("delete removes a file that the listing did not show yet", async () => {
    fake.before = (operation) => {
      if (operation === "DeleteObject") fake.objects.set(KEY, file); // an upload lands in between
    };
    expect(await store.delete(KEY)).toBe(false);
    expect(fake.objects.size).toBe(0);
  });

  it("streams the stored bytes; nothing for a missing key", async () => {
    await store.put(KEY, PDF);
    expect(new Uint8Array(await new Response(await store.stream(KEY)).arrayBuffer())).toEqual(PDF);
    expect(await store.stream(sessionObjectKeyFor("sess-s3", "doc-9", SHA))).toBeUndefined();
  });

  it("refuses an empty or too large file before any request, and stores the type", async () => {
    await expect(store.put(KEY, new Uint8Array(0))).rejects.toThrow(/size not allowed/);
    await expect(store.put(KEY, new Uint8Array(20 * 1024 * 1024 + 1))).rejects.toThrow(/size not allowed/);
    expect(fake.log).toEqual([]);
    await store.put(KEY, PDF);
    expect(fake.objects.get(KEY)!.type).toBe("application/pdf");
    await store.samples().putTemplate(new TextEncoder().encode("{}"));
    expect(fake.objects.get("samples/v1/template.json")!.type).toBe("application/json");
  });
});

describe("the signed upload address", () => {
  it("signs the type, the size and write-once, and carries no checksum of an empty file", async () => {
    const { url, headers } = await store.signUpload(KEY, PDF.byteLength);
    const query = new URL(url).searchParams;
    expect(query.get("X-Amz-SignedHeaders")!.split(";").sort()).toEqual(["content-length", "content-type", "host", "if-none-match"]);
    expect(query.get("X-Amz-Expires")).toBe("600");
    expect([...query.keys()].filter((k) => /checksum/i.test(k))).toEqual([]);
    expect(headers).toEqual({ "content-type": "application/pdf", "if-none-match": "*" });
    expect(fake.log).toEqual([]); // signing asks S3 nothing
  });

  it("is refused without the write-once header, and for reading or deleting", async () => {
    const { url, headers } = await store.signUpload(KEY, PDF.byteLength);
    const send = async (init: RequestInit) => (await fetch(url, init)).status;
    expect(await send({ method: "PUT", headers: { "content-type": headers["content-type"] }, body: PDF })).toBe(403);
    expect(fake.objects.size).toBe(0);
    expect(await send({ method: "PUT", headers, body: PDF })).toBe(200);
    expect(await send({ method: "GET" })).toBe(403);
    expect(await send({ method: "DELETE" })).toBe(403);
    expect(await store.get(KEY)).toEqual(PDF);
  });
});

describe("access and settings", () => {
  it("needs all three names", () => {
    const env = { S3_BUCKET: "b", AWS_REGION: "us-east-2", AWS_ROLE_ARN: "arn" } as unknown as NodeJS.ProcessEnv;
    expect(resolveS3Config(env)).toEqual({ bucket: "b", region: "us-east-2", roleArn: "arn" });
    for (const name of ["S3_BUCKET", "AWS_REGION", "AWS_ROLE_ARN"]) {
      expect(resolveS3Config({ ...env, [name]: undefined })).toBeNull();
      vi.stubEnv(name, "");
    }
    expect(() => new S3ObjectStore()).toThrow(S3UnconfiguredError);
  });

  it("gets its access from Vercel's identity token for that role only, even when AWS keys are in the environment", async () => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", "other-access-id");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "other-access-secret");
    vi.stubEnv("AWS_ENDPOINT_URL_S3", fake.url);
    provider.calls.length = 0;
    const real = new S3ObjectStore({ config: S3_TEST_CONFIG });
    expect(provider.calls).toEqual([]); // nothing until the first call
    await real.put(KEY, PDF); // the fake server refuses any other access id
    expect(await real.get(KEY)).toEqual(PDF);
    expect(provider.calls).toEqual([{ roleArn: S3_TEST_CONFIG.roleArn, clientConfig: { region: "us-east-2" } }]);
    expect(provider.used).toBeGreaterThan(0);
  });

  it("uses only what the web role allows", async () => {
    await store.put(KEY, PDF);
    await store.exists(KEY);
    await store.samples().putPdf(`samples/v1/documents/${SHA}.pdf`, PDF);
    await store.samples().copyToSession(`samples/v1/documents/${SHA}.pdf`, sessionObjectKeyFor("sess-s3", "doc-2", SHA));
    await store.check();
    await store.remove(await store.keys("sessions/sess-s3"));
    expect(new Set(fake.log.map((l) => l.split(" ")[0]))).toEqual(new Set(["PutObject", "ListObjectsV2", "CopyObject", "DeleteObjects"]));
  });
});
