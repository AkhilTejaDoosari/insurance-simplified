/**
 * Read-back gate for saved engine results (reload of "/"). A saved result is data at rest:
 * before it is shown again, every fact is re-checked against the session's own documents.
 *
 * - its printed words (quote) must still be on its page of the uploaded document (spaces
 *   inside a word don't count: "ded uctible" is "deductible", owner §4 #40);
 * - a VERIFIED value's number must be printed inside that quote ($0 also as the printed
 *   words "no charge", owner §4 #40).
 *
 * A fact that fails is shown as "couldn't confirm" on its page, without a value or a
 * plain-words line, and without its saved words when they are not on the page
 * (fail-closed: never words or a value the document doesn't print). A VERIFIED value that
 * says "covered" without the document printing it is also couldn't confirm (TB-2). Every V2 surface
 * reads saved results through this gate: the results screen and its chat
 * (GET /api/results) and the export (/api/export) - TB-3, evidence-core.md §5.
 */
import type { SessionDocument } from "@/app/lib/session";
import type { RegisteredComparisonTable, RegisteredTableRow } from "@/app/lib/extraction/types";
import { withEvidenceId } from "@/app/lib/evidence-ids";
import { printedAmountCount, shownValue } from "@/app/lib/engine/shown-value";
import { AFTER_DEDUCTIBLE, displayFlags, shownConditions, type DisplayFlags, type FoundReason } from "@/app/lib/engine/shown-claim";
import { validBox } from "@/app/lib/pdf/evidence-box";
import {
  DOCUMENT_KINDS,
  FAMILY_NOT_FROM_DOCUMENT,
  YELLOW_REASONS,
  shownState,
  verdictFor,
  type V2Contact,
  type V2Document,
  type V2Fact,
  type V2Yellow,
} from "@/app/lib/engine/client";

/** Lower-case word tokens (letters and digits), so spacing and punctuation don't matter. */
const tokens = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** The quote's tokens appear, in order and contiguous, among the page's tokens. */
function printedOn(quote: string, page: string): boolean {
  const q = tokens(quote);
  const p = tokens(page);
  if (!q.length) return false;
  outer: for (let i = 0; i + q.length <= p.length; i++) {
    for (let j = 0; j < q.length; j++) if (p[i + j] !== q[j]) continue outer;
    return true;
  }
  return false;
}

/**
 * The text as units for the split-word compare (owner §4 #40 b, c): each run of digits is
 * its own unit, exactly as printed between separators (never joined to a neighbour, so
 * "$250" never meets "$25.0" or "$2,500"); the letters between two digit runs are one unit
 * with every space and mark removed ("ded uctible" = "deductible", "In- Network" =
 * "InNetwork"). Each letter unit keeps where its words start, in letters.
 */
type Letters = { letters: string; starts: number[] };
type Unit = { digits: string } | Letters;
function units(s: string): Unit[] {
  const out: Unit[] = [];
  for (const t of tokens(s))
    for (const part of t.match(/[0-9]+|[a-z]+/g) ?? []) {
      const last = out[out.length - 1];
      if (/^[0-9]/.test(part)) out.push({ digits: part });
      else if (last && "letters" in last) {
        last.starts.push(last.letters.length);
        last.letters += part;
      } else out.push({ letters: part, starts: [0] });
    }
  return out;
}

/** Letters `a` sit in `b` from word start `st` to a word end. */
const onWordEdges = (a: string, b: Letters, st: number) =>
  b.starts.includes(st) &&
  b.letters.startsWith(a, st) &&
  (st + a.length === b.letters.length || b.starts.includes(st + a.length));

/**
 * The quote is printed on the page when spaces inside words are ignored (owner §4 #40 b, c:
 * a text layer that splits "ded uctible", or "Covered as In- Network" read as "InNetwork").
 * Digit runs must match one for one, letters between them must match letter for letter, and
 * the quote's first and last letters must sit on a word edge of the page: never a different
 * number, never half a word.
 */
