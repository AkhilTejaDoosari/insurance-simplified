/**
 * What the yearly limit ("out-of-pocket limit") leaves out, said beside it only as far as the
 * document itself proves it (D-172). Client-safe, no model.
 *
 *  - copayments: the SBC's own answer to "What is not included in the out-of-pocket limit?" is
 *    verified and names them;
 *  - the deductible: one person's verified overall deductible is higher than one person's
 *    in-network limit. The document then prints two amounts that don't fit together, and does
 *    not say why, so the note states the two facts and tells the visitor to ask.
 *
 * Anything else says nothing.
 */
import type { V2Document, V2Fact } from "@/app/lib/engine/client";
import { onePersonDeductible } from "@/app/lib/engine/deductible-note";

const NOT_INCLUDED = /not included in the out.of.pocket limit/i;
const COPAYS = /\bco-?pay(?:ment)?s?\b/i;
/** A cell that starts with one person's in-network (or only) limit. */
const IN_NETWORK_ONE =
  /^\s*(?:(?:for\s+)?(?:in-)?network(?:\s+providers?)?\s*:?\s*)?(\$\d[\d,]*(?:\.\d{2})?)\s*(?:\/|per\s+)?\s*(?:individual|person)\b(?!\s*[:+=])/i;

const dollars = (s: string) => Number(s.replace(/[$,]/g, ""));

/** The sentences shown under a verified yearly limit, or "". */
export function limitNote(f: V2Fact, doc: Pick<V2Document, "facts">): string {
  if (f.state !== "verified" || !f.value || f.categoryKey !== "oop") return "";
  const said: string[] = [];
  const left = doc.facts.find((d) => NOT_INCLUDED.test(d.label) && d.state === "verified" && COPAYS.test(d.quote));
  if (left) said.push(`Page ${left.page} says copayments don't count towards this limit, so you could pay more than this in a year.`);
  const limit = IN_NETWORK_ONE.exec(f.quote)?.[1];
  const deductible = onePersonDeductible(f, doc);
  if (limit && deductible && dollars(deductible) > dollars(limit))
    said.push(`The deductible (${deductible} for one person) is higher than this limit. Ask the plan if the deductible counts towards it, because you could pay more than this in a year.`);
  return said.join(" ");
}
