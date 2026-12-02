/**
 * Owner §4 #67 (2026-12-02): the first view (POST /api/extract) and a reload (GET
 * /api/results) name a plan family the same way. Both go through the read-back gate: a
 * printed name the session's own page text proves is shown on both; one it can't re-prove
 * (here the page text glues "Advantage" to the next word, as pdf.js does on a real brochure)
 * is "Plan in <file>" on both. Invented documents only.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { postToEngine } from "@/app/lib/engine/http";

vi.mock("@/app/lib/engine/http", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/engine/http")>()),
  postToEngine: vi.fn(),
}));

import { POST as extract } from "@/app/api/extract/route";
import { GET as results } from "@/app/api/results/[sessionId]/route";
import { createSession, deleteSession, saveDocumentFile, SESSION_CAPABILITY_COOKIE, type SessionDocument } from "@/app/lib/session";
import { deleteComparisonResult } from "@/app/lib/comparison-result-db";
import { planFamilyName } from "@/app/lib/engine/plan-family";
import type { V2Document } from "@/app/lib/engine/client";

const PAGES = {
  proven: ["Zeta Care Plus\nStudent health plan", "Deductible $250 per Policy Year"],
  glued: ["Made-Up\nAdvantageInsurance for students", "Deductible $300 per Policy Year"],
  spaced: ["Z E T A  T R A V E L\nVisitors plan", "Deductible $100 per Policy Year"],
};
const NAMES: Record<keyof typeof PAGES, string> = { proven: "Zeta Care Plus", glued: "Made-Up Advantage", spaced: "ZETA TRAVEL" };

const extraction = (key: keyof typeof PAGES) => ({
  document_sha256: key.padEnd(64, "0").replace(/[^0-9a-f]/g, "a"),
  pages: 2,
  parser: { name: "opendataloader", version: "t" },
  facts: [],
  printed: {},
  model_calls: 0,
  plan_family: {
    id: `fam-${key}`,
    name: NAMES[key],
    name_source: "document",
    rule: "title_block",
    evidence: [{ page: 1, quote: NAMES[key] }],
  },
});

const created: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.mocked(postToEngine).mockReset();
  for (const id of created.splice(0)) {
    await deleteComparisonResult(id).catch(() => undefined);
    deleteSession(id);
  }
});

async function firstViewAndReload(keys: (keyof typeof PAGES)[]) {
  vi.stubEnv("ENGINE_URL", "http://engine:8000/");
  vi.stubEnv("ENGINE_SERVICE_TOKEN", "made-up-token");
  vi.stubEnv("LLM_BASE_URL", "");
  vi.stubEnv("LLM_API_KEY", "");
  const docs: SessionDocument[] = keys.map((k) => ({ documentId: `doc-${k}`, filename: `${k}.pdf`, pageCount: 2, pages: PAGES[k] }));
  const { session, capability } = createSession(docs, {});
  created.push(session.sessionId);
  for (const d of docs) saveDocumentFile(session.sessionId, d.documentId, new Uint8Array([37, 80, 68, 70]));
  vi.mocked(postToEngine).mockImplementation(async (url: string) => {
    const key = new URL(url).searchParams.get("plan_id")!.replace("doc-", "") as keyof typeof PAGES;
    return { status: 200, json: async () => extraction(key) } as never;
  });
  const cookie = `${SESSION_CAPABILITY_COOKIE}=${capability}`;
  const first = await extract(
    new NextRequest("http://localhost/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ sessionId: session.sessionId }),
    }),
  );
  expect(first.status).toBe(200);
  const reload = await results(new NextRequest(`http://localhost/api/results/${session.sessionId}`, { headers: { cookie } }), {
    params: Promise.resolve({ sessionId: session.sessionId }),
  });
  expect(reload.status).toBe(200);
  const names = async (res: Response) =>
    ((await res.json()).engine.documents as V2Document[]).map((d) => planFamilyName(d));
  return { first: await names(first), reload: await names(reload) };
}

describe("first view and reload agree on the plan family name (owner #67)", () => {
  it("a name the page text proves is the document's own on both", async () => {
    const { first, reload } = await firstViewAndReload(["proven", "spaced"]);
    expect(first).toEqual(reload);
    expect(first).toEqual([
      { name: "Zeta Care Plus", from: "document", page: 1 },
      { name: "ZETA TRAVEL", from: "document", page: 1 }, // letter-spaced title, owner #40 c
    ]);
  });

  it('a name the page text can\'t re-prove is "Plan in <file>" on both, never the name on one of them', async () => {
    const { first, reload } = await firstViewAndReload(["glued", "proven"]);
    expect(first).toEqual(reload);
    expect(first[0]).toEqual({ name: "Plan in glued.pdf", from: "file" });
    expect(JSON.stringify(first)).not.toContain("Made-Up Advantage");
  });
});
