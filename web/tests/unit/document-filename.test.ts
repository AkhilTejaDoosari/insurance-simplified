// The original PDF opens whatever its file name is (audit 2026-12-26): a curly apostrophe or a long
// dash in the name made the whole answer fail.
import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/document/[sessionId]/[documentId]/[filename]/route";
import { createSession, deleteSession, saveDocumentFile, SESSION_CAPABILITY_COOKIE } from "@/app/lib/session";

const made: string[] = [];
afterEach(() => made.splice(0).forEach(deleteSession));

describe("GET /api/document", () => {
  it.each([
    ["Plan.pdf", "Plan.pdf"],
    ["Sam\u2019s Plan \u2013 2026.pdf", "Sam_s Plan _ 2026.pdf"],
    ["R\u00e9sum\u00e9 \u8ba1\u5212.pdf", "R_sum_ __.pdf"],
    ["half \ud83d.pdf", "half _.pdf"],
    ['a"b\\c\r\nx: y%41.pdf', "a_b_c__x: y_41.pdf"],
  ])("opens %j", async (filename, plain) => {
    const { session, capability } = createSession([{ documentId: "doc-1", filename, pageCount: 1, pages: ["A"] }], {});
    made.push(session.sessionId);
    saveDocumentFile(session.sessionId, "doc-1", new TextEncoder().encode("%PDF-made-up"));
    const res = await GET(
      new NextRequest("http://localhost/api/document/x/doc-1/x.pdf", { headers: { cookie: `${SESSION_CAPABILITY_COOKIE}=${capability}` } }),
      { params: Promise.resolve({ sessionId: session.sessionId, documentId: "doc-1" }) },
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("%PDF-made-up");
    const header = res.headers.get("content-disposition")!;
    expect(header.startsWith(`inline; filename="${plain}"; filename*=UTF-8''`)).toBe(true);
    expect(decodeURIComponent(header.split("UTF-8''")[1])).toBe(filename.toWellFormed());
  });
});

describe("a PDF link opened after its session ended", () => {
  const open = (accept: string) =>
    GET(new NextRequest("http://localhost/api/document/x/doc-1/x.pdf", { headers: { accept } }), {
      params: Promise.resolve({ sessionId: "ended", documentId: "doc-1" }),
    });
  it("in a browser tab it is a plain sentence, still refused", async () => {
    const res = await open("text/html,application/xhtml+xml,*/*;q=0.8");
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(await res.text()).toBe("This session has ended or can't be opened here. Please upload your documents again.");
  });
  it("the app's own requests keep the JSON answer", async () => {
    const res = await open("*/*");
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("SESSION_AUTH_REQUIRED");
  });
});
