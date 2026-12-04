// "Try a sample comparison" (owner order 2026-12-04, demo-first).
//
// POST -> a brand-new normal session for this visitor, filled from the read-only sample
//         template (app/lib/samples/create-session.ts): the usual HttpOnly capability cookie,
//         the usual 24-hour lifetime, deleted by the usual close and sweep. 0 engine and 0
//         model calls. Answers the saved engine results through the read-back gate, the same
//         as GET /api/results. No caller input is read: nothing names another session.
//         Nothing seeded (or an invalid template) -> 404 with a plain message, never a 500.
//
// Rate limit: like an upload. That lives in web/middleware.ts + app/lib/ops (lane D), not here.
// Logs: the request id, the refusal and the failed step only - never ids, keys or filenames.

import { NextResponse } from "next/server";
import { errorResponse, newRequestId } from "@/app/lib/api-errors";
import { createSessionDb, updateSessionStatusDb } from "@/app/lib/session-db";
import { isDurableConfigured, recordDocumentRow, writeSessionPages } from "@/app/lib/rag/persist-session";
import { saveEngineResults } from "@/app/lib/jobs/assemble";
import { supabaseSampleObjects } from "@/app/lib/storage/sample-objects";
import { createSampleSession, type SampleSessionDeps } from "@/app/lib/samples/create-session";
import { setCapabilityCookie } from "@/app/lib/ingestion/direct-upload";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { deleteSessionData } from "@/app/lib/ops/session-deletion";

export const dynamic = "force-dynamic";

const UNAVAILABLE = "The sample comparison isn't available right now.";

function realDeps(): SampleSessionDeps {
  return {
    samples: supabaseSampleObjects(),
    durable: isDurableConfigured,
    createSession: createSessionDb,
    recordDocumentRow,
    writeSessionPages,
    markReady: (id) => updateSessionStatusDb(id, "READY"),
    saveResults: saveEngineResults,
    cleanUp: async (id) => {
      const result = await deleteSessionData(id).catch(() => null);
      // the session stays DELETING (never served) and the sweep retries it
      if (!result?.ok) console.error("[SAMPLE] cleanup did not finish; the sweep retries it", { step: result && !result.ok ? result.step : undefined });
    },
  };
}

export async function POST() {
  const requestId = newRequestId();
  let result;
  try {
    result = await createSampleSession(realDeps());
  } catch {
    result = { ok: false as const, reason: "failed" as const, step: "unexpected" };
  }
  if (!result.ok) {
    console.error("[SAMPLE] no sample session", { requestId, reason: result.reason, step: result.step });
    if (result.reason === "not_seeded") return errorResponse("NOT_FOUND", 404, { requestId, message: UNAVAILABLE });
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: result.reason === "failed", message: UNAVAILABLE });
  }
  const response = NextResponse.json(
    {
      sessionId: result.sessionId,
      documents: result.documents.map(({ documentId, filename, pageCount }) => ({ documentId, filename, pageCount })),
      engine: { documents: confirmSavedEngineDocuments(result.engineDocuments, result.documents) },
    },
    { status: 201, headers: { "cache-control": "no-store" } },
  );
  return setCapabilityCookie(response, result.capability);
}
