/**
 * The glossary (owner decision 2026-12-09, item 3; D-095): short general definitions of the
 * insurance terms the plain lines use, shown when the reader taps or hovers the term. Held
 * in code, written once; the owner reviews every entry (status below). A definition is
 * general info about the term - never a claim about any plan: what a plan says is the
 * line, its value and its printed words.
 *
 * Review status: DRAFT 2026-12-09 - awaiting the owner's review.
 */
export interface GlossaryEntry {
  /** The words as they appear in a line (lower case; matched as whole words). */
  terms: readonly string[];
  definition: string;
}

export const GLOSSARY: readonly GlossaryEntry[] = [
  {
    terms: ["deductible"],
    definition: "The amount you pay for covered care before the plan starts paying its share. Some services can be exempt; the document says which.",
  },
  {
    terms: ["the most you pay", "out-of-pocket maximum", "out-of-pocket limit"],
    definition: "The out-of-pocket maximum: once your payments for covered care reach this amount, the plan pays 100% of covered care for the rest of that period.",
  },
  {
    terms: ["copay", "copayment"],
    definition: "A fixed amount you pay for a covered service, such as $25 for a doctor visit.",
  },
  {
    terms: ["coinsurance"],
    definition: "Your share of the cost of a covered service, as a percentage. 20% coinsurance on a $1,000 bill means you pay $200.",
  },
  {
    terms: ["covered care"],
    definition: "Care the plan pays for under its terms. Care the plan excludes does not count.",
  },
  {
    terms: ["in-network", "network provider", "network"],
    definition: "Doctors, hospitals and pharmacies that have an agreement with the plan. They usually cost you less.",
  },
  {
    terms: ["out-of-network"],
    definition: "Providers without an agreement with the plan. They usually cost you more, and some plans pay nothing for them.",
  },
  {
    terms: ["primary care visit"],
    definition: "A visit to your main doctor (general practice, family or internal medicine) for everyday care.",
  },
  {
    terms: ["specialist visit"],
    definition: "A visit to a doctor who focuses on one area of medicine, such as a dermatologist or cardiologist.",
  },
  {
    terms: ["emergency room care"],
    definition: "Care in a hospital emergency department for a sudden, serious illness or injury.",
  },
  {
    terms: ["prescriptions", "tier 1", "tier 2", "tier 3"],
    definition: "Medicines a doctor prescribes. Plans often group them in tiers: tier 1 (usually generics) costs least, higher tiers cost more.",
  },
  {
    terms: ["plan pays at most", "plan maximum"],
    definition: "The most the plan will pay in total for the period stated. Costs above it are yours.",
  },
  {
    terms: ["period of coverage"],
    definition: "The time the plan covers you, from its start date to its end date.",
  },
  {
    terms: ["illness or injury"],
    definition: "Per illness or injury: the amount applies separately to each illness or injury, not once a year.",
  },
];

/** A plain line in pieces: text, and each term's first appearance with its definition. */
export type GlossaryPiece = { text: string } | { term: string; definition: string };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const TERMS = GLOSSARY.flatMap((e) => e.terms.map((t) => ({ t, definition: e.definition }))).sort(
  (a, b) => b.t.length - a.t.length,
);
const PATTERN = new RegExp(`(?<![\\w-])(${TERMS.map((x) => escape(x.t)).join("|")})(?![\\w-])`, "gi");

/** Marks each glossary term once (its first appearance; the longest wording wins). */
export function glossaryPieces(line: string): GlossaryPiece[] {
  const out: GlossaryPiece[] = [];
  const seen = new Set<string>();
  let at = 0;
  for (const m of line.matchAll(PATTERN)) {
    const entry = TERMS.find((x) => x.t === m[0].toLowerCase());
    if (!entry || seen.has(entry.definition)) continue;
    seen.add(entry.definition);
    if (m.index > at) out.push({ text: line.slice(at, m.index) });
    out.push({ term: m[0], definition: entry.definition });
    at = m.index + m[0].length;
  }
  if (at < line.length) out.push({ text: line.slice(at) });
  return out;
}
