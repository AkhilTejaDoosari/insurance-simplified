/**
 * P7b keyed match cases (docs/v2/scope.md "Match gauge"; PROGRESS.md P7b done-when:
 * match-score correctness 100% on keyed cases).
 *
 * Every expected value below was computed BY HAND from the made-up plans and the rules,
 * before the cases were run. Nothing here is real document text.
 *
 * Rules keyed (needs, in order: oop, er, pre, ded, evac; must-have weight 3, nice 1):
 * - only a VERIFIED value can meet a need; Not covered never meets one (missed);
 * - couldn't confirm / conflicting / not mentioned by this plan (another selected plan
 *   mentions it) / a value that can't be compared from its wording: unknown, counted in the
 *   total and counted separately ("N couldn't be confirmed");
 * - a need with a basis compares like basis only: another basis, "basis not stated" or no
 *   basis at all is shown and NOT scored (left out of the total);
 * - a need no selected plan mentions is left out ("no selected document mentions it");
 * - percent = round(met weight / scored weight * 100), 0 when nothing is scored;
 * - gauge: green >= 80 with no missed must-have, amber 50-79, red < 50 or any missed must-have;
 * - the Show filter never changes the score.
 */
import React, { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bundleFromEngine, parseDemoBundle } from "@/app/demo/lib/demo-adapter";
import { demoModel, initialNeeds, type BreakdownMark, type NeedState } from "@/app/demo/lib/demo-logic";
import { ResultsMain } from "@/app/demo/components/ResultsMain";
import { DemoContext } from "@/app/demo/components/shared";
import type { V2Document, V2Fact } from "@/app/lib/engine/client";

// Components compile with the classic JSX runtime under Vitest.
(globalThis as { React?: typeof React }).React ??= React;

/* ------------------------------------------------------------ made-up plans */

const CATS = [
  { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "" },
  { key: "oop", name: "Most you pay in a year", tier: 1, order: 2, explain: "" },
  { key: "er", name: "ER visit", tier: 1, order: 3, explain: "" },
  { key: "pre", name: "Condition you had before", tier: 1, order: 4, explain: "" },
  { key: "mat", name: "Maternity", tier: 2, order: 1, explain: "" },
  { key: "evac", name: "Evacuation", tier: 3, order: 1, explain: "" },
];
type Value = NonNullable<V2Fact["value"]>;
const val = (kind: Value["kind"], number: string | null, basis: Value["basis"], text: string | null = null): Value => ({
  kind,
  number,
  currency: kind === "amount" ? "USD" : null,
  basis,
  year_kind: null,
  text,
  counts_toward_deductible: null,
});
let n = 0;
const fact = (categoryKey: string, state: V2Fact["state"], value: Value | null = null, o: Partial<V2Fact> = {}): V2Fact => ({
  id: `f${++n}`,
  label: categoryKey,
  column: "",
  state,
  quote: "made-up printed words",
  page: 2,
  categoryKey,
  value,
  ...o,
});
const v = (k: string, value: Value, o: Partial<V2Fact> = {}) => fact(k, "verified", value, o);
const doc = (id: string, facts: V2Fact[], levels?: string[]): V2Document => ({
  documentId: id,
  filename: `${id}.pdf`,
  pages: 6,
  ...(levels ? { levels } : {}),
  facts,
  openItems: [],
  categories: CATS,
  categorySearch: {},
  checksIncomplete: false,
});

