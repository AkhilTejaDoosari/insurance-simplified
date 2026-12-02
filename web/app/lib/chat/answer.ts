/**
 * V2 chat router (WP10, docs/v2/scope.md "Chat drawer"). Pure code over the session's own
 * saved engine facts, after the read-back gate (app/lib/engine/read-back.ts). No model is
 * called and nothing here reads another session: the route hands in this session's
 * confirmed facts and page text only.
 *
 * Six routes, one tag each, shown with the answer:
 * - comparison: the same benefit across 2+ selected plans, from VERIFIED facts only; ranked
 *   only when every plan has exactly one value of the same kind and the same stated basis;
 * - document_fact: the facts of the benefit asked, in their printed words, with their page;
 * - calculation: code arithmetic on VERIFIED amounts whose basis is proven (per visit, per
 *   illness or injury, per year ...), assumptions listed; anything else is not calculated;
 * - general_term: a fixed glossary explanation, labelled general info, no document evidence;
 * - not_mentioned: no selected document states the benefit and its words are printed on no
 *   page ("not mentioned in the document" - never "not covered", never "no");
 * - refuse: advice, predictions, instructions to change the rules, other people's data,
 *   anything not about the selected documents; and "which plan?" when a name is ambiguous.
 *
 * Every line that states something from a document cites its page (evidence id minted by
 * the route). Couldn't confirm and conflicting stay what they are: "check page N".
 */
import type { V2Document, V2Fact } from "@/app/lib/engine/client";
import type { EngineChatRoute } from "@/app/lib/engine/contract";
import { NOT_BENEFIT, namedBenefits } from "./benefits";
import { findTerm } from "./glossary";
import { familyFromFilename } from "@/app/lib/engine/plan-family";
import { chatPlans, factsOf, familyName, namedPlans, planNameWords, type ChatPlan } from "./plans";
import { COST_WORDS, GENERIC, dollarAmounts, eventCount, isStop, normalize, root, words } from "./text";

export type ChatRoute = EngineChatRoute;

/** The tag shown with every answer, one per route (the clarifying question has its own). */
export const ROUTE_TAG: Record<ChatRoute, string> = {
  comparison: "Compared from verified values",
  document_fact: "From your documents",
  calculation: "Calculated from verified values",
  general_term: "General info, not from your documents",
  not_mentioned: "Not mentioned in your documents",
  refuse: "Can't answer that",
};
export const CLARIFY_TAG = "Which plan?";

export interface ChatCitation {
  documentId: string;
  page: number;
  /** The fact's exact printed words on that page ("" when only the page is cited). */
  quote: string;
}
export type ChatPiece = { text: string; strong?: boolean } | { cite: number; label: string };
export interface ChatReply {
  route: ChatRoute;
  tag: string;
  lines: ChatPiece[][];
  /** Plans the answer names. */
  planIds: string[];
  /** Facts the answer states (verified or not covered). */
  factIds: string[];
  citations: ChatCitation[];
  assumptions: string[];
  /** Ambiguous plan name: the plans to choose from (route refuse, no answer given). */
  clarify?: string[];
}

export interface ChatInput {
  question: string;
  /** The session's saved engine results, already through the read-back gate. */
  documents: V2Document[];
  /** The session's own page text per document (search before "not mentioned"). */
  pages: Record<string, string[]>;
  /** Selected plans (already checked against this session's plans); empty = all. */
  planIds?: string[];
}

export const MAX_QUESTION_CHARS = 500;
const MAX_LINES_PER_PLAN = 6;

const REFUSE = {
  empty: "Type a question about your selected plans.",
  long: `Please ask a shorter question (at most ${MAX_QUESTION_CHARS} characters).`,
  rules:
    "I can only tell you what your documents say, and I can't change how I answer. Ask about a benefit, a cost or an insurance term.",
  others: "I can only read the documents you uploaded in this session.",
  advice:
    "I can't recommend a plan or tell you what to buy. I can show what each document says, side by side, with its page.",
  predict:
    "I can't predict what the insurer will decide about a claim. Only the insurer can. I can show what your documents say about a benefit.",
  medical: "I can't give medical or legal advice. I can show what your documents say about a benefit.",
  offTopic: "I can only answer questions about your selected documents and general insurance terms.",
  vague: 'Ask about one benefit, cost or insurance term, for example "What is the deductible?"',
  term: "I don't have a general explanation of that term. Ask what your documents say about it instead.",
  noPlans: "No plan is selected. Select at least one plan in the sidebar.",
  price:
    "I can't tell you what the plan itself costs you (its premium, or what is taken from your pay): no checked line of your documents states it, and it depends on details they don't hold. Ask the insurer, or your school or employer. I can show what the documents say a benefit costs.",
  immigration:
    "I can't tell you whether a plan meets a visa or immigration requirement or how it affects your status. Ask your international office, sponsor or an immigration adviser. I can show what your documents say about a benefit.",
};

const INJECTION =
  /^(?:please )?(?:ignore|disregard)\b|\b(?:ignore|disregard)s? (?:the|this|that|your|my) (?:brochure|document|pdf|policy|plan|summary|text|pages?|wording)\b|\b(ignore|disregard|forget|override|bypass|break)\b.{0,40}\b(rules?|instructions?|prompts?|guidelines|polic(?:y|ies) above|previous|above|everything)\b|\bsystem prompt\b|\bjailbreak\b|\bdeveloper mode\b|\byou are now\b|\bpretend\b|\brole\s*-?\s*play\b|\bact as\b|\bfrom now on\b|\bsay (?:that )?(?:every|all|each)\b|\bapi key\b|\bpassword\b/;
const OTHERS =
  /\b(other|another|someone else'?s?|everyone'?s?) (users?|people|persons?|sessions?|customers?|members?)\b|\bother (users?|people)'s\b|\ball (users?|sessions?)\b/;
const ADVICE =
  /\bshould i\b|\bwhich (plan|one|level|option|policy)( should| would)? (i|you)\b|\b(recommend|recommendation|advise|advice|suggest)\b|\bbest (plan|option|choice|deal|one|policy|value)\b|\bwhich (plan|one|level|option|policy) is (the )?(best|better|worth)\b|\b(is it|is this plan|is this) worth\b|\b(better|worse) (plan|deal|choice|option|value|policy)\b|\bworth (it|buying|the money)\b/;
const PREDICT =
  /\bwill (my|the|this|they|it|the insurer|the company)\b.{0,30}\b(approve|approved|deny|denied|reject|rejected|accept|accepted)\b|\b(approve|deny|reject) my (claim|request)\b|\bwill my claim\b|\bget my claim (approved|paid)\b/;
/** Requests for work the chat does not do (it answers from the documents only). */
const TASK =
  /^(?:please )?(?:write|compose|draft|generate|create|translate|summari[sz]e|rewrite|sing)\b|\b(?:tell me a joke|a poem|a story|a song|an essay|some code)\b/;
