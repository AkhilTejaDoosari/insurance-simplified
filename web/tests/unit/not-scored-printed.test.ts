// Final pass 2026-12-05 (production sample): "Not scored: yearly max at most, evacuation at
// least — no selected document mentions it" was shown although the engine's wording search
// found both printed (yearly max on page 2 of one plan, evacuation on pages 1 and 7). A need
// with no checked value is "not mentioned" only when no selected document prints its wording.
import { describe, expect, it } from "vitest";
import { bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { NEED_DEFS, demoModel, initialNeeds } from "@/app/demo/lib/demo-logic";

/** The three amount needs on, presets unchanged. */
const amountNeeds = () => initialNeeds().map((n, i) => ({ ...n, on: ["oop", "ded", "evac"].includes(NEED_DEFS[i].k) }));
import type { V2Document, V2Fact } from "@/app/lib/engine/client";

const CATS = [
  { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "You pay this first." },
  { key: "oop", name: "Most you pay in a year", tier: 1, order: 2, explain: "The yearly cap." },
  { key: "evac", name: "Evacuation", tier: 1, order: 9, explain: "Transport home." },
];
const ded: V2Fact = {
  id: "d1", label: "Annual Deductible", column: "", state: "verified", quote: "$100", page: 1, categoryKey: "ded",
  value: { kind: "amount", number: "100", currency: "USD", text: null, basis: "per_year", year_kind: null, counts_toward_deductible: null },
};
const doc = (id: string, facts: V2Fact[], categorySearch: Record<string, number | null>): V2Document => ({
  documentId: id, filename: `${id}-student-plan.pdf`, pages: 9, facts, openItems: [], categories: CATS,
  categorySearch, checksIncomplete: false,
});

describe("a need with no checked value is never called unmentioned when it is printed", () => {
  const B = bundleFromEngine([
    doc("suny", [ded], { oop: 2, evac: 1 }),
    doc("isi", [{ ...ded, id: "d2", state: "couldnt_confirm", value: null, page: 6 }], { oop: null, evac: 7 }),
  ]);
  const M = demoModel(B);
  const ids = Object.keys(B.PLANS);

  it("lists printed needs with their pages, not as unmentioned", () => {
    expect(M.unscoredNeeds(ids, amountNeeds())).toEqual([]);
    expect(M.unconfirmedNeeds(ids, amountNeeds())).toEqual([
      { need: "yearly max at most", at: [{ doc: "suny", family: expect.any(String), page: 2 }] },
      {
        need: "evacuation at least",
        at: [
          { doc: "suny", family: expect.any(String), page: 1 },
          { doc: "isi", family: expect.any(String), page: 7 },
        ],
      },
    ]);
  });

  it("still says unmentioned when no selected document prints the wording", () => {
    const [suny] = ids;
    const B2 = bundleFromEngine([doc("only", [ded], { oop: null, evac: null })]);
    const M2 = demoModel(B2);
    const ids2 = Object.keys(B2.PLANS);
    expect(M2.unscoredNeeds(ids2, amountNeeds())).toEqual(["yearly max at most", "evacuation at least"]);
    expect(M2.unconfirmedNeeds(ids2, amountNeeds())).toEqual([]);
    // a plan whose own document prints nothing is not credited with another's page
    expect(M.unconfirmedNeeds([suny], amountNeeds()).map((x) => x.at.map((a) => a.doc))).toEqual([["suny"], ["suny"]]);
  });

  it("the deductible is scored as before", () => {
    const s = M.score(ids[0], ids, amountNeeds());
    expect(s.li).toEqual([{ mark: "met", text: "Deductible per year at most $500 — $100" }]);
  });
});