const A = doc("a", [
  v("oop", val("amount", "5000", "per_year")), // <= 5,000: met at the boundary
  v("er", val("amount", "250", "per_visit")), // a cap can't be told from one value: unknown
  fact("pre", "not_covered"), // Not covered: missed (must-have)
  v("ded", val("amount", "400", "per_year")), // <= 500: met
  v("evac", val("amount", "100000", "lifetime")), // >= 100,000: met at the boundary
  v("mat", val("amount", "1000", "per_year")), // no need: only listed
]);
const B = doc(
  "b",
  [
    v("ded", val("amount", "500", "per_year"), { planLevel: "Gold" }), // met at the boundary
    v("ded", val("amount", "100", "per_incident"), { planLevel: "Silver" }), // other basis: not scored
    v("oop", val("amount", "6000", "per_year")), // shared by both levels: missed (must-have)
    fact("er", "couldnt_confirm"), // shared: unknown
    v("evac", val("amount", "99999", "per_period_of_coverage"), { planLevel: "Gold" }), // missed (nice)
    v("evac", val("amount", "200000", "per_trip"), { planLevel: "Silver" }), // met
  ],
  ["Gold", "Silver"],
);
const C = doc("c", [
  v("ded", val("amount", "200", "not_stated")), // basis not stated: shown, not scored
  v("oop", val("percent", "80", "per_year")), // not an amount: can't be compared
]);
const D = doc("d", [
  v("oop", val("amount", "3000", "per_year")), // met
  fact("er", "conflicting"), // unknown
  v("pre", val("duration_days", "180", "not_applicable")), // a waiting period is not "covered": unknown
  v("ded", val("amount", "0", "per_year")), // $0 <= 500: met
  fact("evac", "not_covered"), // Not covered: missed (nice), whatever the threshold
]);
const E = doc("e", [
  v("oop", val("amount", "4000", "per_period_of_coverage")), // other basis: not scored
  v("ded", val("amount", "300", "not_applicable")), // no basis to compare: not scored
  v("evac", val("amount", "100000", "per_trip")), // met
]);

const M = demoModel(bundleFromEngine([A, B, C, D, E]));
const S1 = ["a", "b~1", "b~2", "c", "d"];

// A saved demo-shaped bundle (no value kind): compared the way the approved demo compares.
const Z = demoModel(
  parseDemoBundle({
    CAT: {
      oop: [1, "Most you pay in a year", ""],
      er: [1, "ER visit", ""],
      pre: [1, "Condition you had before", ""],
      ded: [1, "Deductible", ""],
      evac: [3, "Evacuation", ""],
    },
    DOCS: [
      { id: "z", file: "z.pdf", family: "Zulu Care", type: "t", pages: 9, offset: 0, levels: ["One", "Two"], plans: ["z1", "z2"], initial: true, contacts: [] },
    ],
    PLANS: { z1: ["z", "One"], z2: ["z", "Two"] },
    FACTS: {
      z1: {
        oop: { s: "v", d: "$3,000 per year", n: 3000, b: "year", w: "w", p: 1, pl: "", look: "" },
        er: { s: "v", d: "$250 per visit, then 100%", n: 1, b: "visit", w: "w", p: 1, pl: "", look: "" },
        pre: { s: "v", d: "Covered", n: 1, b: "", w: "w", p: 1, pl: "", look: "" },
        ded: { s: "v", d: "$250 per year", n: 250, b: "year", w: "w", p: 1, pl: "", look: "" },
        evac: { s: "v", d: "Up to $50,000", n: 50000, b: "", w: "w", p: 1, pl: "", look: "" },
      },
      z2: {
        oop: { s: "v", d: "$3,000 per year", n: 3000, b: "year", w: "w", p: 1, pl: "", look: "" },
        er: { s: "v", d: "$250 per visit, then 100%", n: 1, b: "visit", w: "w", p: 1, pl: "", look: "" },
        pre: { s: "v", d: "Covered", n: 1, b: "", w: "w", p: 1, pl: "", look: "" },
        ded: { s: "x", d: "Not covered", n: 0, b: "", w: "w", p: 1, pl: "", look: "" },
        evac: { s: "v", d: "Up to $50,000", n: 50000, b: "", w: "w", p: 1, pl: "", look: "" },
      },
    },
  }),
);

/* ------------------------------------------------------------ needs variants */

const NEED = { oop: 0, er: 1, pre: 2, ded: 3, evac: 4 } as const;
type NeedKey = keyof typeof NEED;
const needs = (patch: Partial<Record<NeedKey, Partial<NeedState>>> = {}): NeedState[] =>
  initialNeeds().map((x, i) => {
    const key = (Object.keys(NEED) as NeedKey[]).find((k) => NEED[k] === i)!;
    return { ...x, ...patch[key] };
  });
