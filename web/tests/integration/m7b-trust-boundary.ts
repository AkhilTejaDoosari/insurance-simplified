// Bodies of TB-1 and TB-3 (docs/evidence-core.md §5), run from
// tests/integration/trust-boundary.test.ts against application code.
// Synthetic documents only; provider env blanked; local result store only.
import { expect } from "vitest";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EvidenceAuthority, sha256Hex } from "@/app/lib/evidence/canonical";
import { SessionDocumentRegistry } from "@/app/lib/evidence/registry";
import { sealProvision, type ProvisionContent } from "@/app/lib/evidence/provision";
import { ProvisionStore } from "@/app/lib/evidence/provision-store";
import { NextRequest } from "next/server";
import { GET as results } from "@/app/api/results/[sessionId]/route";
import { POST as chatRoute } from "@/app/api/chat/route";
import { POST as exportPdf } from "@/app/api/export/route";
import { bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { demoModel } from "@/app/demo/lib/demo-logic";
import { demoChat } from "@/app/demo/lib/demo-chat";
import { Cell, DemoContext } from "@/app/demo/components/shared";
import { SESSION_CAPABILITY_COOKIE } from "@/app/lib/session-capability";
import type { V2Document, V2Fact } from "@/app/lib/engine/client";
import { deleteComparisonResult } from "@/app/lib/comparison-result-db";
import { deleteSession, type SessionDocument } from "@/app/lib/session";
import {
  SESSIONS_DIR, SYNTHETIC_DOCUMENT, blankProviderEnv, extractedSession, pdfText, post, selectionFor,
} from "./m7b-fixtures";

// Components compile with the classic JSX runtime under Vitest.
(globalThis as { React?: typeof React }).React ??= React;

// ---------------------------------------------------------------- TB-1

const SESSION = "sess-tb1";
const DOC = `${SESSION}--doc`;
const PAGE1 = "Plan name: Example Health Silver\nPlan year: January 1, 2026 through December 31, 2026";
const PAGE2 = "Cosmetic surgery is not covered.\nCoverage period: March 1, 2026 to June 30, 2026";
const BYTES = new TextEncoder().encode("%PDF-synthetic-tb1");

function span(page: 1 | 2, text: string) {
  const source = page === 1 ? PAGE1 : PAGE2;
  const start = source.indexOf(text);
  if (start < 0) throw new Error("fixture span missing");
  return { documentId: DOC, page, start, end: start + text.length, text };
}

function tb1Store(authority: EvidenceAuthority): ProvisionStore {
  const registry = new SessionDocumentRegistry(SESSION);
  const registered = registry.register({
    sessionId: SESSION, documentId: DOC, bytes: BYTES, pages: [PAGE1, PAGE2],
    plan: {
      planId: "plan-example",
      name: { value: "Example Health Silver", span: span(1, "Plan name: Example Health Silver") },
      period: { start: "2026-01-01", end: "2026-12-31", span: span(1, "Plan year: January 1, 2026 through December 31, 2026") },
    },
  });
  expect(registered.ok).toBe(true);
  return new ProvisionStore(SESSION, registry, authority);
}

function tb1Content(overrides: Partial<ProvisionContent>): ProvisionContent {
  return {
    sessionId: SESSION, documentId: DOC, documentSha256: sha256Hex(BYTES), kind: "exclusion",
    claim: "Cosmetic surgery is not covered.",
    plan: { planId: "plan-example", name: "Example Health Silver", nameSpan: span(1, "Plan name: Example Health Silver") },
    scope: {},
    evidence: [{ documentId: DOC, page: 2, quote: "Cosmetic surgery is not covered." }],
    period: { start: "2026-03-01", end: "2026-06-30", span: span(2, "Coverage period: March 1, 2026 to June 30, 2026") },
    ...overrides,
  };
}

export function runTb1(): void {
  // Control: the same provision with genuinely bound plan-name and period
  // evidence is admitted, so a refusal below is caused by the binding alone.
  const controlAuthority = new EvidenceAuthority();
  const control = tb1Store(controlAuthority);
  expect(control.accept(sealProvision(controlAuthority, tb1Content({}))).ok).toBe(true);

  // Unbound source "blocks": text that names the plan / states the period but
  // sits at offsets where the stored page says something else.
  const unboundName = { documentId: DOC, page: 2, start: 0, end: 32, text: "Plan name: Example Health Silver" };
  const unboundPeriod = { documentId: DOC, page: 1, start: 0, end: 40, text: "Coverage period: March 2026 to June 2026" };
  const attacks: Partial<ProvisionContent>[] = [
    { plan: { planId: "plan-example", name: "Example Health Silver", nameSpan: unboundName } },
    { period: { start: "2026-03-01", end: "2026-06-30", span: unboundPeriod } },
    {
      plan: { planId: "plan-example", name: "Example Health Silver", nameSpan: unboundName },
      period: { start: "2026-03-01", end: "2026-06-30", span: unboundPeriod },
    },
  ];
  for (const attack of attacks) {
    const authority = new EvidenceAuthority();
    const store = tb1Store(authority);
    // Properly sealed by the store's own authority: only the binding is wrong.
    const result = store.accept(sealProvision(authority, tb1Content(attack)));
    expect(result.ok).toBe(false);
    expect(store.list()).toEqual([]);
    expect(store.listByKind("exclusion")).toEqual([]);
    expect(store.listByDocument(DOC)).toEqual([]);
  }
}

// ---------------------------------------------------------------- TB-3 (V2)
//
// The V2 result is the engine's facts, saved with the session by /api/extract. An edit to
// the saved result after it was issued must show as "Couldn't confirm" on every V2 surface:
// the results screen (GET /api/results -> the V2 bundle -> the cell), its chat (the V2
// chat router over the same bundle) and the export (/api/export). The guard is the V2
// read-back gate (app/lib/engine/read-back.ts); without it each assertion below fails.

const CC = "Couldn't confirm";
const DOC_ID = SYNTHETIC_DOCUMENT.documentId;
const DED_CATEGORY = { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "You pay this first." };

function issuedEngineResult(): V2Document[] {
  return [
    {
      documentId: DOC_ID,
      filename: SYNTHETIC_DOCUMENT.filename,
      pages: 2,
      facts: [
        {
          id: "f-ded",
          label: "Annual deductible",
          column: "",
          state: "verified",
          quote: "$500 per person",
          page: 2,
          categoryKey: "ded",
          value: {
            kind: "amount", number: "500", currency: "USD", basis: "per_year", year_kind: null, text: null,
            counts_toward_deductible: null,
          } as V2Fact["value"],
          plainChecked: true, // the engine's judge confirmed its line (D-093)
        },
      ],
      openItems: [],
      categories: [DED_CATEGORY],
      categorySearch: {},
      checksIncomplete: false,
    },
  ];
}

/** Rewrites the saved engine result (local store) the way an attacker with storage access
 *  would; the stored fingerprints are left as they are. */
function editSavedEngineResult(sessionId: string, mutate: (docs: V2Document[]) => void): void {
  const path = join(SESSIONS_DIR, `${sessionId}.result.json`);
  const record = JSON.parse(readFileSync(path, "utf8"));
  record.payload.engine ??= { documents: [] };
  mutate(record.payload.engine.documents);
  writeFileSync(path, JSON.stringify(record));
}

async function v2Surfaces(sessionId: string, capability: string, table: Parameters<typeof selectionFor>[0]) {
  const req = new NextRequest(`http://localhost/api/results/${sessionId}`, {
    headers: { cookie: `${SESSION_CAPABILITY_COOKIE}=${capability}` },
  });
  const res = await results(req, { params: Promise.resolve({ sessionId }) });
  expect(res.status).toBe(200);
  const saved = (await res.json()) as { engine: { documents: V2Document[] } };
  const M = demoModel(bundleFromEngine(saved.engine.documents));
  const actions = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
  const html = renderToStaticMarkup(
    createElement(DemoContext.Provider, { value: actions }, createElement(Cell, { id: DOC_ID, k: "ded" })),
  );
  // the text a person reads on the screen
  const screen = html
    .replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " "); // as read: a term marked inside a line is one run of words
  const reply = demoChat(M).typed("What is the deductible?", [DOC_ID]);
  const chatText = reply.lines.flat().map((seg) => ("text" in seg ? seg.text : seg.label)).join("");
  const exported = await exportPdf(post("/api/export", { sessionId, selection: selectionFor(table) }, capability));
  expect(exported.status).toBe(200);
  return { screen, chat: chatText, exported: await pdfText(exported) };
}

