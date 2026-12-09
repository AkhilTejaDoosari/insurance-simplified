/** The glossary marks each term of a plain line once, as written (D-095). */
import { describe, expect, it } from "vitest";
import { GLOSSARY, glossaryPieces } from "@/app/lib/glossary";

const terms = (line: string) => glossaryPieces(line).flatMap((p) => ("term" in p ? [p.term] : []));

describe("glossary", () => {
  it("marks each term's first appearance, the longest wording first, as written", () => {
    expect(terms("In-Network: you pay the first $100 of covered care each year before the plan starts paying.")).toEqual([
      "In-Network",
      "covered care",
    ]);
    expect(terms("Network Provider: you pay 20% of the cost (coinsurance) for a primary care visit.")).toEqual([
      "Network Provider",
      "coinsurance",
      "primary care visit",
    ]);
    expect(terms("Out-of-Network: deductible, then deductible again.")).toEqual(["Out-of-Network", "deductible"]);
  });

  it("keeps the line's words exactly, and never marks part of a word", () => {
    const line = "Networking is not a copayments-free uncovered care.";
    expect(glossaryPieces(line).map((p) => ("text" in p ? p.text : p.term)).join("")).toBe(line);
    expect(terms(line)).toEqual([]);
  });

  it("every entry is a short general definition with lower-case terms", () => {
    for (const e of GLOSSARY) {
      expect(e.definition.length).toBeLessThanOrEqual(200);
      for (const t of e.terms) expect(t).toBe(t.toLowerCase());
    }
  });
});
