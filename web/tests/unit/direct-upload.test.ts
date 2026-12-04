/**
 * Owner §4 #68: a PDF larger than a function request body (Vercel: 4.5 MB) goes straight to
 * Storage. These are the checks that run before any byte is stored ("start") and the
 * browser's choice of path; the stored bytes are checked again at "finish" (real-stack
 * test: tests/integration/upload-direct.db.test.ts). Invented files only.
 */
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { checkDeclaredFiles } from "@/app/lib/ingestion/direct-upload";
import { MAX_FILE_BYTES, MAX_FORM_UPLOAD_BYTES } from "@/app/lib/ingestion/limits";
import { REASONS } from "@/app/demo/lib/pdf-check";
import { uploadFiles } from "@/app/demo/lib/upload-files";
import { POST } from "@/app/api/upload/route";

const sha = (c: string) => c.repeat(64);
const file = (name: string, size: number, s = sha("a")) => ({ name, size, sha256: s, type: "application/pdf" });

describe("direct upload start: count, type, size and duplicates before anything is stored", () => {
  it("1 to 5 files", () => {
    expect(checkDeclaredFiles([]).countError).toMatch(/Upload 1–5 PDF documents \(received 0\)/);
    expect(checkDeclaredFiles([1, 2, 3, 4, 5, 6].map((i) => file(`p${i}.pdf`, 10, sha(String(i))))).countError).toMatch(/received 6/);
    expect(checkDeclaredFiles([file("a.pdf", 10)])).toEqual({ failures: [] });
  });

  it("type, size (0, over the limit, not a whole number) and duplicate bytes are refused per file", () => {
    expect(
      checkDeclaredFiles([
        { name: "notes.txt", size: 10, sha256: sha("1"), type: "text/plain" },
        file("empty.pdf", 0, sha("2")),
        file("huge.pdf", MAX_FILE_BYTES + 1, sha("3")),
        file("half.pdf", 10.5, sha("4")),
        file("bad-hash.pdf", 10, "not-a-hash"),
      ]).failures,
    ).toEqual([
      { filename: "notes.txt", reason: REASONS.type },
      { filename: "empty.pdf", reason: REASONS.size },
      { filename: "huge.pdf", reason: REASONS.size },
      { filename: "half.pdf", reason: REASONS.size },
      { filename: "bad-hash.pdf", reason: REASONS.type },
    ]);
    expect(
      checkDeclaredFiles([file("one.pdf", 10, sha("5")), file("same-bytes.pdf", 10, sha("5")), file("max.pdf", MAX_FILE_BYTES, sha("6"))]).failures,
    ).toEqual([{ filename: "same-bytes.pdf", reason: REASONS.duplicate }]);
  });

  it("the route refuses a bad start with 400/422 before it needs any storage", async () => {
    const post = (body: unknown) =>
      POST(new NextRequest("http://localhost/api/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    expect((await post({ step: "start", files: [] })).status).toBe(400);
    expect((await post({ step: "nope" })).status).toBe(400);
    const res = await post({ step: "start", files: [file("a.pdf", 10), file("b.pdf", 10)] });
    expect(res.status).toBe(422);
    expect((await res.json()).failures).toEqual([{ filename: "b.pdf", reason: REASONS.duplicate }]);
  });

  it("finish needs the session capability before anything is read", async () => {
    const res = await POST(
      new NextRequest("http://localhost/api/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ step: "finish", sessionId: "sess-made-up" }),
      }),
    );
    expect(res.status).toBe(401);
  });
});

describe("the browser picks the path by size", () => {
  const pdf = (name: string, size: number) => new File([new Uint8Array(size)], name, { type: "application/pdf" });

  it("a set up to the form limit is one form POST, as before", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ sessionId: "s1" }), { status: 201 }));
    const up = await uploadFiles([pdf("a.pdf", MAX_FORM_UPLOAD_BYTES)], f as unknown as typeof fetch);
    expect(up).toMatchObject({ ok: true, status: 201 });
    expect(f).toHaveBeenCalledTimes(1);
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].body).toBeInstanceOf(FormData);
  });

  it("a larger set: start, one PUT per file straight to its URL (no cookie), then finish", async () => {
    const calls: [string, RequestInit][] = [];
    const f = vi.fn(async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      if (url !== "/api/upload") return new Response("{}", { status: 200 });
      const body = JSON.parse(String(init.body));
      return body.step === "start"
        ? new Response(JSON.stringify({ sessionId: "s1", uploads: [{ url: "https://storage.example/u1?token=t" }, { url: "https://storage.example/u2?token=t" }] }))
        : new Response(JSON.stringify({ sessionId: "s1", documents: [] }), { status: 201 });
    });
    const files = [pdf("big.pdf", MAX_FORM_UPLOAD_BYTES), pdf("small.pdf", 10)];
    const up = await uploadFiles(files, f as unknown as typeof fetch);
    expect(up).toMatchObject({ ok: true, status: 201 });
    const start = JSON.parse(String(calls[0][1].body));
    expect(start.step).toBe("start");
    expect(start.files.map((x: { name: string; size: number }) => [x.name, x.size])).toEqual([
      ["big.pdf", MAX_FORM_UPLOAD_BYTES],
      ["small.pdf", 10],
    ]);
    // sha256 of 10 zero bytes, computed in the browser
    expect(start.files[1].sha256).toBe("01d448afd928065458cf670b60f5a594d735af0172c8d67f22a81680132681ca");
    const puts = calls.filter(([, i]) => i.method === "PUT");
    expect(puts.map(([u]) => u)).toEqual(["https://storage.example/u1?token=t", "https://storage.example/u2?token=t"]);
    for (const [, i] of puts) expect(i.credentials).toBe("omit");
    expect(JSON.parse(String(calls.at(-1)![1].body))).toEqual({ step: "finish", sessionId: "s1" });
  });

  it("a refused start is the answer: nothing is sent to Storage", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ failures: [{ filename: "big.pdf", reason: "x" }] }), { status: 422 }));
    const up = await uploadFiles([pdf("big.pdf", MAX_FORM_UPLOAD_BYTES + 1)], f as unknown as typeof fetch);
    expect(up.status).toBe(422);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
