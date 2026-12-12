/** D-095: the engine's judge checks the very explaining sentence the results screen
 *  rebuilds. Both sides build it from the same cases (engine/tests/fixtures/explain_lines.json,
 *  made-up values). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { explainLine, shownLine } from "@/app/lib/engine/plain-line";
import type { V2Fact } from "@/app/lib/engine/client";

type Case = {
  category: string | null;
  columns: string[];
  quote: string;
  conditions: string[];
  value: Record<string, unknown>;
  line: string;
};
const { cases } = JSON.parse(
  readFileSync(join(__dirname, "../../../engine/tests/fixtures/explain_lines.json"), "utf8"),
) as { cases: Case[] };

const factOf = (c: Case, state: V2Fact["state"] = "verified"): V2Fact => {
  const [column = "", planLevel = "", person = ""] = c.columns;
  return {
    id: "f",
    label: "Benefit",
    column,
    ...(planLevel ? { planLevel } : {}),
    ...(person ? { person } : {}),
    state,
    quote: c.quote,
    page: 1,
    categoryKey: c.category,
    conditions: c.conditions,
    value: { year_kind: null, text: null, currency: null, number: null, counts_toward_deductible: null, ...c.value } as V2Fact["value"],
  };
};

describe("explaining sentence parity with the engine", () => {
  it.each(cases.map((c) => [c.line || `none: ${c.quote}`, c] as const))("%s", (_name, c) => {
    expect(explainLine(factOf(c))).toBe(c.line);
  });

  it("is only ever for a verified value, and falls back to the template", () => {
    // the same cases as before, found by content: since D-113 the first deductible case prints no basis
    const ded = cases.find((c) => c.category === "ded" && c.line)!;
    expect(explainLine(factOf(ded, "couldnt_confirm"))).toBe("");
    const bare = cases.find((c) => c.category === "ded" && c.quote === "$250")!;
    expect(shownLine(factOf(bare))).toBe('For Benefit, the document states "$250".');
    const oop = cases.find((c) => c.category === "oop" && c.line)!; // a sentence completion leaves as it is
    expect(shownLine(factOf(oop))).toBe(oop.line);
  });
});
