// The S3 adapter (002; specs/002-aws-launch/contracts/storage.md): the same private bytes and the
// same rules as Supabase Storage, for sessions (ObjectStore), the clean-up of a session's folder
// (PrefixObjects) and the read-only sample (SampleObjectStore).
//
// ACCESS: no stored AWS key. Vercel gives each function an identity token and AWS exchanges it for
// short-lived access to one role (AWS_ROLE_ARN). That role may only list the bucket and get, put
// and delete its objects, so only those calls are used here.
//
// LAZY: importing this file touches no network and no environment; the AWS packages load on the
// first call. The browser only ever gets a one-time UPLOAD address (signUpload), never a download
// address: reads go through the app's own document route.
//
// Errors name the operation and the status only. AWS's own errors hold keys, addresses and bodies,
// so none is passed on.

import type { S3Client } from "@aws-sdk/client-s3";
import type { PrefixObjects } from "@/app/lib/ops/session-objects";
import { MAX_FILE_BYTES } from "@/app/lib/ingestion/limits";
import { isObjectKey, isSessionFileKey, isSessionPrefix, ObjectStoreError, type ObjectStore } from "@/app/lib/storage/objects";
import { isSampleObjectKey, SAMPLE_TEMPLATE_KEY, SAMPLES_FOLDER, type SampleObjectStore } from "@/app/lib/storage/sample-objects";

export interface S3Config {
  bucket: string;
  region: string;
  roleArn: string;
}

/** Null when a name is missing: the caller refuses, it never picks another store. */
export function resolveS3Config(env: NodeJS.ProcessEnv = process.env): S3Config | null {
  const bucket = env.S3_BUCKET;
  const region = env.AWS_REGION;
  const roleArn = env.AWS_ROLE_ARN;
  return bucket && region && roleArn ? { bucket, region, roleArn } : null;
}

export class S3UnconfiguredError extends Error {
  constructor() {
    super("S3ObjectStore: S3_BUCKET, AWS_REGION and AWS_ROLE_ARN are all required");
    this.name = "S3UnconfiguredError";
  }
}

/** How long a signed upload address works. */
export const UPLOAD_SECONDS = 10 * 60;
/** S3's own limit for one listing page and one bulk delete. */
const PAGE = 1_000;
const PDF = "application/pdf";

export interface SignedUpload {
  url: string;
  /** The browser must send exactly these; the address is refused without them. */
  headers: Record<string, string>;
}

/** Options every client gets, the tests' one included. A checksum is added only where S3 asks for
 *  one: by default the SDK would sign the checksum of an EMPTY file into an upload address. */
export const S3_CLIENT_OPTIONS = {
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
  requestHandler: { connectionTimeout: 5_000, socketTimeout: 60_000 },
} as const;

async function connect(config: S3Config): Promise<S3Client> {
  const [{ S3Client }, { awsCredentialsProvider }] = await Promise.all([
    import("@aws-sdk/client-s3"),
    import("@vercel/oidc-aws-credentials-provider"),
  ]);
  return new S3Client({
    ...S3_CLIENT_OPTIONS,
    region: config.region,
    credentials: awsCredentialsProvider({ roleArn: config.roleArn, clientConfig: { region: config.region } }),
  });
}

function requireKey(key: unknown, valid: (k: unknown) => k is string, operation: string): string {
  if (!valid(key)) throw new Error(`S3ObjectStore.${operation}: invalid object key`);
  return key;
}

function requireSize(size: number, operation: string): number {
  if (!Number.isInteger(size) || size < 1 || size > MAX_FILE_BYTES) throw new Error(`S3ObjectStore.${operation}: size not allowed`);
  return size;
}

export class S3ObjectStore implements ObjectStore, PrefixObjects {
  private readonly config: S3Config;
  private client?: Promise<S3Client>;

  constructor(options: { config?: S3Config; client?: S3Client } = {}) {
    const config = options.config ?? resolveS3Config();
    if (!config) throw new S3UnconfiguredError();
    this.config = config;
    if (options.client) this.client = Promise.resolve(options.client);
  }

