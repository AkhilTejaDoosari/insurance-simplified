// The upload screen's consent gate (owner order 2026-12-04, live demo): the checkbox is
// shown only when the server says a consented upload can reach a cloud model
// (GET /api/upload-options), and consent is sent only while it is shown.

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Anything but an explicit `true` from the server hides the checkbox (fail closed). */
export async function fetchCloudUploads(fetchImpl: FetchLike = fetch): Promise<boolean> {
  try {
    const r = await fetchImpl("/api/upload-options", { cache: "no-store" });
    if (!r.ok) return false;
    const d = (await r.json()) as { cloudUploads?: unknown } | null;
    return d?.cloudUploads === true;
  } catch {
    return false;
  }
}

/** Consent reaches the server only when the checkbox was shown and ticked. */
export function consentToSend(cloudUploads: boolean, consent: boolean): boolean {
  return cloudUploads && consent;
}