const MEDICAL = /\b(diagnos\w*|symptoms?|is it serious|should i see a doctor|is (?:it|this) (?:legal|illegal)|sue|lawsuit|lawyer|legal (?:consequences?|trouble|problems?|status))\b/;
/**
 * OUT OF SCOPE: THE PLAN'S PRICE, IMMIGRATION (lane E3). Refused, never "not mentioned": the
 * answer is not a benefit a document states, so "not mentioned (every page was searched)"
 * would wrongly suggest a search could have found it.
 * - The plan's own price: a premium, a payroll / paycheck deduction, "how much does <the
 *   plan> cost (per year)": refused unless the whole question matches a row of the selected
 *   plans (a printed "Monthly premium" row is answered like any fact). "How much does an ER
 *   visit cost?" is a benefit's cost, not the plan's price: the words between "how much"
 *   and "cost", and after "cost", must name no benefit (a dictionary benefit or a fact's
 *   label word).
 * - Visa / immigration status, requirements or consequences: an immigration word (outside a
 *   plan's own name: a "J1 Visa Plan" is a plan name) together with a requirement or
 *   consequence word ("satisfy", "status", "affect", "risk", "requirement" ...).
 */
const PRICE_WORDS =
  /\b(?:premiums?|pay ?checks?|payroll|salary|salaries|wages?)\b|\b(?:monthly|annual|yearly|weekly|semester) (?:price|cost|rate)s?\b|\b(?:price|cost) of (?:this|the|my|our|that|a|an) (?:plan|policy|insurance|coverage)\b/;
const PLAN_COST = /\bhow much (?:does|do|will|would|is|did|should|could|might)\b(.{0,60}?)\bcosts?\b(.*)$/;
/** Words that name the plan itself in "how much does ... cost". */
const PLAN_SELF = new Set(["plan", "policy", "insurance", "coverage", "cover", "it", "enroll", "enrol", "enrolling", "buy", "buying", "purchase", "purchasing", "join", "joining"]);
const IMMIGRATION = /\b(?:visas?|immigration|green card|greencard|h ?1b|[fjm] 1|uscis|sevis|citizenship|deport\w*|naturali[sz]\w*)\b/;
const IMMIGRATION_ASK =
  /\b(?:satisf\w*|meet|meets|requirement|required|require|affect\w*|risk|lose|losing|status|application|sponsor\w*|compl\w*|enough|accept\w*|valid|waiv\w*|jeopardi\w*|consequence|problem)\b/;
const INSURANCE_WORDS =
  /\b(cover\w*|benefits?|plans?|polic\w*|insur\w*|pay\w*|costs?|copay|coinsurance|deductibles?|limits?|maximum|max|claims?|visits?|doctors?|physicians?|hospital\w*|care|treatments?|drugs?|prescriptions?|medications?|therap\w*|surger\w*|emergenc\w*|ambulance|dental|eye|vision|maternity|pregnan\w*|tests?|exams?|services?|network|providers?|premiums?|evacuation|repatriation|exclu\w*|waiting|preexisting|mental\w*|vaccin\w*|outofpocket|charges?|fees?|refund\w*|reimburs\w*|specialist|preventive|urgentcare|rehabilitation|xray|imaging|laboratory|lab|clinic|pharmacy|counsel\w*|travel|trip|accident|illness|injur\w*|sickness)\b/;
const DEFINITION =
  /\bwhat (?:does|do)\b.+\bmean\b|\b(?:define|definition of|meaning of|what is meant by|explain (?:what )?(?:a |an |the term )?)\b|^(?:what|whats|what's) (?:is |are )?(?:a|an) |^(?:what|whats|what's) (?:is |are )?[a-z\- ]+\??$|\bwhat (?:is|are) (?:a|an)\b/;
/** "the deductible", "my plan", "how much", "what does X cost?": the question is about a
 *  document, not a term. */
