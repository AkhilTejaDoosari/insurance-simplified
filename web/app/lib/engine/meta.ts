// Whether a user's upload, with consent, can be read by a cloud model here (owner order
// 2026-12-04, live demo): the upload screen shows its consent checkbox only then.
// Server-side only. The engine decides (GET /v1/meta `cloud_uploads`: its cloud policy
// approves customer documents for Claude, Claude is configured, its spend settings let a
// paid call run); the web adds its own daily and monthly spend caps, without which a consented read
// is refused. Fail closed: no engine, an error, a timeout or any answer but `true` is false.
// An engine that sleeps (002 US2) can't decide: that is false too, but marked `undecided`, so the
// screen asks again once it is awake instead of taking it for "no AI here".

import type { components } from "@/app/lib/engine/contract.gen";
import { engineSleeps } from "@/app/lib/engine/wake";
import { spendCaps } from "@/app/lib/ops/spend-cap";

type Meta = components["schemas"]["Meta"];
type Env = Record<string, string | undefined>;
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Seconds a meta answer is reused (Next's data cache, not process memory): a provider
 *  the owner configures shows the checkbox within this time, without a redeploy. */
export const CLOUD_UPLOADS_CACHE_S = 60;
/** A slow engine must not hold the upload screen: no answer in time means hidden. */
export const ENGINE_META_TIMEOUT_MS = 3000;

/** Which provider double-checks a consented upload's values (GET /v1/meta `upload_judge`,
 *  owner order 2026-12-07 #44): the consent text names it. Anything unknown is null. */
export type UploadJudge = "gemini_paid" | "openai" | null;
export type UploadOptions = { cloudUploads: boolean; uploadJudge: UploadJudge; undecided?: true };
const HIDDEN: UploadOptions = { cloudUploads: false, uploadJudge: null };

export async function cloudUploadsAvailable(
  opts: { env?: Env; fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<boolean> {
  return (await uploadOptions(opts)).cloudUploads;
}

export async function uploadOptions(
  opts: { env?: Env; fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<UploadOptions> {
  const env = opts.env ?? process.env;
  const base = (env.ENGINE_URL ?? "").replace(/\/+$/, "");
  const token = env.ENGINE_SERVICE_TOKEN ?? "";
  if (!base || !token || typeof spendCaps(env) === "string") return HIDDEN;
  // An answer from before the engine slept is not reused either: Next would show it once more.
  const sleeps = engineSleeps(env);
  const noAnswer: UploadOptions = sleeps ? { ...HIDDEN, undecided: true } : HIDDEN;
  try {
    const res = await (opts.fetchImpl ?? fetch)(`${base}/v1/meta`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(opts.timeoutMs ?? ENGINE_META_TIMEOUT_MS),
      ...(sleeps ? { cache: "no-store" as const } : { next: { revalidate: CLOUD_UPLOADS_CACHE_S } }),
    });
    if (res.status >= 500) return noAnswer; // the proxy is up, the engine not yet
    if (!res.ok) return HIDDEN;
    const meta = (await res.json()) as Partial<Meta> | null;
    if (meta?.cloud_uploads !== true) return HIDDEN;
    const judge = meta.upload_judge;
    return { cloudUploads: true, uploadJudge: judge === "gemini_paid" || judge === "openai" ? judge : null };
  } catch {
    return noAnswer; // unreachable, timed out or not JSON; never echo the engine's words
  }
}
