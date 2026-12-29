/**
 * The one adapter that feeds /demo. It returns the owner-approved demo's own data
 * (docs/v2/demo/data.py, as embedded in the BUNDLE of
 * docs/v2/demo/insurance-simplified-v2-demo.html) in exactly the demo's shape:
 * { CAT, DOCS, FACTS, PLANS }. Every plan, value and page in it is invented.
 *
 * The JSON is copied verbatim by `node scripts/extract-demo-bundle.mjs`. The shape
 * is checked once at load, so a broken copy fails loudly instead of rendering
 * wrong values.
 */
import type { DocumentKind, EngineValue, V2Contact, V2Document, V2Fact } from "@/app/lib/engine/client";
import { deductibleNote } from "@/app/lib/engine/deductible-note";
import { limitNote } from "@/app/lib/engine/limit-note";
import { planFamilyName } from "@/app/lib/engine/plan-family";
import { columnsOf, shownLine } from "@/app/lib/engine/plain-line";
import { IN_NETWORK_NOT_CONFIRMED, headlineOf, indianHealthOnly, type Headline } from "@/app/lib/engine/headline";
import { display, NOT_STATED_WORDS, shownValue } from "@/app/lib/engine/shown-value";
import { carried, FOUND_REASONS, foundReasonText, shownConditions, yellowLimitationText, yellowReasonText, yellowReferenceText } from "@/app/lib/engine/shown-claim";
import { validBox, type EvidenceBox } from "@/app/lib/pdf/evidence-box";
import { plansOfDocument, type CompareMarker, type CompareSection, type CompareView, type ImportanceGroup } from "@/app/lib/engine/compare-view";
import raw from "../data/demo-data.json";

/** 1 = Must know, 2 = Important, 3 = Good to know, 4 = Admin (engine comparison rows only). */
export type DemoTier = 1 | 2 | 3 | 4;
/** The Show filter: must know only, + important, everything (admin shows with everything). */
export type DemoCut = 1 | 2 | 3;
/** [tier, display name, general explanation] */
export type DemoCategory = [tier: DemoTier, name: string, explain: string];
/** v = Verified, x = Not covered, u = Couldn't confirm, k = Conflicting. */
export type DemoState = "v" | "x" | "u" | "k";
/**
 * The basis of an amount. "unstated": the amount is printed but no basis is (shown as
 * "basis not stated in document", never scored against a need; D-047).
 */
export type DemoBasis =
  | ""
  | "year"
  | "incident"
  | "visit"
  | "trip"
  | "day"
  | "stay"
  | "period"
  | "life"
  | "unstated";

export interface DemoFact {
  /** state */
  s: DemoState;
  /** display value */
  d: string;
  /** number used for scoring (0 when none) */
  n: number;
  /** basis of the amount */
  b: DemoBasis;
  /** the document's own wording */
  w: string;
  /** PDF page (1-based, physical) */
  p: number;
  /** plain-words explanation */
  pl: string;
  /** where to look on the page */
  look: string;
  /** Uploaded documents only: the engine's stored evidence box on page `p` (PDF points,
   *  top-left origin), when it sent one. The viewer highlights it; absent: "Look for ...".
   *  Never computed by the web, never in the demo's own data. */
  bx?: EvidenceBox;
  /** Uploaded documents only: the engine's value kind when VERIFIED ("amount", "percent",
   *  ...), else "". Absent in the demo's own data. Scoring compares a number only when
   *  the kind says it is one (see NEED_DEFS). */
  k?: string;
  /** Uploaded documents only: why a couldn't-confirm value is held, in words (D-090).
   *  Absent when there is nothing to explain. */
  h?: string;
  /** Uploaded documents only: the conditions shown with a VERIFIED value - every condition
   *  the engine verified with it that its printed words don't already carry
   *  (app/lib/engine/shown-claim.ts `shownConditions`). Never on another state. */
  c?: string[];
  /** Uploaded documents only: whether the deductible comes before this VERIFIED price, said as
   *  strongly as the document prints it (app/lib/engine/deductible-note.ts); on the yearly
   *  limit, what it leaves out (app/lib/engine/limit-note.ts). */
  dn?: string;
  /** Uploaded documents only (flag DISPLAY_FOUND_NOT_CONFIRMED): a couldn't-confirm value
   *  the read-back found but could not fully confirm, and why, in words. */
  r?: string;
  /** Uploaded documents only (flag DISPLAY_CONFLICT_PAGES): a conflicting value's pages. */
  cp?: number[];
  /** Uploaded documents only: a couldn't-confirm value shown on the card as "Found, not
   *  fully confirmed" (yellow, owner 2026-12-12) - never in a comparison cell, never scored
   *  (the fact stays `s: "u"`, `n: 0`). */
  y?: DemoYellow;
  /** Uploaded documents only: the in-network price wasn't confirmed (the headline says so)
   *  and this is what the document states out of network, with its conditions. Never scored:
   *  the fact stays `s: "u"`, `n: 0` (app/lib/engine/headline.ts). */
  o?: DemoOutOfNetwork;
}

