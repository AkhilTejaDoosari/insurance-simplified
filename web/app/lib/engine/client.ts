// Engine adapter (WP5): the web app's only route to the Python engine.
// Server-side only. Enabled when ENGINE_URL and ENGINE_SERVICE_TOKEN are set.
// The engine returns contract facts; this module maps them onto the existing
// comparison table so the same server-side verification, sealing and render
// gates (extract route) still decide what the user sees.

import type { SessionDocument } from "@/app/lib/session";
import type { ComparisonTable, TableRow, CellValue } from "@/app/lib/extraction/types";
import type { Verdict } from "@/app/lib/verdicts";
import type { components } from "@/app/lib/engine/contract.gen";
import { EngineError, ENGINE_READ_TIMEOUT_MS, postToEngine } from "@/app/lib/engine/http";
import { shownLine } from "@/app/lib/engine/plain-line";
import { printedAmountCount, shownValue } from "@/app/lib/engine/shown-value";
import { validBox, type EvidenceBox } from "@/app/lib/pdf/evidence-box";
import { displayFlags, type FoundReason } from "@/app/lib/engine/shown-claim";

export type Extraction = components["schemas"]["Extraction"];
type EngineContact = components["schemas"]["Contact"];
type EngineFact = components["schemas"]["Fact"];
export type EngineValue = components["schemas"]["FactValue"];
export type EngineCategory = components["schemas"]["CategoryInfo"];
export type DocumentKind = components["schemas"]["DocumentKind"];
/** Every document kind the engine names (D-063), in its contract order. */
export const DOCUMENT_KINDS: readonly DocumentKind[] = [
  "sbc",
  "international_student_plan",
  "travel_medical_plan",
  "certificate_or_id_card",
  "marketing_brochure",
  "unknown",
];
/** The engine's neutral family name when no printed name is proven (D-063). */
export const FAMILY_NOT_FROM_DOCUMENT = "Plan in this document";

/** Options for one engine read. `cloudConsent`: the user agreed, for this request, that
 *  Claude may read the pages the engine's own readers can't settle and that Claude and GPT
 *  may check the values found (the second key). It is relayed to the
 *  engine, which still applies its own cloud policy (it is never enough on its own). */
export interface EngineOptions {
  cloudConsent?: boolean;
}

export { EngineError, ENGINE_LIMIT_S, ENGINE_READ_TIMEOUT_MS } from "@/app/lib/engine/http";

export function isEngineConfigured(): boolean {
  return Boolean(process.env.ENGINE_URL && process.env.ENGINE_SERVICE_TOKEN);
}

/** Engine fact state -> comparison verdict. Only both-keys facts are SUPPORTED;
 *  `not_covered` stays NEEDS VERIFICATION until the owner decides its verdict. */
export function verdictFor(state: EngineFact["state"]): Verdict {
  switch (state) {
    case "verified":
      return "SUPPORTED";
    case "conflicting":
      return "CONFLICTED";
    default:
      return "NEEDS VERIFICATION";
  }
}

export async function callEngine(
  pdf: Uint8Array,
  planId: string,
  options: EngineOptions = {},
): Promise<Extraction> {
  if (options.cloudConsent) await (await import("@/app/lib/ops/spend-cap")).reservePaidCall("engine"); // P8 spend caps
  const base = (process.env.ENGINE_URL ?? "").replace(/\/+$/, "");
  // explicit deadline matching the engine's own limit (fetch would give up at 300 s)
  const res = await postToEngine(`${base}/v1/extract?plan_id=${encodeURIComponent(planId)}`, {
    headers: {
      authorization: `Bearer ${process.env.ENGINE_SERVICE_TOKEN ?? ""}`,
      "content-type": "application/pdf",
      // The user consented to the providers the consent text named, which follow the
      // engine's own upload judge (GET /v1/meta, #44): Claude reads; the paid Gemini
      // account judges every value, or else GPT judges Claude's (D-034 key 2).
      ...(options.cloudConsent ? { "x-engine-cloud-consent": "anthropic, gemini_paid, openai" } : {}),
    },
    body: pdf,
    timeoutMs: ENGINE_READ_TIMEOUT_MS,
  });
  const ok = res.status >= 200 && res.status < 300;
  if (!ok) {
    let code = "ENGINE_ERROR";
    try {
      code = ((await res.json()) as { detail?: { code?: string } }).detail?.code ?? code;
    } catch {
      /* body is not JSON: keep the generic code; never echo it */
    }
    throw new EngineError(res.status, code);
  }
  return (await res.json()) as Extraction;
}