function printedIgnoringSpaces(quote: string, page: string): boolean {
  const q = units(quote);
  const p = units(page);
  if (!q.length) return false;
  outer: for (let i = 0; i + q.length <= p.length; i++) {
    for (let j = 0; j < q.length; j++) {
      const a = q[j];
      const b = p[i + j];
      if ("digits" in a || "digits" in b) {
        if ("digits" in a && "digits" in b && a.digits === b.digits) continue;
        continue outer;
      }
      const first = j === 0;
      const last = j === q.length - 1;
      const ok =
        first && last
          ? b.starts.some((st) => onWordEdges(a.letters, b, st))
          : first
            ? onWordEdges(a.letters, b, b.letters.length - a.letters.length)
            : last
              ? onWordEdges(a.letters, b, 0)
              : a.letters === b.letters;
      if (!ok) continue outer;
    }
    return true;
  }
  return false;
}

/** Printed, word for word or with spaces inside words ignored (owner §4 #40 b, c). */
const printedLoosely = (quote: string, page: string) => printedOn(quote, page) || printedIgnoringSpaces(quote, page);

/** A number as compared: no thousands separators, no trailing decimal zeros. */
const canon = (n: string) => {
  const s = n.replace(/,/g, "");
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
};

/** The value's number is one of the whole numbers printed in the quote; a $0 value is also
 *  printed when the quote prints the words "no charge" (owner §4 #40 a). No other number is
 *  ever read from words. */
function numberPrinted(n: string, quote: string): boolean {
  const printed = quote.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  if (canon(n) === "0" && NO_CHARGE.test(quote)) return true;
  return printed.some((x) => canon(x) === canon(n));
}

/** The printed words that mean $0 (an SBC's "No charge"). */
const NO_CHARGE = /\bno\s+charge\b/i;

/** Words the engine reads as an exclusion (engine `semantic._NOT_COVERED`). */
const EXCLUSION_WORDS = /\bnot covered\b|\bno coverage\b|\bexcluded\b/i;

/**
 * A VERIFIED value never says "covered" unless the document prints it (TB-2, evidence-core.md
 * §5). The engine reads cover words only as "not covered" (semantic.py, exclusions.py), so:
 * a cover reading is never verified; printed exclusion words with no number are a
 * not-covered fact, never a verified one; and cover words in the value must be printed
 * in its quote.
 */
function claimsNoUnprintedCover(f: V2Fact): boolean {
  const v = f.value;
  if (!v) return false;
  if (v.kind === "covered") return false;
  if (v.number == null && EXCLUSION_WORDS.test(f.quote)) return false;
  if (v.text && /\bcover/i.test(v.text) && !printedLoosely(v.text, f.quote)) return false;
  return true;
}

function confirmFact(saved: V2Fact, pages: string[], levels: string[], flags: DisplayFlags): V2Fact {
  // the flagged display slots are never trusted from storage: rebuilt here, or absent
  const { found: _found, conflictPages: conflict, yellow: savedYellow, ...clean } = saved;
  const { fact, reason } = confirmPrinted(clean, pages, levels);
  let out = fact;
  // a held reason (D-090) explains a couldn't-confirm value only; never kept on another
  if (out.state !== "couldnt_confirm" && out.held) {
    const { held: _held, ...rest } = out;
    out = rest;
  }
  // yellow (owner 2026-12-12): re-confirmed on its page as a verified value would be
  const yellow = out.state === "couldnt_confirm" && !out.held ? confirmYellow(clean, savedYellow, pages, levels, flags) : undefined;
  if (yellow) out = { ...out, yellow };
  // "Found, not fully confirmed" (flag): only with a reason this gate can state, never for a
  // held value (it has its own words) nor a yellow one (it has its reason)
  const why =
    reason ??
    (out.state === "couldnt_confirm" && out.quote && printedAmountCount(out.quote) > 1 ? "several_amounts" : undefined);
  if (flags.foundNotConfirmed && out.state === "couldnt_confirm" && why && !out.held && !yellow) out = { ...out, found: why };
  // "Two different values, pages X and Y" (flag): a conflicting fact's own pages, real pages only
  if (flags.conflictPages && out.state === "conflicting" && Array.isArray(conflict)) {
    const ps = conflict.filter((p) => Number.isInteger(p) && p >= 1 && p <= pages.length);
    if (ps.length >= 2 && ps.length === conflict.length) out = { ...out, conflictPages: ps };
  }
  return out;
}

/**
 * A saved yellow ("Found, not fully confirmed", owner 2026-12-12) is shown again only when
 * this gate would show its value VERIFIED: the fact, read as verified with the yellow's
 * value and conditions, passes every check above (printed words on the page, the number in
 * them, no unprinted "covered", printed columns, several amounts carried, conditions
 * printed). Its limitation words, when it has any, must be printed on the same page; an
 * outside reference's words on their own page (and only with DISPLAY_YELLOW_OUTSIDE_REFERENCE). Only
 * a couldn't-confirm, unheld fact with a listed reason; anything else: no yellow (plain
 * couldn't confirm). Never trusted from storage, never more than it was.
 */
