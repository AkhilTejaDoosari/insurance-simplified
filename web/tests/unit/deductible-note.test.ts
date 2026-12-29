// D-171: whether the deductible comes before a price, said only as strongly as the document
// prints it. Every plan and value here is made up.
import { describe, expect, it } from "vitest";
import { bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { answerChat, replyText } from "@/app/lib/chat/answer";
import type { V2Document, V2Fact } from "@/app/lib/engine/client";
import { deductibleNote } from "@/app/lib/engine/deductible-note";
import { shownValue } from "@/app/lib/engine/shown-value";
import { amount, fact } from "./chat-fixtures";

const IN = "Network Provider (You will pay the least)";
const OUT = "Out-of-Network Provider (You will pay the most)";
const er = (p: Partial<V2Fact> = {}): V2Fact =>
  fact({ id: "er", label: "Emergency room care", categoryKey: "er", column: IN, quote: "15% coinsurance", page: 2, value: amount(15, "not_stated", "percent"), ...p });
const ded = (quote = "$2,700 individual / $5,400 family", p: Partial<V2Fact> = {}): V2Fact =>
  fact({ id: "ded", label: "What is the overall deductible?", categoryKey: "ded", column: "Answers", quote, page: 1, value: amount(2700, "per_year"), ...p });
const other = (quote: string) => fact({ id: "oth", label: "Are there other deductibles for specific services?", column: "Answers", quote, page: 1 });
const doc = (facts: V2Fact[], after: number | undefined = 2) => ({ facts, ...(after ? { afterDeductiblePage: after } : {}) });

describe("only the table's own sentence prints it", () => {
  it("says may, names one person's amount and quotes the page", () => {
    const note = deductibleNote(er(), doc([ded(), er()]));
    expect(note).toBe(
      `You may have to pay the full cost first, until you've paid the overall deductible ($2,700 for one person). Page 2 says these prices are "after your deductible has been met, if a deductible applies."`,
    );
  });
  it.each([
    ["the amounts differ by network", ded("$2,700 individual network / $6,000 individual out-of-network")],
    ["the family amount comes first", ded("Family $5,400 / Individual $2,700")],
    ["the deductible is not confirmed", ded(undefined, { state: "couldnt_confirm", value: null })],
  ])("names no amount when %s", (_why, d) => {
    const note = deductibleNote(er(), doc([d]));
    expect(note).toMatch(/^You may have to pay/);
    expect(note).not.toContain("$");
  });
  it("names no amount when the plan prints two different ones", () => {
    expect(deductibleNote(er(), doc([ded(), ded("$900 individual", { id: "ded2" })]))).not.toContain("$");
  });
  it.each([
    ["the document doesn't print the sentence", er(), doc([ded()], 0)],
    ["the price is before that table", er({ page: 1 }), doc([ded()])],
    ["the deductible is $0", er(), doc([ded("$0 individual / $0 family", { value: amount(0, "per_year") })])],
    ["the service has no charge", er({ quote: "No charge", value: amount(0, "not_stated") }), doc([ded()])],
    ["the value isn't verified", er({ state: "couldnt_confirm", value: null }), doc([ded()])],
    ["it is the deductible itself", ded(), doc([ded()])],
    ["the column isn't what you pay", er({ column: "Limits" }), doc([ded()])],
  ])("says nothing when %s", (_why, f, d) => {
    expect(deductibleNote(f, d)).toBe("");
  });
});

describe("the price's own words print it", () => {
  const after = er({ quote: "15% coinsurance after deductible" });
  it("says it plainly, with the amount only when no other deductible exists", () => {
    expect(deductibleNote(after, doc([ded(), other("No")], 0))).toBe(
      "You pay the full cost until you've paid the deductible ($2,700 for one person). This price starts after that.",
    );
    expect(deductibleNote(after, doc([ded(), other("Yes. $80 for drugs")], 0))).not.toContain("$");
    expect(deductibleNote(after, doc([ded()], 0))).not.toContain("$");
  });
  it("a waived deductible is said, never the general sentence", () => {
    for (const f of [er({ quote: "$45 copay/visit; deductible does not apply" }), er({ quote: "$45 copay/visit", conditions: ["Deductible does not apply"] })])
      expect(deductibleNote(f, doc([ded()]))).toBe("The deductible doesn't come first for this price.");
  });
  it.each([
    ["$45 copay/visit, then 15% coinsurance after deductible", []],
    ["15% coinsurance", ["Deductible does not apply to the first 3 visits"]],
    ["15% coinsurance after deductible", ["Deductible does not apply"]],
    ["15% coinsurance after $80 deductible", []],
  ])("says nothing when the words are mixed: %s %j", (quote, conditions) => {
    expect(deductibleNote(er({ quote, conditions }), doc([ded()]))).toBe("");
  });
});

describe("one coinsurance under a You will pay column", () => {
  const shown = (quote: string, column = IN) => shownValue({ quote, column, value: amount(15, "not_stated", "percent") });
  it("is said in plain words", () => {
    expect(shown("15% coinsurance")).toBe("You pay 15% of the cost");
    expect(shown("15% co-insurance after deductible", OUT)).toBe("15% co-insurance after deductible");
    expect(shown("15% coinsurance; deductible does not apply")).toBe("15% coinsurance; deductible does not apply");
  });
  it("keeps the printed words and the note otherwise", () => {
    expect(shown("15% coinsurance", "Plan pays")).toBe("15% coinsurance (basis not stated in document)");
    expect(shown("15% coinsurance for lab work")).toBe("15% coinsurance for lab work (basis not stated in document)");
    expect(shown("25% coinsurance")).toBe("25% coinsurance (basis not stated in document)");
  });
});

const PLAN: V2Document = {
  documentId: "d-one",
  filename: "one.pdf",
  pages: 2,
  facts: [ded(), er()],
  openItems: [],
  categories: [
    { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "You pay this first." },
    { key: "er", name: "ER visit", tier: 1, order: 2, explain: "Emergency room care." },
  ],
  categorySearch: {},
  checksIncomplete: false,
  afterDeductiblePage: 2,
};

describe("where it is shown", () => {
  it("on the results card and in the chat", () => {
    const card = Object.values(bundleFromEngine([PLAN]).FACTS)[0]!.er!;
    expect(card.d).toBe("You pay 15% of the cost");
    expect(card.w).toBe("15% coinsurance"); // the printed words stay beside it
    const said = replyText(answerChat({ question: "How much is an ER visit?", documents: [PLAN], pages: { "d-one": ["", ""] } }));
    expect(card.dn).toContain("($2,700 for one person)");
    // the chat states an amount only as a quoted row, so its sentence leaves the amount out
    expect(said).toContain(card.dn!.replace(" ($2,700 for one person)", ""));
  });
  it.each(["What do I pay before the plan helps?", "How much do I pay before my insurance chips in?", "What do I have to pay until the plan helps me?"])(
    "%s is the deductible question",
    (question) => {
      const ask = (q: string) => answerChat({ question: q, documents: [PLAN], pages: { "d-one": ["", ""] } }).lines;
      expect(ask(question)).toEqual(ask("What is the deductible?"));
    },
  );
  it("a benefit named in the question is left alone", () => {
    const r = replyText(answerChat({ question: "What do I pay for an ER visit before the plan helps?", documents: [PLAN], pages: { "d-one": ["", ""] } }));
    expect(r).not.toContain("$2,700 individual");
  });
});