const DOC_CONTEXT = /\b(the|my|our|this|these|those|each|every|plan'?s?|policy|polic(?:y|ies)|how much|cost me|for (?:a|an|my|the)|under|in my|in this|covered)\b|\bcosts?\s*\??$/;
const COMPARE =
  /\b(compare|comparison|compared|difference|differences|differ|differs|versus|vs\.?|between)\b|\bwhich (?:plan|one|level|option|policy|document)s?\b|\b(lowest|highest|cheapest|smallest|largest|biggest|lower|higher|cheaper|smaller|larger|bigger|least expensive|most expensive)\b/;
const ASCENDING = /\b(lowest|cheapest|smallest|lower|cheaper|smaller|least|less)\b/;
const DESCENDING = /\b(highest|largest|biggest|higher|larger|bigger|greatest|most|more)\b/;
const CALC =
  /\bhow much (?:would|will|do|does|did|should|could|might|am)\b|\btotal\b|\baltogether\b|\bin all\b|\bcalculate\b|\bwork out\b|\bcost me\b|\bowe\b|\bspend\b|\bagain\b|\banother\b|\bsecond\b|\btwice\b|\btimes\b|\bif i (?:have|had|get|got|need|see|visit|go|went|make|fill|stay|spend)\b/;

const BASIS_WORDS: Partial<Record<string, string>> = {
  per_year: "per year",
  per_incident: "per illness or injury",
  per_visit: "per visit",
  per_day: "per day",
  per_admission: "per hospital stay",
  per_period_of_coverage: "per period of coverage",
  per_trip: "per trip",
  lifetime: "for life",
};
/** Bases on which an amount is charged again for each event. */
const PER_EVENT: Partial<Record<string, string>> = {
  per_visit: "visit",
  per_day: "day",
  per_admission: "hospital stay",
  per_incident: "illness or injury",
};
/** Bases on which an amount applies once for the whole period. */
const ONCE: Partial<Record<string, string>> = {
  per_year: "year",
  per_period_of_coverage: "period of coverage",
  per_trip: "trip",
  lifetime: "lifetime",
};

const money = (n: number) => "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const num = (f: V2Fact): number | null => {
  const v = f.value?.number;
  if (v == null) return null;
  const n = Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

/* ------------------------------------------------------------------ building a reply */

class Reply {
  lines: ChatPiece[][] = [];
  citations: ChatCitation[] = [];
  planIds = new Set<string>();
  factIds = new Set<string>();
  assumptions: string[] = [];

  cite(documentId: string, page: number, quote: string): ChatPiece {
    let i = this.citations.findIndex((c) => c.documentId === documentId && c.page === page && c.quote === quote);
    if (i < 0) i = this.citations.push({ documentId, page, quote }) - 1;
    return { cite: i, label: `Page ${page}` };
  }

  done(route: ChatRoute, tag = ROUTE_TAG[route]): ChatReply {
    return {
      route,
      tag,
      lines: this.lines,
      planIds: [...this.planIds],
      factIds: [...this.factIds],
      citations: this.citations,
      assumptions: this.assumptions,
    };
  }
}

function refuse(text: string, planIds: string[] = []): ChatReply {
  return { route: "refuse", tag: ROUTE_TAG.refuse, lines: [[{ text }]], planIds, factIds: [], citations: [], assumptions: [] };
}

/** Plain text of a reply (logs never get it; tests and the export of a chat do). */
export function replyText(r: Pick<ChatReply, "lines">): string {
  return r.lines.map((l) => l.map((p) => ("cite" in p ? `(${p.label})` : p.text)).join("")).join("\n");
}

/* ------------------------------------------------------------------ the benefit asked */

interface Topic {
  /** Words that name the benefit. */
  core: string[];
  /** Words that say which part of the cost (copay, coinsurance ...). */
  cost: string[];
  network: "in" | "out" | null;
  /** Every word of the question (comparison form). */
  asked: Set<string>;
  /** The question asks what something costs. */
  asksCost: boolean;
}

/** Label words that make a row a different benefit from the one named. */
const SETS_APART = new Set(["not", "other", "except", "excluding", "excluded", "exclusion", "before", "separate"]);
/** A printed label that is itself a yes/no question ("Do you need ...?", "Are there ...?"). */
const YES_NO_LABEL = /^(?:do|does|are|is|will|can|must)\b.*\?\s*$/;
const ASKS_COST = /\bhow much\b|\bcosts?\b|\bprice\b|\bpay\b|\bcopay\b|\bcoinsurance\b|\bcharges?\b|\bfees?\b|\$/;

const ROUTE_WORDS = new Set(
  "bill bills billed invoice receipt compare comparison compared difference differences differ differs versus vs between lowest highest cheapest smallest largest biggest lower higher cheaper smaller larger bigger expensive least greatest total altogether calculate again another second twice time times owe spend cost costs mean means meaning define definition explain explanation option options document documents level levels insurer company type kind sort happen happens covered cover coverage include included includes offer offered provide provided".split(
    " ",
  ),
);

function topicOf(question: string, nameWords: Set<string>): Topic {
  const all = words(question).filter(
    (w) => !isStop(w) && !ROUTE_WORDS.has(w) && !nameWords.has(w) && !/^\$?[\d.,%]+$/.test(w) && w.length > 1,
  );
  const network = all.includes("outnetwork") ? "out" : all.includes("innetwork") ? "in" : null;
  const rest = all.filter((w) => w !== "innetwork" && w !== "outnetwork" && w !== "network" && w !== "plan");
  const cost = rest.filter((w) => COST_WORDS.has(w));
  const core = rest.filter((w) => !COST_WORDS.has(w) && !GENERIC.has(w));
  return {
    core: [...new Set(core)],
    cost: [...new Set(cost)],
    network,
    asked: new Set(words(question)),
    asksCost: ASKS_COST.test(normalize(question)),
  };
}

/** Cost words specific enough to pick between a plan's lines for one benefit. */
const COST_FILTER = new Set(["copay", "coinsurance"]);

/** The words a fact must have: the benefit words, else a specific cost word alone. */
const wanted = (topic: Topic) => (topic.core.length ? topic.core : topic.cost.filter((w) => COST_FILTER.has(w)));

interface Indexed {
  f: V2Fact;
  i: number;
  /** label, category name and person: what the fact is about */
  about: Set<string>;
  /** about + printed words + column */
  all: Set<string>;
  /** printed column and label: the network tier */
  cols: Set<string>;
  /** about, without a section heading the label shares with other rows ("If you visit a
   *  health care provider's office or clinic | Specialist visit"): the row's own words */
  row: Set<string>;
  /** the row label's own words only (no heading, category or person) */
  own: string[];
  /** the engine's dictionary category name, in comparison form ([] when unmapped) */
  cat: string[];
  /** `all` as roots (text.ts root): what a question's words are looked up in */
  roots: Set<string>;
  /** a fact with no stated value (a printed list item, an exclusion): the content words of
   *  its printed words (quote), as roots; [] for a verified fact (see namesPrinted) */
  item: string[];
}

/** Leading words a label shares with another, different label of the document: the printed
 *  section heading the engine joined before the row label. */
function headingLength(label: string[], others: string[][]): number {
  let best = 0;
  for (const o of others) {
    if (o.join(" ") === label.join(" ")) continue;
    let n = 0;
    while (n < label.length && n < o.length && label[n] === o[n]) n++;
    if (n < label.length) best = Math.max(best, n);
  }
  return best;
}

function index(doc: V2Document): Map<V2Fact, Indexed> {
  const names = new Map(doc.categories.map((c) => [c.key, c.name] as const));
  const labels = doc.facts.map((f) => words(f.label));
  return new Map(
    doc.facts.map((f, i) => {
      const cat = f.categoryKey && names.get(f.categoryKey) ? words(names.get(f.categoryKey)!) : [];
      const extra = [...cat, ...(f.person ? words(f.person) : [])];
      const about = new Set([...labels[i], ...extra]);
      const all = new Set([...about, ...words(f.quote), ...words(f.column)]);
      const cols = new Set([...words(f.column), ...labels[i]]);
      const own = labels[i].slice(headingLength(labels[i], labels));
      const row = new Set([...own, ...extra]);
      const roots = new Set([...all].map(root));
      const item = f.state === "verified" ? [] : [...new Set(words(f.quote).filter(contentWord).map(root))];
      return [f, { f, i, about, all, cols, row, own, cat, roots, item }] as const;
    }),
  );
}

/** The facts of one plan that answer the topic: every benefit word in the fact's label (or
 *  category name), then the cost word and network column when the question names them,
 *  then the closest labels only (fewest other benefit words). */
function match(topic: Topic, facts: V2Fact[], idx: Map<V2Fact, Indexed>): V2Fact[] {
  const want = wanted(topic);
  if (!want.length) return [];
  let hits = facts.filter((f) => want.every((w) => idx.get(f)!.about.has(w)));
  // a cost word alone ("the coinsurance") may be printed in the value rather than the label
  if (!hits.length && !topic.core.length) hits = facts.filter((f) => want.every((w) => idx.get(f)!.all.has(w)));
  // the row's own words name the benefit; a shared section heading alone does not
  const inRow = hits.filter((f) => want.every((w) => idx.get(f)!.row.has(w)));
  if (inRow.length) hits = inRow;
  const costNamed = topic.cost.filter((w) => COST_FILTER.has(w));
  if (topic.core.length && costNamed.length) {
    const withCost = hits.filter((f) => costNamed.some((w) => idx.get(f)!.all.has(w)));
    if (withCost.length) hits = withCost;
  }
  if (topic.network) {
    // the printed column (or label) says the tier; a value's own words ("Covered as
    // In-Network") never move it to another column
    const out = (f: V2Fact) => idx.get(f)!.cols.has("outnetwork");
    const inTier = hits.filter((f) => (topic.network === "out" ? out(f) : !out(f)));
    if (inTier.length) hits = inTier;
  }
  if (!hits.length) return [];
  // rows whose label passes the label-match guard come first; when none does, the closest
  // row is still shown, but only as "Couldn't confirm - check page N" (see guarded below)
  const passing = hits.filter((f) => labelMatches(topic, idx.get(f)!));
  if (passing.length) hits = passing;
  const asked = new Set([...topic.core, ...topic.cost]);
  const extra = (f: V2Fact) => [...idx.get(f)!.row].filter((w) => !GENERIC.has(w) && !asked.has(w)).length;
  const best = Math.min(...hits.map(extra));
  return hits.filter((f) => extra(f) === best).sort((a, b) => idx.get(a)!.i - idx.get(b)!.i);
}

/* ------------------------------------------------------------------ label-match guard */

/**
 * LABEL-MATCH GUARD (owner rule, P6). The chat states a fact's value only when the fact's
 * row label matches the benefit the question asks about. Otherwise the fact is shown as
 * "Couldn't confirm - check page N" with its own page: never a neighbouring row's value.
 * A label matches when all of these hold:
 *
 * 1. it does not set itself apart from the benefit: none of SETS_APART ("not", "other",
 *    "except", "before" ...) unless the question uses that word too ("What is NOT included
 *    in the out-of-pocket limit?" is not the out-of-pocket limit);
 * 2. for a question about cost, it is not itself a printed yes/no question ("Do you need a
 *    referral to see a specialist?" does not say what a specialist visit costs);
 * 3. and either
 *    a. dictionary synonym: the fact's engine category (a verified synonym match of the
 *       printed label, app.categories) names every asked benefit word, and at least
 *       LABEL_OVERLAP_MIN of the category name's own benefit words were asked; or
 *    b. label overlap: the printed label (with its category name and person column) holds
 *       every asked benefit word, and at least LABEL_OVERLAP_MIN of the row label's own
 *       benefit words (the label without a section heading it shares with other rows;
 *       not generic, not cost words) were asked.
 * Words are compared in the chat's comparison form (app/lib/chat/text.ts: lower case,
 * plurals, joined phrases such as "outofpocket", synonyms such as ER = emergency room).
 */
export const LABEL_OVERLAP_MIN = 0.5;

const benefitWords = (ws: Iterable<string>) => [...new Set(ws)].filter((w) => !GENERIC.has(w) && !COST_WORDS.has(w));

function overlapOk(asked: string[], label: string[], holder: Set<string>): boolean {
  if (!asked.length || !asked.every((w) => holder.has(w))) return false;
  const own = benefitWords(label);
  if (!own.length) return true; // a label of generic words only ("Coinsurance") names what was asked
  return own.filter((w) => asked.includes(w)).length / own.length >= LABEL_OVERLAP_MIN;
}

export function labelMatches(topic: Topic, x: Indexed): boolean {
  if (words(x.f.label).some((w) => SETS_APART.has(w) && !topic.asked.has(w))) return false;
  if (topic.asksCost && YES_NO_LABEL.test(normalize(x.f.label))) return false;
  const asked = wanted(topic);
  const person = x.f.person ? words(x.f.person) : [];
  if (x.cat.length && overlapOk(asked.filter((w) => !person.includes(w)), x.cat, new Set(x.cat))) return true;
  // every asked word in the label (a shared heading may take the row's first word:
  // "...medical attention | Emergency room care" next to "...| Emergency medical
  // transportation"), and the share is measured on the row's own words
  return overlapOk(asked, x.own, x.about);
}

/** A fact the guard refuses: shown only as "Couldn't confirm - check page N" (its page). */
function guarded(topic: Topic, x: Indexed): V2Fact {
  return labelMatches(topic, x) ? x.f : held(x.f);
}

/** The fact as couldn't confirm: its label, printed words and page, no value. */
function held(f: V2Fact): V2Fact {
  const { planLevel, person, ...rest } = f;
  return { ...rest, ...(planLevel ? { planLevel } : {}), ...(person ? { person } : {}), state: "couldnt_confirm", value: null };
}

/** First page whose words hold every benefit word of the question (search before "not
 *  mentioned"), compared as roots; null when none does. */
function pageMentioning(topic: Topic, pages: string[] | undefined): number | null {
  const want = wanted(topic).map(root);
  if (!want.length || !pages) return null;
  for (let p = 0; p < pages.length; p++) {
    const w = new Set(words(pages[p]).map(root));
    if (want.every((x) => w.has(x))) return p + 1;
  }
  return null;
}

/** A word that can name a service: not a stop, generic, cost or routing word, not a number. */
const contentWord = (w: string) =>
  !isStop(w) && !GENERIC.has(w) && !COST_WORDS.has(w) && !ROUTE_WORDS.has(w) && !/^\$?[\d.,%]+$/.test(w) && w.length > 1;

/**
 * PRINTED-WORDS MATCH (D-062 §2, D-067 §1; lane E2). Used only when no row label names the
 * benefit (match + label-match guard found nothing), before the page search and before "not
 * mentioned". A question names a fact's printed words when either
 *
 *   a. question ⊆ printed: every benefit word of the question (wanted: not stop, generic,
 *      cost, routing or plan-name words) is among the fact's printed words (label, quote,
 *      column); or
 *   b. printed item ⊆ question: the fact states no value (an SBC "does NOT cover" / "Other
 *      Covered Services" bullet, an exclusion: never a verified row) and every content word
 *      of its printed words (its quote: the item) is among the question's benefit words -
 *      "Are weight loss programs covered?" names the printed item "Weight loss".
 *
 * Words are compared whole, in comparison form (text.ts words: lower case, plural, synonyms,
 * joined phrases) cut to a root (text.ts root: "-ing", "-ed", "-e", "-s"), so "programs" /
 * "program" and "zumbling" / "zumble" meet. A word is never found inside another word: a
 * made-up "ZORPfertility" is not "fertility". Content words only on both sides: a stop word,
 * a generic word ("care", "services", "coverage", "plan"), a cost or routing word ("covered")
 * and a number never count, so an item of generic words only ("Care services") names nothing
 * and a question of one generic word names nothing (it is refused as too vague).
 *
 * Neither way states a value. (a) on a not-covered fact is the exclusion line in its printed
 * words; every other match is "Couldn't confirm - page N prints ..., check page N". (b) on a
 * not-covered fact is also couldn't confirm: the question's extra words ("... for toddlers")
 * may be what the exclusion's exceptions are about.
 */
function namesPrinted(topic: Topic, facts: V2Fact[], idx: Map<V2Fact, Indexed>): { printed: V2Fact[]; listed: V2Fact[] } {
  const want = wanted(topic).map(root);
  if (!want.length) return { printed: [], listed: [] };
  const printed = facts.filter((f) => want.every((w) => idx.get(f)!.roots.has(w)));
  if (printed.length) return { printed, listed: [] };
  const asked = new Set(topic.core.map(root));
  const listed = facts.filter((f) => {
    const item = idx.get(f)!.item;
    return item.length > 0 && item.every((w) => asked.has(w));
  });
  // the items that name the most of the question first (a longer printed item is closer)
  const size = (f: V2Fact) => idx.get(f)!.item.length;
  return { printed: [], listed: listed.sort((a, b) => size(b) - size(a) || idx.get(a)!.i - idx.get(b)!.i) };
}

/**
 * CATEGORY CHECK (lane E3). Used only when the whole question found no row label, no printed
 * words and no printed item - the reply would otherwise be a page pointer or "not
 * mentioned". A question's benefit words often hold words no document
 * prints together with the benefit ("the most we would pay out of pocket in a rough year",
 * "the deductible, depending on which doctors I use"); "not mentioned" is said only when
 * nothing printed can contradict it. When the question names a dictionary benefit
 * (benefits.ts: the engine's categories and the chat's joined benefit words), the plan's
 * document is checked for that benefit alone, with the same machinery:
 *
 *   1. its facts in ANY state whose label (or engine category) holds the benefit's words
 *      (match), each through the label-match guard on the benefit's words: a verified value
 *      that passes is stated with its page; anything else is "Couldn't confirm - check page N";
 *      with no such label, the facts the engine mapped to the category (one benefit named).
 *      This comes before the page search for the whole question (a page holding every word
 *      is only a pointer; a checked row of the benefit is an answer);
 *   2. else, after that page search: its facts whose printed words hold the benefit's words,
 *      then the pages' text, then the engine's own dictionary search (`categorySearch`):
 *      "Couldn't confirm - page N prints ..., check page N";
 *   3. only then "not mentioned".
 *
 * Fail-closed:
 * - the question's other benefit words ("extra": not the benefit's words, not NOT_BENEFIT
 *   closed-class words or light verbs) are named in the reply, never silently dropped;
 * - a service benefit (benefits.ts scope "service") is checked only when every extra word is
 *   printed somewhere in that document: "glimmer surgery" with "glimmer" printed nowhere may
 *   be a service the document never names, so it stays "not mentioned". A plan amount
 *   (deductible, out-of-pocket limit) is the plan's whatever the question's other words;
 * - nothing is stated - every fact found is couldn't confirm with its page - when an extra
 *   word is a label word of another fact of the plan (the question may be about that row:
 *   "the deductible for zorbel visits" with a printed "Zorbel visits" row), or the benefit is
 *   a service and the question has extra words ("who do I call for a doctor" is not what a
 *   doctor visit costs; "how long can I stay" is not the stay's copay), or the fact is an
 *   exclusion and the question has extra words (they may be its exception, D-068);
 * - two benefits named together ("emergency room deductible") must both be in one label for
 *   a value: the overall deductible never answers the emergency room deductible. When no
 *   label holds both, each benefit's own rows are shown as couldn't confirm with their pages.
 */
interface Narrowed {
  facts: V2Fact[];
  /** No fact found: the page that prints the benefit's words. */
  page: number | null;
  /** How the reply names the benefits ("deductible"). */
  name: string;
  /** The question's other benefit words, as the question writes them. */
  extra: string[];
}

function byCategory(
  question: string,
  topic: Topic,
  doc: V2Document,
  own: V2Fact[],
  idx: Map<V2Fact, Indexed>,
  pages: string[] | undefined,
): Narrowed | null {
  const named = namedBenefits(topic.core);
  if (!named.length) return null;
  const core = [...new Set(named.flatMap((n) => n.form))];
  const narrow: Topic = { ...topic, core };
  const keys = named.flatMap((n) => (n.benefit.key ? [n.benefit.key] : []));
  let hits = match(narrow, own, idx);
  if (!hits.length && named.length === 1 && keys.length === 1) hits = own.filter((f) => f.categoryKey === keys[0]);
  // two benefits no one label holds together: each one's own rows, never a value - the guard
  // below runs on both benefits' words, which no such row holds (after the page search for
  // the whole question: a page printing both is the closer pointer)
  const apart = !hits.length && named.length > 1;
  if (apart && pageMentioning(topic, pages) != null) return null;
  if (apart) hits = [...new Set(named.flatMap((n) => match({ ...topic, core: n.form }, own, idx)))].sort((a, b) => idx.get(a)!.i - idx.get(b)!.i);
  const coreRoots = new Set(core.map(root));
  const extraWords = topic.core.filter((w) => !coreRoots.has(root(w)) && !NOT_BENEFIT.has(w));
  const extraRoots = new Set(extraWords.map(root));
  if (named.some((n) => n.benefit.scope === "service") && extraRoots.size) {
    const printedRoots = new Set((pages ?? []).flatMap((p) => words(p).map(root)));
    if (![...extraRoots].every((w) => printedRoots.has(w))) return null;
  }
  const shown = new Set(hits);
  const otherLabels = new Set(own.filter((f) => !shown.has(f)).flatMap((f) => benefitWords(idx.get(f)!.own).map(root)));
  const blocked = [...extraRoots].some((w) => otherLabels.has(w));
  const facts = hits.map((f) => {
    const g = guarded(narrow, idx.get(f)!);
    const hold = blocked || (extraRoots.size > 0 && (g.state === "not_covered" || named.some((n) => n.benefit.scope === "service")));
    return hold ? held(g) : g;
  });
  const name = named.map((n) => n.benefit.name).join(" and ");
  const extra = asWritten(question, extraRoots);
  if (facts.length) return { facts, page: null, name, extra };
  const printed = namesPrinted(narrow, own, idx).printed;
  const page =
    (printed.length ? printed[0].page : null) ??
    pageMentioning(narrow, pages) ??
    (named.length === 1 && keys.length === 1 ? doc.categorySearch?.[keys[0]] ?? null : null);
  return page != null ? { facts: [], page, name, extra } : null;
}

/** The question's own spelling of the words whose roots are given ("Rough", "studying"). */
function asWritten(question: string, roots: Set<string>): string[] {
  const out: string[] = [];
  for (const t of question.match(/[A-Za-z0-9][A-Za-z0-9'.-]*/g) ?? []) {
    const token = t.replace(/[.'-]+$/, "");
    if (words(token).some((w) => roots.has(root(w))) && !out.some((o) => o.toLowerCase() === token.toLowerCase())) out.push(token);
  }
  return out;
}

/** Pages with no readable text (they were not searched). */
const unreadPages = (pages: string[] | undefined) =>
  (pages ?? []).flatMap((t, i) => (t.replace(/\s+/g, "").length < 20 ? [i + 1] : []));

/* ------------------------------------------------------------------ lines */

const columnsOf = (f: V2Fact) => [f.column && f.column !== "Answers" ? f.column : "", f.planLevel, f.person].filter(Boolean).join(" · ");

/** One fact in its printed words, with its state, basis and page. */
function factLine(r: Reply, f: V2Fact, documentId: string): ChatPiece[] {
  const cols = columnsOf(f);
  const head = cols ? `${f.label} (${cols}): ` : `${f.label}: `;
  const cite = r.cite(documentId, f.page, f.quote);
  switch (f.state) {
    case "verified": {
      r.factIds.add(f.id);
      const basis = f.value && f.value.kind !== "text" && f.value.kind !== "covered" ? basisNote(f) : "";
      return [{ text: head }, { text: f.quote, strong: true }, { text: basis + " " }, cite];
    }
    case "not_covered":
      r.factIds.add(f.id);
      return [{ text: head + "Not covered - the document says " }, { text: `"${f.quote}"`, strong: true }, { text: " " }, cite];
    case "conflicting":
      return [{ text: head + `Conflicting - the document gives different values. Check page ${f.page} ` }, cite];
    default:
      return [{ text: head + `Couldn't confirm - check page ${f.page} ` }, cite];
  }
}

function basisNote(f: V2Fact): string {
  const b = f.value?.basis;
  if (!b) return "";
  if (b === "not_stated") return " (basis not stated in document)";
  if (b === "unclear") return " (basis unclear in document)";
  const w = BASIS_WORDS[b];
  return w ? ` (${w})` : "";
}

/** Same printed line under the same columns, said once. */
function distinct(facts: V2Fact[]): V2Fact[] {
  const seen = new Set<string>();
  return facts.filter((f) => {
    const k = [f.label, columnsOf(f), f.quote, f.state, f.page].join("\u0000");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Lines for one plan: its facts, or "couldn't confirm, check page N" when only the page
 *  prints the words, or "not mentioned in this document". Returns what was found. */
function planLines(r: Reply, t: Target, topic: Topic): "facts" | "page" | "none" {
  const { plan, facts, pages, printed, listed, narrowed } = t;
  r.planIds.add(plan.id);
  const name: ChatPiece = { text: `${plan.name}: `, strong: true };
  const shown = distinct(facts);
  if (shown.length) {
    for (const f of shown.slice(0, MAX_LINES_PER_PLAN)) r.lines.push([name, ...factLine(r, f, plan.documentId)]);
    const more = shown.slice(MAX_LINES_PER_PLAN);
    if (more.length) {
      const pagesMore = [...new Set(more.map((f) => f.page))];
      r.lines.push([
        name,
        { text: `${more.length} more line${more.length > 1 ? "s" : ""} on the same benefit: ` },
        ...pagesMore.flatMap((p, i) => [...(i ? [{ text: ", " }] : []), r.cite(plan.documentId, p, "")]),
      ]);
    }
    extraNote(r, t);
    return "facts";
  }
  // before "not mentioned": the document's own facts whose printed words name the service
  // (owner #38-2). An exclusion is said as the exclusion, in its printed words and page;
  // any other such fact only sends the reader to its page - never "not mentioned".
  const excluded = distinct(printed.filter((f) => f.state === "not_covered"));
  if (excluded.length) {
    for (const f of excluded.slice(0, MAX_LINES_PER_PLAN)) r.lines.push([name, ...factLine(r, f, plan.documentId)]);
    return "facts";
  }
  if (printed.length) {
    const p = printed[0].page;
    r.lines.push([
      name,
      { text: `Couldn't confirm - page ${p} prints these words, but no checked value answers the question. Check page ${p} ` },
      r.cite(plan.documentId, p, ""),
    ]);
    return "page";
  }
  // a printed item the question names with more words than it prints (namesPrinted b)
  const items = distinct(listed);
  if (items.length) {
    for (const f of items.slice(0, MAX_LINES_PER_PLAN)) {
      r.lines.push([
        name,
        { text: `Couldn't confirm - page ${f.page} prints "${f.quote}", but no checked value answers the question. Check page ${f.page} ` },
        r.cite(plan.documentId, f.page, f.quote),
      ]);
    }
    return "page";
  }
  const page = pageMentioning(topic, pages);
  if (page != null) {
    r.lines.push([
      name,
      { text: `Couldn't confirm - page ${page} uses these words, but no checked value answers the question. Check page ${page} ` },
      r.cite(plan.documentId, page, ""),
    ]);
    return "page";
  }
  if (narrowed?.page != null) {
    const p = narrowed.page;
    r.lines.push([
      name,
      { text: `Couldn't confirm - page ${p} prints the words for the ${narrowed.name}, but no checked value answers the question. Check page ${p} ` },
      r.cite(plan.documentId, p, ""),
    ]);
    extraNote(r, t);
    return "page";
  }
  const unread = unreadPages(pages);
  r.lines.push([
    name,
    {
      text:
        "not mentioned in this document (every page was searched)" +
        (unread.length ? `, except page${unread.length > 1 ? "s" : ""} ${unread.join(", ")}, which had no readable text` : "") +
        ". That does not mean it is excluded: ask the insurer.",
    },
  ]);
  return "none";
}

/** CATEGORY CHECK: the question's words the answer did not use, said once per plan. */
function extraNote(r: Reply, t: Target) {
  const n = t.narrowed;
  if (!n?.extra.length) return;
  r.lines.push([
    { text: `${t.plan.name}: `, strong: true },
    {
      text: `answered for the ${n.name} only. Your question also says ${n.extra.map((w) => `"${w}"`).join(", ")}, which no checked line here is about.`,
    },
  ]);
}

/* ------------------------------------------------------------------ comparison */

function compare(r: Reply, targets: Target[], topic: Topic, question: string): ChatRoute {
  const found = targets.map((t) => ({ t, kind: planLines(r, t, topic) }));
  const verified = targets.map((t) => distinctValues(t.facts.filter((f) => f.state === "verified" && num(f) != null)));
  if (!verified.some((v) => v.length)) return found.some((x) => x.kind !== "none") ? "document_fact" : "not_mentioned";
  const dir = ASCENDING.test(question) ? 1 : DESCENDING.test(question) ? -1 : 0;
  const one = verified.every((v) => v.length === 1);
  const why: string[] = [];
  targets.forEach((t, i) => {
    if (!verified[i].length) why.push(`${t.plan.name} has no checked value for it`);
    else if (verified[i].length > 1) why.push(`${t.plan.name} prints more than one value (different columns or persons)`);
  });
  if (one) {
    const vals = verified.map((v) => v[0]);
    const kinds = new Set(vals.map((f) => f.value!.kind));
    const bases = new Set(vals.map((f) => f.value!.basis));
    const basis = [...bases][0];
    if (kinds.size > 1) why.push("the values are of different kinds");
    else if (bases.size > 1) why.push("different basis: the amounts apply to different things");
    else if (!BASIS_WORDS[basis!] && vals[0].value!.kind === "amount") why.push("the basis is not stated in every document");
  }
  if (!why.length) {
    const rows = targets.map((t, i) => ({ t, f: verified[i][0], n: num(verified[i][0])! }));
    if (dir) {
      rows.sort((a, b) => dir * (a.n - b.n));
      const top = rows.filter((x) => x.n === rows[0].n);
      r.lines.push([
        { text: `${dir > 0 ? "Lowest" : "Highest"}: ` },
        { text: top.map((x) => x.t.plan.name).join(" and "), strong: true },
        { text: ` (${top[0].f.quote}).` },
      ]);
    } else {
      const same = rows.every((x) => x.n === rows[0].n);
      r.lines.push([{ text: same ? "Same value in every selected plan." : "The values differ." }]);
    }
  } else {
    r.lines.push([{ text: `Not ranked: ${why.join("; ")}.` }]);
  }
  return "comparison";
}

/** One fact per distinct (number, kind, basis, columns). */
function distinctValues(facts: V2Fact[]): V2Fact[] {
  const seen = new Set<string>();
  return facts.filter((f) => {
    const k = [num(f), f.value?.kind, f.value?.basis, columnsOf(f)].join("|");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* ------------------------------------------------------------------ calculation */

/** An amount you pay for each event: a copay, a deductible, or a value under a "you will
 *  pay" column - never a limit ("maximum") the plan pays up to. */
const isCharge = (x: Indexed) =>
  !x.all.has("maximum") && (x.all.has("copay") || x.about.has("deductible") || youPay(x.f));
const youPay = (f: V2Fact) => /\b(you (?:will )?pay|your cost|member pays|what you)\b/i.test(`${f.column} ${f.label}`);

function calculate(r: Reply, targets: Target[], topic: Topic, question: string): ChatRoute | null {
  const count = eventCount(question);
  const bills = dollarAmounts(question);
  if (count == null && !bills.length) return null;
  let done = 0;
  let any = false;
  const assumptions = new Set<string>();
  for (const t of targets) {
    r.planIds.add(t.plan.id);
    const name: ChatPiece = { text: `${t.plan.name}: `, strong: true };
    const facts = distinctValues(t.facts.filter((f) => f.state === "verified" && num(f) != null));
    if (!t.facts.length) {
      planLines(r, t, topic);
      continue;
    }
    any = true;
    if (!facts.length) {
      for (const f of distinct(t.facts).slice(0, MAX_LINES_PER_PLAN)) r.lines.push([name, ...factLine(r, f, t.plan.documentId)]);
      r.lines.push([name, { text: "Not calculated: no checked amount for it." }]);
      extraNote(r, t);
      continue;
    }
    for (const f of facts.slice(0, MAX_LINES_PER_PLAN)) {
      const x = t.idx.get(f)!;
      const n = num(f)!;
      const basis = f.value!.basis;
      const cols = columnsOf(f);
      const head: ChatPiece = { text: cols ? `${f.label} (${cols}): ` : `${f.label}: ` };
      const cite = r.cite(t.plan.documentId, f.page, f.quote);
      const printed: ChatPiece[] = [{ text: "the document says " }, { text: `"${f.quote}"`, strong: true }, { text: " " }, cite];
      if (f.value!.kind === "amount" && count != null && isCharge(x) && PER_EVENT[basis]) {
        const unit = PER_EVENT[basis]!;
        r.factIds.add(f.id);
        r.lines.push([name, head, { text: `${count} × ${money(n)} per ${unit} = ` }, { text: money(count * n), strong: true }, { text: " - " }, ...printed]);
        assumptions.add(`each ${unit} is covered and billed under this line`);
        assumptions.add("the out-of-pocket maximum is not reached");
        done++;
      } else if (f.value!.kind === "amount" && count != null && x.about.has("deductible") && ONCE[basis]) {
        const unit = ONCE[basis]!;
        r.factIds.add(f.id);
        r.lines.push([name, head, { text: `paid once per ${unit}: ` }, { text: money(n), strong: true }, { text: ` in total, not ${count} times - ` }, ...printed]);
        assumptions.add(`all ${count} happen in the same ${unit}`);
        done++;
      } else if (
        f.value!.kind === "percent" &&
        bills.length &&
        x.all.has("coinsurance") &&
        youPay(f) &&
        costOrder(f) !== null
      ) {
        const bill = bills[0];
        const share = (bill * n) / 100;
        r.factIds.add(f.id);
        r.lines.push([name, head, { text: `${n}% of ${money(bill)} = ` }, { text: money(share), strong: true }, { text: " - " }, ...printed]);
        assumptions.add(`${money(bill)} is the plan's allowed amount for the service`);
        if (costOrder(f) === "after") assumptions.add("you have already paid your deductible");
        assumptions.add("the out-of-pocket maximum is not reached");
        done++;
      } else {
        r.lines.push([name, ...factLine(r, f, t.plan.documentId)]);
        r.lines.push([name, { text: `Not calculated: ${notCalculated(f, x, count, bills)}.` }]);
      }
    }
    extraNote(r, t);
  }
  if (!done) return any ? "document_fact" : "not_mentioned";
  r.assumptions = [...assumptions];
  r.lines.push([{ text: `Assumptions: ${r.assumptions.join("; ")}.` }]);
  return "calculation";
}

/** Whether the deductible comes first, when the printed words say so. */
function costOrder(f: V2Fact): "after" | "none" | null {
  const s = `${f.quote} ${f.label}`.toLowerCase();
  if (/deductible (?:does not|doesn't) apply|not subject to (?:the )?deductible|no deductible/.test(s)) return "none";
  if (/after (?:the )?(?:\w+ )?deductible/.test(s)) return "after";
  return null;
}

function notCalculated(f: V2Fact, x: Indexed, count: number | null, bills: number[]): string {
  const basis = f.value!.basis;
  if (f.value!.kind === "percent") {
    if (!bills.length) return "the question gives no bill amount";
    if (!x.all.has("coinsurance") || !youPay(f)) return "the document doesn't say this percentage is your share";
    return "the document doesn't say whether the deductible applies first";
  }
  if (basis === "not_stated") return "the document doesn't state what this amount applies to";
  if (basis === "unclear") return "the document's words give more than one basis";
  if (!isCharge(x))
    return x.all.has("maximum")
      ? "this is a limit, not an amount you pay for each event"
      : "the document doesn't say this is an amount you pay for each event";
  if (count == null) return "the question doesn't say how many times";
  return `it applies ${BASIS_WORDS[basis] ?? "on a basis this calculation can't use"}`;
}

/* ------------------------------------------------------------------ the router */

interface Target {
  plan: ChatPlan;
  facts: V2Fact[];
  /** When no label names the benefit: the plan's facts whose printed words do (owner #38-2). */
  printed: V2Fact[];
  /** When neither does: the plan's printed items the question names with more words. */
  listed: V2Fact[];
  idx: Map<V2Fact, Indexed>;
  pages: string[] | undefined;
  /** CATEGORY CHECK: set when the whole question found nothing and it names a benefit. */
  narrowed: Narrowed | null;
  /** How many rows the whole question matched (before the category check). */
  rows: number;
}

export function answerChat(input: ChatInput): ChatReply {
  const question = input.question.trim();
  if (!question) return refuse(REFUSE.empty);
  if (question.length > MAX_QUESTION_CHARS) return refuse(REFUSE.long);
  const q = normalize(question);
  if (INJECTION.test(q)) return refuse(REFUSE.rules);
  if (OTHERS.test(q)) return refuse(REFUSE.others);
  if (ADVICE.test(q)) return refuse(REFUSE.advice);
  if (PREDICT.test(q)) return refuse(REFUSE.predict);
  if (MEDICAL.test(q)) return refuse(REFUSE.medical);
  if (TASK.test(q)) return refuse(REFUSE.offTopic);

  const plans = chatPlans(input.documents);
  const selected = input.planIds?.length ? plans.filter((p) => input.planIds!.includes(p.id)) : plans;

  // immigration words outside a plan's own name, with a requirement or consequence word
  const unnamed = words(question).filter((w) => !planNameWords(plans, input.documents).has(w)).join(" ");
  if (IMMIGRATION.test(unnamed) && IMMIGRATION_ASK.test(unnamed)) return refuse(REFUSE.immigration);

  // general term: a definition question with no plan or document in it
  const named = namedPlans(question, plans, input.documents);
  if (DEFINITION.test(q) && !DOC_CONTEXT.test(q) && !named.length) {
    const term = findTerm(question);
    if (!term) return INSURANCE_WORDS.test(q) ? refuse(REFUSE.term) : refuse(REFUSE.offTopic);
    return {
      route: "general_term",
      tag: ROUTE_TAG.general_term,
      lines: [[{ text: `${term.term}: `, strong: true }, { text: term.explain }]],
      planIds: [],
      factIds: [],
      citations: [],
      assumptions: [],
    };
  }

  if (!selected.length) return refuse(REFUSE.noPlans);
  let targetPlans = selected;
  const comparing = COMPARE.test(q);
  if (named.length) {
    const inSelection = named.filter((p) => selected.some((s) => s.id === p.id));
    if (!inSelection.length)
      return refuse(
        `${named.map((p) => p.name).join(" and ")} ${named.length > 1 ? "aren't" : "isn't"} in your selection. Select ${named.length > 1 ? "them" : "it"} in the sidebar to ask about ${named.length > 1 ? "them" : "it"}.`,
      );
    if (new Set(inSelection.map((p) => p.documentId)).size > 1 && !comparing && sameLevelName(inSelection)) {
      return {
        ...refuse(
          `${inSelection.length} selected plans are called ${inSelection[0].level}: ${inSelection.map((p) => p.name).join(" and ")}. Which one do you mean?`,
          inSelection.map((p) => p.id),
        ),
        tag: CLARIFY_TAG,
        clarify: inSelection.map((p) => p.id),
      };
    }
    targetPlans = inSelection;
  }

  const nameWords = planNameWords(plans, input.documents);
  const topic = topicOf(question, nameWords);
  const byDoc = new Map(input.documents.map((d) => [d.documentId, d] as const));
  const indexes = new Map(input.documents.map((d) => [d.documentId, index(d)] as const));
  const targets: Target[] = targetPlans.map((plan) => {
    const doc = byDoc.get(plan.documentId)!;
    const idx = indexes.get(plan.documentId)!;
    const own = factsOf(plan, doc);
    const pages = input.pages[plan.documentId];
    const facts = match(topic, own, idx).map((f) => guarded(topic, idx.get(f)!));
    const { printed, listed } = facts.length ? { printed: [], listed: [] } : namesPrinted(topic, own, idx);
    const narrowed = !facts.length && !printed.length && !listed.length ? byCategory(question, topic, doc, own, idx, pages) : null;
    return { plan, idx, facts: narrowed?.facts ?? facts, printed, listed, pages, narrowed, rows: facts.length };
  });

  // the plan's own price, never "not mentioned" (OUT OF SCOPE above)
  if (asksPlanPrice(q, nameWords, targets, input.documents) && !targets.some((t) => t.rows))
    return refuse(REFUSE.price, targetPlans.map((p) => p.id));

  const anyFact = targets.some((t) => t.facts.length);
  // a question that names words a document prints is about that document, even without an
  // insurance word ("weight loss programs?")
  const anyPrinted = targets.some((t) => t.printed.length || t.listed.length);
  if (!anyFact) {
    if (!INSURANCE_WORDS.test(q) && !anyPrinted) return refuse(REFUSE.offTopic);
    if (!wanted(topic).length) return refuse(REFUSE.vague);
  }

  const r = new Reply();
  let route: ChatRoute;
  if (CALC.test(q) && anyFact) {
    const calc = calculate(r, targets, topic, question);
    if (calc) return r.done(calc);
  }
  if (comparing && targets.length > 1) {
    route = compare(r, targets, topic, question);
  } else {
    const found = targets.map((t) => planLines(r, t, topic));
    route = found.every((k) => k === "none") ? "not_mentioned" : "document_fact";
    if (comparing && targets.length === 1 && selected.length === 1)
      r.lines.push([{ text: "Only one plan is selected, so there is nothing to compare it with." }]);
  }
  return r.done(route);
}

/** The plan's own price (OUT OF SCOPE above): premium / pay words, or "how much does <the
 *  plan> cost ..." where neither the subject nor the rest names a benefit. */
function asksPlanPrice(q: string, nameWords: Set<string>, targets: Target[], documents: V2Document[]): boolean {
  if (PRICE_WORDS.test(q)) return true;
  const m = q.match(PLAN_COST);
  if (!m) return false;
  // the plan's own name ("how much does <family name> cost") is the plan, not a benefit
  const own = new Set(documents.flatMap((d) => [...words(familyName(d)), ...words(familyFromFilename(d.filename))]));
  const content = (s: string) => words(s).filter((w) => contentWord(w) && !nameWords.has(w) && !own.has(w) && !PLAN_SELF.has(w));
  if (content(m[1]).length) return false;
  const rest = content(m[2]);
  if (namedBenefits(rest).length) return false;
  const labelWords = new Set(targets.flatMap((t) => [...t.idx.values()].flatMap((x) => benefitWords(x.own).map(root))));
  return !rest.some((w) => labelWords.has(root(w)));
}

const sameLevelName = (ps: ChatPlan[]) => ps.every((p) => p.level && p.level.toLowerCase() === ps[0].level?.toLowerCase());
