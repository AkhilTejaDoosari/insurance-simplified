/**
 * F-06 (evidence-integrity audit 2026-12-11): a VERIFIED value is never shown without the
 * material condition the engine verified with it (EC-4, DOM-10). Read-back may not drop a
 * condition it cannot re-confirm and keep the value verified.
 *
 * Invariant checked on every surface (first view, reload, comparison, chat, export): a
 * fact whose stored condition cannot be re-confirmed is either
 *   - no longer verified (couldn't confirm, with its page), or
 *   - still verified AND its condition is shown with it.
 * Two cases: (A) the condition is printed on another page of the document (a footnote);
 * (B) the stored condition text was tampered with and is printed nowhere.
 *
 * Expected to FAIL on 900071d (lineWordsPrinted drops the condition, the value stays
 * verified). Invented plans only: no real document text.
 */
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getDocumentProxy, extractText } from "unpdf";
import { postToEngine } from "@/app/lib/engine/http";

vi.mock("@/app/lib/engine/http", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/engine/http")>()),
  postToEngine: vi.fn(),
}));

import { GET as getResults } from "@/app/api/results/[sessionId]/route";
import { POST as postCompare } from "@/app/api/compare/route";
import { POST as postChat } from "@/app/api/chat/route";
import { confirmSavedEngineDocuments, tableFromEngineDocuments } from "@/app/lib/engine/read-back";
import type { Extraction, V2Document, V2Fact } from "@/app/lib/engine/client";
import type { CompareView } from "@/app/lib/engine/compare-view";
import { bundleFromComparison, bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { demoModel } from "@/app/demo/lib/demo-logic";
import { Cell, DemoContext } from "@/app/demo/components/shared";
import { buildReportPdf } from "@/app/lib/report/pdf";
import { createSession, deleteSession, SESSION_CAPABILITY_COOKIE, type SessionDocument } from "@/app/lib/session";
import { deleteComparisonResult, documentFingerprint, saveComparisonResult } from "@/app/lib/comparison-result-db";
import type { components } from "@/app/lib/engine/contract.gen";

(globalThis as { React?: typeof React }).React ??= React;

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
// Case A's limit is printed only on page 3 (a footnote page); case B's stored condition
// ("no visit limit") was edited at rest: the page prints "limited to 6 visits".
const PAGES_A = [
  "Made-Up Student Care",
  "Specialist visit $40 copay per visit\nPhysical therapy $25 copay per visit\nPrimary care visit $20 copay per visit, limited to 10 visits per Policy Year",
  "Specialist visits are limited to 12 visits per Policy Year. Physical therapy is limited to 6 visits per Policy Year.",
];
const PAGES_B = ["Other Plan", "Specialist visit $50 copay per visit\nPhysical therapy $30 copay per visit"];
const COND_A = "limited to 12 visits per Policy Year";
const COND_B = "no visit limit";

const perVisit = (n: string) =>
  ({ kind: "amount", number: n, currency: "USD", text: null, basis: "per_visit", year_kind: null, counts_toward_deductible: null }) as V2Fact["value"];
const vf = (o: Partial<V2Fact> & Pick<V2Fact, "id" | "label" | "quote" | "page">): V2Fact => ({
  column: "",
  state: "verified",
  categoryKey: null,
  value: null,
  ...o,
});
const CATS = [
  { key: "spec", name: "Specialist visit", tier: 1, order: 1, explain: "Seeing a specialist." },
  { key: "pt", name: "Physical therapy", tier: 2, order: 2, explain: "Rehabilitation." },
  { key: "doc", name: "Primary care visit", tier: 1, order: 3, explain: "Your own doctor." },
];
const FACT_A = vf({ id: "a-spec", label: "Specialist visit", quote: "$40 copay per visit", page: 2, categoryKey: "spec", value: perVisit("40"), conditions: [COND_A], plainChecked: true });
const FACT_B = vf({ id: "a-pt", label: "Physical therapy", quote: "$25 copay per visit", page: 2, categoryKey: "pt", value: perVisit("25"), conditions: [COND_B], plainChecked: true });
const COND_C = "limited to 10 visits per Policy Year"; // control: printed on the evidence page
const FACT_C = vf({ id: "a-doc", label: "Primary care visit", quote: "$20 copay per visit", page: 2, categoryKey: "doc", value: perVisit("20"), conditions: [COND_C], plainChecked: true });
const DOC_A: V2Document = {
  documentId: "da", filename: "made-up-a.pdf", pages: 3, facts: [FACT_A, FACT_B, FACT_C],
  openItems: [], categories: CATS, categorySearch: {}, checksIncomplete: false,
};
const DOC_B: V2Document = {
  documentId: "db", filename: "made-up-b.pdf", pages: 2,
  facts: [
    vf({ id: "b-spec", label: "Specialist visit", quote: "$50 copay per visit", page: 2, categoryKey: "spec", value: perVisit("50") }),
    vf({ id: "b-pt", label: "Physical therapy", quote: "$30 copay per visit", page: 2, categoryKey: "pt", value: perVisit("30") }),
  ],
  openItems: [], categories: CATS, categorySearch: {}, checksIncomplete: false,
};
const ex = (sha: string, pages: number): Extraction =>
  ({ document_sha256: sha, pages, parser: { name: "made-up", version: "t" }, facts: [], plan_levels: [] }) as unknown as Extraction;
const EXTRACTIONS: Record<string, Extraction> = { da: ex(SHA_A, 3), db: ex(SHA_B, 2) };
const SESSION_DOCS: SessionDocument[] = [
  { documentId: "da", filename: DOC_A.filename, pageCount: 3, pages: PAGES_A, sha256: SHA_A },
  { documentId: "db", filename: DOC_B.filename, pageCount: 2, pages: PAGES_B, sha256: SHA_B },
];

/** The invariant, for one shown fact: not verified, or verified with its condition in view. */
function holds(state: string | undefined, shownText: string, condition: string): boolean {
  return state !== "verified" && state !== "v" ? true : shownText.toLowerCase().includes(condition.toLowerCase());
}

/** What the results card (`Cell`) renders for a plan's category, as text. */
function cardText(docs: V2Document[], planId: string, key: string, compare?: CompareView): { state?: string; text: string } {
  const M = demoModel(compare ? bundleFromComparison(docs, compare) : bundleFromEngine(docs));
  const c = M.F(planId, key);
  expect(c, `no card for ${planId}/${key}`).toBeDefined();
  const value = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
  const html = renderToStaticMarkup(createElement(DemoContext.Provider, { value }, createElement(Cell, { id: planId, k: key })));
  return { state: c?.s, text: html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/\s+/g, " ") };
}

