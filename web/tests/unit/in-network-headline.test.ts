/**
 * Owner 2026-12-21: an out-of-network price is never the headline of a benefit. The headline is
 * the in-network price, or says it wasn't confirmed, with the out-of-network price named under
 * it together with its conditions. The same rule in a plan's own list, the comparison and the
 * score. Also: a plan name that already ends in "Plan" is said once. Made-up plans.
 */
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bundleFromComparison, bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { demoModel, unsetNeeds } from "@/app/demo/lib/demo-logic";
import { Cell, DemoContext } from "@/app/demo/components/shared";
import { screenRows } from "@/app/lib/chat/screen-rows";
import type { V2Document, V2Fact } from "@/app/lib/engine/client";
import { toCompareView } from "@/app/lib/engine/compare-view";
import { headlineOf, indianHealthOnly } from "@/app/lib/engine/headline";
import { chatPlans, factsOf } from "@/app/lib/chat/plans";
import { answerChat, replyText } from "@/app/lib/chat/answer";

(globalThis as { React?: typeof React }).React ??= React;

const CATS = [
  { key: "er", name: "ER visit", tier: 1, order: 1, explain: "" },
  { key: "ded", name: "Deductible", tier: 1, order: 2, explain: "" },
];
const fact = (id: string, quote: string, pct: string | null, o: Partial<V2Fact> = {}): V2Fact =>
  ({
    id,
    label: "Emergency room care",
    column: "Network Provider",
    state: pct === null ? "couldnt_confirm" : "verified",
    quote,
    page: 3,
    categoryKey: "er",
    value: pct === null ? null : { kind: "percent", number: pct, basis: "not_stated" },
    ...o,
  }) as V2Fact;
const OUT = { column: "Out-of-Network Provider", outOfNetwork: true as const };
const inn = fact("in", "20% coinsurance", "20");
const innUnsure = fact("in-u", "20% coinsurance", null);
const out = fact("out", "40% coinsurance", "40", { ...OUT, conditions: ["after deductible"] });
const doc = (documentId: string, facts: V2Fact[]): V2Document => ({
  documentId,
  filename: `${documentId}.pdf`,
  pages: 6,
  facts,
  openItems: [],
  categories: CATS,
  categorySearch: {},
  checksIncomplete: false,
});

describe("which fact is the headline", () => {
  it("a confirmed in-network fact, wherever it stands", () => {
    expect(headlineOf([out, inn])).toEqual({ fact: inn });
    expect(headlineOf([inn, out])).toEqual({ fact: inn });
  });
  it("in-network not confirmed or not read: the out-of-network fact is only named under it", () => {
    expect(headlineOf([out, innUnsure])).toEqual({ fact: innUnsure, out });
    expect(headlineOf([out])).toEqual({ fact: out, out });
    const no = { ...out, state: "not_covered" as const };
    expect(headlineOf([no])).toEqual({ fact: no, out: no });
  });
  it("nothing out of network: unchanged", () => {
    expect(headlineOf([innUnsure])).toEqual({ fact: innUnsure });
    expect(headlineOf([])).toBeNull();
  });
});