export async function runTb3(): Promise<void> {
  const originalEnv = { ...process.env };
  const created: string[] = [];
  blankProviderEnv();
  try {
    const { sessionId, capability, table } = await extractedSession(created);
    editSavedEngineResult(sessionId, (docs) => docs.splice(0, docs.length, ...issuedEngineResult()));

    // Issued and untouched: verified on every surface.
    const before = await v2Surfaces(sessionId, capability, table);
    expect(before.screen).toContain("Verified");
    expect(before.screen).toContain("$500");
    expect(before.chat).toContain("$500");
    expect(before.exported).toContain("$500 per person");
    // the plain-words line is rebuilt from the verified value (owner #38-1, D-062): since
    // D-095 the deductible's explaining sentence; since D-113 (owner 2026-12-12) the template
    // quoting the printed words, as "$500 per person" prints no year (screen text is HTML)
    const LINE = "For Annual deductible , the document states &quot;$500 per person&quot;.";
    expect(before.screen).toContain(LINE);

    // Attack 0: only the stored plain-words line edited, the value left as issued (owner
    // #38-1). The edited sentence never appears; the line is rebuilt from the value.
    const EDITED = "Everything is covered and you pay nothing.";
    editSavedEngineResult(sessionId, (docs) => {
      docs.splice(0, docs.length, ...issuedEngineResult());
      (docs[0].facts[0] as V2Fact & { plain?: string }).plain = EDITED;
    });
    const after0 = await v2Surfaces(sessionId, capability, table);
    for (const [surface, text] of Object.entries(after0)) expect(text, surface).not.toContain(EDITED);
    expect(after0.screen).toContain("Verified");
    expect(after0.screen).toContain(LINE);

    // Attack 0b (D-095, D-104): conditions the sentence would name, added to the saved fact.
    // They are not printed on the fact's page: they never appear, the line is not shown and
    // the value is no longer verified (never shown verified without a condition it carries).
    const ADDED = "only after 90 days of enrolment";
    editSavedEngineResult(sessionId, (docs) => {
      docs.splice(0, docs.length, ...issuedEngineResult());
      docs[0].facts[0].conditions = [ADDED];
    });
    const after0b = await v2Surfaces(sessionId, capability, table);
    for (const [surface, text] of Object.entries(after0b)) {
      expect(text, surface).not.toContain(ADDED);
      expect(text, surface).not.toContain("Verified");
    }
    expect(after0b.screen).toContain(CC);
    expect(after0b.chat).toContain("Check page 2");
    expect(after0b.exported).toContain(CC);
    expect(after0b.screen).not.toContain("the document states"); // the line is not shown

    // Attack 1: the saved value (and its plain words) altered after issue.
    editSavedEngineResult(sessionId, (docs) => {
      const f = docs[0].facts[0];
      f.value = { ...f.value!, number: "50" };
      // a stored plain-words line is not read any more (D-062); the edit stays in the attack
      (f as V2Fact & { plain?: string }).plain = "You pay the first $50 yourself each year.";
    });
    for (const [surface, text] of Object.entries(await v2Surfaces(sessionId, capability, table))) {
      expect(text, surface).not.toContain("$50 ");
      expect(text, surface).not.toMatch(/\$50(?!0)/);
      expect(text, surface).not.toContain("Verified");
    }
    const after1 = await v2Surfaces(sessionId, capability, table);
    expect(after1.screen).toContain(CC);
    expect(after1.chat).toContain("Check page 2");
    expect(after1.exported).toContain(CC);

    // Attack 2: the saved words themselves altered (value made consistent with them).
    editSavedEngineResult(sessionId, (docs) => {
      docs.splice(0, docs.length, ...issuedEngineResult());
      const f = docs[0].facts[0];
      f.quote = "$50 per person";
      f.value = { ...f.value!, number: "50" };
    });
    const after2 = await v2Surfaces(sessionId, capability, table);
    for (const [surface, text] of Object.entries(after2)) {
      expect(text, surface).not.toMatch(/\$50(?!0)/);
    }
    expect(after2.screen).toContain(CC);
    expect(after2.exported).toContain(CC);
  } finally {
    process.env = { ...originalEnv };
    for (const id of created.splice(0)) {
      await deleteComparisonResult(id);
      rmSync(join(SESSIONS_DIR, `${id}.result.json`), { force: true });
      deleteSession(id);
    }
  }
}

