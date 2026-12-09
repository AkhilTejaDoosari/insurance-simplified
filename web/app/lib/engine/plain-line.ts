/**
 * The plain-words line under a VERIFIED value (D-093, D-095): rebuilt here from the verified
 * value each time it is shown, never a stored sentence - an explaining sentence for the
 * owner's common categories (`explainLine`), else the neutral template (`templateLine`).
 * The engine builds the same lines (engine/app/recovery/plain.py, same cases in
 * engine/tests/fixtures/{explain,plain}_lines.json) and its judge checks each keeps the
 * printed words' meaning; a fact carries `plainChecked` only when the line checked is the
 * very line rebuilt here.
 */
import type { V2Fact } from "@/app/lib/engine/client";
import { display } from "@/app/lib/engine/shown-value";

/** The printed columns a fact sits under: network tier, plan level, person (WP6). */
export const columnsOf = (f: Pick<V2Fact, "column" | "planLevel" | "person">) =>
  [f.column, f.planLevel, f.person].filter(Boolean).join(" · ");

/** It says only what the cell's value says - the printed label and columns, the number
 *  and the basis the engine verified - with no word about who pays and no negation. A
 *  basis not stated (or unclear) is never named: the line then repeats the printed words
 *  as they stand, like the cell. "" when the value has nothing to say in words (a cover
 *  reading is never verified, D-061). */
export function templateLine(f: Pick<V2Fact, "state" | "value" | "quote" | "label" | "column" | "planLevel" | "person">): string {
  const v = f.value;
  if (f.state !== "verified" || !v || v.kind === "covered") return "";
  const named = v.basis !== "not_stated" && v.basis !== "unclear";
  const shown = named ? display(v) : f.quote ? `"${f.quote}"` : "";
  if (!shown) return "";
  const column = columnsOf(f);
  return `For ${f.label}${column ? ` (${column})` : ""}, the document states ${shown}.`;
}

/** The owner's common categories (decision 2026-12-09, D-095) and what a sentence names
 *  them by - engine/app/recovery/plain.py `EXPLAINED`. */
const EXPLAINED: Record<string, string> = {
  ded: "",
  oop: "",
  max: "",
  coins: "",
  er: "emergency room care",
  doc: "a primary care visit",
  spec: "a specialist visit",
  rx: "prescriptions",
};

/** A basis as the end of a sentence - engine `BASIS_PHRASE`. */
const BASIS_PHRASE: Record<string, string> = {
  per_year: "each year",
  per_period_of_coverage: "each period of coverage",
  per_incident: "for each illness or injury",
  per_trip: "per trip",
  per_admission: "per hospital stay",
  per_day: "per day",
  per_visit: "per visit",
  lifetime: "over your lifetime",
};

const YOU_PAY = /\byou(?:\s+will)?\s+pay\b/i;
const COPAY = /\bco-?pay(?:ment)?s?\b/i;
const COST_SHARE_WORD = /^(?:co-?pay(?:ment)?s?|co-?insurance)\s*\/?\s*/i;

const money = (n: number) => "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The printed conditions without the cost-sharing word the sentence already says. */
function conditionsOf(conditions: readonly string[]): string {
  const kept: string[] = [];
  for (const c of conditions) {
    const text = c.split(/\s+/).filter(Boolean).join(" ").replace(COST_SHARE_WORD, "").replace(/^[ ,;]+|[ ,;]+$/g, "");
    if (text && !kept.some((k) => k.toLowerCase() === text.toLowerCase())) kept.push(text);
  }
  return kept.join(", ");
}

/**
 * The code-written sentence for a VERIFIED fact of a common category (D-095), rebuilt from
 * the verified value, its basis, who pays (only when the printed words or the column
 * heading say so) and its printed conditions - "" when they do not settle it. The engine
 * builds the same sentence (`explain_line`, same cases in
 * engine/tests/fixtures/explain_lines.json) and its judge checks it.
 */
export function explainLine(
  f: Pick<V2Fact, "state" | "value" | "quote" | "column" | "planLevel" | "person" | "categoryKey" | "conditions">,
): string {
  const v = f.value;
  const category = f.categoryKey;
  if (f.state !== "verified" || !v || v.number == null || category == null || !(category in EXPLAINED)) return "";
  const n = Number(v.number);
  const basis = BASIS_PHRASE[v.basis] ?? "";
  const amount = v.kind === "amount" ? money(n) : "";
  const columns = [f.column, f.planLevel ?? "", f.person ?? ""];
  let main: string;
  if (category === "ded" && amount && basis) main = `you pay the first ${amount} of covered care ${basis} before the plan starts paying`;
  else if (category === "oop" && amount && basis) main = `the most you pay for covered care ${basis} is ${amount}`;
  else if (category === "max" && amount && basis) main = `the plan pays at most ${amount} ${basis}`;
  else if (category === "ded" || category === "oop" || category === "max") return "";
  else {
    const printed = [f.quote, ...columns].join(" ");
    if (!(YOU_PAY.test(printed) || (v.kind === "amount" && COPAY.test(f.quote)))) return "";
    const what = EXPLAINED[category] ? ` for ${EXPLAINED[category]}` : "";
    const per = basis && v.kind === "amount" ? ` ${basis}` : "";
    if (v.kind === "amount") main = n === 0 ? `you pay nothing${what}` : `you pay ${amount}${per}${what}`;
    else if (v.kind === "percent")
      main = n === 0 ? `you pay nothing (0% coinsurance)${what}` : `you pay ${String(n)}% of the cost (coinsurance)${what}`;
    else return "";
  }
  const cond = conditionsOf(f.conditions ?? []);
  const sentence = cond ? `${main}, ${cond}` : main;
  const column = columns
    .filter(Boolean)
    .map((c) => c.split(" (")[0].trim())
    .join(" · ");
  return column ? `${column}: ${sentence}.` : `${sentence[0].toUpperCase()}${sentence.slice(1)}.`;
}

/** The line a VERIFIED fact shows: its explaining sentence, else the neutral template -
 *  the order the engine tries them in (a model-written line is never rebuilt here). */
export const shownLine = (f: Parameters<typeof explainLine>[0] & Parameters<typeof templateLine>[0]) =>
  explainLine(f) || templateLine(f);
