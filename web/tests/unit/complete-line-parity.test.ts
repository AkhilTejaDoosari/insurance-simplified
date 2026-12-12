/** D-110 (owner 2026-12-12): every plain line is complete by construction, and the results
 *  screen rebuilds the very line the engine's judge checked. Both sides build it from the same
 *  cases (engine/tests/fixtures/complete_lines.json, made-up values). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { completeLine } from "@/app/lib/engine/plain-line";

type Case = {
  name: string;
  line: string;
  columns: [string, string, string];
  quote: string;
  conditions: string[];
  complete: string;
};
const { cases } = JSON.parse(
  readFileSync(
    join(__dirname, "../../../engine/tests/fixtures/complete_lines.json"),
    "utf8",
  ),
) as { cases: Case[] };

describe("complete line parity with the engine", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const [column, planLevel, person] = c.columns;
    const f = {
      state: "verified" as const,
      quote: c.quote,
      column,
      conditions: c.conditions,
      ...(planLevel ? { planLevel } : {}),
      ...(person ? { person } : {}),
    };
    expect(completeLine(c.line, f)).toBe(c.complete);
  });
});