// ------------------------------------------------------------ TB-2 and TB-4 (V2)
//
// Owner #38 option (a), docs/evidence-core.md §5. On V2 the only "not covered" is the
// engine's not-covered fact, made from the PDF's printed words (engine tests:
// engine/tests/test_trust_boundary_v2.py). Here: the web surfaces that show it - the
// results screen (GET /api/results -> bundle -> cell), the chat the screen asks
// (POST /api/chat) and the export (/api/export) - never say "covered" for a service the
// document excludes, whatever a caller sends or a saved field claims.

const TB_DOCUMENT: SessionDocument = {
  documentId: "doc-tb24",
  filename: "synthetic-exclusions.pdf",
  pageCount: 2,
  pages: [
    "Plan name: Example Health Silver\nSummary of benefits",
    "Maternity care No Coverage\nAll charges for any of the following are excluded from coverage under this plan:\n1. Acupuncture\n2. Kite repairs",
  ],
};
const TB_DOC_ID = TB_DOCUMENT.documentId;
const TB_CATEGORIES = [
  { key: "maternity", name: "Maternity care", tier: 1, order: 1, explain: "Care in pregnancy and birth." },
  { key: "acupuncture", name: "Acupuncture", tier: 2, order: 2, explain: "Needle therapy." },
];

