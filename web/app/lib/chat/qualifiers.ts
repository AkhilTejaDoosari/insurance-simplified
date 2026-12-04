/**
 * NETWORK, PROVIDER TIER AND PERSON QUALIFIERS (lane E5; P6 fresh set run 2, item f091).
 * D-075: a quoted row must answer the question asked. A question that names a network
 * ("in-network", "out of network"), a provider tier ("non-ZPP", "Tier 2", "preferred") or a
 * person ("my child", "my spouse") is never answered from a row whose own label, printed
 * column or person column names a different one: that row is set apart before any matching
 * (answer.ts), so it is never quoted and never used to find a value. A question that names
 * none of them sets nothing apart (today's behaviour).
 *
 * Only clear mismatches count; a row that names no qualifier stays (a deductible under an
 * "Answers" column applies whatever network the question names):
 * - network: the question names exactly one of in- / out-of-network, and the row's label or
 *   column names only the other. A row is out of network when its label or column prints
 *   "out-of-network", "non-network", "non-participating" or "non-contracted"; in network when
 *   it prints "in-network", or its printed column (never its label: "Will you pay less if you
 *   use a network provider?" is a question, not a column) prints "network" alone ("Non-ZPP
 *   Network Provider"). The value's own words never count ("Covered as In-Network").
 * - "non-X": the question names "non-X" and the row prints X but not "non-X" ("non-ZPP" asked,
 *   a "Zorvan Partner Provider (ZPP)" column), or the row prints "non-X" and the question
 *   names X but not "non-X" ("preferred" asked, a "Non-preferred" row). Network words
 *   (network, participating, contracted) are left to the network rule.
 * - tier: the question names "Tier N" and the row's label or column names only other tiers.
 * - person: the question names a person (child, adult, spouse, student, family, individual)
 *   that is not a word of a plan's own name, and the row's person column (or printed column)
 *   names only other persons.
 * The plan level is not checked here: a plan's facts are its own level's already (plans.ts
 * factsOf), and a named level picks the plan.
 */
import type { V2Fact } from "@/app/lib/engine/client";
import { STOP, stem } from "./text";

export interface Qualifiers {
  network: Set<"in" | "out">;
  /** X of every printed "non-X" ("Non-ZPP" -> "zpp"), in comparison form */
  non: Set<string>;
  /** every other word, in comparison form */
  plain: Set<string>;
  /** "Tier 1", "tier two" -> "1", "2" */
  tiers: Set<string>;
  /** the persons named, one word per group */
  persons: Set<string>;
}

const OUT = /\bout\s*-?\s*(?:of\s*-?\s*)?network\b|\bnon\s*-?\s*(?:network|participating|contracted)\b/g;
const IN = /\bin\s*-?\s*network\b/;
/** Network words: the network rule decides them, never the "non-X" rule. */
const NETWORK_WORDS = new Set(["network", "participating", "contracted"]);
const JOINED_NON = /^non(preferred|participating|network|contracted|formulary)$/;
const NUMBER: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", first: "1", second: "2", third: "3" };
/** Person words (comparison form: "kids", "children" are already "child") -> their group. */
const PERSON: Record<string, string> = {
  child: "child",
  adult: "adult",
  spouse: "spouse",
  husband: "spouse",
  wife: "spouse",
  student: "student",
  family: "family",
  individual: "individual",
};

const tokens = (text: string) => (text.toLowerCase().replace(/['‘’ʼ`]/g, "").match(/[a-z0-9]+/g) ?? []).map(stem);

function read(text: string): Pick<Qualifiers, "non" | "plain" | "tiers"> {
  const t = tokens(text);
  const non = new Set<string>();
  const plain = new Set<string>();
  const tiers = new Set<string>();
  for (let i = 0; i < t.length; i++) {
    const w = t[i];
    const joined = w.match(JOINED_NON);
    if (w === "non" && i + 1 < t.length) {
      non.add(t[++i]);
      continue;
    }
    if (joined) {
      non.add(joined[1]);
      continue;
    }
    plain.add(w);
    if (w === "tier" && i + 1 < t.length) {
      const n = /^\d+$/.test(t[i + 1]) ? t[i + 1] : NUMBER[t[i + 1]];
      if (n) tiers.add(n);
    }
  }
  for (const x of [...non]) if (NETWORK_WORDS.has(x) || STOP.has(x) || x.length < 2) non.delete(x);
  return { non, plain, tiers };
}

function network(text: string, column: string): Set<"in" | "out"> {
  const s = new Set<"in" | "out">();
  const t = text.toLowerCase();
  if (t.match(OUT)) s.add("out");
  if (IN.test(t) || /\bnetwork\b/.test(column.toLowerCase().replace(OUT, " "))) s.add("in");
  return s;
}

const persons = (text: string, except: Set<string> = new Set()) =>
  new Set(tokens(text).flatMap((w) => (PERSON[w] && !except.has(w) ? [PERSON[w]] : [])));

/** What the question names. `nameWords`: words of the plans' own names (a "Student Health
 *  Plan" names no person). */
export function askedQualifiers(question: string, nameWords: Set<string>): Qualifiers {
  const t = question.toLowerCase();
  const net = new Set<"in" | "out">();
  if (t.match(OUT)) net.add("out");
  if (IN.test(t)) net.add("in");
  return { network: net, ...read(question), persons: persons(question, nameWords) };
}

/** What a row's own label, printed column and person column name (never its printed value). */
export function rowQualifiers(f: V2Fact): Qualifiers {
  const own = `${f.label} ${f.column}`;
  return { network: network(own, f.column), ...read(own), persons: persons(`${f.column} ${f.person ?? ""}`) };
}

/** Whether the row clearly names a different network, tier or person than the question. */
export function setApart(asked: Qualifiers, row: Qualifiers): boolean {
  if (asked.network.size === 1 && row.network.size && ![...asked.network].some((n) => row.network.has(n))) return true;
  for (const x of asked.non) if (row.plain.has(x) && !row.non.has(x)) return true;
  for (const x of row.non) if (asked.plain.has(x) && !asked.non.has(x)) return true;
  if (asked.tiers.size && row.tiers.size && ![...asked.tiers].some((n) => row.tiers.has(n))) return true;
  if (asked.persons.size && row.persons.size && ![...asked.persons].some((p) => row.persons.has(p))) return true;
  return false;
}
