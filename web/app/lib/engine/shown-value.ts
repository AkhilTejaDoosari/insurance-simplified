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

/** D-113 / beta.1 step 1: the printed words that print a basis - plain-line.ts
 *  `BASIS_PRINTED`, engine `_BASIS_PRINTED`. */
const BASIS_PRINTED: Partial<Record<EngineValue["basis"], RegExp>> = {
  per_year: /\b(?:years?|yearly|annual(?:ly)?|calendar)\b/i,
  per_period_of_coverage: /\bperiod of coverage\b|\bcoverage period\b|\bpolicy period\b/i,
  per_incident: /\b(?:illness|injury|incident|accident)/i,
  per_trip: /\btrips?\b/i,
  per_admission: /\b(?:admissions?|admit|stays?|confinement)\b/i,
  per_day: /\b(?:days?|daily)\b/i,
  per_visit: /\bvisits?\b/i,
  lifetime: /\blifetime\b/i,
};

/** A person or network printed right with the amount ("$500 per person", "Individual:
 *  $1,500", "$30 copay in-network") - never one from a condition later in the cell. */
const WHO = String.raw`(?:per|each)\s+(?:covered\s+)?(?:person|member|individual|insured|participant)|person|member|individual|family|self[- ]only|employee|(?:in|out[- ]of)[- ]network|non[- ]network|(?:non[- ])?participating`;
const WHO_BEFORE = new RegExp(String.raw`^\s*(${WHO})\s*:?\s*$`, "i");
const WHO_AFTER = new RegExp(String.raw`^\s*(?:co-?pay(?:ment)?s?|co-?insurance|deductible)?\s*(${WHO})\b`, "i");
const FIRST_AMOUNT = /\$\s?\d[\d,]*(?:\.\d+)?|\b\d{1,3}(?:\.\d+)?\s?%/;

function printedWho(quote: string): string[] {
  const m = FIRST_AMOUNT.exec(quote);
  if (!m) return [];
  const before = WHO_BEFORE.exec(quote.slice(0, m.index))?.[1];
  const after = WHO_AFTER.exec(quote.slice(m.index + m[0].length))?.[1];
  return [before, after].filter((w): w is string => !!w).map((w) => w.toLowerCase().replace(/\s+/g, " "));
}

/** A cell that is one coinsurance and nothing else but its deductible words, under a "You will
 *  pay" column: the column says whose share it is, so no basis is missing (D-171). */
const ONE_SHARE =
  /^\s*(\d{1,3}(?:\.\d+)?)\s?%\s*co-?insurance\s*([;,]?\s*(?:after (?:the )?deductible|deductible does not apply))?\s*\.?\s*$/i;
const YOU_WILL_PAY = /\byou will pay\b/i;

function shareInWords(f: { quote: string; value: EngineValue; column?: string }): string {
  const m = f.value.kind === "percent" && YOU_WILL_PAY.test(f.column ?? "") ? ONE_SHARE.exec(f.quote) : null;
  if (!m || Number(m[1]) !== Number(f.value.number)) return "";
  return m[2] ? f.quote : `You pay ${Number(m[1])}% of the cost`;
}

/** The SBC form's first table has one value column, printed "Answers". */
const ANSWERS_COLUMN = /^\s*answers\s*$/i;

/** The value shown for a fact with this reading: a basis not stated shows the printed
 *  words as they stand, then the note - never a guessed basis. A named basis is said only
 *  when the value or its column prints it, and a person or network printed with the amount
 *  is kept (beta.1 step 1, owner 2026-12-12: "$500 per person", never an added "per
 *  year"). A cell that prints several amounts ("$1,500 individual / $3,000 family",
 *  "$60 copay/visit (lab) $185 copay/visit (x-ray)") is shown as printed, whole, when the
 *  cell itself prints the basis or it answers one of the SBC form's own questions: every
 *  amount keeps its own words. "" with no value. */
export function shownValue(
  f: Pick<V2Fact, "quote" | "value"> & Partial<Pick<V2Fact, "column" | "planLevel" | "person">>,
): string {
  const v = f.value;
  if (!v) return "";
  if (v.basis === "not_stated") {
    const share = shareInWords({ quote: f.quote, value: v, column: f.column });
    if (share) return share;
  }
  if (v.basis === "not_stated") return `${f.quote || display(v)} (${NOT_STATED_WORDS})`;
  const words = (v.kind === "amount" || v.kind === "percent" || v.kind === "count") && f.quote;
  if (!words) return display(v);
  const printedBasis = BASIS_PRINTED[v.basis]?.test([f.quote, f.column ?? "", f.planLevel ?? "", f.person ?? ""].join(" "));
  const wholeCell = BASIS_PRINTED[v.basis]?.test(f.quote) || ANSWERS_COLUMN.test(f.column ?? "");
  if (printedAmountCount(f.quote) > 1 && wholeCell) return f.quote;
  const n = v.number == null ? null : Number(v.number);
  const head =
    v.kind === "amount" ? (n == null ? (v.text ?? "") : money(n)) : v.kind === "percent" ? `${n}%` : (v.text ?? String(n));
  return [head, ...printedWho(f.quote), printedBasis ? BASIS_WORDS[v.basis] : ""].filter(Boolean).join(" ");
}