export interface DemoOutOfNetwork {
  /** The value as shown, or "Not covered" / "couldn't confirm, check page N". */
  v: string;
  c?: string[];
}

/** A yellow value as the card shows it: the value, why it is not verified, the limitations
 *  words (or that there are none to show), and the conditions read with it. */
export interface DemoYellow {
  v: string;
  r: string;
  lim: string;
  c?: string[];
  /** outside_reference: the page where the reference to the other document is printed
   *  (the reason line's one-click page link). */
  rp?: number;
}

/** [kind, value, label, page] */
export type DemoContact = [kind: string, value: string, label: string, page: number];

/** One contact value of an uploaded document (D-070), with every purpose the document
 *  prints it for and every page that prints it. */
export interface LiveContact {
  kind: V2Contact["kind"];
  value: string;
  purposes: { purpose: V2Contact["purpose"]; label: string | null }[];
  pages: number[];
}

/** The engine's comparison of one row (D-070): never computed by the web. */
export interface DemoRowInfo {
  section: CompareSection;
  markers: CompareMarker[];
  group: ImportanceGroup;
}

export interface DemoDoc {
  id: string;
  file: string;
  family: string;
  type: string;
  pages: number;
  /** physical page minus printed page number */
  offset: number;
  levels: string[];
  plans: string[];
  initial: boolean;
  contacts: DemoContact[];
  /** Uploaded documents (D-063): where the family name comes from. "document": printed on
   *  `namePage`; "file": no printed name was proven, so the plan is named after its file.
   *  Absent for the demo's own data and results saved before D-063. */
  nameFrom?: "document" | "file";
  namePage?: number;
  /** Uploaded documents (D-063): what the document is; absent when not known. */
  kind?: DocumentKind;
  /** Every page is an image: nothing in it was read. */
  scanned?: boolean;
  /** Pages that are images and were not read. */
  scannedPages?: number[];
  /** The page printing that the table's costs are after the deductible. */
  afterDeductiblePage?: number;
  /** Uploaded documents: the contacts the engine proved (D-070), grouped by value; absent
   *  when contacts were not read (results saved before P5). */
  liveContacts?: LiveContact[];
  /** Uploaded documents: for a dictionary category, the first page where the engine's
   *  wording search found one of its wordings printed (Extraction.category_search; only
   *  pages found). Lets "Not scored" never say a document doesn't mention what it prints. */
  wording?: Record<string, number>;
}

/** The label shown for each document kind (D-063). */
export const KIND_LABEL: Record<DocumentKind, string> = {
  sbc: "Benefits summary (SBC)",
  international_student_plan: "International student plan",
  travel_medical_plan: "Travel medical plan",
  certificate_or_id_card: "Certificate / ID card",
  marketing_brochure: "Marketing brochure",
  unknown: "Unknown document type (read best effort)",
};

/** [docId, level] */
export type DemoPlanRef = [docId: string, level: string];

export interface DemoBundle {
  CAT: Record<string, DemoCategory>;
  DOCS: DemoDoc[];
  FACTS: Record<string, Partial<Record<string, DemoFact>>>;
  PLANS: Record<string, DemoPlanRef>;
  /** Uploaded documents compared by the engine: each row's section, markers and group.
   *  Absent for the demo's own data and for a single plan (the web's demo logic then). */
  ROWS?: Record<string, DemoRowInfo>;
}

