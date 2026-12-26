// V2 chat (WP10): questions about the session's own saved engine results.
//
// Requires a valid session capability (cookie / Authorization: Bearer /
// x-session-capability); a session id alone is never authorization. The session scope is
// resolved here, in code, before any fact or page is read: the answer reads only this
// session's saved engine facts, re-checked against this session's own page text by the
// read-back gate (app/lib/engine/read-back.ts, TB-3), and this session's page text for the
// page it can point to when no checked row answers ("Couldn't confirm - check page N").
// No model is called and no other session is read.
//
// Body: { sessionId, question, planIds? }. planIds narrows the answer to the plans selected
// on the results screen; every id must be one of this session's plans (else 400) - it
// only narrows, it never grants. The answer (app/lib/chat/answer.ts) carries one of the six
// routes and its tag; a value is stated only as a quoted results-screen row (owner order
// 2026-12-02); every line that states something from a document cites its page, with an
// evidence id minted here and registered for the session's viewer.

import { NextRequest, NextResponse } from "next/server";
import { PUBLIC_MESSAGES, errorResponse, logFailure, newRequestId } from "@/app/lib/api-errors";
import { documentFingerprint, loadComparisonResult } from "@/app/lib/comparison-result-db";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { withEvidenceId } from "@/app/lib/evidence-ids";
import { buildTraceEvent, emitTrace } from "@/app/lib/observability/trace";
import { requireScopeId } from "@/app/lib/rag/ownership";
import { registerEvidence } from "@/app/lib/session";
import { requireSessionCapability } from "@/app/lib/session-auth";
import { loadSession } from "@/app/lib/session-store";
import { answerChat, MAX_QUESTION_CHARS, replyText } from "@/app/lib/chat/answer";
import { chatPlans } from "@/app/lib/chat/plans";

const MAX_PLAN_IDS = 25;

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  const startedAt = Date.now();
  const body = (await request.json().catch(() => null)) as {
    sessionId?: unknown;
    question?: unknown;
    planIds?: unknown;
  } | null;
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
  const question = typeof body?.question === "string" ? body.question : "";
  const planIds = body?.planIds;
  if (
    !sessionId ||
    !question.trim() ||
    question.length > MAX_QUESTION_CHARS * 2 ||
    (planIds !== undefined &&
      (!Array.isArray(planIds) || planIds.length > MAX_PLAN_IDS || !planIds.every((p) => typeof p === "string")))
  ) {
    return errorResponse("BAD_INPUT", 400, { requestId });
  }

  // session scope first: capability, then the session, before any result or page is read
  const auth = await requireSessionCapability(request, sessionId);
  if (!auth.ok) return auth.errorResponse!;
  try {
    requireScopeId(sessionId, "POST /api/chat");
  } catch {
    return errorResponse("NOT_FOUND", 404, { requestId, message: PUBLIC_MESSAGES.UNKNOWN_SESSION });
  }
  const session = await loadSession(sessionId);
  if (!session) return errorResponse("NOT_FOUND", 404, { requestId, message: PUBLIC_MESSAGES.UNKNOWN_SESSION });

  try {
    const record = await loadComparisonResult(sessionId).catch(() => null);
    // a result saved for other documents than the session holds now is stale: never read
    const saved =
      record && record.documentFingerprint === documentFingerprint(session.documents)
        ? record.payload.engine?.documents
        : undefined;
    if (!saved?.length) {
      return errorResponse("STATE_CONFLICT", 409, {
        requestId,
        message: "There are no results to ask about yet. Read your documents first.",
      });
    }
    const documents = confirmSavedEngineDocuments(saved, session.documents);
    const known = new Set(chatPlans(documents).map((p) => p.id));
    const selected = (planIds as string[] | undefined) ?? [];
    if (selected.some((id) => !known.has(id))) {
      return errorResponse("BAD_INPUT", 400, {
        requestId,
        message: "The selection names a plan that is not in this session's results.",
      });
    }
    const pages = Object.fromEntries(session.documents.map((d) => [d.documentId, d.pages] as const));
    const reply = answerChat({ question, documents, pages, planIds: selected });
    const citations = reply.citations.map(withEvidenceId);
    if (citations.length) registerEvidence(session.sessionId, reply.citations);
    try {
      // metadata only: never the question, the answer or document text
      emitTrace(
        buildTraceEvent({
          scopeId: sessionId,
          strategy: `v2-${reply.route}`,
          candidateCount: reply.factIds.length,
          topK: citations.map((c, i) => ({ documentId: c.documentId, page: c.page, rank: i + 1 })),
          citationCount: citations.length,
          totalLatencyMs: Date.now() - startedAt,
          ...(reply.route === "refuse" ? { refusalReason: reply.clarify ? "ambiguous-plan" : "refused" } : {}),
        }),
      );
    } catch {
      // tracing never breaks the response
    }
    return NextResponse.json(
      {
        schemaVersion: "v2",
        route: reply.route,
        tag: reply.tag,
        text: replyText(reply),
        lines: reply.lines,
        planIds: reply.planIds,
        factIds: reply.factIds,
        citations,
        assumptions: reply.assumptions,
        ...(reply.clarify ? { clarify: reply.clarify } : {}),
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    logFailure(requestId, "chat", err);
    return errorResponse("CHAT_FAILED", 500, { retryable: true, requestId });
  }
}
