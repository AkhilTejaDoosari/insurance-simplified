// POST /api/chat on V2 data (WP10): session scope first, the saved engine facts through the
// read-back gate (TB-3), evidence ids minted and registered here. Invented documents only.
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/chat/route";
import { createSession, deleteSession, getEvidenceRecord, SESSION_CAPABILITY_COOKIE, type SessionDocument } from "@/app/lib/session";
import { deleteComparisonResult, documentFingerprint, saveComparisonResult } from "@/app/lib/comparison-result-db";
import type { V2Document } from "@/app/lib/engine/client";
import { ALPHA, ALPHA_PAGES, BETA, BETA_PAGES } from "./chat-fixtures";

const created: string[] = [];
afterEach(async () => {
  for (const id of created.splice(0)) {
    deleteSession(id);
    await deleteComparisonResult(id).catch(() => undefined);
  }
});

const sessionDoc = (d: V2Document, pages: string[]): SessionDocument => ({
  documentId: d.documentId,
  filename: d.filename,
  pageCount: pages.length,
  pages,
});

async function seed(engine: V2Document[] | null = [ALPHA, BETA]) {
  const docs = [sessionDoc(ALPHA, ALPHA_PAGES), sessionDoc(BETA, BETA_PAGES)];
  const { session, capability } = createSession(docs, {});
  created.push(session.sessionId);
  if (engine)
    await saveComparisonResult({
      sessionId: session.sessionId,
      documentFingerprint: documentFingerprint(docs),
      payload: { schemaVersion: "v1", factListVersion: "engine-v2", documents: [], rows: [], userContext: {}, engine: { documents: engine } },
    });
  return { sessionId: session.sessionId, capability };
}

function ask(sessionId: string, capability: string | null, body: Record<string, unknown>) {
  return POST(
    new NextRequest("http://localhost/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(capability ? { cookie: `${SESSION_CAPABILITY_COOKIE}=${capability}` } : {}),
      },
      body: JSON.stringify({ sessionId, ...body }),
    }),
  );
}

