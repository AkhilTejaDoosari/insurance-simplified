import { describe, expect, it } from "vitest";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import type { V2Document, V2Fact } from "@/app/lib/engine/client";

const value = (n: string) =>
  ({ kind: "amount", number: n, currency: "USD", basis: "per_year", year_kind: null, text: null, counts_toward_deductible: null }) as V2Fact["value"];
const fact = (o: Partial<V2Fact>): V2Fact => ({
  id: "f",
  label: "Deductible",
  column: "",
  state: "verified",
  quote: "$2,500 per Policy Year",
  page: 2,
  categoryKey: "ded",
  value: value("2500"),
  ...o,
});
const doc = (facts: V2Fact[]): V2Document => ({
  documentId: "d1", filename: "a.pdf", pages: 2, facts, openItems: [], categories: [], categorySearch: {}, checksIncomplete: false,
});
const SESSION = [{ documentId: "d1", pages: ["Cover page", "Deductible:  $2,500 per\nPolicy Year. Coinsurance 80%"] }];

describe("saved engine results are re-checked before a reload shows them (TB-3 for V2)", () => {
  it("keeps a fact whose words are on its page and whose value is in its quote", () => {
    const [d] = confirmSavedEngineDocuments([doc([fact({})])], SESSION);
    expect(d.facts[0]).toEqual(fact({}));
  });

  it("a value altered after the engine returned it is no longer verified", () => {
    const [d] = confirmSavedEngineDocuments([doc([fact({ value: value("250") })])], SESSION);
    expect(d.facts[0]).toMatchObject({ state: "couldnt_confirm", value: null, page: 2 });
    expect(d.facts[0]).not.toHaveProperty("plain");
  });

  it("never passes on a stored plain-words line, edited or not (owner #38-1, D-062)", () => {
    const EDITED = "You pay nothing for anything, ever.";
    const stored = (f: V2Fact) => ({ ...f, plain: EDITED }) as V2Fact;
    const [d] = confirmSavedEngineDocuments([doc([stored(fact({})), stored(fact({ id: "g", value: value("250") }))])], SESSION);
    expect(d.facts.map((f) => f.state)).toEqual(["verified", "couldnt_confirm"]);
    for (const f of d.facts) expect(f).not.toHaveProperty("plain");
    expect(JSON.stringify(d)).not.toContain(EDITED);
  });

  it("keeps a line only while the column and conditions it names are printed on the page (D-095, D-104)", () => {
    const checked = { plainChecked: true as const };
    const keep = (o: Partial<V2Fact>) => confirmSavedEngineDocuments([doc([fact({ ...checked, ...o })])], SESSION)[0].facts[0];
    expect(keep({ column: "", conditions: ["Policy Year"] })).toMatchObject({ plainChecked: true, conditions: ["Policy Year"] });
    // a condition the page doesn't print: the value is no longer verified (D-104)
    const unprinted = keep({ conditions: ["after 90 days"] });
    expect(unprinted.state).toBe("couldnt_confirm");
    expect(unprinted.value).toBeNull();
    expect(unprinted).not.toHaveProperty("plainChecked");
    expect(unprinted).not.toHaveProperty("conditions");
    // a column heading the page doesn't print: the line goes, the value and its printed
    // conditions stay
    const column = keep({ column: "In-Network (You will pay the least)", conditions: ["Policy Year"] });
    expect(column.state).toBe("verified");
    expect(column).not.toHaveProperty("plainChecked");
    expect(column.conditions).toEqual(["Policy Year"]);
  });

  it("a quote that is not printed on its page is no longer verified", () => {
    for (const altered of [fact({ quote: "$0 per Policy Year", value: value("0") }), fact({ page: 1 })]) {
      const [d] = confirmSavedEngineDocuments([doc([altered])], SESSION);
      expect(d.facts[0].state).toBe("couldnt_confirm");
    }
  });

  it("drops documents that are not in the session", () => {
    expect(confirmSavedEngineDocuments([{ ...doc([]), documentId: "other" }], SESSION)).toEqual([]);
  });

  it("a saved plan level or person not printed on its page is no longer verified, nor placed (WP6)", () => {
    const pages = ["Cover", "Basic  Premium Plan  Kid  Scans $900 per visit"];
    const session = [{ documentId: "d1", pages }];
    const scans = fact({ label: "Scans", quote: "$900 per visit", value: value("900"), planLevel: "Premium Plan" });
    const withLevels = (facts: V2Fact[], levels: string[]): V2Document => ({ ...doc(facts), levels });
    // printed: kept as it is
    let [d] = confirmSavedEngineDocuments([withLevels([scans, { ...scans, id: "k", planLevel: undefined, person: "Kid" }], ["Basic", "Premium Plan"])], session);
    expect(d.facts.map((f) => [f.state, f.planLevel, f.person])).toEqual([
      ["verified", "Premium Plan", undefined],
      ["verified", undefined, "Kid"],
    ]);
    // altered after the engine returned it: a level or person the page does not print
    [d] = confirmSavedEngineDocuments(
      [withLevels([{ ...scans, planLevel: "Gold Plan" }, { ...scans, id: "k", planLevel: undefined, person: "Spouse" }], ["Basic", "Premium Plan", "Gold Plan"])],
      session,
    );
    expect(d.levels).toEqual(["Basic", "Premium Plan"]); // a saved level the document doesn't print
    for (const f of d.facts) {
      expect(f).toMatchObject({ state: "couldnt_confirm", value: null });
      expect(f.planLevel).toBeUndefined();
      expect(f.person).toBeUndefined();
    }
  });
});