const allMust = () => needs({ ded: { must: true }, evac: { must: true } });

const L = {
  oop: "Yearly max at most",
  er: "ER with no per-visit cap",
  pre: "Condition I had before covered",
  ded: "Deductible per year at most",
  evac: "Evacuation at least",
};

/* ------------------------------------------------------------ the keyed table (hand-computed) */

interface Keyed {
  n: number;
  what: string;
  model?: "Z";
  plan: string;
  ids: string[];
  needs: NeedState[];
  p: number;
  unk: number;
  miss: string[];
  marks: BreakdownMark[];
  tone?: "signal" | "amber" | "leaf";
}

const KEYED: Keyed[] = [
  // --- five plans selected, default needs (oop 5,000 must · er must · pre must · ded 500 nice · evac 100,000 nice)
  { n: 1, what: "boundary met (oop = 5,000, evac = 100,000), Not covered must-have missed", plan: "a", ids: S1, needs: needs(),
    p: 45, unk: 1, miss: [L.pre], marks: ["met", "unknown", "missed", "met", "met"], tone: "signal" }, // 5/11
  { n: 2, what: "level Gold: shared oop missed, couldn't confirm, not mentioned, ded boundary met", plan: "b~1", ids: S1, needs: needs(),
    p: 9, unk: 2, miss: [L.oop], marks: ["missed", "unknown", "unknown", "met", "missed"], tone: "signal" }, // 1/11
  { n: 3, what: "level Silver: per-illness deductible shown, not scored", plan: "b~2", ids: S1, needs: needs(),
    p: 10, unk: 2, miss: [L.oop], marks: ["missed", "unknown", "unknown", "basis", "met"], tone: "signal" }, // 1/10
  { n: 4, what: "percent max can't be compared; basis not stated not scored; three not mentioned", plan: "c", ids: S1, needs: needs(),
    p: 0, unk: 4, miss: [], marks: ["unknown", "unknown", "unknown", "basis", "unknown"], tone: "signal" }, // 0/10
  { n: 5, what: "conflicting, waiting period not proof of cover, zero deductible met, evac Not covered", plan: "d", ids: S1, needs: needs(),
    p: 36, unk: 2, miss: [], marks: ["met", "unknown", "unknown", "met", "missed"], tone: "signal" }, // 4/11
  // --- thresholds at the boundary
  { n: 6, what: "oop threshold one below the value: must-have missed", plan: "a", ids: S1, needs: needs({ oop: { th: 4999 } }),
    p: 18, unk: 1, miss: [L.oop, L.pre], marks: ["missed", "unknown", "missed", "met", "met"] }, // 2/11
  { n: 7, what: "ded threshold equal to the value: met", plan: "a", ids: S1, needs: needs({ ded: { th: 400 } }),
    p: 45, unk: 1, miss: [L.pre], marks: ["met", "unknown", "missed", "met", "met"] }, // 5/11
  { n: 8, what: "ded threshold one below the value: nice-to-have missed, not a must-have warning", plan: "a", ids: S1, needs: needs({ ded: { th: 399 } }),
    p: 36, unk: 1, miss: [L.pre], marks: ["met", "unknown", "missed", "missed", "met"] }, // 4/11
  { n: 9, what: "evac threshold one above the value: missed", plan: "a", ids: S1, needs: needs({ evac: { th: 100001 } }),
    p: 36, unk: 1, miss: [L.pre], marks: ["met", "unknown", "missed", "met", "missed"] }, // 4/11
  { n: 10, what: "level Gold ded threshold one below its level value", plan: "b~1", ids: S1, needs: needs({ ded: { th: 499 } }),
    p: 0, unk: 2, miss: [L.oop], marks: ["missed", "unknown", "unknown", "missed", "missed"] }, // 0/11
  { n: 11, what: "oop threshold equal to the shared value: Silver meets it", plan: "b~2", ids: S1, needs: needs({ oop: { th: 6000 } }),
    p: 40, unk: 2, miss: [], marks: ["met", "unknown", "unknown", "basis", "met"] }, // 4/10
  { n: 12, what: "oop threshold equal to the shared value: Gold meets it", plan: "b~1", ids: S1, needs: needs({ oop: { th: 6000 } }),
    p: 36, unk: 2, miss: [], marks: ["met", "unknown", "unknown", "met", "missed"] }, // 4/11
  // --- must-have / nice-to-have and needs turned off
  { n: 13, what: "pre made nice-to-have: no must-have warning, amber", plan: "a", ids: S1, needs: needs({ pre: { must: false } }),
    p: 56, unk: 1, miss: [], marks: ["met", "unknown", "missed", "met", "met"], tone: "amber" }, // 5/9
  { n: 14, what: "er turned off: left out of the total", plan: "a", ids: S1, needs: needs({ er: { on: false } }),
    p: 63, unk: 0, miss: [L.pre], marks: ["met", "missed", "met", "met"], tone: "signal" }, // 5/8 = 62.5
  { n: 15, what: "every need off: nothing scored", plan: "a", ids: S1, needs: needs({ oop: { on: false }, er: { on: false }, pre: { on: false }, ded: { on: false }, evac: { on: false } }),
    p: 0, unk: 0, miss: [], marks: [] },
  // --- needs no selected document mentions are left out
  { n: 16, what: "one plan alone: the same as among five (it mentions every need)", plan: "a", ids: ["a"], needs: needs(),
    p: 45, unk: 1, miss: [L.pre], marks: ["met", "unknown", "missed", "met", "met"] },
  { n: 17, what: "c alone: er, pre, evac mentioned by no selected document, left out", plan: "c", ids: ["c"], needs: needs(),
    p: 0, unk: 1, miss: [], marks: ["unknown", "basis"] }, // 0/3
  { n: 18, what: "both levels only: pre mentioned by neither, left out (Gold)", plan: "b~1", ids: ["b~1", "b~2"], needs: needs(),
    p: 13, unk: 1, miss: [L.oop], marks: ["missed", "unknown", "met", "missed"] }, // 1/8 = 12.5
  { n: 19, what: "both levels only: pre left out (Silver)", plan: "b~2", ids: ["b~1", "b~2"], needs: needs(),
    p: 14, unk: 1, miss: [L.oop], marks: ["missed", "unknown", "basis", "met"] }, // 1/7
  // --- gauge colour at its boundaries
  { n: 20, what: "exactly 50%, no must-have missed: amber", plan: "b~1", ids: ["b~1"], needs: needs({ oop: { on: false }, er: { on: false } }),
    p: 50, unk: 0, miss: [], marks: ["met", "missed"], tone: "amber" }, // 1/2
  { n: 21, what: "exactly 80%, no must-have missed: green", plan: "d", ids: ["d"], needs: needs({ er: { on: false }, pre: { on: false } }),
    p: 80, unk: 0, miss: [], marks: ["met", "met", "missed"], tone: "leaf" }, // 4/5
  { n: 22, what: "Not covered never meets a need, even at threshold 0", plan: "d", ids: ["d"], needs: needs({ er: { on: false }, pre: { on: false }, evac: { th: 0 } }),
    p: 80, unk: 0, miss: [], marks: ["met", "met", "missed"], tone: "leaf" },
  { n: 23, what: "saved demo-shaped plan: 80% but a missed must-have is red", model: "Z", plan: "z1", ids: ["z1", "z2"], needs: allMust(),
    p: 80, unk: 0, miss: [L.evac], marks: ["met", "met", "met", "met", "missed"], tone: "signal" }, // 12/15
  { n: 24, what: "saved demo-shaped plan: a Not covered deductible (n = 0) is missed, never met", model: "Z", plan: "z2", ids: ["z1", "z2"], needs: allMust(),
    p: 60, unk: 0, miss: [L.ded, L.evac], marks: ["met", "met", "met", "missed", "missed"], tone: "signal" }, // 9/15
  // --- like basis with like basis
  { n: 25, what: "max per period of coverage and a deductible with no basis: shown, not scored", plan: "e", ids: ["a", "e"], needs: needs(),
    p: 14, unk: 2, miss: [], marks: ["basis", "unknown", "unknown", "basis", "met"] }, // 1/7
  { n: 26, what: "another plan's odd bases never change this plan's score", plan: "a", ids: ["a", "e"], needs: needs(),
    p: 45, unk: 1, miss: [L.pre], marks: ["met", "unknown", "missed", "met", "met"] },
];

