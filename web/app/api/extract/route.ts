// Extraction endpoint: session documents + context → comparison table v1.
// Picks the best available engine: the Python engine when configured; else, with the
// user's consent (`cloudConsent: true`), the LLM whenever LLM_BASE_URL and LLM_API_KEY
// are set; else the deterministic fallback. Without consent no page text, quote or file
// name is sent to a model (docs/operations.md "Where an upload can go"): local readers
// only, and an explicit `engine: "llm"` is refused (400) before any call. `engine` in
// the body ("llm" | "fallback") is an explicit override for testing only, refused while
// background jobs are on (D-104). A result that could not be saved is never answered as a
// success (503, retryable).
// Output always validated (contracts/comparison-schema.md).
//
// Requires valid session capability (cookie / Authorization: Bearer / x-session-capability).
// Session ID alone is insufficient for authorization.

import { NextRequest, NextResponse } from "next/server";
import {
  getSession,
  readDocumentFile,
  registerEvidence,
  updateSessionContext,
} from "@/app/lib/session";
import { jobStore, jobView, jobsEnabled } from "@/app/lib/jobs/store";
import {
  EngineError,
  ENGINE_LIMIT_S,
  isEngineConfigured,
  runEngine,
  type Extraction,
  type V2Document,
} from "@/app/lib/engine/client";
import { evidenceIdFor } from "@/app/lib/evidence-ids";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { BUSY_MESSAGE, SpendCapError } from "@/app/lib/ops/spend-cap";
import { loadSession } from "@/app/lib/session-store";
import { withEvidenceId } from "@/app/lib/evidence-ids";
import type { ComparisonTable } from "@/app/lib/extraction/types";
import {
  extractFallback,
  extractViaLlm,
} from "@/app/lib/extraction/extract";
import { validateTable } from "@/app/lib/extraction/types";
import { verifyComparisonTable } from "@/app/lib/extraction/verify-table";
import { isLlmConfigured } from "@/app/lib/llm/client";
import { extractContacts } from "@/app/lib/extraction/contacts";
import { requireSessionCapability } from "@/app/lib/session-auth";
import { PUBLIC_MESSAGES, errorResponse, logFailure, newRequestId } from "@/app/lib/api-errors";
import { timeAsync, timeSync } from "@/app/lib/observability/timing";
import { recordUnrunChecks } from "@/app/lib/ops/instructions-alert";
import { proposeGroups, sanitizeGroups } from "@/app/lib/extraction/presentation-groups";
import {
  documentFingerprint,
  resultFingerprintFor,
  saveComparisonResult,
} from "@/app/lib/comparison-result-db";
import { sealVerifiedTable } from "@/app/lib/evidence/session-evidence";
import { issueRows, renderIssuedRows } from "@/app/lib/evidence/row-resolution";

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  const body = (await request.json().catch(() => null)) as {
    sessionId?: string;
    engine?: string;
    context?: Record<string, string>;
    /** The user agreed, for this request, that Claude may read pages the engine's own
     *  readers can't settle. Relayed to the engine, whose cloud policy still decides. */
    cloudConsent?: boolean;
  } | null;
  if (!body?.sessionId) {
    return errorResponse("VALIDATION_ERROR", 400, { requestId, message: "sessionId required" });
  }

  // Verify capability before accessing session data
  const auth = await requireSessionCapability(request, body.sessionId);
  if (!auth.ok) {
    return auth.errorResponse!;
  }

  // Read-through: rebuild the instance cache from durable state if this
  // instance has never seen the session (capability verified above).
  if (!(await loadSession(body.sessionId))) {
    return errorResponse("NOT_FOUND", 404, { requestId, message: PUBLIC_MESSAGES.UNKNOWN_SESSION });
  }

  const CONTEXT_FIELDS = [
    "age",
    "countryOrResidency",
    "visaOrStatus",
    "location",
    "coverageDates",
  ] as const;
  if (body.context && typeof body.context === "object") {
    const patch: Record<string, string> = {};
    for (const field of CONTEXT_FIELDS) {
      const value = body.context[field];
      if (typeof value === "string" && value.trim()) {
        patch[field] = value.trim();
      }
    }
    if (Object.keys(patch).length > 0) {
      const updated = updateSessionContext(body.sessionId, patch);
      if (updated) {
        try {
          const { updateSessionContextDb } = await import("@/app/lib/session-db");
          await updateSessionContextDb(body.sessionId, { context: updated.userContext });
        } catch {
          void 0;
        }
      }
    }
  }

  const session = getSession(body.sessionId);
  if (!session) {
    return errorResponse("NOT_FOUND", 404, { requestId, message: PUBLIC_MESSAGES.UNKNOWN_SESSION });
  }

  // A model may read the user's documents only with the user's consent for this request.
  const cloudConsent = body.cloudConsent === true;
  if (body.engine === "llm" && !cloudConsent) {
    return errorResponse("VALIDATION_ERROR", 400, {
      requestId,
      message: "Reading with a model needs your consent (cloudConsent: true). Nothing was sent.",
    });
  }

  // D-104 (F-04): with background reading on (production), the testing overrides never
  // bypass it - one path, whose result is saved before it is shown.
  if ((body.engine === "llm" || body.engine === "fallback") && jobsEnabled()) {
    return errorResponse("VALIDATION_ERROR", 400, {
      requestId,
      message: "This service reads documents in the background; engine overrides are for testing only. Nothing was read.",
    });
  }

  // WP5: the Python engine, when configured, unless the caller pins another path.
  const useEngine =
    body.engine !== "llm" && body.engine !== "fallback" && isEngineConfigured();
  // The LLM (extraction and grouping) only with consent: never page text without it.
  const useLlm =
    cloudConsent && (body.engine === "llm" || (body.engine !== "fallback" && isLlmConfigured()));

  // Asking again for a document that already has a job starts no new read, so nothing is counted for it.
  let toRead = session.documents.length;
  if (useEngine && cloudConsent) {
    try {
      if (jobsEnabled()) {
        const known = new Set((await jobStore().list(session.sessionId)).map((j) => j.documentId));
        toRead = session.documents.filter((d) => !known.has(d.documentId)).length;
      }
      const over = toRead ? await (await import("@/app/lib/ops/visitor-limit")).visitorAiLimit(request.headers, toRead) : null;
      if (over) return over;
    } catch (err) {
      logFailure(requestId, "extract.visitorLimit", err);
      return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true, message: BUSY_MESSAGE });
    }
  }

  // WP5: with ENGINE_JOBS=1 the engine reads in the background - one durable job per
  // document; the client follows GET /api/jobs/[sessionId]. Flag off: the synchronous
  // read below (the rollback path).
  if (useEngine && jobsEnabled()) {
    try {
      if (cloudConsent && toRead) await (await import("@/app/lib/ops/spend-cap")).reservePaidCall("engine", toRead); // P8
      const jobs = await jobStore().enqueue(
        session.sessionId,
        session.documents.map((d) => d.documentId),
        cloudConsent,
      );
      const names = new Map(session.documents.map((d) => [d.documentId, d.filename] as const));
      return NextResponse.json(
        { sessionId: session.sessionId, jobs: jobs.map((j) => jobView(j, names.get(j.documentId) ?? j.documentId)) },
        { status: 202 },
      );
    } catch (err) {
      logFailure(requestId, "extract.enqueue", err);
      if (err instanceof SpendCapError)
        return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true, message: BUSY_MESSAGE });
      return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true });
    }
  }

  let engineDocuments: V2Document[] | null = null;
  let engineExtractions: Record<string, Extraction> | null = null;
  try {
    const raw = useEngine
      ? await timeAsync("extract.extractViaEngine", async () => {
          const run = await runEngine(
            session.documents,
            (id) => readDocumentFile(session.sessionId, id),
            { cloudConsent },
          );
          engineDocuments = registerEngineEvidence(session.sessionId, run.documents);
          engineExtractions = run.extractions;
          await recordUnrunChecks(Object.values(run.extractions ?? {}).map((extraction) => ({ extraction }))); // D-090: alert, not silence
          return run.table;
        })
      : useLlm
        ? await timeAsync("extract.extractViaLlm", () =>
            extractViaLlm(session.documents, session.userContext)
          )
        : timeSync("extract.extractFallback", () =>
            extractFallback(session.documents, session.userContext)
          );
    const table = validateTable(raw);
    // Server/session boundary (shared with the evaluation harness): plan
    // source verification, citation canonicalization, table-anchor
    // re-derivation, display grounding, Stage E attribution, noise filter.
    const verified: ComparisonTable = verifyComparisonTable(table, session.documents);
    // Evidence core (evidence-core.md §4): register the session's documents,
    // seal every provable verified value into a request-scoped
    // ProvisionStore, and issue each row as a resolution. Rows reach the
    // response only through the issued-resolution render gate (TB-3).
    const coverage = verified.coverage;
    const sessionEvidence = timeSync("extract.sealProvisions", () =>
      sealVerifiedTable(session.sessionId, session.documents, verified)
    );
    const issuedRows = issueRows(
      sessionEvidence.authority,
      session.sessionId,
      verified.rows,
      sessionEvidence.provisionIdsByRow,
    );
    const rendered = renderIssuedRows(sessionEvidence.authority, session.sessionId, issuedRows);
    const resultFingerprint = resultFingerprintFor({
      documentFingerprint: documentFingerprint(session.documents),
      table: verified,
      context: session.userContext,
    });
    const contacts = timeSync("extract.extractContacts", () =>
      extractContacts(
        session.documents.map((d) => ({
          documentId: d.documentId,
          filename: d.filename,
          pages: d.pages,
        }))
      )
    );
    registerEvidence(session.sessionId, [
      ...verified.rows.flatMap((row) =>
        row.values.flatMap((value) => value.evidence)
      ),
      ...contacts.map((c) => ({
        documentId: c.documentId,
        page: c.page,
        quote: c.quote,
      })),
      ...(verified.plans?.flatMap((plan) => plan.sources) ?? []),
      // Withheld source lines are shown verbatim with a page link.
      ...verified.rows.flatMap((row) =>
        (row.withheld ?? []).map(({ documentId, page, quote }) => ({ documentId, page, quote }))
      ),
    ]);
    let presentationGroups = sanitizeGroups(null, verified.rows);
    if (useLlm) {
      try {
        presentationGroups = await proposeGroups({
          rows: verified.rows,
          filenames: session.documents.map((document) => document.filename),
          userContext: session.userContext,
        });
      } catch {
        presentationGroups = sanitizeGroups(null, verified.rows);
      }
    }
    try {
      await timeAsync("extract.saveComparisonResult", () =>
        saveComparisonResult({
          sessionId: session.sessionId,
          documentFingerprint: documentFingerprint(session.documents),
          payload: {
            schemaVersion: verified.schemaVersion,
            factListVersion: verified.factListVersion,
            documents: verified.documents,
            ...(verified.plans ? { plans: verified.plans } : {}),
            ...(coverage !== undefined ? { coverage } : {}),
            rows: verified.rows,
            presentationGroups,
            contacts,
            userContext: session.userContext,
            resultFingerprint,
            ...(engineDocuments
              ? { engine: { documents: engineDocuments, ...(engineExtractions ? { extractions: engineExtractions } : {}) } }
              : {}),
          },
        })
      );
    } catch (err) {
      // D-104 (F-04): never a success answer for a result that reload, chat, compare and
      // export can't find
      logFailure(requestId, "extract.persist", err);
      return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true });
    }
    return NextResponse.json({
      ...verified,
      // the first view goes through the same read-back gate as a reload (GET /api/results,
      // /api/jobs): a family name, level or value the session's own page text can't prove is
      // shown the same way on both (owner §4 #67)
      ...(engineDocuments ? { engine: { documents: confirmSavedEngineDocuments(engineDocuments, session.documents) } } : {}),
      resultFingerprint,
      ...(verified.plans ? { plans: verified.plans.map((plan) => ({ ...plan, sources: plan.sources.map(withEvidenceId) })) } : {}),
      presentationGroups,
      ...(coverage ? { coverage } : {}),
      rows: rendered.rows.map((row) => ({
        ...row,
        values: row.values.map((value) => ({
          ...value,
          evidence: value.evidence.map(withEvidenceId),
        })),
        ...(row.withheld ? { withheld: row.withheld.map(withEvidenceId) } : {}),
      })),
      contacts,
    });
  } catch (err) {
    logFailure(requestId, "extract", err);
    if (err instanceof EngineError && err.code === "ENGINE_TIMEOUT") {
      // the explicit deadline matching the engine's own limit: say so plainly
      return errorResponse("DEPENDENCY_UNAVAILABLE", 504, {
        requestId,
        retryable: true,
        message: `Reading took longer than ${ENGINE_LIMIT_S / 60} minutes, so it was stopped. Nothing was saved. Please try again, or read fewer or shorter documents at a time.`,
      });
    }
    const message = err instanceof Error ? err.message : "Extraction failed";
    const status = message.startsWith("LLM") ? 503 : 500;
    // Contract: fixed public message only — raw provider text stays server-side.
    return errorResponse(
      status === 503 ? "PROVIDER_UNAVAILABLE" : "EXTRACTION_FAILED",
      status,
      { requestId, retryable: status === 503 }
    );
  }
}

/** Register every engine quote as session evidence so the viewer can open the
 *  cited page with the exact printed words highlighted (fail-closed there). */
function registerEngineEvidence(sessionId: string, documents: V2Document[]): V2Document[] {
  const entries = documents.flatMap((d) =>
    d.facts.map((f) => ({ documentId: d.documentId, page: f.page, quote: f.quote })),
  );
  registerEvidence(sessionId, entries);
  return documents.map((d) => ({
    ...d,
    facts: d.facts.map((f) => ({
      ...f,
      evidenceId: evidenceIdFor(d.documentId, f.page, f.quote),
    })),
  }));
}
