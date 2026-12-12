import { describe, expect, it } from "vitest";
import { toV2Documents } from "@/app/lib/engine/client";
import type { SessionDocument } from "@/app/lib/session";

describe("toV2Documents", () => {
  it("keeps only facts with printed words and evidence; never a value", () => {
    const docs = [{ documentId: "d1", filename: "p.pdf", pageCount: 2 }] as SessionDocument[];
    const ex = {
      document_sha256: "a".repeat(64),
      pages: 2,
      parser: { name: "opendataloader", version: "t" },
      facts: [
        { id: "f1", benefit_label: "Urgent care", state: "couldnt_confirm", evidence: [{ page: 2 }] },
        { id: "f2", benefit_label: "Unread", state: "couldnt_confirm", evidence: [] },
      ],
      printed: { f1: { text: "$90 copay/visit", column_header: "In-Network" } },
      open_items: [{ page: 2, state: "not_extracted", line: "Hospital stay $500" }],
      model_calls: 0,
    };
    const [d] = toV2Documents(docs, new Map([["d1", ex as never]]));
    expect(d.facts).toEqual([
      {
        id: "f1",
        label: "Urgent care",
        column: "In-Network",
        state: "couldnt_confirm",
        quote: "$90 copay/visit",
        page: 2,
        categoryKey: null,
        value: null,
      },
    ]);
    expect(d.openItems).toEqual([{ page: 2, state: "not_extracted", line: "Hospital stay $500" }]);
    expect(d.categories).toEqual([]);
    expect(d.categorySearch).toEqual({});
  });

  it("carries the engine's value only for a verified fact, and its category", () => {
    const docs = [{ documentId: "d1", filename: "p.pdf", pageCount: 1 }] as SessionDocument[];
    const value = { kind: "amount", number: "250", currency: "USD", basis: "per_year", year_kind: "policy" };
    const ex = {
      document_sha256: "a".repeat(64),
      pages: 1,
      parser: { name: "opendataloader", version: "t" },
      facts: [
        { id: "v", benefit_label: "Deductible", state: "verified", category_key: "ded", value, evidence: [{ page: 1 }] },
        { id: "u", benefit_label: "Coinsurance", state: "couldnt_confirm", category_key: "coins", value, evidence: [{ page: 1 }] },
      ],
      printed: { v: { text: "$250 per Policy Year" }, u: { text: "80%" } },
      category_search: { rx: 1, mat: null },
      plain: { v: "You pay the first $250 yourself each policy year.", u: "You pay 80%." },
    };
    const [d] = toV2Documents(docs, new Map([["d1", ex as never]]));
    expect(d.facts.map((f) => [f.id, f.categoryKey, f.value])).toEqual([
      ["v", "ded", value],
      ["u", "coins", null],
    ]);
    // the engine's stored plain-words lines are never carried (owner #38-1, D-062): the
    // results screen rebuilds the line from the verified value when it shows it
    for (const f of d.facts) expect(f).not.toHaveProperty("plain");
    expect(JSON.stringify(d)).not.toContain("You pay");
    expect(d.categorySearch).toEqual({ rx: 1, mat: null });
  });

  it("marks a fact's line checked only when the engine checked that very line (D-093)", () => {
    const docs = [{ documentId: "d1", filename: "p.pdf", pageCount: 1 }] as SessionDocument[];
    const value = { kind: "amount", number: "250", currency: "USD", basis: "per_year", year_kind: "policy" };
    const LINE = 'For Deductible (In-Network), the document states "$250 per Policy Year".'; // D-113: printed words
    const ex = (plain: Record<string, string>) => ({
      document_sha256: "a".repeat(64),
      pages: 1,
      parser: { name: "opendataloader", version: "t" },
      facts: [
        { id: "v", benefit_label: "Deductible", state: "verified", value, evidence: [{ page: 1 }] },
        { id: "u", benefit_label: "Deductible", state: "couldnt_confirm", value, evidence: [{ page: 1 }] },
      ],
      printed: { v: { text: "$250 per Policy Year", column_header: "In-Network" }, u: { text: "$250 per Policy Year", column_header: "In-Network" } },
      plain,
    });
    const facts = (plain: Record<string, string>) => toV2Documents(docs, new Map([["d1", ex(plain) as never]]))[0].facts;
    expect(facts({ v: LINE, u: LINE }).map((f) => f.plainChecked)).toEqual([true, undefined]);
    expect(facts({})[0].plainChecked).toBeUndefined(); // not checked, or the check failed
    // a line the engine checked that is not the one the screen rebuilds: never marked
    expect(facts({ v: "For Deductible, the document states $250 per year." })[0].plainChecked).toBeUndefined();
    expect(JSON.stringify(facts({ v: LINE }))).not.toContain("the document states");
  });

  it("marks an explaining sentence the engine checked, rebuilt with the conditions it read (D-095)", () => {
    const docs = [{ documentId: "d1", filename: "p.pdf", pageCount: 1 }] as SessionDocument[];
    const value = { kind: "amount", number: "50", currency: "USD", basis: "not_stated" };
    // D-112 (owner 2026-12-12): conditions are never folded into the sentence, only "Also printed"
    const LINE = 'In-Network: you pay $50 for emergency room care. Also printed: "after deductible".';
    const ex = (plain: Record<string, string>) => ({
      document_sha256: "a".repeat(64),
      pages: 1,
      parser: { name: "opendataloader", version: "t" },
      facts: [
        {
          id: "v", benefit_label: "Emergency room", state: "verified", value, category_key: "er",
          semantics: { negated: false, exceptions: [], conditions: ["after deductible"], limits: [] },
          evidence: [{ page: 1 }],
        },
      ],
      printed: { v: { text: "$50 copay after deductible", column_header: "In-Network" } },
      plain,
    });
    const [f] = toV2Documents(docs, new Map([["d1", ex({ v: LINE }) as never]]))[0].facts;
    expect(f).toMatchObject({ plainChecked: true, conditions: ["after deductible"] });
    expect(JSON.stringify(f)).not.toContain("you pay"); // the sentence itself is never carried
    // a model-written line can't be rebuilt here: never marked (D-095, pending the owner)
    const [g] = toV2Documents(docs, new Map([["d1", ex({ v: "You pay a $50 copay at the ER." }) as never]]))[0].facts;
    expect(g).not.toHaveProperty("plainChecked");
  });

  it("carries the plan level and person columns the engine proved (WP6)", () => {
    const docs = [{ documentId: "d1", filename: "p.pdf", pageCount: 1 }] as SessionDocument[];
    const ex = {
      document_sha256: "a".repeat(64),
      pages: 1,
      parser: { name: "opendataloader", version: "t" },
      plan_levels: [
        { id: "lvl-a", name: "Basic", order: 0, evidence: [] },
        { id: "lvl-b", name: "Premium Plan", order: 1, evidence: [] },
      ],
      facts: [
        { id: "l", benefit_label: "Scans", state: "couldnt_confirm", scope: "level_specific", qualifiers: { plan_level_id: "lvl-b" }, evidence: [{ page: 1 }] },
        { id: "p", benefit_label: "Clinic Pass", state: "couldnt_confirm", qualifiers: { covered_person: "Kid" }, evidence: [{ page: 1 }] },
        { id: "s", benefit_label: "Dental", state: "couldnt_confirm", evidence: [{ page: 1 }] },
      ],
      printed: { l: { text: "$900 per visit" }, p: { text: "$10" }, s: { text: "$40" } },
    };
    const [d] = toV2Documents(docs, new Map([["d1", ex as never]]));
    expect(d.levels).toEqual(["Basic", "Premium Plan"]);
    expect(d.facts.map((f) => [f.id, f.planLevel, f.person])).toEqual([
      ["l", "Premium Plan", undefined],
      ["p", undefined, "Kid"],
      ["s", undefined, undefined], // shared: no level, no person
    ]);
  });
});