const STATES = new Set(["v", "x", "u", "k"]);
const BASES = new Set(["", "year", "incident", "visit", "trip", "day", "stay", "period", "life", "unstated"]);

function fail(path: string, what: string): never {
  throw new Error(`demo bundle: ${path} ${what}`);
}
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, path: string): string => (typeof v === "string" ? v : fail(path, "must be a string"));
const num = (v: unknown, path: string): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fail(path, "must be a number");

/** Checks an unknown value against the demo's shape and returns it typed. */
export function parseDemoBundle(input: unknown): DemoBundle {
  if (!isObj(input)) fail("root", "must be an object");
  const { CAT, DOCS, FACTS, PLANS } = input;

  if (!isObj(CAT)) fail("CAT", "must be an object");
  for (const [k, c] of Object.entries(CAT)) {
    if (!Array.isArray(c) || c.length !== 3 || ![1, 2, 3, 4].includes(c[0] as number))
      fail(`CAT.${k}`, "must be [tier 1-4, name, explanation]");
    str(c[1], `CAT.${k}[1]`);
    str(c[2], `CAT.${k}[2]`);
  }

  if (!Array.isArray(DOCS) || DOCS.length === 0) fail("DOCS", "must be a non-empty array");
  DOCS.forEach((d, i) => {
    const at = `DOCS[${i}]`;
    if (!isObj(d)) fail(at, "must be an object");
    for (const f of ["id", "file", "family", "type"]) str(d[f], `${at}.${f}`);
    num(d.pages, `${at}.pages`);
    num(d.offset, `${at}.offset`);
    if (typeof d.initial !== "boolean") fail(`${at}.initial`, "must be a boolean");
    for (const f of ["levels", "plans"]) {
      const a = d[f];
      if (!Array.isArray(a) || a.length === 0) fail(`${at}.${f}`, "must be a non-empty array");
      a.forEach((x, j) => str(x, `${at}.${f}[${j}]`));
    }
    if (d.nameFrom !== undefined && d.nameFrom !== "document" && d.nameFrom !== "file")
      fail(`${at}.nameFrom`, "must be document or file");
    if (d.namePage !== undefined) num(d.namePage, `${at}.namePage`);
    if (d.nameFrom === "document" && d.namePage === undefined) fail(`${at}.namePage`, "is needed for a printed name");
    if (d.kind !== undefined && !(String(d.kind) in KIND_LABEL)) fail(`${at}.kind`, "is not a known kind");
    if (d.scanned !== undefined && typeof d.scanned !== "boolean") fail(`${at}.scanned`, "must be a boolean");
    if (d.afterDeductiblePage !== undefined) num(d.afterDeductiblePage, `${at}.afterDeductiblePage`);
    if (d.scannedPages !== undefined) {
      if (!Array.isArray(d.scannedPages)) fail(`${at}.scannedPages`, "must be an array");
      d.scannedPages.forEach((x, j) => num(x, `${at}.scannedPages[${j}]`));
    }
    if (d.wording !== undefined) {
      if (!isObj(d.wording)) fail(`${at}.wording`, "must be an object");
      for (const [k, x] of Object.entries(d.wording)) num(x, `${at}.wording.${k}`);
    }
    if (!Array.isArray(d.contacts)) fail(`${at}.contacts`, "must be an array");
    d.contacts.forEach((c, j) => {
      if (!Array.isArray(c) || c.length !== 4) fail(`${at}.contacts[${j}]`, "must be [kind, value, label, page]");
      str(c[0], `${at}.contacts[${j}][0]`);
      str(c[1], `${at}.contacts[${j}][1]`);
      str(c[2], `${at}.contacts[${j}][2]`);
      num(c[3], `${at}.contacts[${j}][3]`);
    });
  });
  const docIds = new Set(DOCS.map((d) => (d as DemoDoc).id));

  if (!isObj(PLANS)) fail("PLANS", "must be an object");
  for (const [id, ref] of Object.entries(PLANS)) {
    if (!Array.isArray(ref) || ref.length !== 2) fail(`PLANS.${id}`, "must be [docId, level]");
    if (!docIds.has(str(ref[0], `PLANS.${id}[0]`))) fail(`PLANS.${id}[0]`, "names an unknown document");
    str(ref[1], `PLANS.${id}[1]`);
  }
  for (const d of DOCS as DemoDoc[])
    for (const p of d.plans) if (!(p in PLANS)) fail(`DOCS.${d.id}.plans`, `names unknown plan ${p}`);

  if (!isObj(FACTS)) fail("FACTS", "must be an object");
  for (const [id, facts] of Object.entries(FACTS)) {
    if (!(id in PLANS)) fail(`FACTS.${id}`, "names an unknown plan");
    if (!isObj(facts)) fail(`FACTS.${id}`, "must be an object");
    for (const [k, f] of Object.entries(facts)) {
      const at = `FACTS.${id}.${k}`;
      if (!(k in CAT)) fail(at, "names an unknown category");
      if (!isObj(f)) fail(at, "must be an object");
      if (!STATES.has(f.s as string)) fail(`${at}.s`, "must be v, x, u or k");
      if (!BASES.has(f.b as string)) fail(`${at}.b`, "has an unknown basis");
      for (const x of ["d", "w", "pl", "look"]) str(f[x], `${at}.${x}`);
      if (f.k !== undefined) str(f.k, `${at}.k`);
      if (f.h !== undefined) str(f.h, `${at}.h`);
      if (f.c !== undefined) {
        if (!Array.isArray(f.c) || f.s !== "v") fail(`${at}.c`, "must be a list, on a verified value only");
        f.c.forEach((x, j) => str(x, `${at}.c[${j}]`));
      }
      if (f.dn !== undefined && (f.s !== "v" || !str(f.dn, `${at}.dn`))) fail(`${at}.dn`, "must be words, on a verified value only");
      if (f.r !== undefined && (f.s !== "u" || !str(f.r, `${at}.r`))) fail(`${at}.r`, "must be words, on a couldn't-confirm value only");
      if (f.cp !== undefined) {
        if (!Array.isArray(f.cp) || f.cp.length < 2 || f.s !== "k") fail(`${at}.cp`, "must be two or more pages, on a conflicting value only");
        f.cp.forEach((x, j) => num(x, `${at}.cp[${j}]`));
      }
      if (f.o !== undefined) {
        if (!isObj(f.o) || f.s !== "u" || !str(f.o.v, `${at}.o.v`)) fail(`${at}.o`, "must be words, on a couldn't-confirm value only");
        if (f.o.c !== undefined) {
          if (!Array.isArray(f.o.c)) fail(`${at}.o.c`, "must be a list");
          f.o.c.forEach((x, j) => str(x, `${at}.o.c[${j}]`));
        }
      }
      if (f.bx !== undefined && !validBox(f.bx)) fail(`${at}.bx`, "must be an ordered box {x0,y0,x1,y1}");
      num(f.n, `${at}.n`);
      num(f.p, `${at}.p`);
    }
  }
  for (const id of Object.keys(PLANS)) if (!(id in FACTS)) fail(`FACTS`, `has no entry for plan ${id}`);

  const { ROWS } = input;
  if (ROWS !== undefined) {
    if (!isObj(ROWS)) fail("ROWS", "must be an object");
    for (const k of Object.keys(CAT)) if (!isObj(ROWS[k])) fail(`ROWS.${k}`, "is missing");
    for (const [k, r] of Object.entries(ROWS)) {
      if (!(k in CAT) || !isObj(r)) fail(`ROWS.${k}`, "names an unknown row");
      if (!["in_all", "in_some", "only_one"].includes(r.section as string)) fail(`ROWS.${k}.section`, "is unknown");
      if (!["must_know", "important", "good_to_know", "admin"].includes(r.group as string)) fail(`ROWS.${k}.group`, "is unknown");
      if (!Array.isArray(r.markers) || r.markers.some((m) => m !== "differs" && m !== "different_basis"))
        fail(`ROWS.${k}.markers`, "must be differs / different_basis");
    }
  }

  return input as unknown as DemoBundle;
}

