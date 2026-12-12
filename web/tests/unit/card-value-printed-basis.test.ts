// beta.1 step 1 (owner 2026-12-12): the card's big value shows only the basis the PDF
// prints ("$500 per person", never an added "per year"); a person, network or period the
// PDF prints next to the amount is never dropped. Printed words here are invented.
import { describe, expect, it } from "vitest";
import type { EngineValue } from "@/app/lib/engine/client";
import { shownValue } from "@/app/lib/engine/shown-value";

const amount = (number: string, basis: EngineValue["basis"]): EngineValue => ({
  kind: "amount", number, currency: "USD", text: null, basis, year_kind: null, counts_toward_deductible: null,
});
const percent = (number: string, basis: EngineValue["basis"]): EngineValue => ({
  kind: "percent", number, currency: null, text: null, basis, year_kind: null, counts_toward_deductible: null,
});

describe("the card's big value: only the printed basis, nothing printed dropped", () => {
  it("never adds a basis the PDF does not print", () => {
    expect(shownValue({ quote: "$500 per person", value: amount("500", "per_year") })).toBe("$500 per person");
    expect(shownValue({ quote: "$100", value: amount("100", "per_year"), column: "In-Network" })).toBe("$100");
    expect(shownValue({ quote: "$350", value: amount("350", "per_period_of_coverage") })).toBe("$350");
    expect(shownValue({ quote: "30%coinsurance", value: percent("30", "per_visit") })).toBe("30%");
  });

  it("says a basis the value or its column prints", () => {
    expect(shownValue({ quote: "$1,000 per calendar year", value: amount("1000", "per_year") })).toBe("$1,000 per year");
    expect(shownValue({ quote: "$40/visit deductible does not apply", value: amount("40", "per_visit") })).toBe("$40 per visit");
    expect(shownValue({ quote: "$25 per day", value: amount("25", "per_day") })).toBe("$25 per day");
    expect(shownValue({ quote: "$500", value: amount("500", "per_year"), column: "Per Calendar Year" })).toBe("$500 per year");
    expect(shownValue({ quote: "50% copayment per visit", value: percent("50", "per_visit") })).toBe("50% per visit");
  });

  it("keeps the person and network words printed with the amount", () => {
    expect(shownValue({ quote: "$500 per person per year", value: amount("500", "per_year") })).toBe("$500 per person per year");
    expect(shownValue({ quote: "$1,500 individual", value: amount("1500", "per_year") })).toBe("$1,500 individual");
    expect(shownValue({ quote: "Individual: $1,500 per year", value: amount("1500", "per_year") })).toBe("$1,500 individual per year");
    expect(shownValue({ quote: "$30 copay in-network", value: amount("30", "per_visit") })).toBe("$30 in-network");
    expect(shownValue({ quote: "$2,000 each covered person", value: amount("2000", "per_year") })).toBe("$2,000 each covered person");
  });

  it("never borrows a person or network word from a condition printed later in the cell", () => {
    expect(shownValue({ quote: "$35 copay; out-of-network not covered", value: amount("35", "per_visit") })).toBe("$35");
    expect(shownValue({ quote: "$500 deductible. Family members meet it together", value: amount("500", "per_year") })).toBe("$500");
  });

  it("a basis not stated still shows the printed words whole, with the note", () => {
    expect(shownValue({ quote: "Up to $300 not subject to deductible", value: amount("300", "not_stated") })).toBe(
      "Up to $300 not subject to deductible (basis not stated in document)",
    );
  });
});
