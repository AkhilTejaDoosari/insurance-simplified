// The comparison of the selected plans (P7b, D-070): sections, importance groups,
// markers and every cell come from the engine's stateless POST /v1/compare, asked with the
// session's own saved extractions and page text. What is returned is joined back onto the
// session's facts after the read-back gate (compare-view.ts). When the engine is not
// connected, refuses, or its answer can't be proven, this says so (503 / 409) and the
// screen shows "couldn't compare" - never a grouping of the web's own. When the engine's server
// sleeps (002 US2) it is started and the answer is 202 { state: "waking" }: the screen asks again
// once it is awake, so no request waits two minutes. A server that can't be started is a 503 that
// also says { state: "unavailable" }.
//
// Requires valid session capability (cookie / Authorization: Bearer / x-session-capability).
// Session ID alone is insufficient for authorization. Returns only what this session's
// results already show: printed words, pages and states - never PDF bytes, page text or
// capability material.

import { after, NextRequest, NextResponse } from "next/server";
import { NO_RESULTS, PUBLIC_MESSAGES, errorResponse, logFailure, newRequestId } from "@/app/lib/api-errors";
import { documentFingerprint, loadComparisonResult } from "@/app/lib/comparison-result-db";
import { isEngineConfigured } from "@/app/lib/engine/client";
import { compareViaEngine } from "@/app/lib/engine/compare";
import { bindPlans, CompareRefused, toCompareView } from "@/app/lib/engine/compare-view";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { noteWhenAwake, wakeEngine } from "@/app/lib/engine/wake";
import { requireScopeId } from "@/app/lib/rag/ownership";
import { requireSessionCapability } from "@/app/lib/session-auth";
import { loadSession } from "@/app/lib/session-store";

const COULDNT_COMPARE = "The plans couldn't be compared right now. Each plan's own values are shown instead.";

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  const body = (await request.json().catch(() => null)) as { sessionId?: unknown; planIds?: unknown } | null;
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
  const planIds = Array.isArray(body?.planIds) && body.planIds.every((p) => typeof p === "string") ? (body.planIds as string[]) : null;
  if (!sessionId || !planIds?.length || planIds.length > 25)
    return errorResponse("VALIDATION_ERROR", 400, { requestId, message: "sessionId and planIds required" });

  const auth = await requireSessionCapability(request, sessionId);
  if (!auth.ok) return auth.errorResponse!;
  try {
    requireScopeId(sessionId, "POST /api/compare");
  } catch {
    return errorResponse("NOT_FOUND", 404, { requestId, message: PUBLIC_MESSAGES.UNKNOWN_SESSION });
  }
  const session = await loadSession(sessionId);
  if (!session) return errorResponse("NOT_FOUND", 404, { requestId, message: PUBLIC_MESSAGES.UNKNOWN_SESSION });
  if (!isEngineConfigured())
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true, message: COULDNT_COMPARE });

  try {
    const record = await loadComparisonResult(sessionId);
    const engine =
      record && record.documentFingerprint === documentFingerprint(session.documents) ? record.payload.engine : undefined;
    if (!engine) return errorResponse("NOT_FOUND", 404, { requestId, message: NO_RESULTS });
    // the same read-back gate as GET /api/results: only facts the pages still print
    const docs = confirmSavedEngineDocuments(engine.documents, session.documents);
    const { bindings, documents } = bindPlans(planIds, docs, engine.extractions ?? {}, session.documents);
    const { state, started } = await wakeEngine(request.headers);
    if (started) after(() => noteWhenAwake());
    if (state === "waking") return NextResponse.json({ state }, { status: 202, headers: { "cache-control": "no-store" } });
    if (state !== "awake")
      return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true, message: COULDNT_COMPARE, extra: { state } });
    const cmp = await compareViaEngine({ documents, plans: bindings.map((b) => b.request) });
    return NextResponse.json(
      { sessionId, comparison: toCompareView(cmp, bindings, docs) },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof CompareRefused)
      return errorResponse("STATE_CONFLICT", 409, { requestId, message: COULDNT_COMPARE });
    logFailure(requestId, "compare", err);
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true, message: COULDNT_COMPARE });
  }
}