let cached: DemoBundle | null = null;

/** The demo's data: { CAT, DOCS, FACTS, PLANS }. */
export function loadDemoBundle(): DemoBundle {
  cached ??= parseDemoBundle(raw);
  return cached;
}

/* ------------------------------------------------------------------ real engine results */


const STATE: Partial<Record<V2Fact["state"], DemoState>> = {
  verified: "v",
  not_covered: "x",
  couldnt_confirm: "u",
  conflicting: "k",
  // not_mentioned is never a cell value: absence is decided below, never "Not covered"
};
const RANK: Record<DemoState, number> = { v: 0, x: 1, k: 2, u: 3 };
// every basis the engine can verify has its own value: a basis is never dropped, so an
// amount on one basis is never scored against a need on another (D-047)
const BASIS: Partial<Record<EngineValue["basis"], DemoBasis>> = {
  per_year: "year",
  per_incident: "incident",
  per_visit: "visit",
  per_trip: "trip",
  per_day: "day",
  per_admission: "stay",
  per_period_of_coverage: "period",
  lifetime: "life",
  not_stated: "unstated",
};
export { NOT_STATED_WORDS };
/** The single plan "level" of an uploaded document that prints no plan levels. */
export const ENGINE_LEVEL = "Plan";

/** The line shown (owner charter 2026-12-09, D-093, D-095): the explaining sentence or the
 *  template, only when the engine's judge confirmed this exact line keeps the printed
 *  words' meaning. A line that failed,
 *  or was never checked, is never shown: the fact keeps its printed words and page link. */
