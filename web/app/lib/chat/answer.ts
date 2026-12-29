/**
 * V2 chat router (WP10, docs/v2/scope.md "Chat drawer"). Pure code over the session's own
 * saved engine facts, after the read-back gate (app/lib/engine/read-back.ts). No model is
 * called and nothing here reads another session: the route hands in this session's
 * confirmed facts and page text only.
 *
 * QUOTED ROWS ONLY (owner order 2026-12-02, P6 blocker): a line states a document value
 * only by quoting ONE checked row of the results screen - the same plan name, row label,
 * value, printed words and page the results screen renders from the same facts
 * (./screen-rows.ts). No paraphrased amount, no re-assembled value, no value from page text
 * or from a fact that is not checked, no computed total, no ranking. Everything else is
 * "Couldn't confirm - check page N" (a page that can be cited) or a refusal. Every reply
 * passes `enforceQuotedRows` last: a line that states a value and is not an exact quoted
 * row becomes "Couldn't confirm - check page N" (or is dropped when it cites no page).
 *
 * Six routes, one tag each, shown with the answer:
 * - comparison: the same benefit across 2+ selected plans, each plan's quoted checked rows
 *   side by side; never ranked, never "same" / "differs" in this mode;
 * - document_fact: the quoted checked rows of the benefit asked, or "Couldn't confirm -
 *   check page N";
 * - calculation: not used in this mode (no arithmetic): a "how much would I pay" question
 *   gets the quoted rows and "Not calculated", on the document_fact route;
 * - general_term: a fixed glossary explanation, labelled general info, no document evidence;
 * - not_mentioned: not used in this mode: the chat never asserts "not mentioned" from its own
 *   search; with no page to cite it refuses ("I can't confirm that from your documents");
 * - refuse: advice, predictions, instructions to change the rules, other people's data,
 *   anything not about the selected documents; "which plan?" when a name is ambiguous; and
 *   a question no checked row answers and no page can be cited for.
 *
 * Every line that states something from a document cites its page (evidence id minted by
 * the route). Couldn't confirm and conflicting stay what they are: "check page N".
 */
import type { V2Document, V2Fact } from "@/app/lib/engine/client";
import type { EngineChatRoute } from "@/app/lib/engine/contract";
import { NOT_BENEFIT, namedBenefits } from "./benefits";
import { findTerm } from "./glossary";
import { askedQualifiers, rowQualifiers, setApart } from "./qualifiers";
import { indianHealthOnly } from "@/app/lib/engine/headline";
import { familyFromFilename } from "@/app/lib/engine/plan-family";
import { chatPlans, factsOf, familyName, namedPlans, planNameWords, type ChatPlan } from "./plans";
import { rowPieces, screenRows, QUOTABLE, type ScreenRow, type ScreenRows } from "./screen-rows";
import { COST_WORDS, GENERIC, dollarAmounts, eventCount, everyday, isStop, normalize, root, words } from "./text";

export type ChatRoute = EngineChatRoute;

/** The tag shown with every answer, one per route (the clarifying question has its own). */
export const ROUTE_TAG: Record<ChatRoute, string> = {
  comparison: "Compared from verified values",
  document_fact: "From your documents",
  calculation: "Calculated from verified values",
  general_term: "General info", // short and set apart in colour (owner charter 2026-12-09)
  not_mentioned: "Not stated in your documents",
  refuse: "Can't answer that",
};
export const CLARIFY_TAG = "Which plan?";
export const EMERGENCY_TAG = "Emergency";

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
  /** Facts the answer states: the quoted rows' facts (verified or not covered). */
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
  /** The session's own page text per document (pages to point to: "check page N"). */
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
  cantConfirm:
    "I can't confirm that from your documents: no checked line answers it, and I found no page to point you to. That does not mean it is excluded: it may still be in the document. Check the full plan wording or ask the insurer.",
};
/** One plan of several that has nothing to quote and no page to cite. */
const PLAN_CANT_CONFIRM = "I can't confirm this from this document (no checked line, no page to point you to).";
/** A calculation question in this mode: the quoted rows, never a computed total. */
const NO_ARITHMETIC = "this chat quotes checked values as printed and does no arithmetic";
/** A comparison in this mode: each plan's quoted rows, never a ranking. */
const NO_RANKING = "this chat shows each plan's checked line as printed and does not rank or compare the values";