const created: string[] = [];
afterEach(async () => {
  vi.mocked(postToEngine).mockReset();
  vi.unstubAllEnvs();
  for (const id of created.splice(0)) {
    deleteSession(id);
    await deleteComparisonResult(id).catch(() => undefined);
  }
});

async function seed() {
  const { session, capability } = createSession(SESSION_DOCS, {});
  created.push(session.sessionId);
  await saveComparisonResult({
    sessionId: session.sessionId,
    documentFingerprint: documentFingerprint(SESSION_DOCS),
    payload: {
      schemaVersion: "v1", factListVersion: "engine-v2", documents: [], rows: [], userContext: {},
      engine: { documents: [DOC_A, DOC_B], extractions: EXTRACTIONS },
    },
  });
  return { sessionId: session.sessionId, capability };
}
const cookie = (capability: string) => ({ cookie: `${SESSION_CAPABILITY_COOKIE}=${capability}` });

const CASES = [
  { name: "A: condition printed on another page", key: "spec", id: "a-spec", condition: COND_A, value: "$40" },
  { name: "B: tampered condition text", key: "pt", id: "a-pt", condition: COND_B, value: "$25" },
] as const;

describe("F-06 control: a condition printed on the evidence page survives (the test can pass)", () => {
  it("first view shows the value with its condition in the checked line", () => {
    const docs = confirmSavedEngineDocuments([DOC_A, DOC_B], SESSION_DOCS);
    const card = cardText(docs, "da", "doc");
    expect(card.state).toBe("v");
    expect(card.text.toLowerCase()).toContain(COND_C.toLowerCase());
  });
});

