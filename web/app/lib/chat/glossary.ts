/**
 * General terms (chat route "general_term"): fixed plain-words explanations of insurance
 * words, labelled "general info, not from your documents". They never describe a plan and
 * never carry document evidence. A term not listed here is not explained (refused), so
 * nothing is invented.
 */
import { hasPhrase } from "./text";

export interface GlossaryTerm {
  term: string;
  /** Other ways people write the term (comparison form is applied). */
  also: string[];
  explain: string;
}

export const GLOSSARY: GlossaryTerm[] = [
  {
    term: "deductible",
    also: ["excess"],
    explain:
      "The amount you pay yourself for covered care before the plan starts paying its share. Plans say what it applies to: each year, each illness or injury, each trip, and so on.",
  },
  {
    term: "coinsurance",
    also: [],
    explain:
      "Your share of a covered bill as a percentage, usually after the deductible. If you pay 20%, a $1,000 bill costs you $200 and the plan pays $800.",
  },
  {
    term: "copay",
    also: ["copayment"],
    explain: "A fixed amount you pay for a covered service, such as $30 for a doctor visit. The plan pays the rest.",
  },
  {
    term: "out-of-pocket maximum",
    also: ["out-of-pocket limit", "out-of-pocket max", "maximum out-of-pocket"],
    explain:
      "The most you pay for covered care in a plan year. After you reach it, the plan pays 100% of covered care for the rest of that year. Premiums never count toward it.",
  },
  {
    term: "premium",
    also: [],
    explain: "What you pay to have the plan, for example each month or for the whole term, whether or not you use care.",
  },
  {
    term: "in-network",
    also: ["network provider", "participating provider", "network"],
    explain:
      "Doctors, hospitals and pharmacies that have a contract with the plan. You usually pay less with them than with out-of-network providers.",
  },
  {
    term: "out-of-network",
    also: ["non-network", "non-participating provider"],
    explain:
      "Providers without a contract with the plan. You usually pay more, and they may bill you for the difference between their charge and what the plan allows.",
  },
  {
    term: "pre-existing condition",
    also: [],
    explain:
      "A health problem you had before your coverage started. Some plans, often travel and student plans, limit or exclude care for it.",
  },
  {
    term: "waiting period",
    also: [],
    explain: "Time after your coverage starts during which some benefits are not paid yet.",
  },
  {
    term: "allowed amount",
    also: ["eligible expense", "usual and customary", "reasonable and customary", "maximum allowable"],
    explain: "The most the plan will consider paying for a covered service. Your share is worked out from this amount.",
  },
  {
    term: "balance billing",
    also: ["balance bill"],
    explain:
      "When a provider bills you for the difference between their charge and the plan's allowed amount. It mostly happens out of network.",
  },
  {
    term: "prior authorization",
    also: ["preauthorization", "pre-authorization", "precertification", "pre-certification", "prior approval"],
    explain: "Approval from the plan that some services need before you get them. Without it, the plan may pay less or nothing.",
  },
  {
    term: "referral",
    also: [],
    explain: "A note from your primary care doctor that some plans need before they pay for a specialist visit.",
  },
  {
    term: "formulary",
    also: ["drug list"],
    explain: "The plan's list of covered prescription drugs, often split into tiers with different costs.",
  },
  {
    term: "generic drug",
    also: ["generic drugs", "generic"],
    explain: "A drug with the same active ingredient as a brand-name drug, usually at a lower price.",
  },
  {
    term: "preventive care",
    also: ["preventive service", "preventive services"],
    explain: "Care that checks for problems before you feel sick, such as screenings, check-ups and vaccines.",
  },
  {
    term: "emergency medical evacuation",
    also: ["medical evacuation", "evacuation"],
    explain: "Transport to the nearest suitable medical facility when the care you need is not available where you are.",
  },
  {
    term: "repatriation",
    also: ["repatriation of remains"],
    explain: "Bringing you, or your remains, back to your home country after a serious illness, injury or death abroad.",
  },
  {
    term: "maximum benefit",
    also: ["policy maximum", "lifetime maximum", "benefit maximum", "sum insured", "maximum limit"],
    explain: "The most the plan pays in total, for example per illness, per period of coverage or for life.",
  },
  {
    term: "explanation of benefits",
    also: ["eob"],
    explain: "A statement from the plan after a claim, showing what was billed, what the plan paid and what you owe. It is not a bill.",
  },
  {
    term: "HMO",
    also: ["health maintenance organization"],
    explain: "A plan type that usually pays only for in-network care (except emergencies) and often needs referrals for specialists.",
  },
  {
    term: "PPO",
    also: ["preferred provider organization"],
    explain: "A plan type that pays for in-network and out-of-network care, with a lower share for you in network.",
  },
  {
    term: "period of coverage",
    also: ["coverage period", "policy period", "policy year", "plan year"],
    explain: "The dates your plan covers you. Amounts stated per period of coverage apply once for that whole time.",
  },
];

/** The listed term a question asks about (longest name first), or null. */
export function findTerm(question: string): GlossaryTerm | null {
  const names = GLOSSARY.flatMap((t) => [t.term, ...t.also].map((name) => ({ t, name })));
  names.sort((a, b) => b.name.length - a.name.length);
  return names.find(({ name }) => hasPhrase(question, name))?.t ?? null;
}