export function plainLine(f: V2Fact): string {
  return f.plainChecked === true ? shownLine(f) : "";
}

/** Why a couldn't-confirm value is held, in words (D-090), or "" when the engine gave no
 *  reason to show. The checker's reason is a model's words about the document: shown as
 *  plain text, quoted, never as an instruction or a value. */
export function heldLine(f: Pick<V2Fact, "held">, flagged?: V2Document["instructionsFlagged"]): string {
  const held = f.held ?? [];
  if (held.includes("instructions_in_document")) {
    // A check that failed is ours: it must never read as something the document says (rule VIII).
    if (!flagged?.reason || flagged.reason === "instructions_check_failed")
      return "Held back: a safety check couldn't finish. Something went wrong on our side, so no AI read this document. Please try again later.";
    const why = ` The check said: “${flagged.reason}”`;
    return `Held back: this document contains text that looks like instructions to an AI, so no AI read it.${why}`;
  }
  if (held.includes("hidden_text"))
    return "Held back: the printed words here include text that is invisible on the page.";
  return "";
}

function factOf(f: V2Fact, s: DemoState, flagged?: V2Document["instructionsFlagged"], doc?: V2Document): DemoFact {
  const column = columnsOf(f);
  const look = column ? `Row ${f.label} · Column ${column}` : `Row ${f.label}`;
  // the engine's box of these printed words on this page, only when it sent one
  const box = validBox(f.box);
  const bx = box ? { bx: box } : {};
  const conditions = shownConditions(f);
  if (s === "v" && f.value) {
    const dn = doc ? deductibleNote(f, doc) || limitNote(f, doc) : "";
    // basis not stated: the printed words as they stand ("Up to $300 not subject to
    // deductible"), then the note - never a guessed basis (shown-value.ts)
    return {
      s,
      d: shownValue(f),
      n: f.value.number == null ? 0 : Number(f.value.number),
      b: BASIS[f.value.basis] ?? "",
      w: f.quote,
      p: f.page,
      // rebuilt from the verified value now, never a saved sentence (owner #38-1)
      pl: plainLine(f),
      look,
      ...bx,
      k: f.value.kind,
      // the conditions travel with the value (shown-claim.ts): card, comparison and chat
      ...(conditions.length ? { c: conditions } : {}),
      ...(dn ? { dn } : {}),
    };
  }
  const h = s === "u" ? heldLine(f, flagged) : "";
  // flagged slots: attached by the read-back only when their flag is on (shown-claim.ts)
  const r = s === "u" && !h && f.found && FOUND_REASONS.has(f.found) ? foundReasonText(f.found, f.page) : "";
  const cp = s === "k" && Array.isArray(f.conflictPages) && f.conflictPages.length >= 2 ? f.conflictPages : null;
  const y = s === "u" && !h && f.yellow ? yellowOf(f, f.yellow) : null;
  return {
    s,
    d: s === "x" ? "Not covered" : `Check page ${f.page}`,
    n: 0,
    b: "",
    w: f.quote,
    p: f.page,
    pl: "",
    look,
    ...bx,
    k: "",
    ...(h ? { h } : {}),
    ...(r ? { r } : {}),
    ...(cp ? { cp } : {}),
    ...(y ? { y } : {}),
  };
}