describe("F-06: a verified value never loses its condition at read-back", () => {
  for (const c of CASES) {
    it(`first view (confirmSavedEngineDocuments, as /api/extract and /api/jobs call it) - ${c.name}`, () => {
      const docs = confirmSavedEngineDocuments([DOC_A, DOC_B], SESSION_DOCS);
      const f = docs[0].facts.find((x) => x.id === c.id)!;
      const card = cardText(docs, "da", c.key);
      expect({ state: f.state, conditions: f.conditions ?? [], card }).toSatisfy(() => holds(card.state, card.text, c.condition));
    });

    it(`reload (GET /api/results) - ${c.name}`, async () => {
      const { sessionId, capability } = await seed();
      const res = await getResults(new NextRequest(`http://localhost/api/results/${sessionId}`, { headers: cookie(capability) }), {
        params: Promise.resolve({ sessionId }),
      });
      expect(res.status).toBe(200);
      const docs = (await res.json()).engine.documents as V2Document[];
      const card = cardText(docs, "da", c.key);
      expect(card).toSatisfy(() => holds(card.state, card.text, c.condition));
    });

    it(`comparison (POST /api/compare, engine mocked) - ${c.name}`, async () => {
      vi.stubEnv("ENGINE_URL", "http://engine:8000/");
      vi.stubEnv("ENGINE_SERVICE_TOKEN", "made-up-token");
      const { sessionId, capability } = await seed();
      const prov = { parser: { name: "made-up", version: "t" }, created_at: "2026-12-02T00:00:00Z" };
      type Cell = components["schemas"]["Fact"];
      const cell = (planId: string, id: string): Cell =>
        ({ id, plan_id: planId, benefit_label: c.key, state: "verified", provenance: prov }) as unknown as Cell;
      vi.mocked(postToEngine).mockResolvedValueOnce({
        status: 200,
        json: async () => ({
          plan_ids: ["p1", "p2"],
          rows: [{ key: `row-${c.key}`, label: c.key, category_key: c.key, group: "must_know", weight: 3, section: "in_all", cells: { p1: cell("p1", c.id), p2: cell("p2", `b-${c.key}`) }, markers: [] }],
        }),
      } as never);
      const res = await postCompare(
        new NextRequest("http://localhost/api/compare", {
          method: "POST",
          headers: { "content-type": "application/json", ...cookie(capability) },
          body: JSON.stringify({ sessionId, planIds: ["da", "db"] }),
        }),
      );
      expect(res.status).toBe(200);
      const view = (await res.json()).comparison as CompareView;
      const cellView = view.rows[0].cells.da;
      const shown = cellView.kind === "fact" ? cellView.fact : null;
      const docs = confirmSavedEngineDocuments([DOC_A, DOC_B], SESSION_DOCS);
      const card = cardText(docs, "da", `row-${c.key}`, view);
      expect(card.state).toBeDefined(); // the cell is rendered (never a vacuous pass)
      expect({ cellState: shown?.state, card }).toSatisfy(() => holds(card.state, card.text, c.condition));
    });

    it(`chat (POST /api/chat) - ${c.name}`, async () => {
      const { sessionId, capability } = await seed();
      const question = c.key === "spec" ? "How much is a specialist visit?" : "How much is physical therapy?";
      const res = await postChat(
        new NextRequest("http://localhost/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json", ...cookie(capability) },
          body: JSON.stringify({ sessionId, question, planIds: ["da"] }),
        }),
      );
      expect(res.status).toBe(200);
      // the answer's own words (not the citation's printed quote) state the value as from
      // the document only together with its condition
      const text = String((await res.json()).text ?? "");
      const statesValue = text.includes(c.value);
      expect({ statesValue, text: text.slice(0, 600) }).toSatisfy(() => !statesValue || text.toLowerCase().includes(c.condition.toLowerCase()));
    });

    it(`export (tableFromEngineDocuments + buildReportPdf, as /api/export does) - ${c.name}`, async () => {
      const table = tableFromEngineDocuments(SESSION_DOCS, confirmSavedEngineDocuments([DOC_A, DOC_B], SESSION_DOCS));
      const row = table.rows.find((r) => r.values.some((v) => v.documentId === "da" && v.display.includes(c.value)));
      const pdf = await buildReportPdf({ table, userContext: {}, selection: { planIds: ["da", "db"], tiers: {}, legacyTiersByDocument: {} } as never, contacts: [] } as never);
      const proxy = await getDocumentProxy(pdf);
      const { text } = await extractText(proxy, { mergePages: true });
      const pdfText = (Array.isArray(text) ? text.join(" ") : text).replace(/\s+/g, " ");
      const verified = row?.verdict === "SUPPORTED" && pdfText.includes(c.value);
      expect({ verdict: row?.verdict, verified }).toSatisfy(() => !verified || pdfText.toLowerCase().includes(c.condition.toLowerCase()));
    });
  }
});

