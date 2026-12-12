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
import { carried, shownConditions } from "@/app/lib/engine/shown-claim";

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
  if (f.state !== "verified" || !v || v.kind === "covered" || !f.quote) return "";
  // D-113 (owner 2026-12-12): the printed value words, quoted - never a basis or period the PDF does not print
  const shown = `"${f.quote}"`;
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
  // alpha.1: never "prescriptions" - the printed row (generic drugs, Tier 1) is narrower
  rx: "",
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
/** The cost-share word as printed - never renamed (D-112). Engine `_SHARE_WORD`. */
/** "No", "Yes. ..." - a yes/no answer; not "No charge". Engine `_YES_NO`. */
const YES_NO = /^\s*(?:yes|no)\s*(?:[.,;:!]|$)/i;
/** D-113: the printed words that print a basis - engine `_BASIS_PRINTED`. */
const BASIS_PRINTED: Record<string, RegExp> = {
  per_year: /\b(?:years?|yearly|annual(?:ly)?|calendar)\b/i,
  per_period_of_coverage: /\bperiod of coverage\b|\bcoverage period\b|\bpolicy period\b/i,
  per_incident: /\b(?:illness|injury|incident|accident)/i,
  per_trip: /\btrips?\b/i,
  per_admission: /\b(?:admissions?|admit|stays?|confinement)\b/i,
  per_day: /\b(?:days?|daily)\b/i,
  per_visit: /\bvisits?\b/i,
  lifetime: /\blifetime\b/i,
};
const COST_SHARE_LEAD = /^(?:co-?pay(?:ment)?s?|co-?insurance)\s*\/?\s*/i;
const SHARE_WORD = /\bco-?(?:pay(?:ment)?s?|insurance)\b/i;

const money = (n: number) => "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * The code-written sentence for a VERIFIED fact of a common category (D-095), rebuilt from
 * the verified value, its basis, who pays (only when the printed words or the column
 * heading say so) - "" when they do not settle it (conditions: `completeLine`, D-112). The engine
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
  // D-113: a basis phrase only when the printed words (value or column heading) print it
  const said = BASIS_PRINTED[v.basis]?.test([f.quote, f.column, f.planLevel ?? "", f.person ?? ""].join(" ")) ?? false;
  const basis = said ? (BASIS_PHRASE[v.basis] ?? "") : "";
  if (prices(f.quote).size > 1) return ""; // D-113: several prices in the cell - its printed words only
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
    const per = basis ? ` ${basis}` : "";
    if (v.kind === "amount") main = n === 0 ? `you pay nothing${what}` : `you pay ${amount}${per}${what}`;
    else if (v.kind === "percent") {
      // D-112: the cost-share word as printed ("copayment" stays "copayment"), none when none is printed
      const word = SHARE_WORD.exec(f.quote)?.[0] ?? "";
      main =
        n === 0
          ? `you pay nothing (0%${word ? ` ${word}` : ""})${what}`
          : `you pay ${String(n)}% ${word || "of the cost"}${per}${what}`; // D-113: "50% copayment per visit"
    } else return "";
  }
  // D-112: conditions are never folded into the sentence; completeLine appends any the line
  // does not carry, in the printed words ("Also printed: ...")
  const sentence = main;
  const column = columns
    .filter(Boolean)
    .map((c) => c.split(" (")[0].trim())
    .join(" · ");
  return column ? `${column}: ${sentence}.` : `${sentence[0].toUpperCase()}${sentence.slice(1)}.`;
}

