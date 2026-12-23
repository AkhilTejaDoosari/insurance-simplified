// TESTS ONLY: a local HTTP server that answers like S3 for one bucket, so the real AWS SDK runs
// against it. It allows only what the web app's role allows (list the bucket; get, put and delete
// objects) and answers 403 to anything else. A signed upload address is really checked: the
// signature is computed again over the headers the caller sent (AWS Signature Version 4).
import { createHash, createHmac } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { S3Client } from "@aws-sdk/client-s3";
import { S3_CLIENT_OPTIONS, S3ObjectStore } from "@/app/lib/storage/s3-objects";

const BUCKET = "test-uploads";
const REGION = "us-east-2";
export const S3_TEST_CONFIG = { bucket: BUCKET, region: REGION, roleArn: "arn:aws:iam::111122223333:role/insurance-app-web" };
const CREDENTIALS = { accessKeyId: "test-access-id", secretAccessKey: "test-access-secret", sessionToken: "test-session-token" };

const hex = (data: string) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();
const encode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export class FakeS3 {
  readonly objects = new Map<string, { bytes: Uint8Array; type: string }>();
  /** One line per request: operation and key. */
  readonly log: string[] = [];
  /** Every request answers this status, with a body that names the key and address. */
  failStatus = 0;
  /** Operations that fail once each, e.g. "PutObject". */
  readonly failOnce = new Map<string, number>();
  /** Keys that a bulk delete refuses inside its 200 answer. */
  readonly refuseDelete = new Set<string>();
  /** Runs before a request is answered. */
  before: (operation: string) => Promise<void> | void = () => {};
  /** After a PutObject is stored. */
  afterPut: () => Promise<void> | void = () => {};
  noBucket = false;
  nowMs = Date.now();
  private server!: Server;
  url = "";

  static async start(): Promise<FakeS3> {
    const fake = new FakeS3();
    fake.server = createServer((req, res) => {
      fake.handle(req, res).catch(() => res.destroy());
    });
    await new Promise<void>((done) => fake.server.listen(0, "127.0.0.1", done));
    fake.url = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
    return fake;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((done) => this.server.close(() => done()));
  }

  client(): S3Client {
    return new S3Client({ ...S3_CLIENT_OPTIONS, region: REGION, credentials: CREDENTIALS, endpoint: this.url, forcePathStyle: true, maxAttempts: 1 });
  }
  store(): S3ObjectStore {
    return new S3ObjectStore({ config: S3_TEST_CONFIG, client: this.client() });
  }
  keysOf(sessionId: string): string[] {
    return [...this.objects.keys()].filter((k) => k.startsWith(`sessions/${sessionId}/`));
  }
  count(operation: string): number {
    return this.log.filter((l) => l.startsWith(`${operation} `)).length;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url!, this.url);
    const key = decodeURIComponent(url.pathname).slice(BUCKET.length + 2);
    const query = url.searchParams;
    const operation = this.operationOf(req, key, query);
    this.log.push(`${operation} ${key}`);
    await this.before(operation);

    const send = (status: number, xml = "", headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/xml", ...headers });
      res.end(xml && `<?xml version="1.0" encoding="UTF-8"?>${xml}`);
    };
    const refuse = (status: number, code: string) =>
      send(status, `<Error><Code>${code}</Code><Message>denied ${this.url}/${BUCKET}/${key}</Message><Key>${key}</Key></Error>`);

    if (this.failStatus) return refuse(this.failStatus, "ServiceUnavailable");
    const once = this.failOnce.get(operation);
    if (once) {
      this.failOnce.delete(operation);
      return refuse(once, "InternalError");
    }
    if (operation === "Unknown") return refuse(403, "AccessDenied");
    if (query.has("X-Amz-Signature")) {
      const problem = this.signedUrlProblem(req, url);
      if (problem) return refuse(403, problem);
    } else if (!(req.headers.authorization ?? "").includes(`Credential=${CREDENTIALS.accessKeyId}/`)) return refuse(403, "AccessDenied");
    if (this.noBucket || !decodeURIComponent(url.pathname).startsWith(`/${BUCKET}`)) return refuse(404, "NoSuchBucket");

    switch (operation) {
      case "ListObjectsV2":
        return this.list(query, send);
      case "DeleteObjects": {
        // S3 refuses a bulk delete without a checksum of its body
        if (!req.headers["content-md5"] && !Object.keys(req.headers).some((h) => h.startsWith("x-amz-checksum-"))) return refuse(400, "InvalidRequest");
        const keys = [...body.toString("utf8").matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => m[1]);
        if (keys.length > 1000) return refuse(400, "MalformedXML");
        const parts = keys.map((k) => {
          if (this.refuseDelete.has(k)) return `<Error><Key>${k}</Key><Code>AccessDenied</Code><Message>denied</Message></Error>`;
          this.objects.delete(k);
          return `<Deleted><Key>${k}</Key></Deleted>`; // also for a key that was not there
        });
        return send(200, `<DeleteResult>${parts.join("")}</DeleteResult>`);
      }
      case "DeleteObject":
        this.objects.delete(key);
        return send(204);
      case "GetObject": {
        const found = this.objects.get(key);
        if (!found) return refuse(404, "NoSuchKey");
        res.writeHead(200, { "content-type": found.type, "content-length": found.bytes.byteLength });
        res.end(found.bytes);
        return;
      }
      default: {
        // PutObject, CopyObject
        if (req.headers["if-none-match"] === "*" && this.objects.has(key)) return refuse(412, "PreconditionFailed");
        if (operation === "PutObject") {
          this.objects.set(key, { bytes: new Uint8Array(body), type: req.headers["content-type"] ?? "" });
          await this.afterPut();
          return send(200);
        }
        const source = this.objects.get(decodeURIComponent(String(req.headers["x-amz-copy-source"])).slice(BUCKET.length + 1));
        if (!source) return refuse(404, "NoSuchKey");
        this.objects.set(key, source);
        return send(200, `<CopyObjectResult><ETag>"x"</ETag></CopyObjectResult>`);
      }
    }
  }

  private operationOf(req: IncomingMessage, key: string, query: URLSearchParams): string {
    if (req.method === "GET") return key ? "GetObject" : query.get("list-type") === "2" ? "ListObjectsV2" : "Unknown";
    if (req.method === "POST") return !key && query.has("delete") ? "DeleteObjects" : "Unknown";
    if (req.method === "DELETE") return key ? "DeleteObject" : "Unknown";
    if (req.method === "PUT" && key) return req.headers["x-amz-copy-source"] ? "CopyObject" : "PutObject";
    return "Unknown";
  }

  private list(query: URLSearchParams, send: (status: number, xml: string) => void): void {
    const prefix = query.get("prefix") ?? "";
    const delimiter = query.get("delimiter");
    const max = Math.min(Number(query.get("max-keys") ?? 1000), 1000);
    const names = new Set<string>();
    for (const key of [...this.objects.keys()].sort()) {
      if (!key.startsWith(prefix)) continue;
      const cut = delimiter ? key.indexOf(delimiter, prefix.length) : -1;
      names.add(cut < 0 ? key : key.slice(0, cut + 1));
    }
    const after = query.get("continuation-token");
    const rest = [...names].filter((n) => !after || n > after);
    const page = rest.slice(0, max);
    const more = rest.length > page.length;
    const xml = page
      .map((n) => (delimiter && n.endsWith(delimiter) ? `<CommonPrefixes><Prefix>${n}</Prefix></CommonPrefixes>` : `<Contents><Key>${n}</Key></Contents>`))
      .join("");
    send(200, `<ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${page.at(-1)}</NextContinuationToken>` : ""}${xml}</ListBucketResult>`);
  }

  /** Why S3 would refuse this signed address, or null when it is good. */
  private signedUrlProblem(req: IncomingMessage, url: URL): string | null {
    const q = url.searchParams;
    const at = q.get("X-Amz-Date")!; // 20261222T101500Z
    const signedAt = Date.parse(at.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));
    if (this.nowMs > signedAt + Number(q.get("X-Amz-Expires")) * 1000) return "AccessDenied";
    const names = q.get("X-Amz-SignedHeaders")!.split(";");
    const canonicalQuery = [...q]
      .filter(([k]) => k !== "X-Amz-Signature")
      .map(([k, v]) => `${encode(k)}=${encode(v)}`)
      .sort()
      .join("&");
    const canonical = [
      req.method,
      url.pathname,
      canonicalQuery,
      ...names.map((n) => `${n}:${String(req.headers[n] ?? "").trim()}`),
      "",
      names.join(";"),
      "UNSIGNED-PAYLOAD",
    ].join("\n");
    const day = at.slice(0, 8);
    const scope = `${day}/${REGION}/s3/aws4_request`;
    const key = hmac(hmac(hmac(hmac(`AWS4${CREDENTIALS.secretAccessKey}`, day), REGION), "s3"), "aws4_request");
    const expected = hmac(key, ["AWS4-HMAC-SHA256", at, scope, hex(canonical)].join("\n")).toString("hex");
    return expected === q.get("X-Amz-Signature") ? null : "SignatureDoesNotMatch";
  }
}
