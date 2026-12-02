// The engine's stateless comparison (POST /v1/compare, D-070). Server-side only: the
// service token never leaves the server. Model-free on the engine side; nothing is stored
// or logged there. The answer is shown only through `toCompareView` (compare-view.ts).

import type { components } from "@/app/lib/engine/contract.gen";
import { EngineError, postToEngine } from "@/app/lib/engine/http";

type CompareRequest = components["schemas"]["CompareRequest"];
type Comparison = components["schemas"]["Comparison"];

/** The comparison is code only (no model): it answers in well under this. */
export const ENGINE_COMPARE_TIMEOUT_MS = 30_000;

export async function compareViaEngine(request: CompareRequest): Promise<Comparison> {
  const base = (process.env.ENGINE_URL ?? "").replace(/\/+$/, "");
  const res = await postToEngine(`${base}/v1/compare`, {
    headers: {
      authorization: `Bearer ${process.env.ENGINE_SERVICE_TOKEN ?? ""}`,
      "content-type": "application/json",
    },
    body: new TextEncoder().encode(JSON.stringify(request)),
    timeoutMs: ENGINE_COMPARE_TIMEOUT_MS,
  });
  if (res.status < 200 || res.status >= 300) {
    let code = "ENGINE_ERROR";
    try {
      const detail = ((await res.json()) as { detail?: unknown }).detail;
      if (detail && typeof detail === "object" && typeof (detail as { code?: unknown }).code === "string")
        code = (detail as { code: string }).code;
    } catch {
      /* body is not JSON: keep the generic code; never echo it */
    }
    throw new EngineError(res.status, code);
  }
  return (await res.json()) as Comparison;
}
