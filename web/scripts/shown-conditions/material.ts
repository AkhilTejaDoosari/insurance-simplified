/**
 * Step B invariant (owner 2026-12-11): "Verified shown without its MATERIAL condition".
 * A condition the engine verified with a value is MATERIAL when it can change what the value
 * means for the user: a limit on visits, days or amounts, prior authorization, a waiting
 * period, an age or person band, an exclusion, a deductible rule, or a network restriction
 * the shown column does not already say. It is NOT MATERIAL only on positive evidence: it
 * repeats the shown column, network or row label, or it is formatting (no words, or only
 * the cost words the shown value already carries). Anything else counts as MATERIAL
 * (fail-closed); `rule: "default"` marks those so the split can be checked.
 */

export type Materiality =
  | { material: true; rule: string }
  | { material: false; rule: "repeats_shown" | "network_repeat" | "formatting" };

const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

const COST_WORDS = new Set([
  "copay", "copayment", "copays", "coinsurance", "per", "visit", "the", "of", "cost", "costs",
  "charge", "charges", "you", "pay", "your", "a", "an", "and", "or", "for", "is", "after",
]);
const NETWORK_WORDS = new Set([
  "in", "out", "of", "network", "networks", "provider", "providers", "preferred", "participating",
  "non", "tier", "level", "you", "will", "pay", "the", "least", "most", "more", "less", "plan",
]);
const NETWORK_NAMED = /\bnetwork\b|\bpreferred\b|\bparticipating\b|\btier\b/i;

const MATERIAL: [string, RegExp][] = [
  ["number", /\d/],
  ["limit", /\b(limit(?:s|ed)?|maximum|max|up to|visits?|days?|admissions?|stays?|months?|years?|lifetime|annual)\b/i],
  ["authorization", /\b(prior|pre)[- ]?(authori[sz]|approv|certif)|\bauthori[sz]|\breferral|\bapproval\b|\bpermission\b/i],
  ["waiting", /\bwaiting period\b|\bwaiting\b/i],
  ["person", /\b(age[sd]?|under|over|child(?:ren)?|dependents?|spouse|students?|adults?|members?|insured person|family|individual)\b/i],
  ["exclusion", /\b(not covered|excluded|exclusions?|except|unless|only|not apply|does not|doesn't|don.t|no coverage|not payable|penalty|reduced|waived?|aren.t|may have to pay)\b/i],
  ["deductible", /\bdeductibles?\b/i],
  ["network", /\bout[- ]of[- ]network\b|\bnon[- ]network\b|\bin[- ]network\b|\bnetwork\b/i],
];

export function materiality(condition: string, shown: { column: string; label: string; value: string }): Materiality {
  const c = letters(condition);
  if (!c) return { material: false, rule: "formatting" };
  if ([shown.column, shown.label, shown.value].some((s) => s && letters(s).includes(c)))
    return { material: false, rule: "repeats_shown" };
  const w = words(condition);
  if (w.every((x) => NETWORK_WORDS.has(x)) && NETWORK_NAMED.test(shown.column))
    return { material: false, rule: "network_repeat" };
  const hit = MATERIAL.find(([, re]) => re.test(condition));
  if (hit) return { material: true, rule: hit[0] };
  if (w.every((x) => COST_WORDS.has(x))) return { material: false, rule: "formatting" };
  return { material: true, rule: "default" };
}