/* ------------------------------------------------------------------ complete by construction
 * D-110 (owner 2026-12-12): every line names the network / tier / pharmacy / plan column it
 * comes from and says every price printed in its cell and every condition shown with it - in
 * the printed words, added by code, never new wording. The engine builds the same line
 * (engine/app/recovery/plain.py `complete_line`; same cases in
 * engine/tests/fixtures/complete_lines.json). */

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const PRICE = /\$\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?%/g;
const ZERO_WORDS = /\b(?:nothing|no charge|free|no cost)\b|\$0\b|\b0\s?%/i;
const NAMES_A_COLUMN = /network|provider|\btier\b|pharmacy|\bihcp\b|participating|preferred|\bplan\b/i;
const PAY_NOTE = /\(\s*you will pay[^)]*\)/gi;

const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function numbers(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.match(NUMBER) ?? []) {
    const n = raw.replace(/,/g, "");
    out.add(n.endsWith(".00") ? n.slice(0, -3) : n);
  }
  return out;
}

const prices = (text: string) => new Set((text.match(PRICE) ?? []).flatMap((p) => [...numbers(p)]));

/** The line names the heading: its words (spacing, case, punctuation aside) or an acronym
 *  printed in brackets ("IHCP"), not as the end of "out-of-..." or "non-...". */
function namesColumn(line: string, heading: string): boolean {
  const head = heading.replace(PAY_NOTE, " ");
  const names = [...head.matchAll(/\(([^)]*)\)/g)].map((m) => letters(m[1]));
  names.push(letters(head.replace(/\([^)]*\)/g, " ")));
  const text = letters(line);
  for (const name of names.filter((n) => n.length >= 2)) {
    for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
      const before = text.slice(0, at);
      if (!((before.endsWith("outof") || before.endsWith("non")) && !(name.startsWith("outof") || name.startsWith("non"))))
        return true;
    }
  }
  return false;
}

const tidy = (s: string) => s.split(/\s+/).filter(Boolean).join(" ");

/** The line with its unnamed column(s) in front and the printed words it left out after
 *  ("Also printed: ..."); "" stays "". */
export function completeLine(
  line: string,
  f: Pick<V2Fact, "state" | "quote" | "column" | "planLevel" | "conditions">,
): string {
  if (!line) return "";
  const names: string[] = [];
  if (f.column && NAMES_A_COLUMN.test(f.column) && !namesColumn(line, f.column)) names.push(tidy(f.column.replace(PAY_NOTE, " ")));
  if (f.planLevel && !namesColumn(line, f.planLevel)) names.push(tidy(f.planLevel));
  let out = names.length ? `${names.join(" · ")}: ${line}` : line;
  const extra: string[] = [];
  const said = numbers(out);
  const zero = ZERO_WORDS.test(out);
  if ([...prices(f.quote)].some((n) => !said.has(n) && !((n === "0" || n === "0.00") && zero))) extra.push(tidy(f.quote));
  // D-112: every stored condition the line does not carry, even one the printed words carry -
  // the sentence never folds conditions in
  // (a condition that is only the cost-share word - "copay/visit", "Copayment" - adds nothing
  // once the line says the amount: owner 2026-12-12, "you pay $10" = "$10 copay")
  // D-113: a yes/no answer carries no appended text - an SBC's "Why this matters" words are not
  // a condition of it (they stay listed on the card)
  const conditions = YES_NO.test(f.quote) ? [] : (f.conditions ?? []);
  for (const c of shownConditions({ state: "verified", quote: "", conditions })) {
    const core = c.replace(COST_SHARE_LEAD, "").replace(/^[ ,;/]+|[ ,;/]+$/g, "");
    if (core && !carried(core, out) && !extra.some((e) => carried(core, e))) extra.push(c);
  }
  if (extra.length) out = `${out} Also printed: ${extra.map((e) => `"${e}"`).join("; ")}.`;
  return out;
}

/** The line a VERIFIED fact shows: its explaining sentence, else the neutral template -
 *  the order the engine tries them in (a model-written line is never rebuilt here) -
 *  completed by construction (D-110). */
export const shownLine = (f: Parameters<typeof explainLine>[0] & Parameters<typeof templateLine>[0]) =>
  completeLine(explainLine(f) || templateLine(f), f);