const cellHtml = (M: ReturnType<typeof demoModel>, id: string, k: string) =>
  renderToStaticMarkup(
    createElement(
      DemoContext.Provider,
      { value: { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" } },
      createElement(Cell, { id, k }),
    ),
  )
    .replace(/<[^>]+>/g, "|")
    .replace(/\|+/g, "|")
    .replace(/&#x27;/g, "'");

describe("a plan's own list", () => {
  it("in-network confirmed: it is the headline although the out-of-network fact comes first", () => {
    const B = bundleFromEngine([doc("d", [out, inn])]);
    expect(B.FACTS.d.er).toMatchObject({ s: "v", w: "20% coinsurance" });
    expect(B.FACTS.d.er!.o).toBeUndefined();
  });

  for (const [name, facts] of [["not read", [out]], ["not confirmed", [out, innUnsure]]] as const)
    it(`in-network ${name}: the headline says so; the out-of-network price is named, with its condition`, () => {
      const M = demoModel(bundleFromEngine([doc("d", [...facts])]));
      const c = M.F("d", "er")!;
      expect(c).toMatchObject({ s: "u", n: 0, d: "In-network price not confirmed" });
      const html = cellHtml(M, "d", "er");
      expect(html).toContain("|Couldn't confirm|");
      expect(html).toContain("|In-network price not confirmed|");
      expect(html.replace(/\|/g, "")).toMatch(/Out-of-network: 40% coinsurance.*after deductible/);
      expect(html).not.toContain("Verified");
      // never scored as meeting or missing a need
      const er = unsetNeeds().map((n, i) => ({ ...n, on: i === 1 }));
      expect(M.score("d", ["d"], er).li.map((l) => l.mark)).toEqual(["unknown"]);
    });

  it("the chat still quotes the out-of-network price, under a label that names its column", () => {
    const row = screenRows([doc("d", [out])]).rowOf("d", "d", "out")!;
    expect(row).toMatchObject({ state: "v", quote: "40% coinsurance", label: "Emergency room care (Out-of-Network Provider)" });
    expect(row.conditions).toEqual(["after deductible"]);
  });
});

describe("the comparison", () => {
  const bindings = ["da", "db"].map((documentId, i) => ({
    planId: documentId,
    documentId,
    level: null,
    request: { plan_id: `p${i + 1}`, document_sha256: String(i).repeat(64), level_id: null },
  }));
  const f = (x: V2Fact) => ({ id: x.id, state: x.state, benefit_label: x.label });
  const view = (a: V2Fact[], cellOfA: V2Fact) => {
    const docs = [doc("da", a), doc("db", [{ ...inn, id: "b-in" }])];
    const b = docs[1].facts[0];
    const answer = {
      plan_ids: ["p1", "p2"],
      rows: [
        {
          key: "row-er", label: "ER visit", category_key: "er", group: "must_know", section: "in_all", weight: 3,
          markers: ["differs"], cells: { p1: f(cellOfA), p2: f(b) }, details: { p1: a.map(f), p2: [f(b)] },
        },
      ],
    };
    // as the browser gets it: JSON over the network, no shared objects
    return { docs, view: JSON.parse(JSON.stringify(toCompareView(answer as never, bindings, docs))) as ReturnType<typeof toCompareView> };
  };

  for (const [name, facts, cell] of [["not read", [out], out], ["not confirmed", [out, innUnsure], innUnsure]] as const)
    it(`in-network ${name}: says so beside the other plan's price, and is not marked "Differs"`, () => {
      const r = view([...facts], cell);
      expect(r.view.rows[0].markers).toEqual([]);
      const M = demoModel(bundleFromComparison(r.docs, r.view));
      expect(M.F("da", "row-er")).toMatchObject({ s: "u", d: "In-network price not confirmed", o: { v: expect.stringContaining("40% coinsurance"), c: ["after deductible"] } });
      // out-of-network words never stand unnamed as what the document says
      expect(M.F("da", "row-er")!.w).toBe(cell.outOfNetwork ? "" : cell.quote);
      expect(M.F("db", "row-er")).toMatchObject({ s: "v", w: "20% coinsurance" });
    });

  it("in-network confirmed on both: the marker and the values stay", () => {
    const r = view([inn, out], inn);
    expect(r.view.rows[0].markers).toEqual(["differs"]);
    expect(r.view.rows[0].cells.da).toEqual({ kind: "fact", fact: inn });
  });
});

describe("a plan's name", () => {
  const name = (filename: string, levels?: string[]) => {
    const M = demoModel(bundleFromEngine([{ ...doc("d", [inn]), filename, ...(levels ? { levels } : {}) }]));
    return Object.keys(M.PLANS ?? { d: 0 }).map(M.nm);
  };
  it('says "Plan" once when the name ends with it, and keeps printed levels', () => {
    expect(name("acme-savings-plan.pdf")[0]).toMatch(/savings plan$/i);
    expect(name("acme-savings-plan.pdf")[0]).not.toMatch(/plan plan$/i);
    expect(name("acme-savings.pdf")[0]).toMatch(/savings Plan$/i);
  });
});

/** Live test 2026-12-29 (D-166): a state exchange plan's first column is only for Indian Health
 *  Care Providers, and its "No charge" was shown as the plan's price. Made-up plans. */
describe("a price only for Indian Health Care Providers", () => {
  const IHCP = "Indian Health Care Provider (IHCP) (You will pay the least)";
  const free = fact("ihcp", "No charge", "0", { column: IHCP });
  const mine = fact("non", "40% coinsurance", "40", { column: "Non-IHCP In-Network Provider (You will pay more)" });
  const mineUnsure = { ...mine, state: "couldnt_confirm" as const, value: null };
  const bindings = [{ planId: "da", documentId: "da", level: null, request: { plan_id: "p1", document_sha256: "0".repeat(64), level_id: null } }];
  const compared = (facts: V2Fact[]) => {
    const docs = [doc("da", facts)];
    const f = (x: V2Fact) => ({ id: x.id, state: x.state, benefit_label: x.label });
    const row = { key: "row-er", label: "ER visit", category_key: "er", group: "must_know", section: "in_all", weight: 3, markers: [], cells: { p1: f(facts[0]) }, details: { p1: facts.map(f) } };
    return demoModel(bundleFromComparison(docs, toCompareView({ plan_ids: ["p1"], rows: [row] } as never, bindings, docs))).F("da", "row-er");
  };

  it("is told by its printed column, also when the PDF splits the words", () => {
    for (const column of [IHCP, "Indian Heal th Care Provider (IHC P)"]) expect(indianHealthOnly({ column })).toBe(true);
    for (const column of ["Non-IHCP Network Provider", `${IHCP} Non-IHCP In-Network Provider`, "Tier 1 Provider", ""])
      expect(indianHealthOnly({ column })).toBe(false);
  });
  it("is never the headline: the plan's own price is, and this one keeps a row naming its column", () => {
    const B = bundleFromEngine([doc("d", [free, mine])]);
    expect(B.FACTS.d.er).toMatchObject({ s: "v", w: "40% coinsurance" });
    const own = Object.entries(B.FACTS.d).filter(([k]) => k !== "er");
    expect(own.map(([k, c]) => [B.CAT[k][1], c!.w])).toEqual([[`Emergency room care (${IHCP})`, "No charge"]]);
    expect(compared([free, mine])).toMatchObject({ s: "v", w: "40% coinsurance" });
  });
  it("the plan's own price not confirmed or not read: the row says so, never the special price", () => {
    expect(bundleFromEngine([doc("d", [free, mineUnsure])]).FACTS.d.er).toMatchObject({ s: "u", w: "40% coinsurance" });
    expect(compared([free, mineUnsure])).toMatchObject({ s: "u" });
    const B = bundleFromEngine([doc("d", [free])]);
    expect(B.FACTS.d.er).toMatchObject({ s: "u", d: "In-network price not confirmed", w: "", n: 0 });
    expect(Object.values(B.FACTS.d).map((c) => c!.w)).toContain("No charge");
    expect(compared([free])).toMatchObject({ s: "u", d: "In-network price not confirmed", w: "" });
  });
  it("the chat's answer lists it after the plan's own price, whatever the document's order (D-169)", () => {
    const d = doc("d", [free, mine]);
    const said = replyText(answerChat({ question: "How much do I pay for an emergency room visit?", documents: [d], pages: {} }));
    expect(said).toContain("40% coinsurance");
    expect(said).toContain("No charge");
    expect(said.indexOf("40% coinsurance")).toBeLessThan(said.indexOf("No charge"));
  });
  it("the chat says the plan's own price first, and names the column of the other", () => {
    const d = doc("d", [free, mine]);
    expect(factsOf(chatPlans([d])[0], d).map((f) => f.id)).toEqual(["non", "ihcp"]);
    expect(screenRows([d]).rowOf("d", "d", "ihcp")!.label).toBe(`Emergency room care (${IHCP})`);
    expect(screenRows([d]).rowOf("d", "d", "non")).toMatchObject({ label: "ER visit", quote: "40% coinsurance" });
  });
});

/** Live test 2026-12-29 (D-167): a plan's price table prints a price for a benefit its list of
 *  excluded services also names; with the price not confirmed the row said "Not covered". */
describe("the exclusions list against an unconfirmed price", () => {
  const listed = fact("list", "Emergency services", null, { state: "not_covered", column: "", page: 5 });
  it("is not the answer: the row says the price isn't confirmed; the list keeps its own row", () => {
    expect(headlineOf([listed, innUnsure])).toEqual({ fact: innUnsure });
    const B = bundleFromEngine([doc("d", [listed, innUnsure])]);
    expect(B.FACTS.d.er).toMatchObject({ s: "u", p: 3 });
    expect(Object.values(B.FACTS.d).filter((c) => c!.s === "x")).toHaveLength(1);
  });
  it("stands when the table prints nothing for it, or itself says not covered", () => {
    expect(headlineOf([listed])).toEqual({ fact: listed });
    const cell = { ...inn, state: "not_covered" as const };
    expect(headlineOf([cell, innUnsure])).toEqual({ fact: cell });
  });
  it("a confirmed price stays the headline", () => {
    expect(headlineOf([inn, listed])).toEqual({ fact: inn });
  });
});
