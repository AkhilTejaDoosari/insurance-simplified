// D-083 narrowing (owner 2026-12-07): a verified value whose printed words hold several
// amounts stays verified only when the value shown carries every amount of the cell
// together with its own words; anything less stays couldn't confirm. The ISI Platinum
// regression ("$50 per illness or injury" from a three-amount cell) stays in
// several-amounts-fail-closed.test.ts, unchanged. Plan, file names and printed words here
// are invented.
import { describe, expect, it } from "vitest";
import { carriesPrintedWords, shownState, toV2Documents, type EngineValue, type V2Document, type V2Fact } from "@/app/lib/engine/client";
import { shownValue } from "@/app/lib/engine/shown-value";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { demoModel, initialNeeds } from "@/app/demo/lib/demo-logic";
import type { SessionDocument } from "@/app/lib/session";

const CELL = "$5 for 1-30 day supply; $10 for 31-90 day supply from mail order";
const NOTE = "(basis not stated in document)";
const SHA = "c".repeat(64);

const val = (number: string, basis: EngineValue["basis"]): EngineValue => ({
  kind: "amount", number, currency: "USD", text: null, basis, year_kind: null, counts_toward_deductible: null,
});

describe("shownState: several amounts stay verified only when the shown value carries them all", () => {
  it("(1) the shown value carries every amount with its words: stays verified", () => {
    expect(carriesPrintedWords(CELL, `${CELL} ${NOTE}`)).toBe(true);
    expect(shownState("verified", CELL, `${CELL} ${NOTE}`)).toBe("verified");
    // line breaks and letter case in the printed words are not a difference
    expect(shownState("verified", "$5 for 1-30 day supply;\n$10 for 31-90 day supply", "$5 FOR 1-30 day supply; $10 for 31-90 day supply")).toBe("verified");
    // the value a verified fact shows when its basis is not stated is the printed words whole
    expect(shownValue({ quote: CELL, value: val("5", "not_stated") })).toBe(`${CELL} ${NOTE}`);
  });

  it("(2) the shown value misses an amount or its words: couldn't confirm", () => {
    // one amount only, as the screen writes a value with a named basis
    expect(shownState("verified", CELL, "$5 per visit")).toBe("couldnt_confirm");
    expect(shownValue({ quote: CELL, value: val("5", "per_visit") })).toBe("$5"); // beta.1 step 1: the cell prints no "per visit"
    // the second amount left out
    expect(shownState("verified", CELL, "$5 for 1-30 day supply")).toBe("couldnt_confirm");
    // every amount, but one amount's words dropped
    expect(shownState("verified", CELL, "$5 for 1-30 day supply; $10")).toBe("couldnt_confirm");
    expect(shownState("verified", CELL, "$5 $10 for 31-90 day supply from mail order")).toBe("couldnt_confirm");
    // nothing shown
    expect(shownState("verified", CELL, "")).toBe("couldnt_confirm");
    expect(shownState("verified", CELL)).toBe("couldnt_confirm");
  });

  it("(3) every amount and word, but the words reattached to the wrong amount: couldn't confirm", () => {
    expect(shownState("verified", CELL, "$10 for 1-30 day supply; $5 for 31-90 day supply from mail order")).toBe("couldnt_confirm");
    expect(shownState("verified", CELL, "$5 for 31-90 day supply from mail order; $10 for 1-30 day supply")).toBe("couldnt_confirm");
  });

  it("a cell with one amount, and states other than verified, are untouched", () => {
    expect(shownState("verified", "$100", "$100 per year")).toBe("verified");
    expect(shownState("not_covered", CELL, "")).toBe("not_covered");
    expect(shownState("couldnt_confirm", CELL, `${CELL} ${NOTE}`)).toBe("couldnt_confirm");
  });
});