/** Map one engine extraction per document onto comparison rows. A fact without
 *  printed evidence is not shown as a value (the user is sent to its page by
 *  the engine's open items instead). Quotes are the engine's exact printed words. */
export function toComparisonTable(
  documents: SessionDocument[],
  extractions: Map<string, Extraction>,
): ComparisonTable {
  const rows = new Map<string, { verdicts: Verdict[]; values: CellValue[] }>();
  for (const doc of documents) {
    const ex = extractions.get(doc.documentId);
    if (!ex) continue;
    for (const fact of ex.facts) {
      const printed = ex.printed?.[fact.id];
      const ev = fact.evidence?.[0];
      if (!printed || !ev) continue;
      const quote = printed.text;
      // The row is the printed label plus its printed column (network tier, plan level,
      // person), so one document's cells stay apart without interpreting any of them.
      const header = printed.column_header ?? "";
      const column = [
        header !== "Answers" ? header : "",
        levelName(ex, fact),
        fact.qualifiers?.covered_person ?? "",
      ]
        .filter(Boolean)
        .join(" · ");
      const name = column ? `${fact.benefit_label} — ${column}` : fact.benefit_label;
      const row = rows.get(name) ?? { verdicts: [], values: [] };
      row.verdicts.push(verdictFor(fact.state));
      row.values.push({
        documentId: doc.documentId,
        display: quote,
        qualifiers: {},
        evidence: [{ documentId: doc.documentId, page: ev.page, quote }],
      });
      rows.set(name, row);
    }
  }
  const tableRows: TableRow[] = [...rows].map(([factName, r]) => ({
    factName,
    verdict: r.verdicts.every((v) => v === "SUPPORTED")
      ? "SUPPORTED"
      : r.verdicts.includes("CONFLICTED")
        ? "CONFLICTED"
        : "NEEDS VERIFICATION",
    values: r.values,
  }));
  return {
    schemaVersion: "v1",
    factListVersion: "engine-v1",
    documents: documents.map((d) => ({
      documentId: d.documentId,
      filename: d.filename,
      pageCount: d.pageCount,
    })),
    rows: tableRows,
  };
}

/** The printed name of the plan level a fact's column proves ("" for a shared fact). */
function levelName(ex: Extraction, fact: EngineFact): string {
  const id = fact.qualifiers?.plan_level_id;
  return (id && ex.plan_levels?.find((l) => l.id === id)?.name) || "";
}

/** One engine fact as the V2 results screen shows it: the printed label and
 *  column, the state, the exact printed words and their page. Nothing here is
 *  interpreted; `evidenceId` is added by the route when it registers the quote. */
