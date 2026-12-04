// Engine worker: the PDF of a job it holds the lease for (bytes as uploaded). Streamed
// (owner §4 #68): a function response holds at most 4.5 MB unless it is streamed
// (https://vercel.com/docs/functions/limitations#request-body-size) and a plan PDF can be
// 20 MB; the session's stored object (scope checked first) is passed on without holding
// the whole file, the instance cache is the fallback.
import { NextRequest, NextResponse } from "next/server";
import { errorResponse, logFailure, newRequestId } from "@/app/lib/api-errors";
import { RUNNING, jobStore } from "@/app/lib/jobs/store";
import { WORKER, serviceTokenError } from "@/app/lib/jobs/service-auth";
import { loadSession } from "@/app/lib/session-store";
import { readDocumentFile } from "@/app/lib/session";
import { bytesStream, getDocumentStream } from "@/app/lib/storage/objects";

export async function GET(request: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  const denied = serviceTokenError(request);
  if (denied) return denied;
  const requestId = newRequestId();
  const { jobId } = await params;
  const worker = request.nextUrl.searchParams.get("worker") ?? "";
  if (!WORKER.test(worker)) return errorResponse("VALIDATION_ERROR", 400, { requestId, message: "worker required" });
  try {
    const job = await jobStore().get(jobId);
    // only the lease holder of a running job gets the document
    if (!job || job.leaseOwner !== worker || !RUNNING.includes(job.status))
      return errorResponse("STATE_CONFLICT", 409, { requestId, message: "Not this worker's job." });
    const session = await loadSession(job.sessionId);
    if (!session) return errorResponse("NOT_FOUND", 404, { requestId, message: "Unknown session" });
    const doc = session.documents.find((d) => d.documentId === job.documentId);
    if (!doc) return errorResponse("NOT_FOUND", 404, { requestId, message: "Unknown document" });
    let body: ReadableStream<Uint8Array> | undefined;
    if (doc.objectKey) {
      try {
        body = await getDocumentStream(job.sessionId, doc.objectKey);
      } catch {
        body = undefined;
      }
    }
    if (!body) {
      const local = readDocumentFile(job.sessionId, job.documentId);
      if (local) body = bytesStream(new Uint8Array(local));
    }
    if (!body) return errorResponse("NOT_FOUND", 404, { requestId, message: "Unknown document" });
    return new NextResponse(body, {
      headers: { "content-type": "application/pdf", "cache-control": "no-store" },
    });
  } catch (err) {
    logFailure(requestId, "jobs.document", err);
    return errorResponse("DEPENDENCY_UNAVAILABLE", 503, { requestId, retryable: true });
  }
}
