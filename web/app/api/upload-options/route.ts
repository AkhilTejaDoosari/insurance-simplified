// GET /api/upload-options: what the upload screen may offer on this deployment (owner order
// 2026-12-04, live demo). `cloudUploads`: whether a consented upload can be read by a cloud
// model here; the consent checkbox is shown only when it is true, and a hidden checkbox
// never sends consent. A deployment setting, not session data: no capability needed, no
// document or session is read. Fail closed (app/lib/engine/meta.ts): any doubt is false.

import { NextResponse } from "next/server";
import { uploadOptions } from "@/app/lib/engine/meta";

export const dynamic = "force-dynamic";

export async function GET() {
  const options = await uploadOptions();
  // { cloudUploads, uploadJudge } when an upload can reach a model (#44: the consent text
  // names the judge); otherwise exactly { cloudUploads: false }, as before, plus `undecided`
  // while the engine sleeps (002 US2)
  return NextResponse.json(
    options.cloudUploads ? options : { cloudUploads: false, ...(options.undecided ? { undecided: true } : {}) },
    {
      headers: { "cache-control": "no-store" },
    },
  );
}