/** EMERGENCY (constitution X): first the urgent step, then what this chat can do. */
const EMERGENCY = {
  medical:
    "If this is happening now, call 911 first. Don't wait for this chat. I can only show what your plan documents say about costs.",
  selfHarm:
    "If you might hurt yourself, call 911 if you are in danger now, or call or text 988 to talk to someone, day or night. I can only show what your plan documents say about costs.",
};
const SELF_HARM = /\b(?:kill(?:ing)? (?:myself|himself|herself|themselves)|suicid\w*|end(?:ing)? my (?:own )?life|hurt(?:ing)? myself|harm(?:ing)? myself|want to die)\b/;
const URGENT =
  /\b(?:chest (?:pains?|hurts?|tightness)|an? (?:heart attack|stroke|seizure)|(?:can not|unable to|trouble|difficulty|struggling to) (?:breathe|breathing)|not breathing|unconscious|passed out|chok(?:ing|ed)|overdos\w*|(?:severe|heavy|bad) bleeding|bleeding (?:a lot|heavily|badly|out)|(?:will not|does not) stop bleeding|bleeding (?:will not|does not) stop|call 911)\b/;
/** A question about cover or cost, which stays a benefit question ... */
const BENEFIT_ASK = /\b(?:cover\w*|how much|costs?|copay|coinsurance|deductible|exclu\w+|benefits?|bills?|pay|paid)\b/;
/** ... unless it says that it is happening now. */
const NOW =
  /\b(?:i am|we are|(?:he|she|they|someone) (?:is|are)|i(?: think i)? have|i(?: am)? (?:just|currently|now)|i can not|(?:he|she|they) can not|my (?:\w+ ){1,2}(?:is|has|can not|hurts?)|right now)\b/;
const SUPPOSED = /\b(?:if|in case|suppose|had|last (?:week|month|year))\b/;

function emergency(q: string): string | null {
  const text = SELF_HARM.test(q) ? EMERGENCY.selfHarm : URGENT.test(q) ? EMERGENCY.medical : null;
  if (text && BENEFIT_ASK.test(q) && (SUPPOSED.test(q) || !NOW.test(q))) return null;
  return text;
}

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
/** "the deductible", "my plan", "how much", "what does X cost?", "what do I pay ...", "... if
 *  I use ...": the question is about a document, not a term (lane E5: f043, f138). */