function engineFact(id: string, n: string, basis: EngineValue["basis"]) {
  return {
    id,
    plan_id: "doc-1",
    benefit_label: "Generic drugs",
    category_key: "evac",
    state: "verified",
    scope: "shared",
    qualifiers: { network_tier: "in_network", person_level: "unspecified", condition: null, plan_level_id: null, covered_person: null },
    value: val(n, basis),
    evidence: [{ document_sha256: SHA, page: 2, value_span: { page: 2, start: 0, end: CELL.length } }],
    provenance: { parser: { name: "opendataloader", version: "t" }, created_at: "2026-12-07T00:00:00Z" },
  };
}

const extraction = (facts: ReturnType<typeof engineFact>[]) => ({
  document_sha256: SHA,
  pages: 2,
  plan_levels: [],
  facts,
  printed: Object.fromEntries(facts.map((f) => [f.id, { text: CELL, column_header: "Network Provider" }])),
  categories: [{ key: "evac", name: "Evacuation", tier: 1, order: 1, explain: "Getting you home." }],
  category_search: {},
  open_items: [],
});
const SESSION_DOC = { documentId: "doc-1", filename: "beta-plan.pdf", pageCount: 2 } as SessionDocument;

describe("every surface uses the same rule", () => {
  it("the engine result: kept verified with the printed words whole, else couldn't confirm", () => {
    const [kept] = toV2Documents([SESSION_DOC], new Map([["doc-1", extraction([engineFact("f-5", "5", "not_stated"), engineFact("f-10", "10", "not_stated")]) as never]]));
    for (const f of kept.facts) expect(f).toMatchObject({ state: "verified", quote: CELL, page: 2 });
    const [lowered] = toV2Documents([SESSION_DOC], new Map([["doc-1", extraction([engineFact("f-5", "5", "per_visit")]) as never]]));
    expect(lowered.facts[0]).toMatchObject({ state: "couldnt_confirm", value: null, quote: CELL });
  });

  it("the results screen shows the kept value as the printed words whole", () => {
    const docs = toV2Documents([SESSION_DOC], new Map([["doc-1", extraction([engineFact("f-5", "5", "not_stated")]) as never]]));
    const B = bundleFromEngine(docs);
    const [planId] = Object.keys(B.PLANS);
    expect(B.FACTS[planId]?.evac).toMatchObject({ s: "v", d: `${CELL} ${NOTE}`, w: CELL, p: 2 });
  });

  it("the read-back gate keeps a saved value that carries the printed words, lowers one that doesn't", () => {
    const saved = (id: string, basis: EngineValue["basis"]): V2Fact => ({
      id, label: "Generic drugs", column: "Network Provider", state: "verified", quote: CELL, page: 2, categoryKey: null, value: val("5", basis),
    });
    const doc: V2Document = {
      documentId: "doc-1", filename: "b.pdf", pages: 2, facts: [saved("a", "not_stated"), saved("b", "per_visit")],
      openItems: [], categories: [], categorySearch: {}, checksIncomplete: false,
    };
    const [d] = confirmSavedEngineDocuments([doc], [{ documentId: "doc-1", pages: ["", `Generic drugs Network Provider ${CELL}`] }]);
    expect(d.facts[0]).toMatchObject({ id: "a", state: "verified" });
    expect(d.facts[1]).toMatchObject({ id: "b", state: "couldnt_confirm", value: null });
  });

  it("the score never compares one amount picked from a cell that prints several", () => {
    const docs = toV2Documents([SESSION_DOC], new Map([["doc-1", extraction([engineFact("f-5", "5", "not_stated")]) as never]]));
    const B = bundleFromEngine(docs);
    const M = demoModel(B);
    const ids = Object.keys(B.PLANS);
    const evacOnly = initialNeeds().map((n, i) => ({ ...n, on: i === 4, th: i === 4 ? 1 : n.th }));
    const s = M.score(ids[0], ids, evacOnly);
    expect(s.li.map((l) => l.mark)).toEqual(["unknown"]);
    expect(s.li[0].text).toMatch(/can't be compared from its wording/);
  });
});
