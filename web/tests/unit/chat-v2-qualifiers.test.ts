// Lane E5 (P6 fresh set run 2, item f091): a quoted row must answer the network, provider
// tier and person the question names (D-075: a quoted row answers the question asked). A row
// whose own label, printed column or person column names a different one is never quoted;
// with no checked row for the one asked, the plan's reply is "Couldn't confirm - check page N".
// A question that names none keeps today's behaviour. Also: "what do I pay ... out-of-network"
// is a document question, never the glossary (f043, f138).
// Every plan, word, value and page here is made up.
import { describe, expect, it } from "vitest";
import { answerChat, replyText, type ChatReply } from "@/app/lib/chat/answer";
import type { V2Document } from "@/app/lib/engine/client";
import { ALPHA, amount, fact } from "./chat-fixtures";

const text = (r: ChatReply) => replyText(r);

/** Three printed columns like a tribal-provider SBC, with made-up words: a "Zorvan" partner
 *  column, a non-Zorvan network column and a non-Zorvan out-of-network column. */
const ZORVAN_COL = "Zorvan Partner Provider (ZPP) (You will pay the least)";
const NETWORK_COL = "Non-ZPP Network Provider (You will pay more)";
const OUT_COL = "Non-ZPP Out- of-Network Provider (You will pay the most)";
const HEAD = "If you visit a plimsor office ";
export const TRIO: V2Document = {
  ...ALPHA,
  documentId: "d-trio",
  filename: "trio-plimsor-plan.pdf",
  pages: 2,
  facts: [
    fact({ id: "t1", label: `${HEAD}Plimsor doctor visit`, column: ZORVAN_COL, quote: "No charge", page: 2, state: "couldnt_confirm" }),
    fact({ id: "t2", label: `${HEAD}Plimsor doctor visit`, column: NETWORK_COL, quote: "First two visits: $3 copay/visit. Later visits: $27 copay/visit.", page: 2, value: amount(3, "per_visit") }),
    fact({ id: "t3", label: `${HEAD}Plimsor doctor visit`, column: NETWORK_COL, quote: "First two visits: $3 copay/visit. Later visits: $27 copay/visit.", page: 2, value: amount(27, "per_visit") }),
    fact({ id: "t4", label: `${HEAD}Plimsor doctor visit`, column: OUT_COL, quote: "Not covered", page: 2, state: "not_covered" }),
    fact({ id: "t5", label: `${HEAD}Quorbal visit`, column: NETWORK_COL, quote: "$41 copay/visit", page: 2, value: amount(41, "per_visit") }),
    fact({ id: "t6", label: `${HEAD}Quorbal visit`, column: OUT_COL, quote: "Not covered", page: 2, state: "not_covered" }),
  ],
};
export const TRIO_PAGES = [
  "Zorvan Partner Provider (ZPP) Non-ZPP Network Provider Non-ZPP Out-of-Network Provider",
  "If you visit a plimsor office Plimsor doctor visit No charge First two visits: $3 copay/visit. Later visits: $27 copay/visit. Not covered. Quorbal visit $41 copay/visit Not covered",
];
const trio = (question: string) => answerChat({ question, documents: [TRIO], pages: { "d-trio": TRIO_PAGES } });

