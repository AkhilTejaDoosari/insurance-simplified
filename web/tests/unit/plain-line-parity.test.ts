/** D-093: the engine checks the very line the results screen rebuilds. Both sides build it
 *  from the same cases (engine/tests/fixtures/plain_lines.json, made-up values). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { templateLine } from "@/app/lib/engine/plain-line";
import type { V2Fact } from "@/app/lib/engine/client";

type Case = { label: string; columns: string[]; quote: string; value: Record<string, unknown>; line: string };
const { cases } = JSON.parse(
  readFileSync(join(__dirname, "../../../engine/tests/fixtures/plain_lines.json"), "utf8"),
) as { cases: Case[] };

describe("plain line parity with the engine", () => {
  it.each(cases.map((c) => [c.line || "covered", c] as const))("%s", (_name, c) => {
    const [column = "", planLevel = "", person = ""] = c.columns;
    const f: V2Fact = {
      id: "f",
      label: c.label,
      column,
      ...(planLevel ? { planLevel } : {}),
      ...(person ? { person } : {}),
      state: "verified",
      quote: c.quote,
      page: 1,
      categoryKey: null,
      value: { year_kind: null, text: null, currency: null, number: null, counts_toward_deductible: null, ...c.value } as V2Fact["value"],
    };
    expect(templateLine(f)).toBe(c.line);
  });
});
