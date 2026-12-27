// The one place that knows which database the app talks to and how it signs in (D-149).
//
//   DATABASE_PROVIDER=amplify   AWS Amplify's built-in Postgres: AMPLIFY_BACKEND_URL (AWS sets it) and
//                               AWS_REGION. No key: every request is signed with the site's own role.
//   unset or "supabase"         Supabase: SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_KEY).
//                               The old site and local work; it goes when Supabase is switched off.
//   anything else               refused (null), like a missing name. It never falls back to the other one.
//
// Both answer the same REST calls (PostgREST). Callers name a path as "/rest/v1/<table>?<query>"; Amplify
// has no version in its path, so that is taken out here.
//
// Edge-safe (the middleware's counters use it): fetch and Web Crypto only.

import { awsCredentials, signRequest } from "@/app/lib/db/aws-signature";

export interface SupabaseDatabase {
  url: string;
  serviceKey: string;
}
export interface AmplifyDatabase {
  provider: "amplify";
  url: string;
  region: string;
  serviceKey?: undefined;
}
export type DatabaseConfig = SupabaseDatabase | AmplifyDatabase;

type Env = Record<string, string | undefined>;
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** AWS refuses a signed request whose body is larger (Amplify user guide, "Write data"). */
export const MAX_REQUEST_BYTES = 1024 * 1024;

export function isAmplify(config: DatabaseConfig): config is AmplifyDatabase {
  return "provider" in config;
}

/** Null when a name is missing or the provider is unknown. Lazy: call it, don't cache it at import. */
export function resolveDatabase(env: Env = process.env): DatabaseConfig | null {
  const provider = (env.DATABASE_PROVIDER ?? "").trim();
  if (provider === "amplify") {
    const url = env.AMPLIFY_BACKEND_URL?.replace(/\/$/, "");
    // Page text goes over this address: https only, except a test on this machine.
    if (!url || !env.AWS_REGION || !/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$)/.test(url)) return null;
    return { provider, url, region: env.AWS_REGION };
  }
  if (provider !== "" && provider !== "supabase") return null;
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_KEY;
  return url && serviceKey ? { url: url.replace(/\/$/, ""), serviceKey } : null;
}

export class DatabaseRequestError extends Error {
  constructor(what: string) {
    super(`database request ${what}`);
    this.name = "DatabaseRequestError";
  }
}

const RETRIES = 2;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Send one request to the database. Resolves to the answer whatever its status, like fetch. */
export async function databaseFetch(
  config: DatabaseConfig,
  path: string,
  init: RequestInit = {},
  fetchImpl: FetchLike = (i, n) => fetch(i, n),
): Promise<Response> {
  const given = (init.headers ?? {}) as Record<string, string>;
  if (!isAmplify(config)) {
    return fetchImpl(`${config.url}${path}`, {
      ...init,
      headers: { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}`, ...given },
    });
  }

  const url = `${config.url}${path.replace(/^\/rest\/v1\//, "/rest/")}`;
  const body = typeof init.body === "string" ? init.body : "";
  if (new TextEncoder().encode(body).length > MAX_REQUEST_BYTES) throw new DatabaseRequestError("is larger than AWS accepts");
  const request = { method: init.method ?? "GET", url, headers: given, body };
  for (let attempt = 0; ; attempt++) {
    // signed again each time: the access may have been renewed, and a signature is good for minutes only
    const headers = await signRequest(request, await awsCredentials(), { region: config.region, service: "amplifygen3" });
    const res = await fetchImpl(url, { ...init, headers });
    // 429 and a 503 with Retry-After: AWS says it did not take the request (busy, or the database is
    // restarting), so sending a write again cannot write it twice
    const after = res.headers.get("retry-after");
    if (attempt >= RETRIES || !(res.status === 429 || (res.status === 503 && after !== null))) return res;
    await res.body?.cancel().catch(() => undefined);
    const seconds = Number(after);
    await wait(Math.min(2000, Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 300 * (attempt + 1)));
  }
}
