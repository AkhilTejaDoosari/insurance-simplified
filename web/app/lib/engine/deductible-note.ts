/**
 * Whether the deductible comes before a price, said beside the price only as strongly as the
 * document prints it (D-171, owner's own test 2026-12-29: "20%" was read as cheaper than
 * "$193, then 20%" with no hint of a $4,000 deductible first). Client-safe, no model.
 *
 *  - "applies": the price's own words, or a condition verified with it, say "after deductible";
 *  - "waived":  they say "deductible does not apply";
 *  - "may":     only the SBC form's sentence above its cost table says it, with its own
 *               "if a deductible applies": the note says "may" and quotes the page.
 *
 * Anything else says nothing: several prices in one cell, a deductible named in any other way,
 * a plan with a $0 deductible. The amount is named only when the overall deductible is
 * verified, starts with one person's amount and names no network or tier.
 */
import type { V2Document, V2Fact } from "@/app/lib/engine/client";
import { printedAmountCount } from "@/app/lib/engine/shown-value";

const DEDUCTIBLE = /deductible/i;
const AFTER = /\bafter\s+(?:the\s+|your\s+|plan\s+|overall\s+|annual\s+)*deductible[\s.;,)]*$/i;
const WAIVED = /(?:^|[\s(;,.])(?:the\s+)?deductible\s+(?:does\s+not|doesn['’]t)\s+apply[\s.;,)]*$/i;
const ONLY_AFTER = /^[\s(;,.]*after\s+(?:the\s+|your\s+|plan\s+|overall\s+|annual\s+)*deductible[\s.;,)]*$/i;
const ONLY_WAIVED = /^[\s(;,.]*(?:the\s+)?deductible\s+(?:does\s+not|doesn['’]t)\s+apply[\s.;,)]*$/i;
const COST_SHARE = /\bco-?(?:pay(?:ment)?s?|insurance)\b/i;
const YOU_WILL_PAY = /\byou will pay\b/i;
const NETWORK = /network|tier|provider|participating|preferred/i;
/** "$4,000 individual ...", "$500/person ...": the cell starts with one person's amount. */
const ONE_PERSON = /^\s*(\$\d[\d,]*(?:\.\d{2})?)\s*(?:\/|per\s+)?\s*(?:individual|person)\b(?!\s*[:+=])/i;
const ZERO = /^\s*\$0(?![\d,]|\.\d*[1-9])/;

type Doc = Pick<V2Document, "facts" | "afterDeductiblePage">;

const count = (text: string) => (text.match(/deductible/gi) ?? []).length;

function says(f: V2Fact): "applies" | "waived" | "silent" | "unclear" {
  const conditions = (f.conditions ?? []).filter((c) => DEDUCTIBLE.test(c));
  const inQuote = count(f.quote);
  if (!inQuote && !conditions.length) return "silent";
  if (printedAmountCount(f.quote) > 1 || inQuote > 1) return "unclear";
  const parts = [
    ...(inQuote ? [AFTER.test(f.quote) ? "applies" : WAIVED.test(f.quote) ? "waived" : "unclear"] : []),
    ...conditions.map((c) => (ONLY_AFTER.test(c) ? "applies" : ONLY_WAIVED.test(c) ? "waived" : "unclear")),
  ] as ("applies" | "waived" | "unclear")[];
  return new Set(parts).size === 1 ? parts[0] : "unclear";
}

/** The overall deductible's facts that hold for this fact's plan level. */
const overall = (f: V2Fact, doc: Pick<V2Document, "facts">) =>
  doc.facts.filter((d) => d.categoryKey === "ded" && (!d.planLevel || !f.planLevel || d.planLevel === f.planLevel));

/** One person's overall deductible as printed, or "" when it is not proven to be one amount. */
function onePerson(facts: V2Fact[]): string {
  if (!facts.length || facts.some((d) => d.state !== "verified" || NETWORK.test(`${d.quote} ${d.column}`))) return "";
  const amounts = new Set(facts.map((d) => ONE_PERSON.exec(d.quote)?.[1] ?? ""));
  return amounts.size === 1 ? [...amounts][0] : "";
}

/** One person's verified overall deductible for this fact's plan, or "" (limit-note.ts). */
export const onePersonDeductible = (f: V2Fact, doc: Pick<V2Document, "facts">): string => onePerson(overall(f, doc));

/** The SBC question "Are there other deductibles for specific services?" is answered "No". */
const noOther = (doc: Doc) =>
  doc.facts.some((d) => d.state === "verified" && /other deductibles for specific/i.test(d.label) && /^\s*no\b/i.test(d.quote));

/** The sentence shown under a verified price, or "". */
export function deductibleNote(f: V2Fact, doc: Doc): string {
  if (f.state !== "verified" || !f.value || f.categoryKey === "ded" || f.categoryKey === "oop") return "";
  if (!YOU_WILL_PAY.test(f.column)) return "";
  const said = says(f);
  if (said === "unclear") return "";
  if (said === "waived") return "The deductible doesn't come first for this price.";
  const facts = overall(f, doc);
  if (facts.some((d) => d.state === "verified" && ZERO.test(d.quote))) return "";
  const amount = onePerson(facts);
  if (said === "applies") {
    // the words may mean a separate deductible (drugs): the overall amount only when there is none
    const which = amount && noOther(doc) ? ` (${amount} for one person)` : "";
    return `You pay the full cost until you've paid the deductible${which}. This price starts after that.`;
  }
  const page = doc.afterDeductiblePage;
  if (!page || f.page < page || !COST_SHARE.test(f.quote)) return "";
  const which = amount ? ` (${amount} for one person)` : "";
  return `You may have to pay the full cost first, until you've paid the overall deductible${which}. Page ${page} says these prices are "after your deductible has been met, if a deductible applies."`;
}
