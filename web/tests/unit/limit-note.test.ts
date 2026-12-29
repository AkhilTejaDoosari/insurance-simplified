// D-172: what the yearly limit leaves out, said only as far as the document proves it.
// Every plan and value here is made up.
import { describe, expect, it } from "vitest";
import type { V2Fact } from "@/app/lib/engine/client";
import { limitNote } from "@/app/lib/engine/limit-note";
import { amount, fact } from "./chat-fixtures";

const LIMIT = "For network providers $2,100 individual $4,200 family; for out-of-network providers $5,000 individual";
const oop = (quote = LIMIT, p: Partial<V2Fact> = {}): V2Fact =>
  fact({ id: "oop", label: "What is the out-of-pocket limit for this plan?", categoryKey: "oop", column: "Answers", quote, page: 1, value: { ...amount(0, "not_applicable"), kind: "text", number: null, text: quote }, ...p });
const ded = (quote: string, p: Partial<V2Fact> = {}): V2Fact =>
  fact({ id: "ded", label: "What is the overall deductible?", categoryKey: "ded", column: "Answers", quote, page: 1, value: amount(2700, "per_year"), ...p });
const out = (quote = "Premiums, copayments and health care this plan doesn't cover.", p: Partial<V2Fact> = {}): V2Fact =>
  fact({ id: "out", label: "What is not included in the out-of-pocket limit?", column: "Answers", quote, page: 1, value: { ...amount(0, "not_applicable"), kind: "text", number: null, text: quote }, ...p });
const note = (...facts: V2Fact[]) => limitNote(facts[0], { facts });

const COPAY = "Page 1 says copayments don't count towards this limit, so you could pay more than this in a year.";

describe("the yearly limit's note", () => {
  it("says copayments are left out when the document's own answer is verified", () => {
    expect(note(oop(), out(), ded("$600 individual"))).toBe(COPAY);
  });
  it("names a deductible higher than the limit, and never says why", () => {
    const said = note(oop(), ded("$2,700 individual $5,400 family"));
    expect(said).toMatch(/^The deductible \(\$2,700 for one person\) is higher than this limit\. Ask the plan/);
    expect(said).not.toContain("don't count");
  });
  it.each([
    ["that answer isn't confirmed", [oop(), out(undefined, { state: "couldnt_confirm", value: null })]],
    ["it leaves out only premiums", [oop(), out("Premiums and health care this plan doesn't cover.")]],
    ["the deductible equals the limit", [oop(), ded("$2,100 individual")]],
    ["the deductible isn't confirmed", [oop(), ded("$2,700 individual", { state: "couldnt_confirm", value: null })]],
    ["the deductible differs by network", [oop(), ded("$2,700 individual network / $6,000 individual out-of-network")]],
    ["the limit starts with the family amount", [oop("$2,100 family / $1,000 individual"), ded("$2,700 individual")]],
    ["the limit starts out of network", [oop("Out-of-network providers $2,100 individual"), ded("$2,700 individual")]],
    ["the limit isn't confirmed", [oop(undefined, { state: "couldnt_confirm", value: null }), out(), ded("$2,700 individual")]],
    ["it is another row", [ded("$2,700 individual"), out()]],
  ])("says nothing when %s", (_why, facts) => {
    expect(note(...facts)).toBe("");
  });
});
