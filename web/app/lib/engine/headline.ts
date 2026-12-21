/**
 * Which of a plan's facts is the headline of a benefit (owner 2026-12-21). An out-of-network
 * price never stands in for the in-network one: a confirmed fact of any other network is the
 * headline; with none, the headline says the in-network price wasn't confirmed and the
 * out-of-network fact is shown under it, named as such. One rule for a plan's own list and
 * the comparison. Whether a fact is out of network is the engine's reading of its printed
 * column (`network_tier`), never the web's.
 */
import type { V2Fact } from "@/app/lib/engine/client";

export const IN_NETWORK_NOT_CONFIRMED = "In-network price not confirmed";

type HeadlineFact = Pick<V2Fact, "state" | "outOfNetwork">;
const settled = (f: HeadlineFact) => f.state === "verified" || f.state === "not_covered";

export interface Headline<T> {
  /** The fact the row is about (its page and printed words). */
  fact: T;
  /** Set when the in-network price wasn't confirmed: the out-of-network fact to show under
   *  that headline. It is `fact` itself when the plan states no other. */
  out?: T;
}

/** `facts`: one plan's facts of one benefit, strongest state first. */
export function headlineOf<T extends HeadlineFact>(facts: readonly T[]): Headline<T> | null {
  const other = facts.find((f) => !f.outOfNetwork);
  const out = facts.find((f) => f.outOfNetwork);
  if (!other) return out ? { fact: out, out } : null;
  return other.state === "couldnt_confirm" && out && settled(out) ? { fact: other, out } : { fact: other };
}