export interface V2Fact {
  id: string;
  label: string;
  column: string;
  /** The printed plan level whose column the engine proved for this value (WP6); absent
   *  for a value shared by every level of its document. */
  planLevel?: string;
  /** The printed person column the engine proved (Student, Spouse, Child); absent when
   *  the value is not under person columns. */
  person?: string;
  /** The engine read the value's printed column as out of network; absent for any other. */
  outOfNetwork?: true;
  state: EngineFact["state"];
  quote: string;
  page: number;
  /** Where the printed words sit on `page` (owner item 4, 2026-12-09): the engine's stored
   *  evidence box of the same evidence item that gives `page`, in PDF points, top-left
   *  origin. Absent when the engine sent none: the viewer then says "Look for ...". Never
   *  computed by the web. */
  box?: EvidenceBox;
  /** Dictionary category (synonym match in the engine), or null: a plan-specific row. */
  categoryKey: string | null;
  /** The engine's code reading of the value - present only when both keys passed. */
  value: EngineValue | null;
  /** Why a couldn't-confirm value is held, when the user is told (D-090): the document's
   *  hidden-instruction check flagged it, or its printed words include invisible text.
   *  Absent otherwise. */
  held?: EngineFact["held_because"];
  /** The printed conditions the engine read with the value ("after deductible"); the
   *  explaining sentence names them (D-095). */
  conditions?: string[];
  /** The engine's judge confirmed that this fact's plain line - the line the screen
   *  rebuilds from `value` (`plain-line.ts` `shownLine`, D-093/D-095) - keeps the printed
   *  words' meaning. Absent: no line is shown (the fact keeps its printed words and page
   *  link). The engine's sentence itself is never carried. */
  plainChecked?: true;
  /** Why the read-back could not confirm a value it found (shown-claim.ts; attached only
   *  with DISPLAY_FOUND_NOT_CONFIRMED=1, never stored or trusted from storage). */
  found?: FoundReason;
  /** A CONFLICTING fact's evidence pages, in order (the engine needs two pieces of
   *  evidence for it). Shown only with DISPLAY_CONFLICT_PAGES=1 (shown-claim.ts). */
  conflictPages?: number[];
  /** Yellow, "Found, not fully confirmed" (owner 2026-12-12, beta.1 lane L1): a
   *  couldn't-confirm value the engine checked like a verified one except its row's
   *  limitations cell. Re-confirmed on its page by the read-back gate on every surface, or
   *  dropped; shown on the card only, never as a value anywhere else. */
  yellow?: V2Yellow;
  evidenceId?: string;
}

/** The reasons a value may be shown "Found, not fully confirmed" (engine `FoundReason`). */
export type YellowReason = "governing_text_unverified" | "outside_reference";
export const YELLOW_REASONS: ReadonlySet<string> = new Set<YellowReason>(["governing_text_unverified", "outside_reference"]);

/** A yellow value: the engine's reading, why it is not verified, the printed words a reader
 *  proposed for the row's limitations cell (not confirmed for this row; null when none),
 *  and the conditions read with the value. */
export interface V2Yellow {
  reason: YellowReason;
  value: EngineValue;
  limitation: string | null;
  conditions?: string[];
  /** outside_reference only (lane X, flag DISPLAY_YELLOW_OUTSIDE_REFERENCE): the page of this
   *  PDF where the reference to the other document is printed, and its printed words. */
  referencePage?: number;
  reference?: string[];
}

/** One insurer or plan contact the engine proved from the printed words (D-070): its
 *  kind, the value as printed, its purpose, the printed sentence naming that purpose, and
 *  every page that prints it. Grouped by value on the contacts card. */
export interface V2Contact {
  kind: EngineContact["kind"];
  value: string;
  purpose: EngineContact["purpose"];
  /** The document's own sentence around the contact, or null. */
  purposeLabel: string | null;
  /** Every page that prints this contact, in document order (from its evidence). */
  pages: number[];
}

