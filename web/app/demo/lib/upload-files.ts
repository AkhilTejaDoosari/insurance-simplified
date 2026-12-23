/**
 * Send the chosen PDFs to the server (owner §4 #68). A set small enough for one function
 * request body goes as one form to POST /api/upload, as before. A larger set goes straight
 * to Storage: "start" (the server checks what it can without the bytes and returns a
 * one-time upload URL per file), one PUT per file to its URL, then "finish" (the server
 * reads the stored bytes back and runs every check). "finish" is always asked, even after a
 * failed PUT, so the server refuses the set and deletes what arrived.
 */
import { MAX_FORM_UPLOAD_BYTES } from "@/app/lib/ingestion/limits";

export interface UploadAnswer {
  ok: boolean;
  status: number;
  body: unknown;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function answer(res: Response): Promise<UploadAnswer> {
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) };
}

export async function uploadFiles(files: File[], fetchImpl: typeof fetch = fetch): Promise<UploadAnswer> {
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total <= MAX_FORM_UPLOAD_BYTES) {
    const form = new FormData();
    for (const f of files) form.append("documents", f);
    return answer(await fetchImpl("/api/upload", { method: "POST", body: form, credentials: "include" }));
  }
  const declared = await Promise.all(
    files.map(async (f) => ({
      name: f.name,
      size: f.size,
      type: f.type,
      sha256: hex(await crypto.subtle.digest("SHA-256", await f.arrayBuffer())),
    })),
  );
  const start = await answer(
    await fetchImpl("/api/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ step: "start", files: declared }),
    }),
  );
  const started = start.body as { sessionId?: string; uploads?: { url: string; headers?: Record<string, string> }[] } | null;
  if (!start.ok || !started?.sessionId || started.uploads?.length !== files.length) return start;
  // straight to Storage: no cookie and no app header goes with the file
  await Promise.all(
    files.map((f, i) =>
      fetchImpl(started.uploads![i].url, {
        method: "PUT",
        // S3 signs these headers into the address and refuses the file without them
        headers: started.uploads![i].headers ?? { "content-type": "application/pdf" },
        body: f,
        credentials: "omit",
      }).catch(() => null),
    ),
  );
  return answer(
    await fetchImpl("/api/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ step: "finish", sessionId: started.sessionId }),
    }),
  );
}
