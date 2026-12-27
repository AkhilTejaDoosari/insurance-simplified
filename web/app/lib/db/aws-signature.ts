// AWS Signature Version 4 for the database calls on AWS Amplify (D-149): the website has no database
// key there. Each request is signed with the short-lived access of the role the site runs as, and
// AWS lets it in as `service_role` (Amplify user guide, "Server access with service_role").
//
// Edge-safe: Web Crypto and fetch only, no node: import, because the middleware's counters use it.
// Written here instead of taking a package: the AWS packages the app already has don't run in the
// middleware. Checked against AWS's own signer: tests/unit/db-aws-signature.test.ts.

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  /** Milliseconds; unset for values that came from the environment. */
  expiresAt?: number;
}

type Env = Record<string, string | undefined>;
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** The error never says more than this: AWS's own texts can hold addresses and tokens. */
export class AwsCredentialsError extends Error {
  constructor() {
    super("no AWS access for the database");
    this.name = "AwsCredentialsError";
  }
}

const RENEW_BEFORE_MS = 5 * 60 * 1000;
// Only a cache of what AWS hands out again at any time; losing it costs one local request.
let cached: AwsCredentials | null = null;

export function resetAwsCredentials(): void {
  cached = null;
}

/** The role's access, from the two places AWS puts it for running code: the environment (Amplify keeps
 *  these names for its runtime; nobody can set them), or the address on the same machine that the
 *  environment names. Never a stored key: that one has no session token, and is refused. */
export async function awsCredentials(env: Env = process.env, fetchImpl: FetchLike = (i, n) => fetch(i, n)): Promise<AwsCredentials> {
  if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    if (!env.AWS_SESSION_TOKEN) throw new AwsCredentialsError();
    return {
      accessKeyId: env.AWS_ACCESS_KEY_ID,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      sessionToken: env.AWS_SESSION_TOKEN,
    };
  }
  if (cached?.expiresAt && cached.expiresAt - Date.now() > RENEW_BEFORE_MS) return cached;
  const address =
    env.AWS_CONTAINER_CREDENTIALS_FULL_URI ??
    (env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI ? `http://169.254.170.2${env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI}` : undefined);
  if (!address) throw new AwsCredentialsError();
  try {
    const res = await fetchImpl(address, {
      headers: env.AWS_CONTAINER_AUTHORIZATION_TOKEN ? { authorization: env.AWS_CONTAINER_AUTHORIZATION_TOKEN } : {},
      cache: "no-store",
      signal: AbortSignal.timeout(2000),
    });
    const body = res.ok ? ((await res.json()) as Record<string, unknown>) : {};
    const { AccessKeyId, SecretAccessKey, Token, Expiration } = body;
    if (typeof AccessKeyId !== "string" || typeof SecretAccessKey !== "string") throw new AwsCredentialsError();
    const expiresAt = Date.parse(String(Expiration));
    cached = {
      accessKeyId: AccessKeyId,
      secretAccessKey: SecretAccessKey,
      ...(typeof Token === "string" ? { sessionToken: Token } : {}),
      ...(Number.isFinite(expiresAt) ? { expiresAt } : {}),
    };
    return cached;
  } catch {
    throw new AwsCredentialsError();
  }
}

const utf8 = new TextEncoder();
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (text: string) => hex(await crypto.subtle.digest("SHA-256", utf8.encode(text)));

async function hmac(key: BufferSource, text: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, utf8.encode(text));
}

const escape = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export interface RequestToSign {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** The request's headers plus the signature. The method, path, query, every given header and the
 *  body are covered: changing one of them on the way makes AWS refuse the request. */
export async function signRequest(
  request: RequestToSign,
  credentials: AwsCredentials,
  scope: { region: string; service: string },
  now: Date = new Date(),
): Promise<Record<string, string>> {
  const url = new URL(request.url);
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = time.slice(0, 8);
  const bodyHash = await sha256(request.body);

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers)) headers[name.toLowerCase()] = value.trim().replace(/\s+/g, " ");
  headers["x-amz-date"] = time;
  headers["x-amz-content-sha256"] = bodyHash;
  if (credentials.sessionToken) headers["x-amz-security-token"] = credentials.sessionToken;

  const signed: Record<string, string> = { ...headers, host: url.host };
  const names = Object.keys(signed).sort(byText);
  const query = [...url.searchParams]
    .map(([k, v]) => [escape(k), escape(v)] as const)
    .sort((a, b) => byText(a[0], b[0]) || byText(a[1], b[1]))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canonical = [
    request.method,
    url.pathname,
    query,
    ...names.map((n) => `${n}:${signed[n]}`),
    "",
    names.join(";"),
    bodyHash,
  ].join("\n");

  const range = `${day}/${scope.region}/${scope.service}/aws4_request`;
  let key: ArrayBuffer = await hmac(utf8.encode(`AWS4${credentials.secretAccessKey}`), day);
  for (const part of [scope.region, scope.service, "aws4_request"]) key = await hmac(key, part);
  const signature = hex(await hmac(key, ["AWS4-HMAC-SHA256", time, range, await sha256(canonical)].join("\n")));

  // fetch sets `host` itself, from the address
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${range}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
  };
}