export interface V2Document {
  documentId: string;
  filename: string;
  pages: number;
  /** The plan levels the document prints as column headers, in document order (WP6);
   *  absent when it prints none. Each level is a plan of its own. */
  levels?: string[];
  facts: V2Fact[];
  /** Printed lines the engine could not settle: "check page N". */
  openItems: { page: number; state: string; line: string }[];
  /** The engine's category dictionary (used only to match wording and order rows). */
  categories: EngineCategory[];
  /** Categories with no fact here: first page printing their wording, or null. */
  categorySearch: Record<string, number | null>;
  /** The plan family's name (D-063). `fromDocument`: printed on `page` (the name is those
   *  printed words); otherwise no printed name was proven and the screen names the plan
   *  after its file. Absent in results saved before D-063 (the file name, as before). */
  family?: { name: string; fromDocument: boolean; page: number | null };
  /** What the document is (D-063); absent in results saved before D-063. */
  kind?: DocumentKind;
  /** Every page is an image with no text layer: nothing in it was read (D-063). */
  scanned?: boolean;
  /** Pages that are images with no text layer: not read (D-063). */
  scannedPages?: number[];
  /** The page that prints the SBC form's sentence that costs are after the deductible
   *  (`AFTER_DEDUCTIBLE`). Read from the page by the read-back gate, never from storage. */
  afterDeductiblePage?: number;
  /** Some checks the user consented to couldn't run (a provider refused, timed out or a
   *  cap was reached): what wasn't checked shows as "couldn't confirm" with its page. */
  checksIncomplete: boolean;
  /** The checks didn't run because the engine has no usable spend cap (D-053) or its paid
   *  budget or token allowance is used up (`evaluation_budget_reservation`,
   *  `evaluation_token_reservation`): the same
   *  "busy, try again later" state as the web's own daily cap, never a fact about the
   *  document. Absent = false. */
  checksBusy?: boolean;
  /** The insurer's and plan's contacts the document prints (D-070); empty when it prints
   *  none, absent in results saved before P5 (contacts were not read then). */
  contacts?: V2Contact[];
  /** The hidden-instruction check (D-090) when it flagged the document: no AI read it and
   *  every value is held; `reason` is the checker's words (plain text). Absent otherwise. */
  instructionsFlagged?: { reason: string; hiddenPages: number[] };
}

/** Engine `checks_incomplete_reasons` that mean "no paid call allowed by the spend cap"
 *  (engine D-053): shown like the web's spend cap refusal. */
export const SPEND_CAP_REASONS: ReadonlySet<string> = new Set([
  "spend_cap_not_set",
  "spend_cap_invalid",
  "spend_cap_zero_paid_call",
]);

/** Engine `checks_incomplete_reasons` that mean its paid-call budget is used up for now:
 *  the spend ledger (`evaluation_budget_reservation`, engine `pipeline._reserve`) or the
 *  token ledger (`evaluation_token_reservation`, `pipeline._reserve_tokens`; owner §4 #52)
 *  refused the reservation. Also "busy, try again later", never a document result. The
 *  per-document cost cap is not one of them. */
export const ENGINE_BUDGET_SPENT_REASONS: ReadonlySet<string> = new Set([
  "evaluation_budget_reservation",
  "evaluation_token_reservation",
]);

/** True when any reason is a spend-cap refusal or a used-up engine budget. */
export function spendCapRefused(reasons: readonly unknown[] | null | undefined): boolean {
  return (reasons ?? []).some(
    (r) => typeof r === "string" && (SPEND_CAP_REASONS.has(r) || ENGINE_BUDGET_SPENT_REASONS.has(r)),
  );
}

export { printedAmountCount };

const plainWords = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** True when the shown value holds the row's printed words whole: every amount with its
 *  own words, in printed order (spacing and letter case aside). One amount, an amount
 *  without its words, or words moved to another amount is not enough. */
export function carriesPrintedWords(printedText: string, shown: string): boolean {
  const printed = plainWords(printedText);
  return printed !== "" && plainWords(shown).includes(printed);
}

/** The state the screen shows: a verified fact whose printed words hold several amounts
 *  is couldn't confirm (evidence-core §6, owner 2026-12-05) unless `shown`, the value every
 *  surface shows (shown-value.ts), carries every amount with its words (owner 2026-12-07).
 *  "$50 per illness or injury" from "$25 Inside the USA (PPO Network) $50 Inside the USA
 *  $25 Outside the USA" does not: the reader cannot tell which amount it is. Only ever
 *  downgrades, never upgrades. */
