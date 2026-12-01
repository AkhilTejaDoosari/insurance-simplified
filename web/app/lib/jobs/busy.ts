// A background read stopped by the daily spend cap (P8): the job ends as failed with this
// code, and the reading screen says "busy, try again later" instead of "couldn't be read".
// Client-safe (no node: imports): the reading screen imports it.

import { BUSY_MESSAGE } from "@/app/lib/ops/spend-cap";

/** extraction_jobs.error_code of a job the spend cap stopped before a paid read. */
export const JOB_BUSY_CODE = "spend_cap_busy";

/** What the reading screen says when every job ended and none has a result. */
export function readingEndedMessage(jobs: readonly { status: string; errorCode: string | null }[]): string {
  if (jobs.some((j) => j.status === "failed" && j.errorCode === JOB_BUSY_CODE)) return BUSY_MESSAGE;
  if (jobs.length && jobs.every((j) => j.status === "cancelled")) return "Reading was cancelled. Choose files to start again.";
  return "None of your documents could be read. Please try again.";
}