describe("P7b keyed match cases (hand-computed before running)", () => {
  it("has at least 25 keyed cases", () => {
    expect(KEYED.length).toBeGreaterThanOrEqual(25);
  });

  it.each(KEYED.map((c) => [`#${c.n} ${c.what}`, c] as const))("%s", (_, c) => {
    const model = c.model === "Z" ? Z : M;
    const s = model.score(c.plan, c.ids, c.needs);
    expect({ p: s.p, unk: s.unk, miss: s.miss, marks: s.li.map((l) => l.mark) }).toEqual({
      p: c.p,
      unk: c.unk,
      miss: c.miss,
      marks: c.marks,
    });
    if (c.tone) expect(model.gaugeTone(s)).toBe(c.tone);
  });

  it("names the needs no selected document mentions", () => {
    expect(M.unscoredNeeds(["c"], needs())).toEqual([
      "ER with no per-visit cap",
      "condition I had before covered",
      "evacuation at least",
    ]);
    expect(M.unscoredNeeds(["b~1", "b~2"], needs())).toEqual(["condition I had before covered"]);
    expect(M.unscoredNeeds(S1, needs())).toEqual([]);
  });

  it("says why a value is shown but not scored", () => {
    const e = M.score("e", ["a", "e"], needs()).li;
    expect(e[0].text).toBe("Yearly max at most $5,000 — different basis (per period of coverage), not scored");
    expect(e[3].text).toBe("Deductible per year at most $500 — no basis to compare, not scored");
    const d = M.score("d", S1, needs()).li;
    expect(d[2].text).toBe("Condition I had before covered — can't be compared from its wording (180 days)");
    expect(d[4].text).toBe("Evacuation at least $100,000 — Not covered");
  });
});