/**
 * Lane E (work order step 4, owner 2026-12-11; AGENTS "Conditions travel with values"): a
 * value that STAYS verified after read-back - its condition IS printed on its page - is
 * shown WITH that condition on every surface, not only inside a plain line that may be
 * missing. D-104 item 4 left this open: the card showed conditions only inside the checked
 * plain line, chat and export never. Two ways the line goes missing:
 *   C: the engine's judge never checked a line (no `plainChecked`);
 *   D: the line was checked, but its column heading is not printed on the page, so
 *      read-back drops the line and keeps the value and its conditions (D-104 item 2).
 * Both conditions are material under engine/evaluation/shown_conditions.py `materiality`
 * (authorization; a visit cap). Invented plan only.
 */
const SHA_C = "c".repeat(64);
const COND_PA = "Prior authorization is required";
const COND_CAP = "limited to 20 visits per Policy Year";
const PAGES_C = [
  "Invented Campus Plan",
  "Physical therapy $35 copay per visit\nPrior authorization is required for physical therapy.\nSpecialist visit $60 copay per visit\nSpecialist visits are limited to 20 visits per Policy Year.",
];
const DOC_C: V2Document = {
  documentId: "dc", filename: "made-up-c.pdf", pages: 2,
  facts: [
    vf({ id: "c-pt", label: "Physical therapy", quote: "$35 copay per visit", page: 2, categoryKey: "pt", value: perVisit("35"), conditions: [COND_PA] }),
    vf({ id: "c-spec", label: "Specialist visit", column: "In-Network Provider", quote: "$60 copay per visit", page: 2, categoryKey: "spec", value: perVisit("60"), conditions: [COND_CAP], plainChecked: true }),
  ],
  openItems: [], categories: CATS, categorySearch: {}, checksIncomplete: false,
};
const SESSION_DOCS_C: SessionDocument[] = [
  { documentId: "dc", filename: DOC_C.filename, pageCount: 2, pages: PAGES_C, sha256: SHA_C },
  { documentId: "db", filename: DOC_B.filename, pageCount: 2, pages: PAGES_B, sha256: SHA_B },
];
const EXTRACTIONS_C: Record<string, Extraction> = { dc: ex(SHA_C, 2), db: ex(SHA_B, 2) };

async function seedC() {
  const { session, capability } = createSession(SESSION_DOCS_C, {});
  created.push(session.sessionId);
  await saveComparisonResult({
    sessionId: session.sessionId,
    documentFingerprint: documentFingerprint(SESSION_DOCS_C),
    payload: {
      schemaVersion: "v1", factListVersion: "engine-v2", documents: [], rows: [], userContext: {},
      engine: { documents: [DOC_C, DOC_B], extractions: EXTRACTIONS_C },
    },
  });
  return { sessionId: session.sessionId, capability };
}

const SHOWN = [
  { name: "C: no checked plain line", key: "pt", id: "c-pt", condition: COND_PA, value: "$35", question: "How much is physical therapy?" },
  { name: "D: plain line dropped (column heading not printed)", key: "spec", id: "c-spec", condition: COND_CAP, value: "$60", question: "How much is a specialist visit?" },
] as const;