  /** One AWS call. `missing`: S3's name for "no such object", answered as undefined. */
  private async call<T>(
    operation: string,
    run: (client: S3Client, sdk: typeof import("@aws-sdk/client-s3")) => Promise<T>,
    missing?: string,
  ): Promise<T | undefined> {
    try {
      this.client ??= connect(this.config);
      return await run(await this.client, await import("@aws-sdk/client-s3"));
    } catch (err) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } } | null;
      // by name, not by 404: a missing BUCKET is a 404 too and must stay an error
      if (missing && e?.name === missing) return undefined;
      throw new ObjectStoreError(`S3ObjectStore.${operation}`, { status: e?.$metadata?.httpStatusCode });
    }
  }

  private async write(operation: string, key: string, bytes: Uint8Array, type: string, replace: boolean): Promise<void> {
    requireSize(bytes.byteLength, operation);
    await this.call(operation, (client, { PutObjectCommand }) =>
      client.send(
        new PutObjectCommand({
          Bucket: this.config.bucket,
          Key: key,
          Body: bytes,
          ContentType: type,
          ...(replace ? {} : { IfNoneMatch: "*" }), // only if absent
        }),
      ),
    );
  }

  private read(operation: string, key: string): Promise<Uint8Array | undefined> {
    return this.call(
      operation,
      async (client, { GetObjectCommand }) => {
        const answer = await client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: key }));
        // a plain Uint8Array (the SDK gives a Buffer)
        return new Uint8Array(await answer.Body!.transformToByteArray());
      },
      "NoSuchKey",
    );
  }

  /** Every key (or, with `folders`, every folder name) that starts with `start`, all pages. */
  private async list(operation: string, start: string, options: { folders?: boolean; limit?: number } = {}): Promise<string[]> {
    const limit = options.limit ?? Infinity;
    const found: string[] = [];
    let next: string | undefined;
    do {
      const page = await this.call(operation, (client, { ListObjectsV2Command }) =>
        client.send(
          new ListObjectsV2Command({
            Bucket: this.config.bucket,
            Prefix: start,
            MaxKeys: Math.min(PAGE, limit),
            ...(options.folders ? { Delimiter: "/" } : {}),
            ...(next ? { ContinuationToken: next } : {}),
          }),
        ),
      );
      const names = options.folders ? page!.CommonPrefixes?.map((p) => p.Prefix) : page!.Contents?.map((o) => o.Key);
      for (const name of names ?? []) if (name) found.push(name);
      // a cut listing without a way to go on must not pass for a full one
      if (page!.IsTruncated && !page!.NextContinuationToken) throw new ObjectStoreError(`S3ObjectStore.${operation}`);
      next = page!.IsTruncated ? page!.NextContinuationToken : undefined;
    } while (next && found.length < limit);
    return found.slice(0, limit);
  }

  /** Deletes the keys and says how many were there. S3 answers "deleted" for a missing key too, so
   *  the folders are listed first; and it can refuse single keys inside a 200 answer. */
  private async removeKeys(operation: string, keys: string[], folders: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const present = new Set<string>();
    for (const folder of new Set(folders)) for (const key of await this.list(operation, folder)) present.add(key);
    const wanted = [...new Set(keys)];
    let refused = false;
    let removed = 0;
    for (let i = 0; i < wanted.length; i += PAGE) {
      const batch = wanted.slice(i, i + PAGE);
      const answer = await this.call(operation, (client, { DeleteObjectsCommand }) =>
        client.send(new DeleteObjectsCommand({ Bucket: this.config.bucket, Delete: { Objects: batch.map((Key) => ({ Key })) } })),
      );
      const deleted = new Set(answer!.Deleted?.map((d) => d.Key));
      if (answer!.Errors?.length || !batch.every((key) => deleted.has(key))) refused = true;
      removed += batch.filter((key) => deleted.has(key) && present.has(key)).length;
    }
    if (refused) throw new ObjectStoreError(`S3ObjectStore.${operation}`);
    return removed;
  }

  // ------------------------------------------------------------ ObjectStore
  async put(key: string, bytes: Uint8Array): Promise<void> {
    await this.write("put", requireKey(key, isObjectKey, "put"), bytes, PDF, false);
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    return this.read("get", requireKey(key, isObjectKey, "get"));
  }

  /** The bytes as a stream, for the document route (never the whole PDF in memory). */
  async stream(key: string): Promise<ReadableStream<Uint8Array> | undefined> {
    const valid = requireKey(key, isObjectKey, "stream");
    return this.call(
      "stream",
      async (client, { GetObjectCommand }) => {
        const answer = await client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: valid }));
        return answer.Body!.transformToWebStream() as ReadableStream<Uint8Array>;
      },
      "NoSuchKey",
    );
  }

  async exists(key: string): Promise<boolean> {
    const valid = requireKey(key, isObjectKey, "exists");
    return (await this.list("exists", valid, { limit: 1 }))[0] === valid;
  }

  async delete(key: string): Promise<boolean> {
    const valid = requireKey(key, isObjectKey, "delete");
    const [found] = await this.list("delete", valid, { limit: 1 });
    // deleted whatever the listing said: an upload may land in between
    await this.call("delete", (client, { DeleteObjectCommand }) =>
      client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: valid })),
    );
    return found === valid;
  }

  /**
   * A one-time upload address for the browser: this key, `application/pdf`, exactly `size` bytes,
   * 10 minutes, and only while no file is there. All of it is signed, so S3 refuses anything else.
   */
  async signUpload(key: string, size: number): Promise<SignedUpload> {
    const valid = requireKey(key, isObjectKey, "signUpload");
    requireSize(size, "signUpload");
    const url = await this.call("signUpload", async (client, { PutObjectCommand }) => {
      const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
      const command = new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: valid,
        ContentType: PDF,
        ContentLength: size,
        IfNoneMatch: "*",
      });
      // the presigner leaves content-type unsigned unless it is asked for
      return getSignedUrl(client, command, { expiresIn: UPLOAD_SECONDS, signableHeaders: new Set(["content-type"]) });
    });
    // Never hand out an address that only suggests its limits.
    const signed = new URL(url!).searchParams.get("X-Amz-SignedHeaders")?.split(";") ?? [];
    if (!["content-length", "content-type", "host", "if-none-match"].every((name) => signed.includes(name))) {
      throw new ObjectStoreError("S3ObjectStore.signUpload");
    }
    return { url: url!, headers: { "content-type": PDF, "if-none-match": "*" } };
  }

  // ---------------------------------------------------------- PrefixObjects
  async folders(prefix: string, limit: number): Promise<string[]> {
    const start = `${requireKey(prefix, isSessionPrefix, "folders")}/`;
    return (await this.list("folders", start, { folders: true, limit })).map((p) => p.slice(start.length, -1)).filter(Boolean);
  }

  async keys(prefix: string): Promise<string[]> {
    return this.list("keys", `${requireKey(prefix, isSessionPrefix, "keys")}/`);
  }

  async remove(keys: string[]): Promise<number> {
    for (const key of keys) requireKey(key, isSessionFileKey, "remove");
    return this.removeKeys("remove", keys, keys.map((key) => `${key.split("/").slice(0, 2).join("/")}/`));
  }

  /** The store answers and this role may list it (/api/ready). Reads no file and no name. */
  async check(abortSignal?: AbortSignal): Promise<void> {
    await this.call("check", (client, { ListObjectsV2Command }) =>
      client.send(new ListObjectsV2Command({ Bucket: this.config.bucket, Prefix: `${SAMPLES_FOLDER}/`, MaxKeys: 1 }), { abortSignal }),
    );
  }

  // ------------------------------------------------------ SampleObjectStore
  /** The sample on the same bucket, outside `sessions/`. */
  samples(): SampleObjectStore {
    return {
      getTemplate: () => this.read("samples.get", SAMPLE_TEMPLATE_KEY),
      putTemplate: (bytes) => this.write("samples.put", SAMPLE_TEMPLATE_KEY, bytes, "application/json", true),
      getPdf: async (key) => this.read("samples.get", requireKey(key, isSampleObjectKey, "samples.get")),
      putPdf: async (key, bytes) => this.write("samples.put", requireKey(key, isSamplePdfKey, "samples.put"), bytes, PDF, false),
      copyToSession: async (sampleKey, sessionKey) => {
        const from = requireKey(sampleKey, isSamplePdfKey, "samples.copy");
        const to = requireKey(sessionKey, isObjectKey, "samples.copy");
        if (!to.startsWith("sessions/")) throw new Error("S3ObjectStore.samples.copy: invalid object key");
        await this.call("samples.copy", (client, { CopyObjectCommand }) =>
          client.send(
            new CopyObjectCommand({
              Bucket: this.config.bucket,
              Key: to,
              CopySource: `${this.config.bucket}/${from}`, // both parts are plain letters, digits, - . /
              IfNoneMatch: "*",
            }),
          ),
        );
      },
      listKeys: () => this.list("samples.list", `${SAMPLES_FOLDER}/`),
      remove: async (keys) => {
        for (const key of keys) requireKey(key, isSampleObjectKey, "samples.remove");
        return this.removeKeys("samples.remove", keys, keys.map((key) => key.split("/").slice(0, 2).join("/") + "/"));
      },
    };
  }
}

const isSamplePdfKey = (key: unknown): key is string => isSampleObjectKey(key) && key.endsWith(".pdf");