function confirmYellow(f: V2Fact, y: unknown, pages: string[], levels: string[], flags: DisplayFlags): V2Yellow | undefined {
  if (f.state !== "couldnt_confirm" || f.held || !y || typeof y !== "object") return undefined;
  const { reason, value, limitation, conditions, referencePage, reference } = y as Partial<V2Yellow>;
  if (typeof reason !== "string" || !YELLOW_REASONS.has(reason) || !value || typeof value !== "object") return undefined;
  // "Depends on another document" (lane X): only behind its own flag, and only with its
  // page and printed reference words, each printed on that page; never limitation words
  const outside = reason === "outside_reference";
  if (outside) {
    if (!flags.outsideReference || limitation != null) return undefined;
    if (typeof referencePage !== "number" || !Number.isInteger(referencePage) || referencePage < 1) return undefined;
    const at = pages[referencePage - 1];
    if (at === undefined || !Array.isArray(reference) || !reference.length) return undefined;
    if (!reference.every((w) => typeof w === "string" && w.trim() !== "" && printedLoosely(w, at))) return undefined;
  } else if (!flags.foundNotConfirmed || referencePage !== undefined || reference !== undefined) return undefined; // off: D-159
  if (limitation != null && typeof limitation !== "string") return undefined;
  if (conditions !== undefined && !(Array.isArray(conditions) && conditions.every((c) => typeof c === "string"))) return undefined;
  const { plainChecked: _line, ...rest } = f;
  const asVerified: V2Fact = { ...rest, state: "verified", value, ...(conditions?.length ? { conditions } : { conditions: [] }) };
  const { fact: checked } = confirmPrinted(asVerified, pages, levels);
  if (checked.state !== "verified" || !checked.value) return undefined;
  const page = pages[f.page - 1];
  if (limitation != null && (!limitation.trim() || page === undefined || !printedLoosely(limitation, page))) return undefined;
  return {
    reason: reason as V2Yellow["reason"],
    value: checked.value,
    limitation: limitation ?? null,
    ...(conditions?.length ? { conditions } : {}),
    ...(outside ? { referencePage, reference: [...(reference ?? [])] } : {}),
  };
}

/** The saved instructions flag (D-090), its reason cut to the contract's 300 characters
 *  (plain text; it never makes a value verified). */
function confirmFlag(d: V2Document): Pick<V2Document, "instructionsFlagged"> {
  const f = d.instructionsFlagged;
  if (!f || typeof f.reason !== "string") return {};
  const hiddenPages = Array.isArray(f.hiddenPages) ? f.hiddenPages.filter((p) => Number.isInteger(p) && p >= 1) : [];
  return { instructionsFlagged: { reason: f.reason.slice(0, 300), hiddenPages } };
}

/** The words a verified fact carries besides its checked value must still be printed on
 *  its page (D-095, D-104):
 *  - a condition the engine verified with the value travels with it (EC-4, DOM-10): one
 *    the page no longer prints means the value can't be confirmed - never shown verified
 *    without it (D-104, superseding D-095's "the value stays");
 *  - the network column heading only feeds the plain line (it can say who pays): one the
 *    page doesn't print drops the line and keeps the value and its conditions. */
function lineWordsPrinted(f: V2Fact, page: string): Checked {
  const conditions = Array.isArray(f.conditions) ? f.conditions : [];
  if (!conditions.every((c) => typeof c === "string" && (!c || printedLoosely(c, page)))) {
    // couldn't confirm on its page: no line, no conditions, never placed under a column
    const { plainChecked: _c, conditions: _k, planLevel: _l, person: _p, ...rest } = f;
    return { fact: { ...rest, state: "couldnt_confirm", value: null }, reason: "condition_not_printed" };
  }
  if (typeof f.column === "string" && (!f.column || printedLoosely(f.column, page))) return { fact: f };
  const { plainChecked: _checked, ...rest } = f;
  return { fact: rest };
}

/** A fact after the gate, and why the gate lowered a verified one (when it can say). */
type Checked = { fact: V2Fact; reason?: FoundReason };