export function shownState(state: EngineFact["state"], printedText: string, shown = ""): EngineFact["state"] {
  return state === "verified" && printedAmountCount(printedText) > 1 && !carriesPrintedWords(printedText, shown)
    ? "couldnt_confirm"
    : state;
}

/** The engine's yellow, carried as sent (the read-back gate re-confirms it before any
 *  surface shows it): couldn't confirm only, never held, a listed reason only. */
function yellowOf(fact: EngineFact, state: EngineFact["state"]): Pick<V2Fact, "yellow"> {
  const found = fact.found_not_confirmed;
  if (state !== "couldnt_confirm" || !found || fact.held_because?.length || !YELLOW_REASONS.has(found.reason)) return {};
  // the "depends on another document" kind only behind its own flag (off by default)
  if (found.reason === "outside_reference" && !displayFlags().outsideReference) return {};
  // and the other kinds behind theirs: yellow stays off (constitution II, D-159)
  if (found.reason !== "outside_reference" && !displayFlags().foundNotConfirmed) return {};
  const conditions = fact.semantics?.conditions ?? [];
  const outside = found.reason === "outside_reference" ? { referencePage: found.reference_page ?? undefined, reference: found.reference_words ?? [] } : {};
  return {
    yellow: {
      reason: found.reason as YellowReason,
      value: found.value as EngineValue,
      limitation: found.limitation_text ?? null,
      ...(conditions.length ? { conditions } : {}),
      ...outside,
    },
  };
}

export function toV2Documents(
  documents: SessionDocument[],
  extractions: Map<string, Extraction>,
): V2Document[] {
  return documents.flatMap((doc) => {
    const ex = extractions.get(doc.documentId);
    if (!ex) return [];
    const facts: V2Fact[] = [];
    for (const fact of ex.facts) {
      const printed = ex.printed?.[fact.id];
      const ev = fact.evidence?.[0];
      if (!printed || !ev) continue;
      const planLevel = levelName(ex, fact);
      const person = fact.qualifiers?.covered_person ?? "";
      const state = shownState(fact.state, printed.text, shownValue({ quote: printed.text, value: fact.value ?? null, column: printed.column_header ?? "" }));
      // the box of the very evidence item that gives the page (never another item's)
      const box = validBox(ev.bbox);
      const shown: V2Fact = {
        id: fact.id,
        label: fact.benefit_label,
        column: printed.column_header ?? "",
        ...(planLevel ? { planLevel } : {}),
        ...(person ? { person } : {}),
        ...(fact.qualifiers?.network_tier === "out_of_network" ? { outOfNetwork: true as const } : {}),
        state,
        quote: printed.text,
        page: ev.page,
        ...(box ? { box } : {}),
        categoryKey: fact.category_key ?? null,
        value: state === "verified" && fact.value ? fact.value : null,
        ...(state === "verified" && fact.semantics?.conditions?.length ? { conditions: fact.semantics.conditions } : {}),
        ...(state === "couldnt_confirm" && fact.held_because?.length ? { held: fact.held_because } : {}),
        ...(state === "conflicting" ? { conflictPages: (fact.evidence ?? []).map((e) => e.page) } : {}),
        ...yellowOf(fact, state),
      };
      // the judge checked this very line (D-093, D-095): the engine's line equals the rebuilt one
      const line = shownLine(shown);
      facts.push(line && ex.plain?.[fact.id] === line ? { ...shown, plainChecked: true } : shown);
    }
    return [
      {
        documentId: doc.documentId,
        filename: doc.filename,
        pages: ex.pages,
        ...(ex.plan_levels?.length ? { levels: ex.plan_levels.map((l) => l.name ?? "") } : {}),
        facts,
        openItems: (ex.open_items ?? []).map((i) => ({
          page: i.page,
          state: i.state,
          line: i.line ?? "",
        })),
        categories: ex.categories ?? [],
        categorySearch: (ex.category_search ?? {}) as Record<string, number | null>,
        // a spend-cap refusal means checks did not run: incomplete, and shown as "busy"
        checksIncomplete: ex.checks_incomplete === true || spendCapRefused(ex.checks_incomplete_reasons),
        ...(spendCapRefused(ex.checks_incomplete_reasons) ? { checksBusy: true } : {}),
        ...documentIdentity(ex),
        ...contactsOf(ex),
        ...(ex.instructions_check?.status === "flagged"
          ? {
              instructionsFlagged: {
                reason: ex.instructions_check.reason ?? "",
                hiddenPages: ex.instructions_check.hidden_pages ?? [],
              },
            }
          : {}),
      },
    ];
  });
}

