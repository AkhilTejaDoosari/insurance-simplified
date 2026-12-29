/**
 * Which of a plan's facts is the headline of a benefit (owner 2026-12-21). An out-of-network
 * price never stands in for the in-network one: a confirmed fact of any other network is the
 * headline; with none, the headline says the in-network price wasn't confirmed and the
 * out-of-network fact is shown under it, named as such. One rule for a plan's own list and
 * the comparison. Whether a fact is out of network is the engine's reading of its printed
 * column (`network_tier`), never the web's. A column only for Indian Health Care Providers
 * (some state exchange plans print one first) is not the plan's price for everyone either:
 * it never is the headline, and keeps its own row that names the column (live test
 * 2026-12-29, D-166).
 */
import type { V2Fact } from "@/app/lib/engine/client";

export const IN_NETWORK_NOT_CONFIRMED = "In-network price not confirmed";

type HeadlineFact = Pick<V2Fact, "state" | "outOfNetwork" | "column">;
const settled = (f: HeadlineFact) => f.state === "verified" || f.state === "not_covered";

/** The printed column is only for Indian Health Care Providers. "Non-IHCP ..." columns, and a
 *  merged cell that also names one, are for everyone. Letters only: some PDFs split words. */
export function indianHealthOnly(f: Pick<V2Fact, "column">): boolean {
  const c = f.column.toLowerCase().replace(/[^a-z]/g, "");
  return /indianhealth|ihcp|tribalhealth/.test(c) && !/non(?:ihcp|indian|tribal)/.test(c);
}

/** "Not covered" read from the document's list of excluded services: it has no price column. */
export const excludedByList = (f: HeadlineFact): boolean => f.state === "not_covered" && !f.column.trim();

export interface Headline<T> {
  /** The fact the row is about (its page and printed words). */
  fact: T;
  /** Set when the in-network price wasn't confirmed: the out-of-network fact to show under
   *  that headline. It is `fact` itself when the plan states no other. */
  out?: T;
}

/** `facts`: one plan's facts of one benefit, strongest state first. */
export function headlineOf<T extends HeadlineFact>(facts: readonly T[]): Headline<T> | null {
  const own = facts.filter((f) => !f.outOfNetwork && !indianHealthOnly(f));
  // the price table prints this benefit too, but its price isn't confirmed: the document may
  // contradict itself, so the list's "Not covered" is not the plan's answer (D-167)
  const priced = own.find((f) => f.column.trim() && !settled(f));
  const other = own[0] && excludedByList(own[0]) && priced ? priced : own[0];
  const out = facts.find((f) => f.outOfNetwork);
  // only an Indian Health Care Provider price: the row says the in-network one wasn't confirmed
  if (!other) return out ? { fact: out, out } : facts.length ? { fact: facts[0] } : null;
  return other.state === "couldnt_confirm" && out && settled(out) ? { fact: other, out } : { fact: other };
}
