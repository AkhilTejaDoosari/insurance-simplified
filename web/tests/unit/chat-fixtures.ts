// Invented plans for the V2 chat tests (WP10). Every name, value and page here is made up.
import type { EngineValue, V2Document, V2Fact } from "@/app/lib/engine/client";

const CATS = [
  { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "You pay this first." },
  { key: "oop", name: "Most you pay in a year", tier: 1, order: 2, explain: "The out-of-pocket maximum." },
  { key: "er", name: "ER visit", tier: 1, order: 3, explain: "Emergency room care." },
];

export const amount = (n: number, basis: EngineValue["basis"], kind: EngineValue["kind"] = "amount"): EngineValue => ({
  kind,
  number: n,
  currency: kind === "amount" ? "USD" : null,
  basis,
  year_kind: null,
  text: null,
  counts_toward_deductible: null,
});

export function fact(p: Partial<V2Fact> & Pick<V2Fact, "id" | "label" | "quote" | "page">): V2Fact {
  return {
    column: "",
    state: "verified",
    categoryKey: null,
    value: null,
    plain: "",
    ...p,
  };
}

export const ALPHA_PAGES = [
  "Schedule of Benefits. Deductible $250 per Policy Year. Out-of-Pocket Maximum $5,000 per Policy Year. " +
    "Coinsurance 80% after Deductible. Specialist visit $40 copay per visit. Emergency Room $150 copay per visit.",
  "Exclusions. Cosmetic surgery Not covered. Massage therapy is reviewed case by case by the plan.",
  "",
];

export const ALPHA: V2Document = {
  documentId: "d-alpha",
  filename: "alpha-student-plan.pdf",
  pages: 3,
  facts: [
    fact({ id: "a1", label: "Deductible", quote: "$250 per Policy Year", page: 1, categoryKey: "ded", value: amount(250, "per_year") }),
    fact({ id: "a2", label: "Out-of-Pocket Maximum", quote: "$5,000 per Policy Year", page: 1, categoryKey: "oop", value: amount(5000, "per_year") }),
    fact({ id: "a3", label: "Specialist visit", quote: "$40 copay per visit", page: 1, value: amount(40, "per_visit") }),
    fact({ id: "a4", label: "Emergency Room", quote: "$150 copay per visit", page: 1, categoryKey: "er", state: "couldnt_confirm" }),
    fact({ id: "a5", label: "Coinsurance", quote: "80% after Deductible", page: 1, value: amount(80, "not_stated", "percent") }),
    fact({ id: "a6", label: "Cosmetic surgery", quote: "Not covered", page: 2, state: "not_covered" }),
  ],
  openItems: [],
  categories: CATS,
  categorySearch: {},
  checksIncomplete: false,
};

export const BETA_PAGES = [
  "Benefit Standard Gold. Deductible $100 per Period of Coverage $50 per Period of Coverage. " +
    "Emergency Room $75 copay per visit. Out-of-Pocket Maximum $3,000 per Period of Coverage.",
];

export const BETA: V2Document = {
  documentId: "d-beta",
  filename: "beta-travel-plan.pdf",
  pages: 1,
  levels: ["Standard", "Gold"],
  facts: [
    fact({ id: "b1", label: "Deductible", quote: "$100 per Period of Coverage", page: 1, categoryKey: "ded", planLevel: "Standard", value: amount(100, "per_period_of_coverage") }),
    fact({ id: "b2", label: "Deductible", quote: "$50 per Period of Coverage", page: 1, categoryKey: "ded", planLevel: "Gold", value: amount(50, "per_period_of_coverage") }),
    fact({ id: "b3", label: "Emergency Room", quote: "$75 copay per visit", page: 1, categoryKey: "er", value: amount(75, "per_visit") }),
    fact({ id: "b4", label: "Out-of-Pocket Maximum", quote: "$3,000 per Period of Coverage", page: 1, categoryKey: "oop", value: amount(3000, "per_period_of_coverage") }),
  ],
  openItems: [],
  categories: CATS,
  categorySearch: {},
  checksIncomplete: false,
};

export const GAMMA_PAGES = [
  "Gold. Deductible $300 per illness or injury. In-Network Provider (You will pay) Specialist visit 20% coinsurance after deductible. " +
    "Primary care visit 10% coinsurance.",
];

export const GAMMA: V2Document = {
  documentId: "d-gamma",
  filename: "gamma-health.pdf",
  pages: 1,
  levels: ["Gold"],
  facts: [
    fact({ id: "c1", label: "Deductible", quote: "$300 per illness or injury", page: 1, categoryKey: "ded", planLevel: "Gold", value: amount(300, "per_incident") }),
    fact({
      id: "c2",
      label: "Specialist visit",
      column: "In-Network Provider (You will pay)",
      quote: "20% coinsurance after deductible",
      page: 1,
      value: amount(20, "not_stated", "percent"),
    }),
    fact({
      id: "c3",
      label: "Primary care visit",
      column: "In-Network Provider (You will pay)",
      quote: "10% coinsurance",
      page: 1,
      value: amount(10, "not_stated", "percent"),
    }),
  ],
  openItems: [],
  categories: CATS,
  categorySearch: {},
  checksIncomplete: false,
};

export const ALL_DOCS = [ALPHA, BETA, GAMMA];
export const ALL_PAGES: Record<string, string[]> = {
  [ALPHA.documentId]: ALPHA_PAGES,
  [BETA.documentId]: BETA_PAGES,
  [GAMMA.documentId]: GAMMA_PAGES,
};