/** A row's cell from its headline fact (headline.ts): the fact itself, or "In-network price
 *  not confirmed" with the out-of-network fact named under it. */
function headlineFact({ fact, out }: Headline<V2Fact>, flagged?: V2Document["instructionsFlagged"], doc?: V2Document): DemoFact {
  if (!out && indianHealthOnly(fact)) {
    const only = factOf(fact, "u", flagged);
    return { s: "u", d: IN_NETWORK_NOT_CONFIRMED, n: 0, b: "", w: "", p: only.p, pl: "", look: only.look, ...(only.bx ? { bx: only.bx } : {}), k: "" };
  }
  if (!out) return factOf(fact, STATE[fact.state] as DemoState, flagged, doc);
  const shown = factOf(out, STATE[out.state] as DemoState, flagged);
  const o: DemoOutOfNetwork = {
    v: shown.s === "v" || shown.s === "x" ? shown.d : `couldn't confirm, check page ${out.page}`,
    ...(shown.c ? { c: shown.c } : {}),
  };
  // by id: over the network the two are separate copies
  if (fact.id !== out.id) return { ...factOf(fact, "u", flagged), d: IN_NETWORK_NOT_CONFIRMED, o };
  // no other fact: the page and column to look at are the out-of-network one's
  return { s: "u", d: IN_NETWORK_NOT_CONFIRMED, n: 0, b: "", w: "", p: shown.p, pl: "", look: shown.look, ...(shown.bx ? { bx: shown.bx } : {}), k: "", o };
}

function yellowOf(f: V2Fact, y: NonNullable<V2Fact["yellow"]>): DemoYellow {
  const conditions = (y.conditions ?? []).map((c) => c.replace(/\s+/g, " ").trim()).filter((c) => c && !carried(c, f.quote));
  const outside = y.reason === "outside_reference" && y.referencePage ? y.referencePage : 0;
  return {
    v: shownValue({ quote: f.quote, value: y.value, column: f.column, planLevel: f.planLevel, person: f.person }),
    r: yellowReasonText(y.reason, outside || undefined),
    lim: outside ? yellowReferenceText(y.reference ?? []) : yellowLimitationText(y.limitation, f.page),
    ...(conditions.length ? { c: [...new Set(conditions)] } : {}),
    ...(outside ? { rp: outside } : {}),
  };
}

/** The family name, kind and scanned pages of one uploaded document (D-063). The name is
 *  the document's printed name, linked to its page; with no printed name proven, "Plan in
 *  <file name>" (labelled on screen as not printed in the document). Results saved before
 *  D-063 carry none of this: the name comes from the file, as before, and no kind is shown. */
function identity(d: V2Document): Pick<DemoDoc, "family" | "type" | "nameFrom" | "namePage" | "kind" | "scanned" | "scannedPages" | "afterDeductiblePage"> {
  // one rule for the screen and the chat (app/lib/engine/plan-family.ts)
  const fam = planFamilyName(d);
  const named =
    fam.from === "document"
      ? { family: fam.name, nameFrom: "document" as const, namePage: fam.page }
      : fam.from === "file"
        ? { family: fam.name, nameFrom: "file" as const }
        : { family: fam.name };
  return {
    ...named,
    type: d.kind ? KIND_LABEL[d.kind] : "Uploaded document",
    ...(d.kind ? { kind: d.kind } : {}),
    ...(d.scanned ? { scanned: true } : {}),
    ...(d.scannedPages?.length ? { scannedPages: d.scannedPages } : {}),
    ...(d.afterDeductiblePage ? { afterDeductiblePage: d.afterDeductiblePage } : {}),
  };
}

/** The plans of one uploaded document: one per printed plan level (in document order),
 *  else the document itself (the same ids the comparison request uses). */
function plansOf(doc: V2Document): { id: string; level: string }[] {
  return plansOfDocument(doc).map((p) => ({ id: p.id, level: p.level ?? ENGINE_LEVEL }));
}

const KEYPAD = "22233344455566677778889999";
/** Comparison form of a contact value, to group one value printed in several places:
 *  phone digits (keypad letters as digits, a leading country 1 dropped), anything else
 *  letters and digits only. */
