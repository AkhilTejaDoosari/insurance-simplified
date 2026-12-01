// Which model endpoints the web app may send a user's document to (P8, D-045, D-036).
//
// Every paid model call the web makes carries document text (the LLM extraction path), and
// each one passes reservePaidCall() first (spend-cap.ts). That is the single choke point,
// so the rule lives there too: the free test tiers (Groq; Google's Gemini API, whose free
// tier may train on inputs) and NVIDIA's development endpoint take public validation
// documents only, never an upload. In code, not configuration: no variable switches it
// off, like the engine's PUBLIC_DOCUMENTS_ONLY (engine/app/recovery/policy.py).
// User uploads may reach only the local readers (engine) and the approved paid gateway
// (KodeKey Claude/GPT, through the engine or LLM_BASE_URL).
//
// Edge-safe: no node: imports.

/** Registrable hosts (and their subdomains) that never receive a user's document. */
export const PUBLIC_DOCUMENTS_ONLY_HOSTS: readonly string[] = [
  "groq.com", // api.groq.com - free tier, testing only (D-045)
  "generativelanguage.googleapis.com", // Gemini API / AI Studio - free tier may train (D-045)
  "api.nvidia.com", // integrate.api.nvidia.com - development-only gateway (D-036)
  "build.nvidia.com",
];

/** True when this base URL points at a provider that must never see an upload. An
 *  unparseable URL is treated as forbidden (fail closed). */
export function isPublicDocumentsOnlyEndpoint(baseUrl: string | undefined): boolean {
  let host: string;
  try {
    host = new URL(baseUrl ?? "").hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return true;
  }
  return PUBLIC_DOCUMENTS_ONLY_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}