/** The engine's contacts (D-070), each with the pages its evidence names. A contact with
 *  no evidence page is never carried (the engine refuses one; fail closed here too). */
function contactsOf(ex: Extraction): Pick<V2Document, "contacts"> {
  const contacts: V2Contact[] = [];
  for (const c of ex.contacts ?? []) {
    const pages = [...new Set((c.evidence ?? []).map((e) => e.page).filter((p) => Number.isInteger(p) && p >= 1 && p <= ex.pages))];
    if (!pages.length || !c.value) continue;
    contacts.push({ kind: c.kind, value: c.value, purpose: c.purpose, purposeLabel: c.purpose_label ?? null, pages });
  }
  // an empty list still says the document was read for contacts (results before P5: absent)
  return Array.isArray(ex.contacts) ? { contacts } : {};
}

/** The family name and document kind (D-063), only when the engine sent them: results
 *  saved before D-063 carry neither, and the screen then behaves as before. A name is from
 *  the document only with its printed evidence (the page the screen links to). */
function documentIdentity(ex: Extraction): Pick<V2Document, "family" | "kind" | "scanned" | "scannedPages"> {
  const out: Pick<V2Document, "family" | "kind" | "scanned" | "scannedPages"> = {};
  const fam = ex.plan_family;
  if (fam) {
    const page = fam.evidence?.[0]?.page ?? null;
    out.family =
      fam.name_source === "document" && page != null
        ? { name: fam.name, fromDocument: true, page }
        : { name: FAMILY_NOT_FROM_DOCUMENT, fromDocument: false, page: null };
  }
  const kind = ex.document_class;
  if (kind) {
    out.kind = kind.kind;
    out.scanned = kind.scanned === true;
    out.scannedPages = [...new Set(kind.scanned_pages ?? [])].sort((a, b) => a - b);
  }
  return out;
}

export interface EngineRun {
  table: ComparisonTable;
  documents: V2Document[];
  /** The engine's own extraction per document id: saved with the session so the
   *  comparison (POST /v1/compare) can be asked again for any selection of plans. */
  extractions: Record<string, Extraction>;
}

export async function runEngine(
  documents: SessionDocument[],
  readPdf: (documentId: string) => Uint8Array | undefined,
  options: EngineOptions = {},
): Promise<EngineRun> {
  const extractions = new Map<string, Extraction>();
  const pdfs = documents.map((doc) => {
    const pdf = readPdf(doc.documentId);
    if (!pdf) throw new EngineError(0, "PDF_NOT_AVAILABLE");
    return pdf;
  });
  // at most 5 documents per session: read them at the same time (model calls wait on
  // the provider), each under its own per-document cost cap in the engine
  const results = await Promise.all(documents.map((doc, i) => callEngine(pdfs[i], doc.documentId, options)));
  documents.forEach((doc, i) => extractions.set(doc.documentId, results[i]));
  return {
    table: toComparisonTable(documents, extractions),
    documents: toV2Documents(documents, extractions),
    extractions: Object.fromEntries(extractions),
  };
}

export async function extractViaEngine(
  documents: SessionDocument[],
  readPdf: (documentId: string) => Uint8Array | undefined,
): Promise<ComparisonTable> {
  return (await runEngine(documents, readPdf)).table;
}