function contactKey(c: V2Contact): string {
  if (c.kind === "phone") {
    const d = c.value
      .toUpperCase()
      .replace(/[A-Z]/g, (ch) => KEYPAD[ch.charCodeAt(0) - 65])
      .replace(/\D/g, "");
    return `phone:${d.length === 11 && d.startsWith("1") ? d.slice(1) : d}`;
  }
  const v = c.kind === "website" ? c.value.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "") : c.value.toLowerCase();
  return `${c.kind}:${v.replace(/[^a-z0-9@]/g, "")}`;
}

/** The engine's contacts grouped by value (D-070): one line per value, its purposes in the
 *  document's order, and every page that prints it. */
export function groupContacts(contacts: readonly V2Contact[] | undefined): LiveContact[] {
  const out = new Map<string, LiveContact>();
  for (const c of contacts ?? []) {
    const key = contactKey(c);
    const g = out.get(key) ?? { kind: c.kind, value: c.value, purposes: [], pages: [] };
    if (!g.purposes.some((p) => p.purpose === c.purpose)) g.purposes.push({ purpose: c.purpose, label: c.purposeLabel });
    g.pages = [...new Set([...g.pages, ...c.pages])].sort((a, b) => a - b);
    out.set(key, g);
  }
  return [...out.values()];
}

/**
 * The real engine results of the uploaded session as { CAT, DOCS, FACTS, PLANS }, in the
 * demo's exact shape. A document that prints plan levels as table columns gives one plan
 * per level (WP6; levels count as plans, D-033): a value the engine bound to a level's
 * column goes to that plan only, a shared value to every level of its document.
 *
 * - categories: the engine's dictionary (synonym matches only); a fact the engine did not
 *   map - a second fact in a category this plan already fills, or a value under a person
 *   column (Student, Spouse ...) - becomes a plan-specific row in the document's own words
 *   with its printed columns (tier 3, no general explanation);
 * - a category another plan states but this one has no fact for: "Couldn't confirm -
 *   check page N" when the engine's wording search found it printed on page N, else
 *   absent ("Not mentioned", wording searched). Never "Not covered".
 */
export function bundleFromEngine(docs: V2Document[]): DemoBundle {
  const dictionary = new Map(
    docs.flatMap((d) => d.categories).map((c) => [c.key, c] as const),
  );
  const facts: Record<string, Partial<Record<string, DemoFact>>> = {};
  const plans: Record<string, DemoPlanRef> = {};
  const own = new Map<string, DemoCategory>();
  const used = new Set<string>();
  for (const doc of docs) {
    const id = doc.documentId;
    const ranked = doc.facts
      .map((f, i) => ({ f, i, s: STATE[f.state] }))
      .filter((x): x is { f: V2Fact; i: number; s: DemoState } => x.s !== undefined)
      .sort((a, b) => RANK[a.s] - RANK[b.s] || a.i - b.i);
    for (const plan of plansOf(doc)) {
      plans[plan.id] = [id, plan.level];
      const mine: Partial<Record<string, DemoFact>> = (facts[plan.id] = {});
      // a shared value belongs to every level; a level's value to that level only
      const here = ranked.filter((x) => !x.f.planLevel || x.f.planLevel === plan.level);
      const groups = new Map<string, V2Fact[]>();
      for (const { f } of here)
        if (f.categoryKey && dictionary.has(f.categoryKey) && !f.person)
          groups.set(f.categoryKey, [...(groups.get(f.categoryKey) ?? []), f]);
      const taken = new Set<V2Fact>();
      for (const [key, group] of groups) {
        const h = headlineOf(group)!;
        mine[key] = headlineFact(h, doc.instructionsFlagged, doc);
        used.add(key);
        // an out-of-network or Indian Health Care Provider fact keeps a row of its own, as it does beside a confirmed one
        if (h.fact !== h.out && !indianHealthOnly(h.fact)) taken.add(h.fact);
      }
      const extra = here.filter((x) => !taken.has(x.f));
      for (const { f, s, i } of extra.sort((a, b) => a.i - b.i)) {
        // one row per printed fact of the document (its index), shared by its levels
        const key = `p:${id}:${i}`;
        const columns = [f.column, f.person].filter(Boolean).join(" · ");
        own.set(key, [3, columns ? `${f.label} (${columns})` : f.label, ""]);
        mine[key] = factOf(f, s, doc.instructionsFlagged, doc);
      }
    }
  }
  for (const doc of docs) {
    for (const plan of plansOf(doc)) {
      const mine = facts[plan.id];
      for (const key of used) {
        const page = doc.categorySearch[key];
        if (mine[key] || page == null) continue;
        mine[key] = { s: "u", d: `Check page ${page}`, n: 0, b: "", w: "", p: page, pl: "", look: "", k: "" };
      }
    }
  }
  const cat: Record<string, DemoCategory> = {};
  for (const c of [...dictionary.values()]
    .filter((c) => used.has(c.key))
    .sort((a, b) => a.tier - b.tier || a.order - b.order))
    cat[c.key] = [c.tier as DemoTier, c.name, c.explain];
  for (const [key, entry] of own) cat[key] = entry;
  return parseDemoBundle({
    CAT: cat,
    DOCS: docs.map((d) => ({
      id: d.documentId,
      file: d.filename,
      ...identity(d),
      pages: d.pages,
      offset: 0,
      levels: plansOf(d).map((p) => p.level),
      plans: plansOf(d).map((p) => p.id),
      initial: true,
      contacts: [],
      // contacts read (D-070): grouped by value; absent for results saved before P5
      ...(d.contacts ? { liveContacts: groupContacts(d.contacts) } : {}),
      wording: Object.fromEntries(
        Object.entries(d.categorySearch).filter((e): e is [string, number] => typeof e[1] === "number"),
      ),
    })),
    FACTS: facts,
    PLANS: plans,
  });
}

