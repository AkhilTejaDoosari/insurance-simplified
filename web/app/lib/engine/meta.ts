// Whether a user's upload, with consent, can be read by a cloud model here (owner order
// 2026-12-04, live demo): the upload screen shows its consent checkbox only then.
// Server-side only. The engine decides (GET /v1/meta `cloud_uploads`: its cloud policy
// approves customer documents for Claude, Claude is configured, its spend settings let a
// paid call run); the web adds its own daily spend cap, without which a consented read is
// refused. Fail closed: no engine, an error, a timeout or any answer but `true` is false.

import type { components } from "@/app/lib/engine/contract.gen";
import { dailyCapUsd } from "@/app/lib/ops/spend-cap";

type Meta = components["schemas"]["Meta"];
type Env = Record<string, string | undefined>;
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Seconds a meta answer is reused (Next's data cache, not process memory): a provider
 *  the owner configures shows the checkbox within this time, without a redeploy. */
export const CLOUD_UPLOADS_CACHE_S = 60;
/** A slow engine must not hold the upload screen: no answer in time means hidden. */
export const ENGINE_META_TIMEOUT_MS = 3000;

export async function cloudUploadsAvailable(
  opts: { env?: Env; fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<boolean> {
  const env = opts.env ?? process.env;
  const base = (env.ENGINE_URL ?? "").replace(/\/+$/, "");
  const token = env.ENGINE_SERVICE_TOKEN ?? "";
  if (!base || !token || dailyCapUsd(env) === null) return false;
  try {
    const res = await (opts.fetchImpl ?? fetch)(`${base}/v1/meta`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(opts.timeoutMs ?? ENGINE_META_TIMEOUT_MS),
      next: { revalidate: CLOUD_UPLOADS_CACHE_S },
    });
    if (!res.ok) return false;
    const meta = (await res.json()) as Partial<Meta> | null;
    return meta?.cloud_uploads === true;
  } catch {
    return false; // unreachable, timed out or not JSON; never echo the engine's words
  }
}
