// The upload screen's consent gate (owner order 2026-12-04, live demo): the checkbox is
// shown only when the server says a consented upload can reach a cloud model
// (GET /api/upload-options), and consent is sent only while it is shown.

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type UploadJudge = "gemini_paid" | "openai" | null;

/** Anything but an explicit `true` from the server hides the checkbox (fail closed). */
export async function fetchCloudUploads(fetchImpl: FetchLike = fetch): Promise<boolean> {
  return (await fetchUploadOptions(fetchImpl)).cloudUploads;
}

/** The checkbox gate plus which provider double-checks the values (#44: the consent text
 *  names it). An unknown judge is null. `undecided`: the engine sleeps, so ask again once it
 *  is awake; until then the checkbox stays hidden. */
export async function fetchUploadOptions(
  fetchImpl: FetchLike = fetch,
): Promise<{ cloudUploads: boolean; uploadJudge: UploadJudge; undecided?: true }> {
  try {
    const r = await fetchImpl("/api/upload-options", { cache: "no-store" });
    if (!r.ok) return { cloudUploads: false, uploadJudge: null };
    const d = (await r.json()) as { cloudUploads?: unknown; uploadJudge?: unknown; undecided?: unknown } | null;
    if (d?.cloudUploads !== true)
      return { cloudUploads: false, uploadJudge: null, ...(d?.undecided === true ? { undecided: true as const } : {}) };
    const j = d.uploadJudge;
    return { cloudUploads: true, uploadJudge: j === "gemini_paid" || j === "openai" ? j : null };
  } catch {
    return { cloudUploads: false, uploadJudge: null };
  }
}

/** Consent reaches the server only when the checkbox was shown and ticked. */
export function consentToSend(cloudUploads: boolean, consent: boolean): boolean {
  return cloudUploads && consent;
}
