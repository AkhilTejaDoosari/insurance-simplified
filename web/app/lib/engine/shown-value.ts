/**
 * The value a VERIFIED fact shows (results cell `d`, the chat line that quotes it, the
 * export): one function, so the several-amounts rule (D-083, evidence-core §6) judges the
 * very words every surface shows. Built from the engine's code reading, never interpreted.
 */
import type { EngineValue, V2Fact } from "@/app/lib/engine/client";

/** Each amount printed in a row's words: dollar amounts and percentages ("$25", "$1,000.50",
 *  "20%", "0 %"). */
const PRINTED_AMOUNT = /\$\s?\d[\d,]*(?:\.\d+)?|\b\d{1,3}(?:\.\d+)?\s?%/g;

/** How many amounts a row's printed words hold. */
export function printedAmountCount(text: string): number {
  return (text.match(PRINTED_AMOUNT) ?? []).length;
}

export const NOT_STATED_WORDS = "basis not stated in document";

const BASIS_WORDS: Partial<Record<EngineValue["basis"], string>> = {
  per_year: "per year",
  per_incident: "per illness or injury",
  per_visit: "per visit",
  per_day: "per day",
  per_admission: "per hospital stay",
  per_period_of_coverage: "per period of coverage",
  per_trip: "per trip",
  lifetime: "for life",
};

const money = (n: number) => "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The engine's code reading of a VERIFIED value in words - never interpreted here. */
export function display(v: EngineValue): string {
  const n = v.number == null ? null : Number(v.number);
  const basis = BASIS_WORDS[v.basis];
  const withBasis = (s: string) => (basis ? `${s} ${basis}` : s);
  switch (v.kind) {
    case "amount":
      return withBasis(n == null ? (v.text ?? "") : money(n));
    case "percent":
      return withBasis(`${n}%`);
    case "count":
      return withBasis(v.text ?? String(n));
    case "duration_days":
      return `${n} days`;
    default:
      return v.text ?? (v.kind === "covered" ? "Covered" : "");
  }
}

/** The value shown for a fact with this reading: a basis not stated shows the printed
 *  words as they stand, then the note - never a guessed basis. "" with no value. */
export function shownValue(f: Pick<V2Fact, "quote" | "value">): string {
  if (!f.value) return "";
  return f.value.basis === "not_stated" ? `${f.quote || display(f.value)} (${NOT_STATED_WORDS})` : display(f.value);
}