describe("POST /api/chat (V2)", () => {
  it("answers from the session's saved engine facts with a route tag and page citations", async () => {
    const { sessionId, capability } = await seed();
    const res = await ask(sessionId, capability, { question: "What is the deductible?", planIds: ["d-alpha"] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ schemaVersion: "v2", route: "document_fact", tag: "From your documents" });
    // owner order 2026-12-02: the results screen's own row
    expect(body.text).toContain('Alpha student plan Plan: Deductible: $250 per year - the document says "$250 per Policy Year"');
    expect(body.citations).toHaveLength(1);
    const [c] = body.citations;
    expect(c).toMatchObject({ documentId: "d-alpha", page: 1, quote: "$250 per Policy Year" });
    expect(c.evidenceId).toMatch(/^ev-[0-9a-f]{16}$/);
    // registered for the session's own viewer
    expect(getEvidenceRecord(sessionId, c.evidenceId)).toEqual({ documentId: "d-alpha", page: 1, quote: "$250 per Policy Year" });
  });

  it("requires the session capability before reading anything", async () => {
    const { sessionId } = await seed();
    const none = await ask(sessionId, null, { question: "What is the deductible?" });
    expect([401, 403]).toContain(none.status);
    const other = await seed();
    // another session's capability is not authorization for this one
    const wrong = await ask(sessionId, other.capability, { question: "What is the deductible?" });
    expect([401, 403]).toContain(wrong.status);
  });

  it("rejects a selection that names a plan outside this session's results", async () => {
    const { sessionId, capability } = await seed();
    const res = await ask(sessionId, capability, { question: "What is the deductible?", planIds: ["d-gamma~1"] });
    expect(res.status).toBe(400);
  });

  it("rejects malformed input", async () => {
    const { sessionId, capability } = await seed();
    expect((await ask(sessionId, capability, { question: "" })).status).toBe(400);
    expect((await ask(sessionId, capability, { question: "x", planIds: "d-alpha" })).status).toBe(400);
  });

  it("409 when the session has no saved results to ask about", async () => {
    const { sessionId, capability } = await seed(null);
    expect((await ask(sessionId, capability, { question: "What is the deductible?" })).status).toBe(409);
  });

  it("409 when the saved result was made for other documents than the session holds now", async () => {
    const docs = [sessionDoc(ALPHA, ALPHA_PAGES)];
    const { session, capability } = createSession(docs, {});
    created.push(session.sessionId);
    const stale = [sessionDoc(ALPHA, ["changed page text", "", ""])];
    await saveComparisonResult({
      sessionId: session.sessionId,
      documentFingerprint: documentFingerprint(stale),
      payload: { schemaVersion: "v1", factListVersion: "engine-v2", documents: [], rows: [], userContext: {}, engine: { documents: [ALPHA] } },
    });
    expect((await ask(session.sessionId, capability, { question: "What is the deductible?" })).status).toBe(409);
  });

  it("the chat path calls no model and fetches nothing", () => {
    for (const rel of ["app/api/chat/route.ts", "app/lib/chat/answer.ts", "app/lib/chat/plans.ts", "app/lib/chat/text.ts", "app/lib/chat/glossary.ts"]) {
      const text = readFileSync(join(__dirname, "..", "..", rel), "utf8");
      expect(text, rel).not.toMatch(/\bfetch\s*\(|completeJson|reservePaidCall|process\.env/);
      // no V1 rows: no RAG answerer, no V1 comparison table, no V1 read-back in the chat path
      expect(text, rel).not.toMatch(/lib\/rag\/answer|comparisonTableFromPayload|lib\/evidence\/read-back|resolutionsForCitations/);
    }
  });

  it("answers only the selected plans: no line, plan or citation from an unselected one", async () => {
    const { sessionId, capability } = await seed();
    const body = await (await ask(sessionId, capability, { question: "What is the deductible?", planIds: ["d-beta~2"] })).json();
    expect(body.planIds).toEqual(["d-beta~2"]);
    expect(body.citations.every((c: { documentId: string }) => c.documentId === "d-beta")).toBe(true);
    expect(body.text).not.toContain("Alpha");
    expect(body.text).not.toContain("$100");
  });

  it("an unknown or unsafe session id is refused before anything is read", async () => {
    const { capability } = await seed();
    for (const id of ["../etc", "nope-unknown-session"]) {
      const res = await ask(id, capability, { question: "What is the deductible?" });
      expect([401, 403, 404]).toContain(res.status);
    }
  });

  it("TB-3: a saved value altered after issue is couldn't confirm in chat, never the altered value", async () => {
    const { sessionId, capability } = await seed();
    const path = join(tmpdir(), "insurance-simplified-sessions", `${sessionId}.result.json`);
    const record = JSON.parse(readFileSync(path, "utf8"));
    const f = record.payload.engine.documents[0].facts[0];
    f.value = { ...f.value, number: 25 };
    f.quote = "$25 per Policy Year";
    writeFileSync(path, JSON.stringify(record));
    const res = await ask(sessionId, capability, { question: "What is the deductible?", planIds: ["d-alpha"] });
    const body = await res.json();
    expect(body.text).toContain("Couldn't confirm - check page 1");
    expect(body.text).not.toContain("$25");
    expect(body.factIds).toEqual([]);
  });

  it("names the level and never answers from another level's column (D-049)", async () => {
    const { sessionId, capability } = await seed();
    const res = await ask(sessionId, capability, { question: "What is the Gold deductible?" });
    const body = await res.json();
    expect(body.planIds).toEqual(["d-beta~2"]);
    // owner order 2026-12-02: the results screen's own row (its label and value)
    expect(body.text).toContain('Beta travel plan Gold: Deductible: $50 per period of coverage - the document says "$50 per Period of Coverage"');
    expect(body.text).not.toContain("$100");
  });
});