describe("network / provider tier named by the question (f091)", () => {
  it("in-network (non-ZPP): never the out-of-network column's value; couldn't confirm with the page", () => {
    const r = trio("If I see my in-network (non-ZPP) plimsor doctor 3 times this year, what do I pay in copays?");
    expect(text(r)).not.toContain("Not covered");
    expect(text(r)).not.toContain("Out- of-Network");
    expect(text(r)).not.toContain("No charge");
    expect(r.factIds).not.toContain("t4");
    expect(r.factIds).not.toContain("t1");
    expect(text(r)).toMatch(/Couldn't confirm - .*[Cc]heck page 2/);
    expect(r.citations.every((c) => c.documentId === "d-trio" && c.page === 2)).toBe(true);
  });

  it("out-of-network: never the network column's value", () => {
    const r = trio("What do I pay for a quorbal visit out of network?");
    expect(text(r)).not.toContain("$41");
    expect(r.factIds).not.toContain("t5");
    // the out-of-network row itself is the answer
    expect(text(r)).toContain("Not covered");
    expect(r.factIds).toEqual(["t6"]);
  });

  it("in-network: never the out-of-network row, even when it is the only row matched", () => {
    // no shared heading: the label alone names the benefit asked
    const ONLY_OUT: V2Document = { ...TRIO, documentId: "d-onlyout", facts: [{ ...TRIO.facts[5], label: "Quorbal visit" }] };
    const r = answerChat({ question: "What is the in-network quorbal visit copay?", documents: [ONLY_OUT], pages: { "d-onlyout": TRIO_PAGES } });
    expect(text(r)).not.toContain("Not covered");
    expect(r.factIds).toEqual([]);
    expect(text(r)).toMatch(/Couldn't confirm - .*[Cc]heck page 2/);
  });

  it("out-of-network: never the in-network row, even when it is the only row matched", () => {
    const ONLY_IN: V2Document = {
      ...ALPHA,
      documentId: "d-onlyin",
      facts: [fact({ id: "o1", label: "Specialist visit", column: "In-Network Provider", quote: "$12 copay/visit", page: 1, value: amount(12, "per_visit") })],
    };
    const r = answerChat({ question: "Specialist visit out of network?", documents: [ONLY_IN], pages: { "d-onlyin": ["Specialist visit In-Network $12 copay/visit"] } });
    expect(text(r)).not.toContain("$12");
    expect(r.factIds).toEqual([]);
    expect(text(r)).toMatch(/Couldn't confirm - .*[Cc]heck page 1/);
  });

  it("a named partner column (ZPP) is never answered from a non-ZPP column", () => {
    const r = trio("What do I pay at a ZPP plimsor doctor visit?");
    expect(text(r)).not.toContain("Not covered");
    expect(text(r)).not.toContain("$3");
    expect(text(r)).not.toContain("$27");
    expect(r.factIds).toEqual([]);
  });

  it("Tier 2 is never answered from a Tier 1 row", () => {
    const TIERS: V2Document = {
      ...ALPHA,
      documentId: "d-tiers",
      facts: [fact({ id: "k1", label: "Specialist visit", column: "Tier 1 Provider (You will pay the least)", quote: "$40/visit", page: 1, value: amount(40, "per_visit") })],
    };
    const ask = (question: string) => answerChat({ question, documents: [TIERS], pages: { "d-tiers": ["Specialist visit Tier 1 $40/visit"] } });
    const two = ask("What is the Tier 2 specialist copay?");
    expect(text(two)).not.toContain("$40");
    expect(two.factIds).toEqual([]);
    expect(text(two)).toMatch(/Couldn't confirm - .*[Cc]heck page 1/);
    // the tier asked is still quoted
    expect(ask("What is the Tier 1 specialist copay?").factIds).toEqual(["k1"]);
  });

  it("preferred is never answered from a non-preferred row, and the other way round", () => {
    const DRUGS: V2Document = {
      ...ALPHA,
      documentId: "d-drugs",
      facts: [
        fact({ id: "p1", label: "Preferred zelbic drugs", quote: "$30 copay", page: 1, value: amount(30, "not_stated") }),
        fact({ id: "p2", label: "Non-preferred zelbic drugs", quote: "$60 copay", page: 1, value: amount(60, "not_stated") }),
      ],
    };
    const ask = (question: string) => answerChat({ question, documents: [DRUGS], pages: { "d-drugs": ["Preferred zelbic drugs $30 copay Non-preferred zelbic drugs $60 copay"] } });
    const pref = ask("What is the copay for preferred zelbic drugs?");
    expect(pref.factIds).toEqual(["p1"]);
    expect(text(pref)).not.toContain("$60");
    const non = ask("What is the copay for non-preferred zelbic drugs?");
    expect(non.factIds).toEqual(["p2"]);
    expect(text(non)).not.toContain("$30");
  });

  it("non-ZPP asked: a ZPP row is never quoted; its page is given with why", () => {
    const ONLY_ZPP: V2Document = {
      ...ALPHA,
      documentId: "d-onlyzpp",
      facts: [fact({ id: "z1", label: "Deductible", column: ZORVAN_COL, quote: "$0", page: 1, categoryKey: "ded", value: amount(0, "per_year") })],
    };
    const r = answerChat({ question: "What is the non-ZPP deductible?", documents: [ONLY_ZPP], pages: { "d-onlyzpp": ["Deductible Zorvan Partner Provider $0"] } });
    expect(r.factIds).toEqual([]);
    expect(text(r)).not.toContain("$0");
    expect(text(r)).toContain(
      "Couldn't confirm - the line on page 1 is for a different network, provider tier or person than the one you asked. Check page 1",
    );
    // a ZPP question does not set the ZPP row apart
    const zpp = answerChat({ question: "What is the ZPP deductible?", documents: [ONLY_ZPP], pages: { "d-onlyzpp": ["Deductible Zorvan Partner Provider $0"] } });
    expect(text(zpp)).not.toContain("different network");
  });

  it("a printed 'Network Provider' column is in network: never quoted for an out-of-network question", () => {
    const NET_ONLY: V2Document = {
      ...ALPHA,
      documentId: "d-netonly",
      facts: [fact({ id: "w1", label: "Specialist visit", column: "Network Provider (You will pay the least)", quote: "$15 copay/visit", page: 1, value: amount(15, "per_visit") })],
    };
    const ask = (question: string) => answerChat({ question, documents: [NET_ONLY], pages: { "d-netonly": ["Specialist visit $15 copay/visit"] } });
    expect(ask("Specialist visit out of network?").factIds).toEqual([]);
    expect(text(ask("Specialist visit out of network?"))).not.toContain("$15");
    expect(ask("Specialist visit in network?").factIds).toEqual(["w1"]);
  });

  it("a question that names no network keeps today's behaviour: every column is shown", () => {
    const r = trio("What does a quorbal visit cost?");
    expect(r.factIds.sort()).toEqual(["t5", "t6"]);
    expect(text(r)).toContain("$41");
    expect(text(r)).toContain("Not covered");
  });
});

describe("person named by the question", () => {
  const PERSONS: V2Document = {
    ...ALPHA,
    documentId: "d-persons",
    facts: [
      fact({ id: "s1", label: "Deductible", person: "Spouse", quote: "$700 per year", page: 1, categoryKey: "ded", value: amount(700, "per_year") }),
      fact({ id: "s2", label: "Deductible", person: "Student", quote: "$350 per year", page: 1, categoryKey: "ded", value: amount(350, "per_year") }),
    ],
  };
  const ask = (question: string) => answerChat({ question, documents: [PERSONS], pages: { "d-persons": ["Deductible Student $350 per year Spouse $700 per year"] } });

  it("a child's deductible is never answered from the spouse or student column", () => {
    const r = ask("What is the deductible for my child?");
    expect(text(r)).not.toContain("$700");
    expect(text(r)).not.toContain("$350");
    expect(r.factIds).toEqual([]);
  });

  it("the person asked is quoted, the other person is not", () => {
    const r = ask("What is the deductible for my spouse?");
    expect(r.factIds).toEqual(["s1"]);
    expect(text(r)).not.toContain("$350");
  });

  it("no person named: both columns, as today", () => {
    expect(ask("What is the deductible?").factIds.sort()).toEqual(["s1", "s2"]);
  });

  it("a person word of the plan's own name names no person", () => {
    const NAMED: V2Document = { ...PERSONS, documentId: "d-kappa", filename: "kappa-family-plan.pdf" };
    const r = answerChat({ question: "What is the deductible on the Kappa family plan?", documents: [NAMED], pages: { "d-kappa": ["Deductible Student $350 per year Spouse $700 per year"] } });
    expect(r.factIds.sort()).toEqual(["s1", "s2"]);
  });
});

describe("what I pay out of network is a document question, not the glossary (f043, f138)", () => {
  const NET: V2Document = {
    ...ALPHA,
    documentId: "d-net",
    facts: [
      fact({ id: "g1", label: "Zelbic drugs", column: "Network Provider", quote: "No charge", page: 1, value: amount(0, "not_stated") }),
      fact({ id: "g2", label: "Zelbic drugs", column: "Out-of-Network Provider", quote: "100% coinsurance", page: 1, state: "couldnt_confirm" }),
      fact({ id: "g3", label: "Emergency room care", column: "Out-of-Network Provider", quote: "$85 copay after deductible", page: 1, value: amount(85, "per_visit") }),
    ],
  };
  const ask = (question: string) =>
    answerChat({ question, documents: [NET], pages: { "d-net": ["Zelbic drugs No charge 100% coinsurance Emergency room care $85 copay after deductible"] } });

  it("'What do I pay at an out-of-network emergency room?' quotes the out-of-network row", () => {
    const r = ask("What do I pay at an out-of-network emergency room?");
    expect(r.route).toBe("document_fact");
    expect(r.factIds).toEqual(["g3"]);
  });

  it("'What do zelbic drugs cost if I use an out-of-network pharmacy?' is answered from the document", () => {
    const r = ask("What do zelbic drugs cost if I use an out-of-network pharmacy?");
    expect(r.route).not.toBe("general_term");
    // the out-of-network row is not checked: couldn't confirm, never the network row's value
    expect(text(r)).not.toContain("No charge");
    expect(text(r)).toMatch(/Couldn't confirm - .*[Cc]heck page 1/);
  });

  it("a definition question stays the glossary", () => {
    expect(ask("What is out-of-network?").route).toBe("general_term");
    expect(ask("What does out-of-network mean?").route).toBe("general_term");
  });
});
