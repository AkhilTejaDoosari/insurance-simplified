// Owner §4 #40 (2026-12-02): three read-back normalisations for SBC wording the gate
// demoted although the value was right (D-062 #38-4: 16 of 113 verified SBC facts).
//   a. "no charge" is $0 only when the quote prints "no charge";
//   b. spaces inside words don't count when comparing cover words ("Covered as In- Network");
//   c. letters-only compare for split words ("ded uctible").
// Each comes with the check that a different number still fails.
import { describe, expect, it } from "vitest";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import type { V2Document, V2Fact } from "@/app/lib/engine/client";

const amount = (n: string, basis = "not_stated") =>
  ({ kind: "amount", number: n, currency: "USD", basis, year_kind: null, text: null, counts_toward_deductible: null }) as V2Fact["value"];
const words = (text: string) =>
  ({ kind: "text", number: null, currency: null, basis: "not_applicable", year_kind: null, text, counts_toward_deductible: null }) as V2Fact["value"];
const fact = (o: Partial<V2Fact>): V2Fact => ({
  id: "f",
  label: "Clinic visit",
  column: "Network Provider",
  state: "verified",
  quote: "No charge",
  page: 2,
  categoryKey: "office",
  value: amount("0"),
  ...o,
});
const doc = (facts: V2Fact[]): V2Document => ({
  documentId: "d1", filename: "a.pdf", pages: 2, facts, openItems: [], categories: [], categorySearch: {}, checksIncomplete: false,
});
const states = (facts: V2Fact[], pages: string[]) =>
  confirmSavedEngineDocuments([doc(facts)], [{ documentId: "d1", pages }])[0].facts.map((f) => f.state);

describe('a. "no charge" is $0 only when the quote prints it', () => {
  const page = ["Cover", "Clinic visit No charge $5 copay/visit No charge; deductible does not apply"];

  it("a $0 value whose quote prints no charge stays verified", () => {
    expect(states([fact({}), fact({ id: "g", quote: "No charge; deductible does not apply", value: amount("0.00") })], page)).toEqual([
      "verified",
      "verified",
    ]);
  });

  it("never accepts another number: $5 on a no-charge quote is couldn't confirm", () => {
    for (const n of ["5", "0.5", "50", "10"]) expect(states([fact({ value: amount(n) })], page)).toEqual(["couldnt_confirm"]);
  });

  it("$0 needs the printed words: a quote without them, or words not on the page, fail", () => {
    expect(states([fact({ quote: "$5 copay/visit" })], page)).toEqual(["couldnt_confirm"]);
    expect(states([fact({ quote: "No additional charge" })], ["Cover", "No additional charge"])).toEqual(["couldnt_confirm"]);
    expect(states([fact({})], ["Cover", "Clinic visit $0 copay"])).toEqual(["couldnt_confirm"]);
  });
});

describe("b. cover words compared with spaces inside words ignored", () => {
  const page = ["Cover", "Emergency room care $250 copay Covered as In- Network"];
  const cover = (text: string) => fact({ quote: "Covered as In- Network", value: words(text) });

  it("the engine's joined value text matches the split printed words", () => {
    expect(states([cover("Covered as InNetwork"), cover("Covered as In-Network")], page)).toEqual(["verified", "verified"]);
  });

  it("other cover words still fail", () => {
    for (const t of ["Covered as OutNetwork", "Covered as In Network Plus", "Covered as InNet", "Not covered as InNetwork"])
      expect(states([cover(t)], page)).toEqual(["couldnt_confirm"]);
  });
});

describe("c. letters-only compare for split words", () => {
  const split = (quote: string, n: string) => fact({ quote, value: amount(n, "per_visit") });

  it("a quote whose text layer splits a word is still on its page", () => {
    const page = ["Cover", "Specialist visit $35 copayment/visit, deductible does not apply"];
    expect(states([split("$35 copayment/visit, ded uctible does not apply", "35")], page)).toEqual(["verified"]);
    // and the other way round: the page splits the word, the quote does not
    expect(states([split("$35 copayment/visit, deductible does not apply", "35")], ["Cover", "$35 copayment/visit, ded uctible does not apply"])).toEqual([
      "verified",
    ]);
  });

  it("never makes $250 match $25.0, $2,500, $25 0 or $2500", () => {
    const quote = "$250 ded uctible";
    expect(states([split(quote, "250")], ["Cover", "Plan $250 deductible"])).toEqual(["verified"]);
    for (const printed of ["$25.0 deductible", "$2,500 deductible", "$25 0 deductible", "$2500 deductible", "$25 deductible"])
      expect(states([split(quote, "250")], ["Cover", `Plan ${printed}`])).toEqual(["couldnt_confirm"]);
  });

  it("never half a word: the quote's first and last letters sit on word edges of the page", () => {
    const page = ["Cover", "Annual deductible $250 per person"];
    expect(states([split("uctible $250", "250")], page)).toEqual(["couldnt_confirm"]);
    expect(states([split("$250 per pers", "250")], page)).toEqual(["couldnt_confirm"]);
    expect(states([split("$250 per per son", "250")], page)).toEqual(["verified"]);
  });

  it("letters still have to match: a different word is not printed", () => {
    const page = ["Cover", "Specialist visit $35 copayment/visit, deductible does not apply"];
    expect(states([split("$35 coinsurance/visit, ded uctible does not apply", "35")], page)).toEqual(["couldnt_confirm"]);
  });
});