/** Importance group -> the screen's tier (D-070; admin shows with "Everything"). */
const GROUP_TIER: Record<ImportanceGroup, DemoTier> = { must_know: 1, important: 2, good_to_know: 3, admin: 4 };

/**
 * The engine's comparison of the selected plans (POST /v1/compare via /api/compare) in the
 * demo's shape: one row per engine row (its label, group and explanation), each plan's cell
 * as the engine decided it - a confirmed fact, "couldn't confirm - check page N", or
 * absent = "not mentioned in this document" (only where the engine said so) - and ROWS
 * carrying each row's section and markers. Documents and plans are the session's own
 * (`bundleFromEngine`), so names, headers and contacts are the same as the base screen.
 */
/** The hidden-instruction flag of the document a fact belongs to (D-090). */
function flaggedOf(docs: V2Document[], factId: string): V2Document["instructionsFlagged"] {
  return docs.find((d) => d.facts.some((f) => f.id === factId))?.instructionsFlagged;
}

export function bundleFromComparison(docs: V2Document[], view: CompareView): DemoBundle {
  const base = bundleFromEngine(docs);
  const cat: Record<string, DemoCategory> = {};
  const rows: Record<string, DemoRowInfo> = {};
  const facts: Record<string, Partial<Record<string, DemoFact>>> = {};
  for (const id of Object.keys(base.PLANS)) facts[id] = {};
  for (const row of view.rows) {
    cat[row.key] = [GROUP_TIER[row.group], row.label, row.explain];
    rows[row.key] = { section: row.section, markers: row.markers, group: row.group };
    for (const [planId, cell] of Object.entries(row.cells)) {
      const mine = facts[planId];
      if (!mine) fail(`comparison.${row.key}`, `names unknown plan ${planId}`);
      if (cell.kind === "not_mentioned") continue;
      const s = cell.kind === "fact" ? STATE[cell.fact.state] : undefined;
      const page = cell.kind === "fact" ? cell.fact.page : cell.page;
      mine[row.key] =
        cell.kind === "fact" && s
          ? headlineFact({ fact: cell.fact, out: cell.out }, flaggedOf(docs, cell.fact.id), docs.find((d) => d.documentId === base.PLANS[planId]?.[0]))
          : { s: "u", d: `Check page ${page}`, n: 0, b: "", w: "", p: page, pl: "", look: "", k: "" };
    }
  }
  return parseDemoBundle({ CAT: cat, DOCS: base.DOCS, FACTS: facts, PLANS: base.PLANS, ROWS: rows });
}