describe("Lane E: a value still verified after read-back is shown with its material condition on every surface", () => {
  for (const c of SHOWN) {
    it(`first view - ${c.name}`, () => {
      const docs = confirmSavedEngineDocuments([DOC_C, DOC_B], SESSION_DOCS_C);
      expect(docs[0].facts.find((x) => x.id === c.id)?.state).toBe("verified");
      const card = cardText(docs, "dc", c.key);
      expect(card.state).toBe("v");
      expect(card.text).toContain(c.value);
      expect(card.text.toLowerCase()).toContain(c.condition.toLowerCase());
    });

    it(`reload (GET /api/results) - ${c.name}`, async () => {
      const { sessionId, capability } = await seedC();
      const res = await getResults(new NextRequest(`http://localhost/api/results/${sessionId}`, { headers: cookie(capability) }), {
        params: Promise.resolve({ sessionId }),
      });
      expect(res.status).toBe(200);
      const docs = (await res.json()).engine.documents as V2Document[];
      const card = cardText(docs, "dc", c.key);
      expect(card.state).toBe("v");
      expect(card.text).toContain(c.value);
      expect(card.text.toLowerCase()).toContain(c.condition.toLowerCase());
    });

    it(`comparison (POST /api/compare, engine mocked) - ${c.name}`, async () => {
      vi.stubEnv("ENGINE_URL", "http://engine:8000/");
      vi.stubEnv("ENGINE_SERVICE_TOKEN", "made-up-token");
      const { sessionId, capability } = await seedC();
      const prov = { parser: { name: "made-up", version: "t" }, created_at: "2026-12-02T00:00:00Z" };
      type Cell = components["schemas"]["Fact"];
      const cell = (planId: string, id: string): Cell =>
        ({ id, plan_id: planId, benefit_label: c.key, state: "verified", provenance: prov }) as unknown as Cell;
      vi.mocked(postToEngine).mockResolvedValueOnce({
        status: 200,
        json: async () => ({
          plan_ids: ["p1", "p2"],
          rows: [{ key: `row-${c.key}`, label: c.key, category_key: c.key, group: "must_know", weight: 3, section: "in_all", cells: { p1: cell("p1", c.id), p2: cell("p2", `b-${c.key}`) }, markers: [] }],
        }),
      } as never);
      const res = await postCompare(
        new NextRequest("http://localhost/api/compare", {
          method: "POST",
          headers: { "content-type": "application/json", ...cookie(capability) },
          body: JSON.stringify({ sessionId, planIds: ["dc", "db"] }),
        }),
      );
      expect(res.status).toBe(200);
      const view = (await res.json()).comparison as CompareView;
      const docs = confirmSavedEngineDocuments([DOC_C, DOC_B], SESSION_DOCS_C);
      const card = cardText(docs, "dc", `row-${c.key}`, view);
      expect(card.state).toBe("v");
      expect(card.text).toContain(c.value);
      expect(card.text.toLowerCase()).toContain(c.condition.toLowerCase());
    });

    it(`chat (POST /api/chat) - ${c.name}`, async () => {
      const { sessionId, capability } = await seedC();
      const res = await postChat(
        new NextRequest("http://localhost/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json", ...cookie(capability) },
          body: JSON.stringify({ sessionId, question: c.question, planIds: ["dc"] }),
        }),
      );
      expect(res.status).toBe(200);
      const text = String((await res.json()).text ?? "");
      expect(text).toContain(c.value);
      expect(text.toLowerCase()).toContain(c.condition.toLowerCase());
    });

    it(`export (tableFromEngineDocuments + buildReportPdf, as /api/export does) - ${c.name}`, async () => {
      const table = tableFromEngineDocuments(SESSION_DOCS_C, confirmSavedEngineDocuments([DOC_C, DOC_B], SESSION_DOCS_C));
      const row = table.rows.find((r) => r.values.some((v) => v.documentId === "dc" && v.display.includes(c.value)));
      expect(row?.verdict).toBe("SUPPORTED");
      const pdf = await buildReportPdf({ table, userContext: {}, selection: { planIds: ["dc", "db"], tiers: {}, legacyTiersByDocument: {} } as never, contacts: [] } as never);
      const proxy = await getDocumentProxy(pdf);
      const { text } = await extractText(proxy, { mergePages: true });
      const pdfText = (Array.isArray(text) ? text.join(" ") : text).replace(/\s+/g, " ");
      expect(pdfText).toContain(c.value);
      expect(pdfText.toLowerCase()).toContain(c.condition.toLowerCase());
    });
  }
});
