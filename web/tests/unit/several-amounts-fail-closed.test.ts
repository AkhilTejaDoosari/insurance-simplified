// Regression (owner live check 2026-12-05, evidence-core §6): the sample chat answered "Do I
// pay the deductible again for a second illness?" for ISI Platinum Plan with "$50 per
// illness or injury", quoting a cell that prints three amounts. A verified value whose
// printed words hold several amounts is couldn't confirm on every surface; the two-illness
// card works out a deductible only from a verified one (it showed "$0 No deductible").
// Plan and file names here are invented; the printed words are the reported cell's.
import { describe, expect, it } from "vitest";
import { printedAmountCount, shownState, toV2Documents, type V2Document, type V2Fact } from "@/app/lib/engine/client";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { answerChat } from "@/app/lib/chat/answer";
import { bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { demoModel } from "@/app/demo/lib/demo-logic";
import type { SessionDocument } from "@/app/lib/session";

const CELL = "$25 Inside the USA (PPO Network) $50 Inside the USA $25 Outside the USA";
const LABEL = "Deductible Per Injury or Illness";
const PAGE6 = `Deductible for Eligible Medical Expenses Deductible Per Injury or Illness $100 ${CELL} Student Health Center Copayment`;
const SHA = "b".repeat(64);
const LEVELS = [
  { id: "lvl-std", name: "Standard" },
  { id: "lvl-plat", name: "Platinum Plan" },
];

function engineFact(id: string, n: string, level: string, printed: string) {
  return {
    id,
    plan_id: "doc-1",
    benefit_label: LABEL,
    category_key: null,
    state: "verified",
    scope: "level_specific",
    qualifiers: { network_tier: "unspecified", person_level: "unspecified", condition: null, plan_level_id: level, covered_person: null },
    value: { kind: "amount", number: n, currency: "USD", text: null, basis: "per_incident", year_kind: null, counts_toward_deductible: null },
    evidence: [{ document_sha256: SHA, page: 6, value_span: { page: 6, start: 0, end: printed.length } }],
    provenance: { parser: { name: "opendataloader", version: "t" }, created_at: "2026-12-04T00:00:00Z" },
  };
}

// the engine's saved result for the reported cell: three verified amounts, one printed row
const EXTRACTION = {
  document_sha256: SHA,
  pages: 6,
  plan_levels: LEVELS,
  facts: [
    engineFact("f-plat-25", "25", "lvl-plat", CELL),
    engineFact("f-plat-50", "50", "lvl-plat", CELL),
    engineFact("f-std-100", "100", "lvl-std", "$100"),
  ],
  printed: {
    "f-plat-25": { text: CELL, column_header: "" },
    "f-plat-50": { text: CELL, column_header: "" },
    "f-std-100": { text: "$100", column_header: "" },
  },
  categories: [],
  category_search: {},
  open_items: [],
};
const SESSION_DOC = { documentId: "doc-1", filename: "alpha-student-plan.pdf", pageCount: 6 } as SessionDocument;
const PAGES = ["", "", "", "", "", PAGE6];

describe("a verified value whose printed words hold several amounts is couldn't confirm", () => {
  it("counts the reported cell's amounts", () => {
    expect(printedAmountCount(CELL)).toBe(3);
    expect(printedAmountCount("$100")).toBe(1);
    expect(printedAmountCount("Plan Pays 80% Insured Pays 20%")).toBe(2);
    expect(printedAmountCount("Covered in full after deductible")).toBe(0);
    expect(shownState("verified", CELL)).toBe("couldnt_confirm");
    expect(shownState("verified", "$100")).toBe("verified");
    // only ever lowers a state
    expect(shownState("not_covered", CELL)).toBe("not_covered");
    expect(shownState("couldnt_confirm", "$100")).toBe("couldnt_confirm");
  });

  it("the engine result maps to couldn't confirm, in its proven level, with no value", () => {
    const [d] = toV2Documents([SESSION_DOC], new Map([["doc-1", EXTRACTION as never]]));
    const plat = d.facts.filter((f) => f.planLevel === "Platinum Plan");
    expect(plat).toHaveLength(2);
    for (const f of plat) expect(f).toMatchObject({ state: "couldnt_confirm", value: null, quote: CELL, page: 6 });
    // a cell with one amount is untouched
    expect(d.facts.find((f) => f.id === "f-std-100")).toMatchObject({ state: "verified", planLevel: "Standard" });
  });

  it("a result saved before the rule is lowered by the read-back gate", () => {
    const saved: V2Fact = {
      id: "f-plat-50",
      label: LABEL,
      column: "",
      planLevel: "Platinum Plan",
      state: "verified",
      quote: CELL,
      page: 6,
      categoryKey: null,
      value: { kind: "amount", number: "50", currency: "USD", text: null, basis: "per_incident", year_kind: null, counts_toward_deductible: null },
    };
    const doc: V2Document = {
      documentId: "doc-1", filename: "a.pdf", pages: 6, levels: ["Standard", "Platinum Plan"], facts: [saved],
      openItems: [], categories: [], categorySearch: {}, checksIncomplete: false,
    };
    const [d] = confirmSavedEngineDocuments([doc], [{ documentId: "doc-1", pages: [...PAGES.slice(0, 5), `Standard Platinum Plan ${PAGE6}`] }]);
    expect(d.facts[0]).toMatchObject({ state: "couldnt_confirm", value: null, planLevel: "Platinum Plan", page: 6 });
  });

  it("the chat never states $50 for the second-illness question", () => {
    const docs = toV2Documents([SESSION_DOC], new Map([["doc-1", EXTRACTION as never]]));
    const reply = answerChat({ question: "Do I pay the deductible again for a second illness?", documents: docs, pages: { "doc-1": PAGES } });
    const text = reply.lines.map((l) => l.map((p) => ("text" in p ? p.text : p.label)).join("")).join("\n");
    expect(text).not.toMatch(/\$50 per illness or injury/);
    expect(text).not.toMatch(/\$25 per illness or injury/);
    expect(text).toMatch(/Platinum Plan[^\n]*Couldn't confirm - check page 6/);
    expect(reply.factIds).not.toContain("f-plat-50");
    expect(reply.factIds).not.toContain("f-plat-25");
  });
});

describe("the two-illness card works out only a verified deductible", () => {
  const CATS = [{ key: "ded", name: "Deductible", tier: 1, order: 1, explain: "You pay this first." }];
  const ded = (o: Partial<V2Fact>): V2Fact => ({
    id: "d", label: "Deductible", column: "", state: "couldnt_confirm", quote: "$100", page: 6, categoryKey: "ded", value: null, ...o,
  });
  const doc = (id: string, f: V2Fact): V2Document => ({
    documentId: id, filename: `${id}-student-plan.pdf`, pages: 6, facts: [f], openItems: [], categories: CATS,
    categorySearch: { ded: 6 }, checksIncomplete: false,
  });

  it("a couldn't-confirm deductible is never '$0 No deductible'", () => {
    const B = bundleFromEngine([
      doc("a", ded({})),
      doc("b", ded({ id: "e", state: "verified", value: { kind: "amount", number: "100", currency: "USD", text: null, basis: "per_incident", year_kind: null, counts_toward_deductible: null } })),
    ]);
    const M = demoModel(B);
    const ids = Object.keys(B.PLANS);
    const [a, b] = M.whatIf(ids);
    expect(a).toMatchObject({ fact: undefined, amount: 0, how: "Couldn't confirm the deductible - check page 6" });
    expect(a.how).not.toMatch(/No deductible/);
    expect(b).toMatchObject({ how: "$100 for each illness, so twice", amount: 200 });
  });

  // live check 2026-12-27: a verified deductible kept as printed words ("$4,000 individual / $8,000
  // family") has no number, and the card said "$0 No deductible"
  it("a verified deductible without one proven number and basis is never worked out", () => {
    const value = (o: object) => ({ kind: "text", number: null, currency: null, text: null, basis: "not_applicable", year_kind: null, counts_toward_deductible: null, ...o });
    const how = (quote: string, o: object) => {
      const B = bundleFromEngine([doc("a", ded({ state: "verified", quote, value: value(o) } as Partial<V2Fact>))]);
      return demoModel(B).whatIf(Object.keys(B.PLANS))[0];
    };
    const pair = "$4,000 individual $8,000 family";
    for (const row of [
      how(pair, { text: pair }),
      how("Nothing until you reach the limit", { text: "Nothing until you reach the limit" }),
      how("$500", { kind: "amount", number: "500", currency: "USD" }), // how often it applies is not proven
    ]) {
      expect(row).toMatchObject({ fact: undefined, amount: 0, how: "Can't be worked out from the printed deductible - check page 6" });
    }
    // one printed amount with its basis still works, and so does a printed $0
    expect(how("$500 per year", { kind: "amount", number: "500", currency: "USD", basis: "per_year" })).toMatchObject({ how: "Once for the whole year", amount: 500 });
    expect(how("$0", { kind: "amount", number: "0", currency: "USD" })).toMatchObject({ how: "No deductible", amount: 0 });
  });
});

describe("a plan with nothing scored shows no percent (owner 2026-12-05)", () => {
  it("only met or missed needs count as scored", async () => {
    const { nothingScored } = await import("@/app/demo/lib/demo-logic");
    const sc = (marks: ("met" | "missed" | "unknown" | "basis")[]) => ({ p: 0, unk: 0, miss: [], li: marks.map((mark) => ({ mark, text: mark })) });
    expect(nothingScored(sc(["unknown", "unknown", "basis"]))).toBe(true);
    expect(nothingScored(sc([]))).toBe(true);
    // scored and failed: 0% is shown
    expect(nothingScored(sc(["missed", "unknown"]))).toBe(false);
    expect(nothingScored(sc(["met"]))).toBe(false);
  });
});