function confirmPrinted(saved: V2Fact, pages: string[], levels: string[]): Checked {
  // a stored plain-words line (older results, or an edit) is never passed on: surfaces
  // rebuild it from the verified value (owner #38-1, D-062)
  const { plain: _plain, box: savedBox, ...kept } = saved as V2Fact & { plain?: unknown };
  const page = pages[kept.page - 1];
  const onPage = page !== undefined && printedLoosely(kept.quote, page);
  // the stored evidence box stays only with its printed words on its page, and only in
  // the engine's shape: never repaired, never guessed (owner item 4)
  const box = onPage ? validBox(savedBox) : undefined;
  const f: V2Fact = box ? { ...kept, box } : kept;
  const valueOk =
    f.state !== "verified" ||
    (f.value !== null &&
      (f.value.number == null || numberPrinted(String(f.value.number), f.quote)) &&
      claimsNoUnprintedCover(f));
  // a plan level or person column is one the document prints, as a header on that page
  const columnsOk =
    (!f.planLevel || (levels.includes(f.planLevel) && page !== undefined && printedOn(f.planLevel, page))) &&
    (!f.person || (page !== undefined && printedOn(f.person, page)));
  if (onPage && valueOk && columnsOk)
    // several amounts in its printed words and a shown value that doesn't carry them all:
    // couldn't confirm, in its proven column (owner 2026-12-05 / 2026-12-07; also for
    // results saved before the rule)
    return shownState(f.state, f.quote, shownValue(f)) === f.state
      ? lineWordsPrinted(f, page)
      : { fact: { ...f, state: "couldnt_confirm", value: null }, reason: "several_amounts" };
  // never placed under a column it can't be shown to have: no level, no person
  const { planLevel: _level, person: _person, ...rest } = f;
  const reason: FoundReason | undefined =
    !onPage || f.state !== "verified" ? undefined : !valueOk ? "number_not_printed" : "column_not_printed";
  return { fact: { ...rest, state: "couldnt_confirm", value: null, quote: onPage ? f.quote : "" }, ...(reason ? { reason } : {}) };
}

/**
 * A saved family name is shown as the document's own only while its page still prints it,
 * word for word or with spaces inside words ignored (owner §4 #40; "V I S I T O R S")
 * (an edited name, or one moved to another page, falls back to "not from the document":
 * the screen then names the plan after its file). A saved kind is kept only when it is one
 * the engine names; scanned pages only as real page numbers. Results saved before D-063
 * have none of these and stay as they were.
 */
function confirmIdentity(d: V2Document, pages: string[]): Pick<V2Document, "family" | "kind" | "scanned" | "scannedPages"> {
  const out: Pick<V2Document, "family" | "kind" | "scanned" | "scannedPages"> = {};
  const fam = d.family as Partial<NonNullable<V2Document["family"]>> | undefined;
  if (fam) {
    const page = typeof fam.page === "number" && Number.isInteger(fam.page) ? pages[fam.page - 1] : undefined;
    out.family =
      fam.fromDocument === true && typeof fam.name === "string" && page !== undefined && printedLoosely(fam.name, page)
        ? { name: fam.name, fromDocument: true, page: fam.page as number }
        : { name: FAMILY_NOT_FROM_DOCUMENT, fromDocument: false, page: null };
  }
  if (d.kind !== undefined && DOCUMENT_KINDS.includes(d.kind)) out.kind = d.kind;
  if (d.scanned !== undefined) out.scanned = d.scanned === true;
  if (d.scannedPages !== undefined)
    out.scannedPages = [
      ...new Set(
        (Array.isArray(d.scannedPages) ? d.scannedPages : []).filter(
          (p) => Number.isInteger(p) && p >= 1 && p <= pages.length,
        ),
      ),
    ].sort((a, b) => a - b);
  return out;
}

const CONTACT_KINDS: ReadonlySet<string> = new Set(["phone", "email", "website", "mailing_address"]);
const CONTACT_PURPOSES: ReadonlySet<string> = new Set([
  "customer_service",
  "claims",
  "pre_approval",
  "emergency_assistance",
  "other",
]);

/**
 * Saved contacts (D-070) are shown again only where their page still prints them: a page
 * that doesn't print the value is dropped, and a contact left with no page is not shown.
 * The printed sentence (purpose label) is kept only while one of those pages prints it;
 * an unknown kind or purpose is never shown.
 */