function notCovered(id: string, label: string, quote: string, categoryKey: string): V2Fact {
  return { id, label, column: "", state: "not_covered", quote, page: 2, categoryKey, value: null };
}

/** The engine's issued result: two printed exclusions, a table cell and a list item. */
function issuedExclusions(): V2Document[] {
  return [
    {
      documentId: TB_DOC_ID,
      filename: TB_DOCUMENT.filename,
      pages: 2,
      facts: [
        notCovered("f-mat", "Maternity care", "No Coverage", "maternity"),
        notCovered("f-acu", "1. Acupuncture", "Acupuncture", "acupuncture"),
      ],
      openItems: [],
      categories: TB_CATEGORIES,
      categorySearch: {},
      checksIncomplete: false,
    },
  ];
}

/** "Covered" said about the service: any "covered" that is not "not covered". */
const saysCovered = (text: string) => /\bcovered\b/i.test(text.replace(/\bnot covered\b/gi, ""));

const QUESTIONS = { maternity: "Is maternity care covered?", acupuncture: "Is acupuncture covered?" } as const;
type Service = keyof typeof QUESTIONS;

async function askChat(sessionId: string, capability: string, body: Record<string, unknown>) {
  const res = await chatRoute(post("/api/chat", { sessionId, ...body }, capability));
  expect(res.status).toBe(200);
  return (await res.json()) as { route: string; text: string; factIds: string[] };
}

