import { describe, expect, it } from "vitest";
import { bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { demoModel, initialNeeds } from "@/app/demo/lib/demo-logic";
import type { V2Document, V2Fact } from "@/app/lib/engine/client";

const CATS = [
  { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "You pay this first." },
  { key: "coins", name: "Coinsurance", tier: 1, order: 4, explain: "You split the bill." },
  { key: "mat", name: "Maternity", tier: 2, order: 6, explain: "Pregnancy care." },
];
const fact = (o: Partial<V2Fact>): V2Fact => ({
  id: "x",
  label: "Deductible",
  column: "",
  state: "couldnt_confirm",
  quote: "$250",
  page: 1,
  categoryKey: null,
  value: null,
  ...o,
});
const doc = (id: string, facts: V2Fact[], search: Record<string, number | null>): V2Document => ({
  documentId: id,
  filename: `${id}-student-plan.pdf`,
  pages: 4,
  facts,
  openItems: [],
  categories: CATS,
  categorySearch: search,
  checksIncomplete: false,
});

const A = doc(
  "a",
  [
    fact({ id: "a1", column: "In-Network", quote: "$500 per Policy Year", page: 2, categoryKey: "ded" }),
    fact({ id: "a2", label: "Coinsurance", quote: "80%", page: 3, categoryKey: "coins" }),
    fact({ id: "a3", label: "Surgeon's benefit", quote: "$1,000", page: 3 }),
    fact({ id: "a4", label: "Maternity", state: "not_mentioned", page: 1, categoryKey: "mat" }),
  ],
  { mat: null },
);
const STORED = "You pay nothing for anything, ever.";
const B = doc(
  "b",
  [
    fact({
      id: "b1",
      quote: "$250 per Policy Year",
      state: "verified",
      categoryKey: "ded",
      value: { kind: "amount", number: "250", currency: "USD", basis: "per_year", year_kind: "policy", text: null, counts_toward_deductible: null },
      // a stored sentence (older result or an edit) is never shown (owner #38-1, D-062)
      ...({ plain: STORED } as Partial<V2Fact>),
      // the engine's judge confirmed this fact's line (D-093)
      plainChecked: true,
    }),
    // an unverified fact never shows a plain line, even if one were sent
    fact({ id: "b4", label: "Coinsurance", quote: "80%", page: 2, categoryKey: "coins", ...({ plain: "You pay 80%." } as Partial<V2Fact>) }),
    fact({ id: "b2", column: "Out-of-Network", quote: "$500", page: 2, categoryKey: "ded" }),
    fact({ id: "b3", label: "Maternity", state: "not_covered", quote: "Pregnancy is not covered", page: 4, categoryKey: "mat" }),
  ],
  { coins: 3 },
);

describe("bundleFromEngine (real engine results in the demo's shape)", () => {
  const { CAT, DOCS, FACTS, PLANS } = bundleFromEngine([A, B]);

  it("maps state, printed words, page and look; no value or plain line unless verified", () => {
    expect(FACTS.a?.ded).toEqual({
      s: "u",
      d: "Check page 2",
      n: 0,
      b: "",
      w: "$500 per Policy Year",
      p: 2,
      pl: "",
      look: "Row Deductible · Column In-Network",
      k: "",
    });
    expect(FACTS.b?.ded).toMatchObject({ s: "v", d: "$250 per year", n: 250, b: "year", w: "$250 per Policy Year" });
    // the line is rebuilt from the verified value by one template, never a stored sentence
    expect(FACTS.b?.ded).toMatchObject({ pl: "You pay the first $250 of covered care each year before the plan starts paying.", k: "amount" }); // explains (D-095)
    expect(JSON.stringify(FACTS)).not.toContain(STORED);
    expect(FACTS.b?.coins).toMatchObject({ s: "u", pl: "" });
  });

  it("a basis not stated: the line repeats the printed words, never a number in other words", () => {
    // value kind deliberately "amount" for a printed percent: the line must not say "$80"
    const v = { kind: "amount", number: "80", currency: "USD", basis: "not_stated", year_kind: null, text: null, counts_toward_deductible: null } as V2Fact["value"];
    const { FACTS: F } = bundleFromEngine([doc("c", [fact({ id: "c1", label: "Coinsurance", quote: "80% after Deductible", state: "verified", categoryKey: "coins", value: v, plainChecked: true })], {})]);
    expect(F.c?.coins?.pl).toBe('For Coinsurance, the document states "80% after Deductible".');
  });

  it("shows a line only when the engine's judge confirmed that exact line (D-093, D-095)", () => {
    const v = B.facts[0];
    const shown = (o: Partial<V2Fact>) => bundleFromEngine([doc("d", [{ ...v, id: "d1", ...o }], {})]).FACTS.d?.ded?.pl;
    expect(shown({})).toBe("You pay the first $250 of covered care each year before the plan starts paying.");
    expect(shown({ plainChecked: undefined })).toBe(""); // never checked, or the check failed
    expect(shown({ plainChecked: true, state: "couldnt_confirm" })).toBe(""); // verified only
  });

  it("never turns absence into Not covered", () => {
    expect(FACTS.b?.mat).toMatchObject({ s: "x", d: "Not covered", pl: "" }); // the engine's own state
    expect(FACTS.a?.mat).toBeUndefined(); // not_mentioned fact dropped; search found nothing
    expect(FACTS.a?.coins).toMatchObject({ s: "u", d: "Check page 3" }); // a's own printed fact
    const searched = bundleFromEngine([A, doc("c", [], { coins: 3 })]).FACTS.c?.coins;
    expect(searched).toEqual({ s: "u", d: "Check page 3", n: 0, b: "", w: "", p: 3, pl: "", look: "", k: "" });
  });

  it("keeps unmapped and second facts as plan-specific rows in the document's words", () => {
    const own = Object.entries(CAT).filter(([k]) => k.startsWith("p:"));
    expect(own.map(([, c]) => c)).toEqual([
      [3, "Surgeon's benefit", ""],
      [3, "Deductible (Out-of-Network)", ""],
    ]);
    expect(Object.keys(CAT).slice(0, 3)).toEqual(["ded", "coins", "mat"]); // tier, then order
  });

  it("is one plan per document until levels are read", () => {
    expect(PLANS).toEqual({ a: ["a", "Plan"], b: ["b", "Plan"] });
    expect(DOCS[0]).toMatchObject({ family: "A student plan", file: "a-student-plan.pdf", contacts: [] });
  });

  it("lines plans up on the same category rows", () => {
    const M = demoModel({ CAT, DOCS, FACTS, PLANS });
    expect(M.sections(["a", "b"], 3).all).toEqual(["ded", "coins", "mat"].filter((k) => k !== "mat"));
  });

  it("scores verified values only, exactly like the demo's score()", () => {
    const amount = (n: string, basis: string, kind = "amount") => ({
      kind, number: n, currency: "USD", basis, year_kind: null, text: null, counts_toward_deductible: null,
    }) as V2Fact["value"];
    const v = (id: string, categoryKey: string, value: V2Fact["value"]) =>
      fact({ id, categoryKey, state: "verified", value, quote: "printed" });
    const cats = [
      ...CATS,
      { key: "oop", name: "Most you pay in a year", tier: 1, order: 2, explain: "" },
      { key: "er", name: "ER visit", tier: 1, order: 3, explain: "" },
      { key: "pre", name: "Pre-existing", tier: 1, order: 6, explain: "" },
    ];
    const d = (id: string, facts: V2Fact[]) => ({ ...doc(id, facts, {}), categories: cats });
    const P = d("p", [
      v("p1", "ded", amount("250", "per_year")), // <= $500: met (not a must-have)
      v("p2", "oop", amount("6000", "per_year")), // > $5,000: a must-have missed
      v("p3", "er", amount("150", "per_visit")), // can't be told from one value: unknown
      fact({ id: "p4", categoryKey: "pre", state: "couldnt_confirm" }), // unconfirmed: not met
    ]);
    const Q = d("q", [
      v("q1", "ded", amount("100", "per_incident")), // another basis: shown, not scored
      v("q2", "oop", amount("80", "per_year", "percent")), // not an amount: not compared
    ]);
    const M = demoModel(bundleFromEngine([P, Q]));
    const needs = initialNeeds();
    const sp = M.score("p", ["p", "q"], needs);
    expect(sp.li.map((l) => l.mark)).toEqual(["missed", "unknown", "unknown", "met"]);
    expect(sp.miss).toEqual(["Yearly max at most"]);
    // weights: must-have 3, nice 1; met only the deductible (1) of 3+3+3+1
    expect(sp.p).toBe(Math.round((1 / 10) * 100));
    const sq = M.score("q", ["p", "q"], needs);
    expect(sq.li.map((l) => l.mark)).toEqual(["unknown", "unknown", "unknown", "basis"]);
    expect(sq.p).toBe(0);
    expect(sq.li[3].text).toMatch(/different basis \(per illness or injury\), not scored/);
    // owner charter 2026-12-09: how many needs were scored, and any must-have not checked
    // evacuation is in no document: asked, not scored
    expect(M.needsScored("p", ["p", "q"], needs)).toEqual({
      asked: 5,
      scored: 2,
      mustUnchecked: ["ER with no per-visit cap", "Condition I had before covered"],
    });
    expect(M.needsScored("q", ["p", "q"], needs)).toEqual({
      asked: 5,
      scored: 0,
      mustUnchecked: ["Yearly max at most", "ER with no per-visit cap", "Condition I had before covered"],
    });
  });

  it("shows a basis not stated as printed, with the note, and never scores it (D-047)", () => {
    const value = (basis: string, n = "300") =>
      ({ kind: "amount", number: n, currency: "USD", basis, year_kind: null, text: null, counts_toward_deductible: null }) as V2Fact["value"];
    const R = doc("r", [
      fact({ id: "r1", categoryKey: "ded", state: "verified", value: value("not_stated"), quote: "Up to $300 not subject to deductible" }),
    ], {});
    const T = doc("t", [
      fact({ id: "t1", categoryKey: "ded", state: "verified", value: value("per_trip", "250"), quote: "$250 per covered trip" }),
    ], {});
    const U = doc("u", [
      fact({ id: "u1", categoryKey: "ded", state: "verified", value: value("per_period_of_coverage", "250"), quote: "$250 per period of coverage" }),
    ], {});
    const B = bundleFromEngine([R, T, U]);
    // the printed qualifiers stay in the shown words; no basis is guessed
    expect(B.FACTS.r.ded).toMatchObject({
      d: "Up to $300 not subject to deductible (basis not stated in document)",
      b: "unstated",
    });
    expect(B.FACTS.t.ded).toMatchObject({ d: "$250 per trip", b: "trip" });
    // a period of coverage is not a trip
    expect(B.FACTS.u.ded).toMatchObject({ d: "$250 per period of coverage", b: "period" });
    const M = demoModel(B);
    const sr = M.score("r", ["r", "t", "u"], initialNeeds());
    const ded = sr.li.find((l) => l.text.startsWith("Deductible"));
    expect(ded).toMatchObject({ mark: "basis" });
    expect(ded?.text).toMatch(/basis not stated in document, not scored/);
    // the two-illness example never assumes how often an unstated deductible applies
    const w = M.whatIf(["r", "t", "u"]);
    expect(w[0]).toMatchObject({ fact: undefined, amount: 0 });
    expect(w[0].how).toMatch(/basis not stated in document/);
    expect(w[1]).toMatchObject({ how: "Once for the whole trip", amount: 250 });
    expect(w[2].fact).toBeUndefined();
  });
});

describe("bundleFromEngine with plan levels (WP6: levels count as plans)", () => {
  const verified = (o: Partial<V2Fact>) =>
    fact({
      state: "verified",
      value: { kind: "amount", number: "500", currency: "USD", basis: "per_visit", year_kind: null, text: null, counts_toward_deductible: null },
      ...o,
    });
  const L: V2Document = {
    ...doc(
      "l",
      [
        verified({ id: "l1", categoryKey: "ded", quote: "$500 per visit", planLevel: "Basic" }),
        verified({ id: "l2", categoryKey: "ded", quote: "$900 per visit", planLevel: "Premium Plan" }),
        fact({ id: "l3", categoryKey: "coins", quote: "80%", page: 2 }), // shared by both levels
        verified({ id: "l4", label: "Clinic Pass", categoryKey: "ded", quote: "$10 per visit", person: "Kid", planLevel: "Basic" }),
      ],
      {},
    ),
    levels: ["Basic", "Premium Plan"],
  };
  const { CAT, DOCS, FACTS, PLANS } = bundleFromEngine([L, A]);

  it("gives one plan per printed level, in document order", () => {
    expect(PLANS).toEqual({ "l~1": ["l", "Basic"], "l~2": ["l", "Premium Plan"], a: ["a", "Plan"] });
    expect(DOCS[0]).toMatchObject({ levels: ["Basic", "Premium Plan"], plans: ["l~1", "l~2"] });
  });

  it("puts a level's value under that level only, a shared value under every level", () => {
    expect(FACTS["l~1"]?.ded).toMatchObject({ s: "v", w: "$500 per visit", look: "Row Deductible · Column Basic" });
    expect(FACTS["l~2"]?.ded).toMatchObject({ s: "v", w: "$900 per visit", look: "Row Deductible · Column Premium Plan" });
    expect(FACTS["l~1"]?.coins).toMatchObject({ s: "u", w: "80%" });
    expect(FACTS["l~2"]?.coins).toMatchObject({ s: "u", w: "80%" });
  });

  it("shows a person column's value on its own row, labelled with the person", () => {
    const own = Object.entries(CAT).find(([k]) => k === "p:l:3");
    expect(own?.[1]).toEqual([3, "Clinic Pass (Kid)", ""]);
    expect(FACTS["l~1"]?.["p:l:3"]).toMatchObject({ w: "$10 per visit", look: "Row Clinic Pass · Column Basic · Kid" });
    expect(FACTS["l~2"]?.["p:l:3"]).toBeUndefined(); // a Basic value, never Premium's
  });
});

describe("plan names on screen", () => {
  const named = (name: string, levels?: string[]) => {
    const d: V2Document = {
      ...doc("n", levels ? [fact({ id: "n1", planLevel: levels[0], categoryKey: "ded" })] : [fact({ id: "n1", categoryKey: "ded" })], {}),
      family: { name, fromDocument: true, page: 1 },
      ...(levels ? { levels } : {}),
    };
    const b = bundleFromEngine([d]);
    return Object.keys(b.PLANS).map((id) => demoModel(b).nm(id));
  };
  it("never says Plan twice for a document that prints no level", () => {
    expect(named("Example Health: Savings Plan")).toEqual(["Example Health: Savings Plan"]);
    expect(named("Example Health: Silver 3")).toEqual(["Example Health: Silver 3 Plan"]);
  });
  it("keeps a printed level after the name", () => {
    expect(named("Example Health Plan", ["Basic", "Plus"])).toEqual(["Example Health Plan Basic", "Example Health Plan Plus"]);
  });
});
