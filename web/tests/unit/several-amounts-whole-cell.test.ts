// A cell that prints several amounts is shown whole, so it can stay verified, only when the
// cell prints its basis or answers one of the SBC form's own questions. Values are invented.
import { describe, expect, it } from "vitest";
import { shownState, type EngineValue } from "@/app/lib/engine/client";
import { shownValue } from "@/app/lib/engine/shown-value";

const val = (number: string, basis: EngineValue["basis"]): EngineValue => ({
  kind: "amount", number, currency: "USD", text: null, basis, year_kind: null, counts_toward_deductible: null,
});
const shown = (quote: string, value: EngineValue, column: string) => {
  const d = shownValue({ quote, value, column });
  return [d, shownState("verified", quote, d)];
};

describe("a cell with several amounts", () => {
  it("is shown whole when it answers an SBC question", () => {
    const quote = "$1,500 individual / $3,000 family";
    expect(shown(quote, val("1500", "per_year"), "Answers")).toEqual([quote, "verified"]);
  });
  it("is shown whole when the cell prints the basis", () => {
    const quote = "$60 copay/visit (lab) $185 copay/visit (x-ray)";
    expect(shown(quote, val("60", "per_visit"), "Network Provider")).toEqual([quote, "verified"]);
  });
  it("stays couldn't confirm when neither holds", () => {
    const quote = "$25 Inside the USA $50 Outside the USA";
    expect(shown(quote, val("50", "per_incident"), "Benefit")).toEqual(["$50", "couldnt_confirm"]);
  });
  it("changes nothing for one amount", () => {
    expect(shown("$1,500", val("1500", "per_year"), "Answers")[0]).toBe("$1,500");
  });
});
