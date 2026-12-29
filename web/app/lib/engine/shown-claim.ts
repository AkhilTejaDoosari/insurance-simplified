/**
 * THE shown claim (work order step 4, owner 2026-12-11; AGENTS "Conditions travel with
 * values"): what goes with a value on every surface that shows it - the results card (first
 * view and reload), the comparison cell, the chat answer and the PDF export. Client-safe.
 *
 * Conditions. A VERIFIED value is shown with every condition the engine verified with it,
 * except one whose words are already inside the printed words shown beside the value. By
 * then the read-back gate (read-back.ts, D-104) has re-confirmed each condition printed on
 * the value's page, or made the value couldn't confirm. There is deliberately no
 * material / not-material classifier here: every stored condition is a superset of the
 * material ones, so no condition the engine's `materiality` (engine/evaluation/
 * shown_conditions.py, the one classifier) calls material can be hidden, and there is no
 * second rule that could drift from it. A not-material note shown as well costs a line,
 * never a hidden limit.
 *
 * Two display slots behind flags that are OFF by default (server env, like ENGINE_JOBS=1);
 * with a flag off nothing new is attached, so no surface shows anything new:
 *  - DISPLAY_FOUND_NOT_CONFIRMED=1: a couldn't-confirm value the read-back can say why about
 *    is shown as "Found, not fully confirmed" with that reason (`found`);
 *  - DISPLAY_CONFLICT_PAGES=1: a conflicting value says "Two different values, pages X and
 *    Y" (`conflictPages`);
 *  - DISPLAY_YELLOW_OUTSIDE_REFERENCE=1: the second yellow kind, "Depends on another document
 *    - check page X" (reason `outside_reference`, owner 2026-12-12, beta.1 plan 2 lane X).
 *    Off: the read-back drops that yellow (plain couldn't confirm). The limitations yellow
 *    (`governing_text_unverified`, D-116) is behind DISPLAY_FOUND_NOT_CONFIRMED (D-159).
 */
import type { V2Fact, YellowReason } from "@/app/lib/engine/client";

/** Lower-case word tokens (letters and digits). */
const tokens = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** The condition's words appear, whole and in order, inside `text` (spacing, punctuation and
 *  letter case aside). Never a part of a word or number: "12" is not carried by "120". */
export function carried(condition: string, text: string): boolean {
  const c = tokens(condition);
  const t = tokens(text);
  if (!c.length) return true;
  outer: for (let i = 0; i + c.length <= t.length; i++) {
    for (let j = 0; j < c.length; j++) if (t[i + j] !== c[j]) continue outer;
    return true;
  }
  return false;
}

/** The conditions shown with a value: for a VERIFIED fact, every stored condition (spaces
 *  tidied, each once) that its printed words don't already carry; none for any other state. */
export function shownConditions(f: Pick<V2Fact, "state" | "quote" | "conditions">): string[] {
  if (f.state !== "verified" || !Array.isArray(f.conditions)) return [];
  const out: string[] = [];
  for (const raw of f.conditions) {
    if (typeof raw !== "string") continue;
    const c = raw.replace(/\s+/g, " ").trim();
    if (!c || carried(c, f.quote) || out.some((k) => carried(c, k) && carried(k, c))) continue;
    out.push(c);
  }
  return out;
}

/** The conditions a card lists under its plain line: the ones that line doesn't already say. */
export const cardConditions = (conditions: readonly string[], line: string): string[] =>
  conditions.filter((k) => !line || !carried(k, line));

/** One line of conditions, as chat and the export say it. */
export const conditionsText = (conditions: readonly string[]): string => conditions.join("; ");

/** The standard SBC form's sentence above its cost table. It holds for every copay and
 *  coinsurance there, so the screen says it with the plan (constitution II). */
export const AFTER_DEDUCTIBLE =
  "All copayment and coinsurance costs shown in this chart are after your deductible has been met, if a deductible applies.";

/* ------------------------------------------------------------------ flagged slots */

export interface DisplayFlags {
  foundNotConfirmed: boolean;
  conflictPages: boolean;
  /** The "depends on another document" yellow (`outside_reference`). */
  outsideReference: boolean;
}

/** The display flags, read from the server's environment at call time; both off unless set
 *  to "1". */
export function displayFlags(): DisplayFlags {
  const env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {};
  return {
    foundNotConfirmed: env.DISPLAY_FOUND_NOT_CONFIRMED === "1",
    conflictPages: env.DISPLAY_CONFLICT_PAGES === "1",
    outsideReference: env.DISPLAY_YELLOW_OUTSIDE_REFERENCE === "1",
  };
}

/** Why the read-back could not confirm a value it found (DISPLAY_FOUND_NOT_CONFIRMED). */
export type FoundReason = "condition_not_printed" | "several_amounts" | "number_not_printed" | "column_not_printed";

/** The reason label shown under "Found, not fully confirmed". */
export function foundReasonText(reason: FoundReason, page: number): string {
  switch (reason) {
    case "condition_not_printed":
      return `A condition read with this value isn't printed on page ${page}.`;
    case "several_amounts":
      return "The printed words hold several amounts; it isn't clear which one applies.";
    case "number_not_printed":
      return `The amount isn't in the printed words on page ${page}.`;
    case "column_not_printed":
      return `The column this value sits under isn't printed on page ${page}.`;
  }
}

export const FOUND_REASONS: ReadonlySet<string> = new Set<FoundReason>([
  "condition_not_printed",
  "several_amounts",
  "number_not_printed",
  "column_not_printed",
]);

/** "Two different values, pages 3 and 5" (or "on page 3" when both are on one page). */
export function conflictText(pages: readonly number[]): string {
  const ps = [...new Set(pages)].sort((a, b) => a - b);
  if (ps.length < 2) return `Two different values on page ${ps[0]}`;
  return `Two different values, pages ${ps.slice(0, -1).join(", ")} and ${ps[ps.length - 1]}`;
}

/* ------------------------------------------------------------------ yellow (outside_reference: flagged) */

/** Why a yellow value ("Found, not fully confirmed", owner 2026-12-12) is not verified;
 *  `referencePage`: where an outside reference is printed (outside_reference only). */
export function yellowReasonText(reason: YellowReason, referencePage?: number): string {
  switch (reason) {
    case "governing_text_unverified":
      return "We read this value, but couldn't confirm the limitations for this row in the table.";
    case "outside_reference":
      return `Depends on another document — check page ${referencePage}`;
  }
}

/** The printed words that send the reader to the other document, quoted as printed. */
export function yellowReferenceText(words: readonly string[]): string {
  return `Printed with this value: ${words.map((w) => `“${w}”`).join(" ")}`;
}

/** The limitations words a yellow value is shown with: the printed words a reader proposed
 *  for the row's limitations cell, quoted and labelled as not confirmed for this row; with
 *  none, that none could be confirmed and the page to check. */
export function yellowLimitationText(limitation: string | null, page: number): string {
  return limitation
    ? `Printed in the limitations column near this row (not confirmed for this row): “${limitation}”`
    : `No limitations text could be confirmed for this row - check page ${page}.`;
}