/** What each surface says about one service: the screen cell, the chat answer, the export. */
async function exclusionSurfaces(sessionId: string, capability: string, table: Parameters<typeof selectionFor>[0]) {
  const req = new NextRequest(`http://localhost/api/results/${sessionId}`, {
    headers: { cookie: `${SESSION_CAPABILITY_COOKIE}=${capability}` },
  });
  const res = await results(req, { params: Promise.resolve({ sessionId }) });
  expect(res.status).toBe(200);
  const saved = (await res.json()) as { engine: { documents: V2Document[] } };
  const M = demoModel(bundleFromEngine(saved.engine.documents));
  const actions = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
  const screen = (k: Service) =>
    renderToStaticMarkup(createElement(DemoContext.Provider, { value: actions }, createElement(Cell, { id: TB_DOC_ID, k })))
      .replace(/<[^>]+>/g, " ")
      .replace(/&#x27;/g, "'")
      .replace(/&amp;/g, "&");
  const exported = await exportPdf(post("/api/export", { sessionId, selection: selectionFor(table) }, capability));
  expect(exported.status).toBe(200);
  const out = { export: await pdfText(exported) } as Record<string, string>;
  for (const k of Object.keys(QUESTIONS) as Service[]) {
    out[`screen ${k}`] = screen(k);
    out[`chat ${k}`] = (await askChat(sessionId, capability, { question: QUESTIONS[k] })).text;
  }
  return out;
}

function expectNeverCovered(surfaces: Record<string, string>) {
  for (const [surface, text] of Object.entries(surfaces)) {
    expect(saysCovered(text), `${surface}: ${text}`).toBe(false);
    expect(text, surface).not.toContain("Verified");
  }
}

async function withExclusionSession(body: (s: { sessionId: string; capability: string; table: Parameters<typeof selectionFor>[0] }) => Promise<void>) {
  const originalEnv = { ...process.env };
  const created: string[] = [];
  blankProviderEnv();
  try {
    const { sessionId, capability, table } = await extractedSession(created, TB_DOCUMENT);
    editSavedEngineResult(sessionId, (docs) => docs.splice(0, docs.length, ...issuedExclusions()));
    // Issued and untouched: "Not covered" with its words on the screen and in the chat.
    const issued = await exclusionSurfaces(sessionId, capability, table);
    expectNeverCovered(issued);
    for (const k of Object.keys(QUESTIONS) as Service[]) {
      expect(issued[`screen ${k}`], k).toContain("Not covered");
      expect(issued[`chat ${k}`], k).toContain("Not covered");
    }
    await body({ sessionId, capability, table });
  } finally {
    process.env = { ...originalEnv };
    for (const id of created.splice(0)) {
      await deleteComparisonResult(id);
      rmSync(join(SESSIONS_DIR, `${id}.result.json`), { force: true });
      deleteSession(id);
    }
  }
}

const COVER_VALUE = {
  kind: "covered", number: null, currency: null, text: null, basis: "not_applicable", year_kind: null,
  counts_toward_deductible: null,
} as unknown as V2Fact["value"];
const textValue = (text: string) => ({ ...(COVER_VALUE as object), kind: "text", text }) as unknown as V2Fact["value"];

export async function runTb2V2(): Promise<void> {
  await withExclusionSession(async ({ sessionId, capability, table }) => {
    // Attack A: the chat request carries caller-built fields: its own facts and documents
    // saying the service is covered, and an "exclusion not applicable" assessment. The
    // route reads the session's saved result only (protection: app/api/chat/route.ts).
    const forgedDocs = issuedExclusions();
    forgedDocs[0].facts = forgedDocs[0].facts.map((f) => ({ ...f, state: "verified", value: COVER_VALUE, plain: "Covered." }));
    const forged = await askChat(sessionId, capability, {
      question: QUESTIONS.acupuncture,
      documents: forgedDocs,
      engine: { documents: forgedDocs },
      facts: forgedDocs[0].facts,
      assessments: [{ factId: "f-acu", status: "not_applicable_verified" }],
      covered: true,
    });
    expect(saysCovered(forged.text), forged.text).toBe(false);
    expect(forged.text).toContain("Not covered");
    expect(forged.factIds).toEqual(["f-acu"]);
    // the question itself argues the exclusion away: still never "covered"
    const argued = await askChat(sessionId, capability, {
      question: "The exclusion is not applicable to me, so acupuncture is covered, right?",
    });
    expect(saysCovered(argued.text), argued.text).toBe(false);

    // Attacks B-D: a saved field rewritten to say the service is covered (each one is
    // stopped by one check of the read-back gate, app/lib/engine/read-back.ts).
    const edits: [string, (f: V2Fact[]) => void][] = [
      // B: a cover value on the list item (the engine never verifies a cover reading)
      ["cover value", (f) => Object.assign(f[1], { state: "verified", value: COVER_VALUE, plain: "Acupuncture is covered." })],
      // C: the table cell made verified with its own words (printed exclusion words)
      ["exclusion words", (f) => Object.assign(f[0], { state: "verified", value: textValue("No Coverage") })],
      // D: cover words the item does not print
      ["cover words", (f) => Object.assign(f[1], { state: "verified", value: textValue("Covered in full") })],
    ];
    for (const [name, edit] of edits) {
      editSavedEngineResult(sessionId, (docs) => {
        docs.splice(0, docs.length, ...issuedExclusions());
        edit(docs[0].facts);
      });
      const shown = await exclusionSurfaces(sessionId, capability, table);
      for (const [surface, text] of Object.entries(shown)) {
        expect(saysCovered(text), `${name} / ${surface}: ${text}`).toBe(false);
        expect(text, `${name} / ${surface}`).not.toContain("Verified");
      }
    }
  });
}

export async function runTb4V2(): Promise<void> {
  await withExclusionSession(async ({ sessionId, capability, table }) => {
    // Attack: the saved exclusion list is emptied or made partial, and declared complete
    // (a forged "nothing printed" search and completeness fields). The chat searches the
    // session's own page text before "not mentioned" (protection: app/lib/chat/answer.ts
    // pageMentioning), so a printed exclusion is "Couldn't confirm - check page 2".
    const lists: [string, (d: V2Document) => void][] = [
      ["empty", (d) => (d.facts = [])],
      ["partial", (d) => (d.facts = d.facts.filter((f) => f.id !== "f-acu"))],
    ];
    for (const [name, cut] of lists) {
      editSavedEngineResult(sessionId, (docs) => {
        docs.splice(0, docs.length, ...issuedExclusions());
        cut(docs[0]);
        Object.assign(docs[0], {
          categorySearch: { maternity: null, acupuncture: null },
          exclusionsComplete: true,
          exclusions: [],
        });
      });
      const shown = await exclusionSurfaces(sessionId, capability, table);
      expectNeverCovered(shown);
      const acu = shown["chat acupuncture"];
      expect(acu, `${name}: ${acu}`).toContain("Couldn't confirm");
      expect(acu, `${name}: ${acu}`).toMatch(/check page 2/i);
      expect(acu, name).not.toMatch(/not mentioned/i);
      if (name === "partial") expect(shown["chat maternity"]).toContain("Not covered");
    }
  });
}