function confirmContacts(saved: unknown, pages: string[]): Pick<V2Document, "contacts"> {
  if (!Array.isArray(saved)) return {};
  const out: V2Contact[] = [];
  for (const raw of saved as Partial<V2Contact>[]) {
    if (!raw || typeof raw.value !== "string" || !raw.value.trim()) continue;
    if (!CONTACT_KINDS.has(String(raw.kind)) || !CONTACT_PURPOSES.has(String(raw.purpose))) continue;
    const value = raw.value;
    const kept = [
      ...new Set(
        (Array.isArray(raw.pages) ? raw.pages : []).filter(
          (p) => Number.isInteger(p) && p >= 1 && p <= pages.length && printedOn(value, pages[p - 1]),
        ),
      ),
    ];
    if (!kept.length) continue;
    const label =
      typeof raw.purposeLabel === "string" && kept.some((p) => printedOn(raw.purposeLabel as string, pages[p - 1]))
        ? raw.purposeLabel
        : null;
    out.push({ kind: raw.kind as V2Contact["kind"], value, purpose: raw.purpose as V2Contact["purpose"], purposeLabel: label, pages: kept });
  }
  return { contacts: out };
}

export function confirmSavedEngineDocuments(
  saved: V2Document[],
  session: { documentId: string; pages: string[] }[],
): V2Document[] {
  const byId = new Map(session.map((d) => [d.documentId, d.pages] as const));
  const flags = displayFlags();
  return saved
    .filter((d) => byId.has(d.documentId))
    .map((d) => {
      const pages = byId.get(d.documentId)!;
      // a saved level is kept only when the document prints its name
      const levels = (d.levels ?? []).filter((l) => pages.some((p) => printedOn(l, p)));
      const {
        family: _family,
        kind: _kind,
        scanned: _scanned,
        scannedPages: _scannedPages,
        contacts: _contacts,
        instructionsFlagged: _flagged,
        afterDeductiblePage: _after,
        ...rest
      } = d;
      const after = pages.findIndex((p) => printedLoosely(AFTER_DEDUCTIBLE, p)) + 1;
      return {
        ...rest,
        ...confirmFlag(d),
        ...confirmIdentity(d, pages),
        ...confirmContacts(d.contacts, pages),
        ...(after ? { afterDeductiblePage: after } : {}),
        ...(d.levels ? { levels } : {}),
        checksIncomplete: d.checksIncomplete === true,
        ...(d.checksBusy === true ? { checksBusy: true } : {}),
        facts: d.facts.map((f) => confirmFact(f, pages, levels, flags)),
      };
    });
}

/** The words a surface shows for a fact that is not VERIFIED (V2 state name). */
export const couldntConfirm = (page: number) => `Couldn't confirm - check page ${page}`;

/** Re-checked V2 facts as the export's comparison table: one row per printed label (and
 *  column); a VERIFIED fact shows its printed words, anything else "Couldn't confirm -
 *  check page N". Call only with the output of confirmSavedEngineDocuments. */
export function tableFromEngineDocuments(
  documents: Pick<SessionDocument, "documentId" | "filename" | "pageCount">[],
  confirmed: V2Document[],
): RegisteredComparisonTable {
  const rows = new Map<string, RegisteredTableRow>();
  for (const d of confirmed)
    for (const f of d.facts) {
      const column = [f.column, f.planLevel, f.person].filter(Boolean).join(" · ");
      const name = column ? `${f.label} - ${column}` : f.label;
      const row = rows.get(name) ?? { factName: name, verdict: "SUPPORTED", values: [] };
      const verified = f.state === "verified";
      if (!verified && row.verdict !== "CONFLICTED") row.verdict = verdictFor(f.state);
      // the conditions the value was verified with travel with it (shown-claim.ts)
      const conditions = verified ? shownConditions(f) : [];
      row.values.push({
        documentId: d.documentId,
        display: verified ? f.quote : couldntConfirm(f.page),
        qualifiers: {},
        ...(conditions.length ? { conditions } : {}),
        evidence: [withEvidenceId({ documentId: d.documentId, page: f.page, quote: verified ? f.quote : "" })],
      });
      rows.set(name, row);
    }
  return {
    schemaVersion: "v1",
    factListVersion: "engine-v2",
    documents: documents.map((x) => ({ documentId: x.documentId, filename: x.filename, pageCount: x.pageCount })),
    rows: [...rows.values()],
  };
}
