// Independent check of the owner order of 2026-12-02 (P6 blocker): "chat states a value only by
// quoting a verified fact row (same value, label, plan and page as the results screen);
// everything else is 'Couldn't confirm - check page X' or a refusal. No free-form values."
//
// Written apart from the chat's own code: the expected rows come straight from the results
// screen's functions (bundleFromEngine + demoModel), never from app/lib/chat. A reply passes
// when every line that states a value is, word for word, one checked row of the session's
// results screen - plan name, row label, value, printed words - citing that row's document
// and page; and no other line states a value. Used by the unit guard test over made-up
// fixtures and by the offline replay of the old pinned question set.
import { bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { demoModel } from "@/app/demo/lib/demo-logic";
import { chatPlans } from "@/app/lib/chat/plans";
import type { ChatPiece } from "@/app/lib/chat/answer";
import type { V2Document } from "@/app/lib/engine/client";

export interface CheckedReply {
  route: string;
  lines: ChatPiece[][];
  planIds: string[];
  factIds: string[];
  citations: { documentId: string; page: number; quote: string }[];
}

interface Expected {
  planId: string;
  documentId: string;
  page: number;
  pageLabel: string;
  text: string;
}

/** Every checked cell of the session's results screen (verified "v", not covered "x"), as
 *  the line text that quotes it. */
export function screenQuotes(documents: V2Document[]): { quotes: Expected[]; planNames: string[]; factIds: Set<string> } {
  // no documents: no results screen, nothing may be quoted
  if (!documents.length) return { quotes: [], planNames: [], factIds: new Set() };
  const B = bundleFromEngine(documents);
  const M = demoModel(B);
  const quotes: Expected[] = [];
  for (const [planId, cells] of Object.entries(B.FACTS)) {
    for (const [key, c] of Object.entries(cells ?? {})) {
      if (!c || (c.s !== "v" && c.s !== "x")) continue;
      const said = c.w ? ` - the document says "${c.w}"` : "";
      const text = `${M.nm(planId)}: ${B.CAT[key][1]}: ${c.d}${said} `;
      quotes.push({ planId, documentId: B.PLANS[planId][0], page: c.p, pageLabel: M.pageLabel(planId, c.p), text });
    }
  }
  // a fact is checked when the engine says so (the screen shows it as v / x)
  const factIds = new Set(documents.flatMap((d) => d.facts.filter((f) => f.state === "verified" || f.state === "not_covered").map((f) => f.id)));
  const planNames = [...new Set([...chatPlans(documents).map((p) => p.name), ...Object.keys(B.PLANS).map((id) => M.nm(id))])];
  return { quotes, planNames, factIds };
}

const cache = new WeakMap<V2Document[], ReturnType<typeof screenQuotes>>();
const cachedQuotes = (documents: V2Document[]) => {
  let q = cache.get(documents);
  if (!q) cache.set(documents, (q = screenQuotes(documents)));
  return q;
};

const textOf = (line: ChatPiece[]) => line.map((p) => ("cite" in p ? "" : p.text)).join("");

/** Does this line state a document value (by its words, not by what the chat meant)? */
export function lineStatesValue(line: ChatPiece[], planNames: string[]): boolean {
  const text = textOf(line);
  if (/the document says|^\s*(Lowest|Highest):|Same value|values differ| = \$|paid once per|Assumptions:/i.test(text)) return true;
  const head = line[0] && "text" in line[0] && line[0].strong && planNames.some((n) => "text" in line[0] && line[0].text === `${n}: `);
  if (line.some((p, i) => "text" in p && p.strong && !(i === 0 && head))) return true;
  let rest = line.map((p, i) => ("cite" in p || (i === 0 && head) ? "" : p.text)).join("");
  for (const n of [...planNames].sort((a, b) => b.length - a.length)) rest = rest.split(n).join("");
  rest = rest.trimStart().replace(/\b[Pp]ages? \d+(?:(?:,\s*|\s+and\s+)\d+)*/g, "").replace(/^\d+ more lines? on the same benefit/, "");
  return /[\d$%]/.test(rest);
}

/**
 * D-075, lane E5 (fresh set run 2, f091): a quoted row answers the question asked - never a row
 * whose own label, printed column or person column names another network, provider tier or
 * person than the question. Read plainly from the question and the quoted facts (never their
 * printed values: "Covered as In-Network" is a value), written apart from app/lib/chat.
 * [] when the reply keeps it.
 */
export function qualifierViolations(question: string, reply: CheckedReply, documents: V2Document[]): string[] {
  const OUT_RX = /\bout[\s-]*(?:of[\s-]*)?network\b|\bnon[\s-]*(?:network|participating|contracted)\b/g;
  const PERSON_RX = /\b(child|children|kids?|adult|spouse|husband|wife|student|family|individual)s?\b/g;
  const group = (w: string) => (/^(child|children|kids?)$/.test(w) ? "child" : /^(husband|wife)$/.test(w) ? "spouse" : w);
  const nonX = (t: string) => [...t.matchAll(/\bnon[\s-]+([a-z0-9]+)/g)].map((m) => m[1]).filter((x) => !/^(network|participating|contracted)$/.test(x));
  const plainly = (t: string, x: string) => new RegExp(`\\b${x}\\b`).test(t.replace(new RegExp(`\\bnon[\\s-]+${x}\\b`, "g"), " "));
  let q = ` ${question.toLowerCase()} `;
  // a plan's own name ("Student Health Plan") names no person
  for (const p of chatPlans(documents)) q = q.split(p.name.toLowerCase()).join(" ");
  for (const d of documents) q = q.split(d.filename.replace(/\.pdf$/i, "").replace(/[-_]+/g, " ").toLowerCase()).join(" ");
  const qOut = new RegExp(OUT_RX.source).test(q);
  const qIn = /\bin[\s-]*network\b/.test(q);
  const qTiers = [...q.matchAll(/\btier\s*(\d+)\b/g)].map((m) => m[1]);
  const qPersons = [...q.matchAll(PERSON_RX)].map((m) => group(m[1]));
  const facts = new Map(documents.flatMap((d) => d.facts.map((f) => [f.id, f] as const)));
  const out: string[] = [];
  for (const id of reply.factIds) {
    const f = facts.get(id);
    if (!f) continue;
    const own = `${f.label} ${f.column}`.toLowerCase();
    const rOut = new RegExp(OUT_RX.source).test(own);
    const rIn = /\bin[\s-]*network\b/.test(own) || /\bnetwork\b/.test(f.column.toLowerCase().replace(OUT_RX, " "));
    if (qIn && !qOut && rOut && !rIn) out.push(`in network asked, fact ${id} is an out-of-network row`);
    if (qOut && !qIn && rIn && !rOut) out.push(`out of network asked, fact ${id} is an in-network row`);
    for (const x of nonX(q)) if (plainly(own, x)) out.push(`"non-${x}" asked, fact ${id} is a "${x}" row`);
    for (const x of nonX(own)) if (plainly(q, x)) out.push(`"${x}" asked, fact ${id} is a "non-${x}" row`);
    const rTiers = [...own.matchAll(/\btier\s*(\d+)\b/g)].map((m) => m[1]);
    if (qTiers.length && rTiers.length && !qTiers.some((t) => rTiers.includes(t))) out.push(`tier ${qTiers.join("/")} asked, fact ${id} is a tier ${rTiers.join("/")} row`);
    const rPersons = [...`${f.column} ${f.person ?? ""}`.toLowerCase().matchAll(PERSON_RX)].map((m) => group(m[1]));
    if (qPersons.length && rPersons.length && !qPersons.some((p) => rPersons.includes(p))) out.push(`${qPersons.join("/")} asked, fact ${id} is a ${rPersons.join("/")} row`);
  }
  return out;
}

/** Every way the reply breaks the owner order; [] when it keeps it. */
export function quotedRowViolations(reply: CheckedReply, documents: V2Document[]): string[] {
  if (reply.route === "general_term") return []; // a glossary text states no document value
  const { quotes, planNames, factIds } = cachedQuotes(documents);
  const out: string[] = [];
  if (reply.route === "refuse") {
    if (reply.citations.length) out.push("a refusal cites a page");
    if (reply.factIds.length) out.push("a refusal states a fact");
    for (const line of reply.lines) if (/[$%]|the document says/.test(textOf(line))) out.push(`a refusal states a value: ${textOf(line)}`);
    return out;
  }
  for (const id of reply.factIds) if (!factIds.has(id)) out.push(`fact ${id} is not a checked fact`);
  for (const line of reply.lines) {
    if (!lineStatesValue(line, planNames)) continue;
    const text = textOf(line);
    const cites = line.filter((p): p is { cite: number; label: string } => "cite" in p);
    const ok = quotes.some(
      (q) =>
        q.text === text &&
        reply.planIds.includes(q.planId) &&
        cites.length === 1 &&
        cites[0].label === q.pageLabel &&
        reply.citations[cites[0].cite]?.documentId === q.documentId &&
        reply.citations[cites[0].cite]?.page === q.page,
    );
    if (!ok) out.push(`states a value that is not one checked results-screen row: ${text}`);
  }
  return out;
}