const DOC_CONTEXT =
  /\b(the|my|our|this|these|those|each|every|plan'?s?|policy|polic(?:y|ies)|how much|cost me|for (?:a|an|my|the)|under|in my|in this|covered)\b|\bcosts?\s*\??$|\b(?:i|we) (?:pay|owe)\b|\bif (?:i|we)\b/;
const COMPARE =
  /\b(compare|comparison|compared|difference|differences|differ|differs|versus|vs\.?|between)\b|\bwhich (?:plan|one|level|option|policy|document)s?\b|\b(lowest|highest|cheapest|smallest|largest|biggest|lower|higher|cheaper|smaller|larger|bigger|least expensive|most expensive)\b/;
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

const num = (f: V2Fact): number | null => {
  const v = f.value?.number;
  if (v == null) return null;
  const n = Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

/* ------------------------------------------------------------------ building a reply */

class Reply {
  lines: ChatPiece[][] = [];
  /** Per line: the screen row it quotes, or null (a line that states no value). */
  rows: (ScreenRow | null)[] = [];
  citations: ChatCitation[] = [];
  planIds = new Set<string>();
  assumptions: string[] = [];

  constructor(
    readonly screen: ScreenRows,
    readonly planNames: string[],
  ) {}

  cite(documentId: string, page: number, quote: string, label = `Page ${page}`): ChatPiece {
    let i = this.citations.findIndex((c) => c.documentId === documentId && c.page === page && c.quote === quote);
    if (i < 0) i = this.citations.push({ documentId, page, quote }) - 1;
    return { cite: i, label };
  }

  /** A line that states no document value. */
  add(line: ChatPiece[]) {
    this.lines.push(line);
    this.rows.push(null);
  }

  /** A line that quotes one checked screen row: the only way a value is stated. */
  quote(row: ScreenRow) {
    const c = this.cite(row.documentId, row.page, row.quote, row.pageLabel);
    this.lines.push(rowPieces(row, "cite" in c ? c.cite : -1));
    this.rows.push(row);
    // whether the deductible comes first: a line of its own, once per plan (D-171)
    if (row.deductible && !this.rows.some((r) => r && r !== row && r.planId === row.planId && r.deductible === row.deductible))
      this.add([{ text: `${row.plan}: `, strong: true }, { text: row.deductible }]);
  }

  /** The plan as the results screen names it, as the first piece of a line. */
  name(plan: ChatPlan): ChatPiece {
    return { text: `${this.screen.planName(plan.id, plan.name)}: `, strong: true };
  }

  done(route: ChatRoute, tag = ROUTE_TAG[route]): ChatReply {
    const reply: ChatReply = {
      route,
      tag,
      lines: this.lines,
      planIds: [...this.planIds],
      factIds: [],
      citations: this.citations,
      assumptions: this.assumptions,
    };
    return enforceQuotedRows(reply, this.rows, this.screen, this.planNames);
  }
}

/* ------------------------------------------------------------------ the quoted-rows guard */

/** A page reference ("page 3", "Page 3", "pages 2, 4 and 5") or a count of further lines:
 *  numbers that are not document values. */
const PAGE_REFS = /\b[Pp]ages? \d+(?:(?:,\s*|\s+and\s+)\d+)*|^\d+ more lines? on the same benefit\b/g;

const textOf = (line: ChatPiece[]) => line.map((p) => ("cite" in p ? "" : p.text)).join("");
const isPlanHead = (p: ChatPiece | undefined, planNames: string[]) =>
  Boolean(p && "text" in p && p.strong && planNames.some((n) => p.text === `${n}: `));

/**
 * Whether a line that is NOT a quoted row states a document value: "the document says", a
 * strong piece other than the plan name that starts the line, or a digit, "$" or "%"
 * outside plan names and page references. Fail closed: an unsure line counts as a value.
 */
export function statesValue(line: ChatPiece[], planNames: string[]): boolean {
  if (/the document says/i.test(textOf(line))) return true;
  if (line.some((p, i) => "text" in p && p.strong && !(i === 0 && isPlanHead(p, planNames)))) return true;
  let text = line.map((p, i) => ("cite" in p || (i === 0 && isPlanHead(p, planNames)) ? "" : p.text)).join("");
  for (const n of [...planNames].sort((a, b) => b.length - a.length)) if (n) text = text.split(n).join("");
  return /[\d$%]/.test(text.trimStart().replace(PAGE_REFS, ""));
}

const samePieces = (a: ChatPiece[], b: ChatPiece[]) =>
  a.length === b.length &&
  a.every((p, i) => {
    const q = b[i];
    if ("cite" in p) return "cite" in q && p.cite === q.cite && p.label === q.label;
    return "text" in q && p.text === q.text && Boolean(p.strong) === Boolean(q.strong);
  });

/**
 * THE QUOTED-ROWS GUARD (owner order 2026-12-02). Run last on every reply the router
 * builds. A line passes when either
 *  1. it is a quoted row: its row is looked up again in this session's results screen (by
 *     plan, document and fact), is a checked row (verified or not covered), and the line is
 *     exactly `rowPieces` of that row, citing that row's document, page and printed words;
 *  2. or it states no value (`statesValue`).
 * Any other line becomes "Couldn't confirm - check page N" with the page it cited (once per
 * plan and page), or is dropped when it cites none; a reply left with no line refuses, and
 * a comparison left with no quoted value is a document_fact. factIds are the facts of the
 * quoted rows that passed; citations only those still cited.
 */
export function enforceQuotedRows(
  reply: ChatReply,
  rows: (ScreenRow | null)[],
  screen: ScreenRows,
  planNames: string[],
): ChatReply {
  const lines: ChatPiece[][] = [];
  const factIds = new Set<string>();
  const reduced = new Set<string>();
  reply.lines.forEach((line, i) => {
    const row = rows[i] ?? null;
    const cite = line.find((p): p is { cite: number; label: string } => "cite" in p);
    const c = cite ? reply.citations[cite.cite] : undefined;
    if (row) {
      const again = screen.rowOf(row.planId, row.documentId, row.factId);
      if (
        again &&
        QUOTABLE.has(again.state) &&
        cite &&
        c &&
        c.documentId === again.documentId &&
        c.page === again.page &&
        c.quote === again.quote &&
        samePieces(line, rowPieces(again, cite.cite))
      ) {
        lines.push(line);
        factIds.add(again.factId);
        return;
      }
    } else if (!statesValue(line, planNames)) {
      lines.push(line);
      return;
    }
    // a value that is not an exact quoted row: only its page survives (said once)
    if (!cite || !c) return;
    const head = isPlanHead(line[0], planNames) ? [line[0]] : [];
    const key = `${textOf(head)}\u0000${c.documentId}\u0000${c.page}`;
    if (reduced.has(key)) return;
    reduced.add(key);
    lines.push([...head, { text: `Couldn't confirm - check page ${c.page} ` }, { cite: cite.cite, label: `Page ${c.page}` }]);
  });
  if (!lines.length) return refuse(REFUSE.cantConfirm, reply.planIds);
  // "Compared from verified values" only while a checked value is still quoted
  const route = reply.route === "comparison" && !factIds.size ? "document_fact" : reply.route;
  // only the citations still cited, renumbered in order
  const used = [...new Set(lines.flatMap((l) => l.flatMap((p) => ("cite" in p ? [p.cite] : []))))];
  const renumber = new Map(used.map((old, i) => [old, i] as const));
  return {
    ...reply,
    route,
    tag: route === reply.route ? reply.tag : ROUTE_TAG[route],
    lines: lines.map((l) => l.map((p) => ("cite" in p ? { ...p, cite: renumber.get(p.cite)! } : p))),
    factIds: [...factIds],
    citations: used.map((old) => reply.citations[old]),
  };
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
  /** its place in a reply: the document's order */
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
      // a price only for Indian Health Care Providers is never said before the plan's own (D-166)
      const order = indianHealthOnly(f) ? doc.facts.length + i : i;
      return [f, { f, i: order, about, all, cols, row, own, cat, roots, item }] as const;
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

/** Facts the label-match guard held back: their printed words are never quoted (they may
 *  read as an answer to a question about another row - "No." under a referral row). */
const HELD = new WeakSet<V2Fact>();

/** The page of an SBC with the made-up patients ("About these Coverage Examples", the
 *  standard form's own words). */
const EXAMPLES_PAGE = /about these coverage examples/i;

/** An unconfirmed line of the coverage examples repeats a plan amount for a made-up patient.
 *  It is left out only when the plan has a verified line for the same question elsewhere. */
function withoutExamples(facts: V2Fact[], pages: string[] | undefined): V2Fact[] {
  const example = (f: V2Fact) => EXAMPLES_PAGE.test((pages?.[f.page - 1] ?? "").replace(/\s+/g, " "));
  if (!facts.some((f) => f.state === "verified" && !example(f))) return facts;
  return facts.filter((f) => f.state !== "couldnt_confirm" || !example(f));
}

/** The fact as couldn't confirm: its label, printed words and page, no value. */
function held(f: V2Fact): V2Fact {
  const { planLevel, person, ...rest } = f;
  const out: V2Fact = { ...rest, ...(planLevel ? { planLevel } : {}), ...(person ? { person } : {}), state: "couldnt_confirm", value: null };
  HELD.add(out);
  return out;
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
 *   3. only then no page: the plan can't confirm it (never "not mentioned", owner order
 *      2026-12-02).
 *
 * Fail-closed:
 * - the question's other benefit words ("extra": not the benefit's words, not NOT_BENEFIT
 *   closed-class words or light verbs) are named in the reply, never silently dropped;
 * - a service benefit (benefits.ts scope "service") is checked only when every extra word is
 *   printed somewhere in that document: "glimmer surgery" with "glimmer" printed nowhere may
 *   be a service the document never names, so no page is cited for it. A plan amount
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

/**
 * One fact of one plan. A checked fact (verified, or not covered) is QUOTED: its results
 * screen row, word for word (screen-rows.ts). Anything else - not checked, held back by the
 * label-match guard, or a checked fact with no screen row - is "Couldn't confirm - check
 * page N" (or "Conflicting ... check page N") under its printed label, with no value.
 */
function factLine(r: Reply, f: V2Fact, plan: ChatPlan) {
  const row = r.screen.rowOf(plan.id, plan.documentId, f.id);
  if (row && QUOTABLE.has(row.state) && (f.state === "verified" || f.state === "not_covered") && STATE_OF[f.state] === row.state) {
    r.quote(row);
    return;
  }
  // no value: the printed label and columns, as before
  const cols = columnsOf(f);
  const head = cols ? `${f.label} (${cols}): ` : `${f.label}: `;
  const cite = r.cite(plan.documentId, f.page, f.quote);
  if (f.state === "conflicting") r.add([r.name(plan), { text: head + `Conflicting - the document gives different values. Check page ${f.page} ` }, cite]);
  else addWithPassage(r, [r.name(plan), { text: head + `Couldn't confirm - check page ${f.page} ` }, cite], printedPassage(f));
}
/** The screen's state letter of a checked fact (demo-adapter's own mapping). */
const STATE_OF: Partial<Record<V2Fact["state"], string>> = { verified: "v", not_covered: "x" };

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

/** At most this many characters of a document's words are quoted when the chat can't
 *  confirm (owner decision 2026-12-09, item 5). */
const PASSAGE_MAX = 140;

/**
 * A short passage of the document's words, word for word (spacing aside): whole words, at
 * most PASSAGE_MAX characters around character `at`, "…" where cut. Never a value: it is
 * quoted under "Couldn't confirm" with its page.
 */
export function shortPassage(text: string, at = 0): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= PASSAGE_MAX) return flat;
  let start = Math.max(0, Math.min(at - 40, flat.length - PASSAGE_MAX));
  if (start > 0) {
    const sp = flat.indexOf(" ", start - 1);
    start = sp < 0 || sp >= flat.length - 1 ? start : sp + 1;
  }
  let end = Math.min(flat.length, start + PASSAGE_MAX);
  if (end < flat.length) {
    const sp = flat.lastIndexOf(" ", end);
    if (sp > start) end = sp;
  }
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

/** The line of a page that holds the most of the question's benefit words, as a short
 *  passage around the first of them; "" when no line holds any. */
export function pagePassage(topic: Topic, page: string): string {
  const want = new Set(wanted(topic).map(root));
  if (!want.size) return "";
  let best = "";
  let bestCount = 0;
  for (const line of page.split(/\n+/)) {
    const got = new Set(words(line).map(root));
    const count = [...want].filter((w) => got.has(w)).length;
    if (count > bestCount) [best, bestCount] = [line, count];
  }
  if (!best) return "";
  const flat = best.replace(/\s+/g, " ").trim();
  let at = 0;
  for (const m of flat.matchAll(/\S+/g))
    if (words(m[0]).some((w) => want.has(root(w)))) {
      at = m.index;
      break;
    }
  return shortPassage(flat, at);
}

/** After the page link, what the fact's printed words say (owner item 5), unless they only
 *  repeat its label. */
function printedPassage(f: V2Fact): ChatPiece[] {
  if (HELD.has(f)) return [];
  const quote = f.quote.replace(/\s+/g, " ").trim();
  if (!quote || quote.toLowerCase() === f.label.replace(/\s+/g, " ").trim().toLowerCase()) return [];
  return [{ text: ` - it prints: "${shortPassage(quote)}"` }];
}

/** Adds a couldn't-confirm line with its passage, or without it when the passage would
 *  make the line state a value: a value is stated only as a quoted checked row
 *  (`enforceQuotedRows`), so a passage with an amount is not quoted. */
function addWithPassage(r: Reply, line: ChatPiece[], passage: ChatPiece[]) {
  const full = [...line, ...passage];
  r.add(passage.length && !statesValue(full, r.planNames) ? full : line);
}

/** After the page link, the page's words that hold the question's benefit words. */
const pageSays = (page: number, passage: string): ChatPiece[] =>
  passage ? [{ text: ` - page ${page} says: "${passage}"` }] : [];

/** Lines for one plan: its quoted rows, or "couldn't confirm, check page N" when only a
 *  page prints the words, or that this document can't confirm it (no page to cite).
 *  Returns what was found. */
function planLines(r: Reply, t: Target, topic: Topic): "facts" | "page" | "none" {
  const { plan, facts, pages, printed, listed, narrowed } = t;
  r.planIds.add(plan.id);
  const name = r.name(plan);
  const shown = distinct(facts);
  if (shown.length) {
    for (const f of shown.slice(0, MAX_LINES_PER_PLAN)) factLine(r, f, plan);
    const more = shown.slice(MAX_LINES_PER_PLAN);
    if (more.length) {
      const pagesMore = [...new Set(more.map((f) => f.page))];
      r.add([
        name,
        { text: `${more.length} more line${more.length > 1 ? "s" : ""} on the same benefit: ` },
        ...pagesMore.flatMap((p, i) => [...(i ? [{ text: ", " }] : []), r.cite(plan.documentId, p, "")]),
      ]);
    }
    extraNote(r, t);
    return "facts";
  }
  // before anything else: the document's own facts whose printed words name the service
  // (owner #38-2). An exclusion is quoted as its screen row; any other such fact only
  // sends the reader to its page.
  const excluded = distinct(printed.filter((f) => f.state === "not_covered"));
  if (excluded.length) {
    for (const f of excluded.slice(0, MAX_LINES_PER_PLAN)) factLine(r, f, plan);
    return "facts";
  }
  if (printed.length) {
    const p = printed[0].page;
    addWithPassage(
      r,
      [name, { text: `Couldn't confirm - page ${p} prints these words, but no checked value answers the question. Check page ${p} ` }, r.cite(plan.documentId, p, "")],
      printedPassage(printed[0]),
    );
    return "page";
  }
  // a printed item the question names with more words than it prints (namesPrinted b)
  const items = distinct(listed);
  if (items.length) {
    for (const f of items.slice(0, MAX_LINES_PER_PLAN)) {
      r.add([
        name,
        { text: `Couldn't confirm - page ${f.page} prints "${f.quote}", but no checked value answers the question. Check page ${f.page} ` },
        r.cite(plan.documentId, f.page, f.quote),
      ]);
    }
    return "page";
  }
  // a row for another network, tier or person: its page only, never its value
  if (t.apart != null) {
    const p = t.apart;
    r.add([
      name,
      { text: `Couldn't confirm - the line on page ${p} is for a different network, provider tier or person than the one you asked. Check page ${p} ` },
      r.cite(plan.documentId, p, ""),
    ]);
    return "page";
  }
  const page = pageMentioning(topic, pages);
  if (page != null) {
    addWithPassage(
      r,
      [name, { text: `Couldn't confirm - page ${page} uses these words, but no checked value answers the question. Check page ${page} ` }, r.cite(plan.documentId, page, "")],
      pageSays(page, pagePassage(topic, pages?.[page - 1] ?? "")),
    );
    return "page";
  }
  if (narrowed?.page != null) {
    const p = narrowed.page;
    addWithPassage(
      r,
      [name, { text: `Couldn't confirm - page ${p} prints the words for the ${narrowed.name}, but no checked value answers the question. Check page ${p} ` }, r.cite(plan.documentId, p, "")],
      pageSays(p, pagePassage(topic, pages?.[p - 1] ?? "")),
    );
    extraNote(r, t);
    return "page";
  }
  // no page to cite: never "not mentioned" from the chat's own search (owner order
  // 2026-12-02) - this plan can't confirm it
  r.add([name, { text: PLAN_CANT_CONFIRM + unreadNote(pages) }]);
  return "none";
}

/** Pages with no readable text were not searched: said, never hidden. */
function unreadNote(pages: string[] | undefined): string {
  const unread = unreadPages(pages);
  if (!unread.length) return "";
  return ` Page${unread.length > 1 ? "s" : ""} ${unread.join(", ")} had no readable text.`;
}

/** CATEGORY CHECK: the question's words the answer did not use, said once per plan. */
function extraNote(r: Reply, t: Target) {
  const n = t.narrowed;
  if (!n?.extra.length) return;
  r.add([
    r.name(t.plan),
    {
      text: `answered for the ${n.name} only. Your question also says ${n.extra.map((w) => `"${w}"`).join(", ")}, which no checked line here is about.`,
    },
  ]);
}

/* ------------------------------------------------------------------ comparison */

/**
 * Comparison in this mode (owner order 2026-12-02): each plan's quoted rows (or its
 * couldn't-confirm page) side by side - no ranking ("Lowest: ..."), no "same value" / "the
 * values differ": those are derived, not quoted. Why a plan has no single value is still
 * said ("Not ranked: ..."), and with every plan holding one checked value, that this chat
 * does not rank them.
 */
function compare(r: Reply, targets: Target[], topic: Topic): ChatRoute | "none" {
  const found = targets.map((t) => planLines(r, t, topic));
  const verified = targets.map((t) => distinctValues(t.facts.filter((f) => f.state === "verified" && num(f) != null)));
  if (!verified.some((v) => v.length)) return found.every((k) => k === "none") ? "none" : "document_fact";
  const why: string[] = [];
  targets.forEach((t, i) => {
    const name = t.plan.name;
    if (!verified[i].length) why.push(`${name} has no checked value for it`);
    else if (verified[i].length > 1) why.push(`${name} prints more than one value (different columns or persons)`);
  });
  if (verified.every((v) => v.length === 1)) {
    const vals = verified.map((v) => v[0]);
    const kinds = new Set(vals.map((f) => f.value!.kind));
    const bases = new Set(vals.map((f) => f.value!.basis));
    const basis = [...bases][0];
    if (kinds.size > 1) why.push("the values are of different kinds");
    else if (bases.size > 1) why.push("different basis: the amounts apply to different things");
    else if (!BASIS_WORDS[basis!] && vals[0].value!.kind === "amount") why.push("the basis is not stated in every document");
  }
  r.add([{ text: `Not ranked: ${why.length ? why.join("; ") : NO_RANKING}.` }]);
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

/**
 * A "how much would I pay" question in this mode (owner order 2026-12-02): no arithmetic.
 * Each plan's checked amounts are quoted as their screen rows, each with "Not calculated":
 * why it could not be calculated at all (the document's basis, a limit, no bill amount
 * ...), else that this chat does no arithmetic. Never a total, never assumptions. Returns
 * the route (document_fact), or null when the question gives no count or bill amount.
 */
function calculate(r: Reply, targets: Target[], topic: Topic, question: string): ChatRoute | null {
  const count = eventCount(question);
  const bills = dollarAmounts(question);
  if (count == null && !bills.length) return null;
  for (const t of targets) {
    r.planIds.add(t.plan.id);
    const name = r.name(t.plan);
    const facts = distinctValues(t.facts.filter((f) => f.state === "verified" && num(f) != null));
    if (!t.facts.length) {
      planLines(r, t, topic);
      continue;
    }
    if (!facts.length) {
      for (const f of distinct(t.facts).slice(0, MAX_LINES_PER_PLAN)) factLine(r, f, t.plan);
      const quoted = t.facts.some((f) => f.state === "verified");
      r.add([name, { text: `Not calculated: ${quoted ? NO_ARITHMETIC : "no checked amount for it"}.` }]);
      extraNote(r, t);
      continue;
    }
    for (const f of facts.slice(0, MAX_LINES_PER_PLAN)) {
      const x = t.idx.get(f)!;
      factLine(r, f, t.plan);
      r.add([name, { text: `Not calculated: ${calculable(f, x, count, bills) ? NO_ARITHMETIC : notCalculated(f, x, count, bills)}.` }]);
    }
    extraNote(r, t);
  }
  return "document_fact";
}

/** Whether the arithmetic this chat no longer does would have applied (before the owner
 *  order of 2026-12-02): so "Not calculated" names the mode, not a document gap. */
function calculable(f: V2Fact, x: Indexed, count: number | null, bills: number[]): boolean {
  const basis = f.value!.basis;
  if (f.value!.kind === "amount" && count != null && isCharge(x) && PER_EVENT[basis]) return true;
  if (f.value!.kind === "amount" && count != null && x.about.has("deductible") && ONCE[basis]) return true;
  return f.value!.kind === "percent" && bills.length > 0 && x.all.has("coinsurance") && youPay(f) && costOrder(f) !== null;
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
  /** QUALIFIERS (qualifiers.ts): nothing else found, and a row set apart for naming another
   *  network, tier or person answers the benefit asked - its page (never its value). */
  apart: number | null;
}

export function answerChat(input: ChatInput): ChatReply {
  const question = everyday(input.question.trim());
  if (!question) return refuse(REFUSE.empty);
  // before every other rule, also the length limit: "should I go to the ER?" is no plan advice
  const urgent = emergency(normalize(question));
  if (urgent) return { ...refuse(urgent), tag: EMERGENCY_TAG };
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
  // QUALIFIERS (qualifiers.ts): a row naming another network, tier or person than the
  // question is set apart before any matching - never quoted, never a value's source
  const ownNames = new Set([
    ...nameWords,
    ...input.documents.flatMap((d) => [...words(familyName(d)), ...words(familyFromFilename(d.filename)), ...(d.levels ?? []).flatMap((l) => words(l))]),
  ]);
  const asked = askedQualifiers(question, ownNames);
  const targets: Target[] = targetPlans.map((plan) => {
    const doc = byDoc.get(plan.documentId)!;
    const idx = indexes.get(plan.documentId)!;
    const all = factsOf(plan, doc);
    const away = all.filter((f) => setApart(asked, rowQualifiers(f)));
    const own = away.length ? all.filter((f) => !away.includes(f)) : all;
    const pages = input.pages[plan.documentId];
    const find = (rows: V2Fact[]) => {
      const facts = withoutExamples(match(topic, rows, idx).map((f) => guarded(topic, idx.get(f)!)), pages);
      const { printed, listed } = facts.length ? { printed: [], listed: [] } : namesPrinted(topic, rows, idx);
      const narrowed = !facts.length && !printed.length && !listed.length ? byCategory(question, topic, doc, rows, idx, pages) : null;
      return { facts, printed, listed, narrowed, shown: narrowed?.facts ?? facts };
    };
    const { facts, printed, listed, narrowed, shown } = find(own);
    // nothing found: the row set apart that the same search over every row would have used
    let apart: number | null = null;
    if (away.length && !shown.length && !printed.length && !listed.length) {
      const ids = new Set(away.map((f) => f.id));
      const was = find(all);
      apart = [...was.shown, ...was.printed, ...was.listed].find((f) => ids.has(f.id))?.page ?? null;
    }
    return { plan, idx, facts: shown, printed, listed, pages, narrowed, rows: facts.length, apart };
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

  const screen = screenRows(input.documents);
  const planNames = [...new Set(plans.flatMap((p) => [p.name, screen.planName(p.id, p.name)]))];
  const r = new Reply(screen, planNames);
  if (CALC.test(q) && anyFact) {
    const calc = calculate(r, targets, topic, question);
    if (calc) return r.done(calc);
  }
  let route: ChatRoute | "none";
  if (comparing && targets.length > 1) {
    route = compare(r, targets, topic);
  } else {
    const found = targets.map((t) => planLines(r, t, topic));
    route = found.every((k) => k === "none") ? "none" : "document_fact";
    if (route !== "none" && comparing && targets.length === 1 && selected.length === 1)
      r.add([{ text: "Only one plan is selected, so there is nothing to compare it with." }]);
  }
  // nothing to quote and no page to cite in any plan: a refusal, never "not mentioned" from
  // the chat's own search (owner order 2026-12-02)
  if (route === "none") return refuse(REFUSE.cantConfirm + unreadNoteAll(targets, byDoc), targetPlans.map((p) => p.id));
  return r.done(route);
}

/** Pages of the plans asked about that had no readable text (they were not searched). */
function unreadNoteAll(targets: Target[], byDoc: Map<string, V2Document>): string {
  const seen = new Set<string>();
  const notes: string[] = [];
  for (const t of targets) {
    if (seen.has(t.plan.documentId)) continue;
    seen.add(t.plan.documentId);
    const unread = unreadPages(t.pages);
    const doc = byDoc.get(t.plan.documentId);
    if (unread.length) notes.push(`${doc ? familyName(doc) : t.plan.name}: page${unread.length > 1 ? "s" : ""} ${unread.join(", ")}`);
  }
  return notes.length ? ` These pages had no readable text and were not searched: ${notes.join("; ")}.` : "";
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