/* ------------------------------------------------------------ the filter never changes the score */

function render(ids: string[], cut: 1 | 2 | 3, ns: NeedState[] = needs()) {
  const actions = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
  const html = renderToStaticMarkup(
    createElement(
      DemoContext.Provider,
      { value: actions },
      createElement(ResultsMain, {
        ids,
        needs: ns,
        cut,
        swipe: false,
        animateGauges: false,
        filterRef: createRef<HTMLDivElement>(),
        onShowEverything: () => undefined,
        onMove: () => undefined,
        onOpenSidebar: () => undefined,
      }),
    ),
  );
  const text = html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const percents = [...html.matchAll(/aria-label="(\d+) percent match"/g)].map((m) => +m[1]);
  return { html, text, percents };
}

describe("P7b keyed cases: the Show filter never changes the score", () => {
  // hand-computed above: #1-#5. #4 scores nothing (every need unknown or not comparable):
  // its gauge shows "—", never 0% (owner order 2026-12-05; its keyed p stays 0 above)
  const EXPECTED = [45, 9, 10, 36];

  it.each([1, 2, 3] as const)("cut %i: every gauge shows the keyed percent", (cut) => {
    const { html, percents } = render(S1, cut);
    expect(percents).toEqual(EXPECTED);
    expect([...html.matchAll(/aria-label="No match score: not enough checked info"/g)]).toHaveLength(1);
  });

  it("must know only hides evacuation from the list but its need is still scored", () => {
    const { text } = render(S1, 1);
    expect(text).toContain("Showing must know only : 4 of 6 benefits. Hidden: 1 important and 1 good to know.");
    expect(text).toContain("Evacuation at least $100,000 — $100,000 for life");
    expect(text).toContain("The match score above always uses everything.");
  });

  it("counts unconfirmed separately, warns on a missed must-have, never says buy", () => {
    const { text } = render(S1, 2);
    expect(text).toContain("2 couldn't be confirmed");
    expect(text).toContain("Misses a must-have: Yearly max at most");
    expect(text).not.toMatch(/\bbuy\b/i);
  });
});
