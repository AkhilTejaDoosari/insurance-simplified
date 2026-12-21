/**
 * Pure logic of the /demo screens, ported 1:1 from the owner-approved demo
 * (docs/v2/demo/template.html). Nothing here touches the DOM, so it is unit-tested.
 */
import { ENGINE_LEVEL } from "./demo-adapter";
import type { DemoBasis, DemoBundle, DemoCut, DemoFact, DemoState, DemoTier, LiveContact } from "./demo-adapter";
import { printedAmountCount } from "@/app/lib/engine/shown-value";
import { conditionsText } from "@/app/lib/engine/shown-claim";

export const BL: Record<string, string> = {
  year: "per year",
  incident: "per illness or injury",
  visit: "per visit",
  trip: "per trip",
  day: "per day",
  stay: "per hospital stay",
  period: "per period of coverage",
  life: "for life",
  unstated: "basis not stated in document",
};
export const LB: Record<DemoState, string> = {
  v: "Verified",
  x: "Not covered",
  u: "Couldn't confirm",
  k: "Conflicting",
};
/** What the page link under a value says, by state: only a confirmed value is there to
 *  "see"; the others are for the reader to check, and never imply proof (owner 2026-12-20). */
export const PROOF: Record<DemoState, string> = {
  v: "See it in the PDF",
  x: "See it in the PDF",
  u: "Check it in the PDF",
  k: "Check it in the PDF",
};
export const GN: Record<DemoTier, string> = { 1: "Must know", 2: "Important", 3: "Good to know", 4: "Admin" };
export const CUTN: Record<DemoCut, string> = {
  1: "Must know only",
  2: "Must know + important",
  3: "Everything",
};
/** The Show filter's choices. */
export const TIERS: DemoCut[] = [1, 2, 3];
/** Importance groups in screen order; admin (engine comparison rows only) comes last. */
export const GROUP_TIERS: DemoTier[] = [1, 2, 3, 4];
/** A group is shown under a Show choice: up to it, and admin only with "Everything". */
export const inCut = (t: DemoTier, cut: DemoCut): boolean => cut >= 3 || t <= cut;
/** The words for an engine contact purpose (D-070). */
export const PURPOSE: Record<LiveContact["purposes"][number]["purpose"], string> = {
  customer_service: "Customer service",
  claims: "Claims",
  pre_approval: "Pre-approval",
  emergency_assistance: "Emergency help",
  other: "Other",
};
export const CONTACT_KIND: Record<LiveContact["kind"], string> = {
  phone: "Phone",
  email: "Email",
  website: "Website",
  mailing_address: "Mailing address",
};
/** Which email address an email draft is addressed to: the plan's customer service first. */
const EMAIL_ORDER = ["customer_service", "claims", "other", "pre_approval", "emergency_assistance"];
export const MAX_DOCS = 5;

export const money = (n: number): string => "$" + Math.round(n).toLocaleString("en-US");

/** A verified value as one line of words, with the conditions it travels with
 *  (shown-claim.ts): "$40 per visit (limited to 12 visits per Policy Year)". */
export const shownWithConditions = (c: DemoFact): string =>
  c.c?.length ? `${c.d} (${conditionsText(c.c)})` : c.d;

/* ---------- needs ---------- */

export interface NeedDef {
  k: string;
  l: string;
  b?: DemoBasis;
  /** true met, false missed, null: the value can't be compared (scored as not met). */
  test: (c: DemoFact, threshold: number | null) => boolean | null;
}
export interface NeedState {
  on: boolean;
  must: boolean;
  th: number | null;
}
/** An uploaded document's value is compared as a number only when the engine read it as
 *  an amount (the demo's own data has no kind: compared as the demo does), and never when
 *  its printed words hold several amounts: the number is one of them, and the shown value
 *  (the printed words whole, D-083 narrowing) does not say which is compared. */
const amount = (c: DemoFact) => c.k === undefined || (c.k === "amount" && printedAmountCount(c.w) <= 1);
export const NEED_DEFS: NeedDef[] = [
  { k: "oop", l: "Yearly max at most", b: "year", test: (c, t) => (amount(c) ? c.n <= (t ?? 0) : null) },
  // "no per-visit cap" is not something one printed value can prove: uploaded documents
  // are never scored as meeting it from the value alone
  { k: "er", l: "ER with no per-visit cap", test: (c) => (c.k === undefined ? c.n == 1 : null) },
  // a verified value in this category (a waiting period, a limit) is not proof of cover:
  // uploaded documents are never scored as meeting it from the value alone (the engine
  // never verifies a "covered" reading, D-061)
  { k: "pre", l: "Condition I had before covered", test: (c) => (c.k === undefined ? c.s == "v" : null) },
  { k: "ded", l: "Deductible per year at most", b: "year", test: (c, t) => (amount(c) ? c.n <= (t ?? 0) : null) },
  { k: "evac", l: "Evacuation at least", test: (c, t) => (amount(c) ? c.n >= (t ?? 0) : null) },
];
export const initialNeeds = (): NeedState[] => [
  { on: true, must: true, th: 5000 },
  { on: true, must: true, th: null },
  { on: true, must: true, th: null },
  { on: true, must: false, th: 500 },
  { on: true, must: false, th: 100000 },
];
/** The needs editor's starting state: the presets above, none chosen yet. Presets the user
 *  never chose are not their needs, so nothing is scored until they turn one on
 *  (owner 2026-12-04). */
export const unsetNeeds = (): NeedState[] => initialNeeds().map((n) => ({ ...n, on: false }));
/** "Needs set": the user has turned at least one need on in the needs editor. */
export const needsSet = (needs: NeedState[]) => needs.some((n) => n.on);
/** The needs a sample comparison (POST /api/sample, D-081) opens with, so its match score
 *  shows on first view (owner 2026-12-04): the three amount needs - the only presets an
 *  uploaded document's verified value can ever meet (ER cap and pre-existing cover are never
 *  met from a value alone, see NEED_DEFS). Presets (thresholds, must-have) unchanged; the
 *  scoring is the same as for any needs the user sets. */
export const SAMPLE_NEED_KEYS = ["oop", "ded", "evac"] as const;
export const sampleNeeds = (): NeedState[] =>
  initialNeeds().map((n, i) => ({ ...n, on: (SAMPLE_NEED_KEYS as readonly string[]).includes(NEED_DEFS[i].k) }));
/** A need's short name for the "Based on" line. */
export const NEED_SHORT: Record<string, string> = {
  oop: "yearly max",
  er: "ER with no per-visit cap",
  pre: "condition I had before",
  ded: "deductible",
  evac: "evacuation",
};
/** The needs turned on, by short name, joined naturally: "yearly max, deductible and evacuation". */
export function needsInWords(needs: NeedState[]): string {
  const on = NEED_DEFS.filter((_, i) => needs[i]?.on).map((nd) => NEED_SHORT[nd.k]);
  return on.length > 1 ? `${on.slice(0, -1).join(", ")} and ${on[on.length - 1]}` : (on[0] ?? "");
}
/** A need's label inside a sentence: "condition I had before covered", "ER with …". */
const inSentence = (l: string) => (/^[A-Z][a-z]/.test(l) ? l[0].toLowerCase() + l.slice(1) : l);

/* ---------- the model ---------- */

export type BreakdownMark = "met" | "missed" | "unknown" | "basis";
export interface BreakdownLine {
  mark: BreakdownMark;
  text: string;
}
export interface Score {
  p: number;
  unk: number;
  miss: string[];
  li: BreakdownLine[];
}
/** How many needs turned on were scored for a plan (met or missed from a verified value),
 *  and the must-haves that could not be scored there (owner charter 2026-12-09). */
export interface NeedsScored {
  asked: number;
  scored: number;
  mustUnchecked: string[];
}
/** True when no need could be scored for this plan: every need on is unknown (not
 *  mentioned, couldn't confirm) or not comparable. The gauge then shows "—", never 0%: 0%
 *  only when needs were scored and missed (owner 2026-12-05). */
export const nothingScored = (s: Pick<Score, "li">): boolean => !s.li.some((l) => l.mark === "met" || l.mark === "missed");

export interface FamilyGroup {
  f: string;
  ids: string[];
}
export interface WhatIfRow {
  id: string;
  fact: DemoFact | undefined;
  how: string;
  amount: number;
}
export interface ContactCard {
  docId: string;
  family: string;
  /** The selected levels of this document, in column order. */
  levels: string[];
  contacts: { label: string; value: string; kind: string; page: number }[];
  /** Uploaded documents: the engine's contacts grouped by value (D-070). */
  groups: LiveContact[];
  /** Uploaded documents: false for results read before contacts were read (P5). */
  contactsRead: boolean;
  questions: string[];
  email: string | null;
  questionsHref: string | null;
  requestHref: string | null;
}
export interface FilterSummary {
  cutLabel: string;
  shown: number;
  total: number;
  hidden: string;
}
export interface ComparisonSections {
  all: string[];
  some: string[];
  one: string[];
}
export interface ReadingStats {
  n: number;
  u: number;
  k: number;
}

export function demoModel(B: DemoBundle) {
  const { CAT, DOCS, FACTS, PLANS, ROWS } = B;
  const KEYS = Object.keys(CAT);
  const tier = (k: string): DemoTier => CAT[k][0];
  const docById = (id: string) => {
    const d = DOCS.find((x) => x.id == id);
    if (!d) throw new Error(`unknown demo document ${id}`);
    return d;
  };
  const docOf = (id: string) => docById(PLANS[id][0]);
  // "State Health Plan: Savings Plan", never "... Savings Plan Plan": the placeholder level of
  // a document that prints none adds nothing to a name that already ends in "Plan"
  const nm = (id: string) => {
    const { family } = docOf(id);
    return PLANS[id][1] === ENGINE_LEVEL && /\bplan$/i.test(family) ? family : family + " " + PLANS[id][1];
  };
  const lv = (id: string) => PLANS[id][1];
  const F = (id: string, k: string): DemoFact | undefined => FACTS[id]?.[k];
  const printed = (id: string, p: number): number | null => {
    const d = docOf(id);
    return p > d.offset ? p - d.offset : null;
  };
  const pageLabel = (id: string, p: number) => {
    const pp = printed(id, p);
    return "Page " + p + (pp && pp != p ? " (printed " + pp + ")" : "");
  };
  const loadedPlans = (order: string[], loaded: string[]) => order.filter((id) => loaded.includes(PLANS[id][0]));
  const selectedPlans = (order: string[], loaded: string[], sel: ReadonlySet<string>) =>
    loadedPlans(order, loaded).filter((id) => sel.has(id));
  const mentioned = (k: string, ids: string[]) => ids.filter((i) => F(i, k));

  function score(id: string, ids: string[], needs: NeedState[]): Score {
    let tot = 0;
    let got = 0;
    const unk: string[] = [];
    const miss: string[] = [];
    const li: BreakdownLine[] = [];
    NEED_DEFS.forEach((nd, i) => {
      const st = needs[i];
      if (!st.on || !mentioned(nd.k, ids).length) return;
      const c = F(id, nd.k);
      const w = st.must ? 3 : 1;
      const lab = nd.l + (st.th != null ? " " + money(st.th) : "");
      if (!c) {
        tot += w;
        unk.push(lab);
        li.push({ mark: "unknown", text: lab + " — not mentioned" });
        return;
      }
      if (c.s == "u" || c.s == "k") {
        tot += w;
        unk.push(lab);
        li.push({ mark: "unknown", text: lab + " — " + LB[c.s] });
        return;
      }
      if (c.s == "x") {
        // Not covered never meets a need, whatever the threshold
        tot += w;
        li.push({ mark: "missed", text: lab + " — " + c.d });
        if (st.must) miss.push(nd.l);
        return;
      }
      if (nd.b && c.b == "unstated") {
        li.push({ mark: "basis", text: lab + " — " + BL.unstated + ", not scored" });
        return;
      }
      if (nd.b && c.b && c.b != nd.b) {
        li.push({ mark: "basis", text: lab + " — different basis (" + BL[c.b] + "), not scored" });
        return;
      }
      if (nd.b && !c.b && c.k !== undefined) {
        // an uploaded document's value with no basis the engine could name: like basis
        // with like basis only, so it is shown and never scored (D-047)
        li.push({ mark: "basis", text: lab + " — no basis to compare, not scored" });
        return;
      }
      tot += w;
      const met = nd.test(c, st.th);
      if (met === null) {
        unk.push(lab);
        li.push({ mark: "unknown", text: lab + " — can't be compared from its wording (" + shownWithConditions(c) + ")" });
        return;
      }
      if (met) {
        got += w;
        li.push({ mark: "met", text: lab + " — " + shownWithConditions(c) });
      } else {
        li.push({ mark: "missed", text: lab + " — " + shownWithConditions(c) });
        if (st.must) miss.push(nd.l);
      }
    });
    return { p: tot ? Math.round((got / tot) * 100) : 0, unk: unk.length, miss, li };
  }

  /** Each need on, scored alone: scored when its one line is met or missed. */
  function needsScored(id: string, ids: string[], needs: NeedState[]): NeedsScored {
    const out: NeedsScored = { asked: 0, scored: 0, mustUnchecked: [] };
    NEED_DEFS.forEach((nd, i) => {
      if (!needs[i].on) return;
      out.asked += 1;
      const alone = needs.map((n, j) => (j === i ? n : { ...n, on: false }));
      if (!nothingScored(score(id, ids, alone))) out.scored += 1;
      else if (needs[i].must) out.mustUnchecked.push(nd.l);
    });
    return out;
  }

  /** green ≥ 80% and no missed must-have; amber 50–79%; red below 50% or any missed must-have. */
  const gaugeTone = (s: Score): "signal" | "amber" | "leaf" =>
    s.miss.length || s.p < 50 ? "signal" : s.p < 80 ? "amber" : "leaf";

  /** Where a need with no row is printed: the engine's wording search per selected document
   *  (each document once, in plan order). Empty: no selected document prints its wording. */
  const printedAt = (k: string, ids: string[]) => {
    const seen = new Set<string>();
    const out: { doc: string; family: string; page: number }[] = [];
    for (const i of ids) {
      const d = docOf(i);
      const page = d.wording?.[k];
      if (seen.has(d.id) || page === undefined) continue;
      seen.add(d.id);
      out.push({ doc: d.id, family: d.family, page });
    }
    return out;
  };
  const rowless = (ids: string[], needs: NeedState[]) =>
    NEED_DEFS.filter((nd, i) => needs[i].on && !mentioned(nd.k, ids).length);
  /** Needs that no selected document mentions (no row, wording not found): "Not scored". */
  const unscoredNeeds = (ids: string[], needs: NeedState[]) =>
    rowless(ids, needs)
      .filter((nd) => !printedAt(nd.k, ids).length)
      .map((nd) => inSentence(nd.l));
  /** Needs with no checked value although a selected document prints their wording (final
   *  pass 2026-12-05: "no selected document mentions it" was false for them): "Not scored",
   *  with the pages to look at. */
  const unconfirmedNeeds = (ids: string[], needs: NeedState[]) =>
    rowless(ids, needs)
      .map((nd) => ({ need: inSentence(nd.l), at: printedAt(nd.k, ids) }))
      .filter((x) => x.at.length > 0);

  function rowMarks(k: string, ids: string[]) {
    // engine comparison: the markers are the engine's, never computed here (D-070)
    if (ROWS)
      return {
        differentBasis: ROWS[k].markers.includes("different_basis"),
        differs: ROWS[k].markers.includes("differs"),
      };
    const cs = ids.map((i) => F(i, k)).filter((c): c is DemoFact => Boolean(c));
    const bs = new Set(cs.filter((c) => c.b).map((c) => c.b));
    const dif = new Set(cs.map((c) => c.s + c.d)).size > 1 || cs.length < ids.length;
    return { differentBasis: bs.size > 1, differs: dif };
  }

  /** Neighbouring columns of one document share a header (its family name). Grouped by
   *  document, never by name: two documents with the same name stay two groups. */
  function famGroups(ids: string[]): FamilyGroup[] {
    const g: { f: string; ids: string[]; doc: string }[] = [];
    ids.forEach((id) => {
      const d = docOf(id);
      if (!g.length || g[g.length - 1].doc != d.id) g.push({ f: d.family, ids: [], doc: d.id });
      g[g.length - 1].ids.push(id);
    });
    return g.map(({ f, ids }) => ({ f, ids }));
  }

  /** What must be equal for two levels' cells to merge: the same state, value (shown words
   *  and value kind), basis, and the same printed words on the same page. A different basis
   *  is never merged, even for the same number; nor are different conditions (a merged
   *  cell would show one level's conditions for all). */
  const sameKey = (c: DemoFact) => JSON.stringify([c.s, c.d, c.b, c.k ?? null, c.w, c.p, c.c ?? [], c.r ?? "", c.cp ?? []]);

  /** Number of levels when every level of the family states the same thing, else 0. */
  function sameForAllLevels(group: FamilyGroup, k: string): number {
    const all = docOf(group.ids[0]).plans;
    const eq =
      all.length > 1 &&
      all.every((i) => F(i, k)) &&
      new Set(all.map((i) => sameKey(F(i, k) as DemoFact))).size == 1;
    return eq && group.ids.length > 1 ? all.length : 0;
  }

  /** What the screen must say about a document before its values (D-063): it only covers
   *  what it prints (certificate / ID card), its kind is experimental (student / travel,
   *  owner 2026-12-20), it is scanned, or some pages were not read. */
  function docNotices(docId: string): string[] {
    const d = docById(docId);
    const out: string[] = [];
    if (d.kind == "certificate_or_id_card")
      out.push("This document only covers what it prints — upload the full plan document for the rest.");
    if (d.kind == "international_student_plan" || d.kind == "travel_medical_plan")
      out.push("Experimental: fewer details are found for this kind of document.");
    if (d.scanned) out.push("Scanned document — it has no text we can read.");
    else if (d.scannedPages?.length) {
      const ps = d.scannedPages;
      out.push(
        ps.length == 1
          ? `Page ${ps[0]} is an image and was not read.`
          : `Pages ${ps.slice(0, -1).join(", ")} and ${ps[ps.length - 1]} are images and were not read.`,
      );
    }
    return out;
  }

  /** Plan columns that fit: main area width → 1..5 (phone: 2). */
  const capacity = (w: number) => (w < 700 ? (w < 340 ? 1 : 2) : Math.max(1, Math.min(5, Math.floor((w - 230) / 175))));

  function counts(i: string, ids: string[]) {
    const n = KEYS.filter((k) => F(i, k)).length;
    if (ROWS) {
      // the engine's sections (D-070)
      const a = KEYS.filter((k) => F(i, k) && ROWS[k].section == "in_all").length;
      const o = KEYS.filter((k) => F(i, k) && ROWS[k].section == "only_one").length;
      return { n, a, some: n - a - o, o };
    }
    const a = KEYS.filter((k) => F(i, k) && mentioned(k, ids).length == ids.length).length;
    const o = KEYS.filter((k) => F(i, k) && mentioned(k, ids).length == 1).length;
    return { n, a, some: n - a - o, o };
  }

  function filterSummary(ids: string[], cut: DemoCut): FilterSummary {
    const allK = KEYS.filter((k) => mentioned(k, ids).length);
    const shown = allK.filter((k) => inCut(tier(k), cut));
    const hidK = allK.filter((k) => !inCut(tier(k), cut));
    const parts = ([2, 3, 4] as DemoTier[])
      .filter((g) => !inCut(g, cut))
      // admin is named only when there is some (the engine's comparison rows)
      .filter((g) => g < 4 || allK.some((k) => tier(k) == 4))
      .map((g) => `${allK.filter((k) => tier(k) == g).length} ${GN[g].toLowerCase()}`);
    const hg = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts.join("");
    return { cutLabel: CUTN[cut].toLowerCase(), shown: shown.length, total: allK.length, hidden: hidK.length ? hg : "" };
  }

  function sections(ids: string[], cut: DemoCut): ComparisonSections {
    const all: string[] = [];
    const some: string[] = [];
    const one: string[] = [];
    KEYS.forEach((k) => {
      if (ROWS) {
        // the engine's section for these plans (D-070), never counted here
        if (!inCut(tier(k), cut)) return;
        const sec = ROWS[k].section;
        (sec == "in_all" ? all : sec == "in_some" ? some : one).push(k);
        return;
      }
      const n = mentioned(k, ids).length;
      if (!n || !inCut(tier(k), cut)) return;
      if (n == ids.length) all.push(k);
      else if (n >= 2) some.push(k);
      else one.push(k);
    });
    return { all, some, one };
  }

  const singlePlanKeys = (id: string, cut: DemoCut) => KEYS.filter((k) => F(id, k) && inCut(tier(k), cut));

  function whatIf(ids: string[]): WhatIfRow[] {
    return ids.map((id) => {
      const c = F(id, "ded");
      if (!c) return { id, fact: undefined, how: "Deductible not mentioned", amount: 0 };
      // only a verified deductible is worked out: a couldn't-confirm or conflicting cell has
      // no amount, and was shown as "$0 No deductible" (owner 2026-12-05, evidence-core §6)
      if (c.s != "v")
        return {
          id,
          fact: undefined,
          how:
            c.s == "k"
              ? `The document gives two different deductibles - check page ${c.p}`
              : `Couldn't confirm the deductible - check page ${c.p}`,
          amount: 0,
        };
      if (c.b && !["year", "incident", "trip"].includes(c.b)) {
        // how often it applies isn't a year, an illness or a trip: never worked out here
        return { id, fact: undefined, how: "Deductible " + BL[c.b] + " — can't be worked out", amount: 0 };
      }
      const t = c.b == "incident" ? 2 : 1;
      const how =
        c.b == "incident"
          ? "$" + c.n + " for each illness, so twice"
          : c.b == "trip"
            ? "Once for the whole trip"
            : c.n
              ? "Once for the whole year"
              : "No deductible";
      return { id, fact: c, how, amount: c.n * t };
    });
  }

  function contactCards(ids: string[]): ContactCard[] {
    const fs = [...new Set(ids.map((i) => docOf(i).id))];
    return fs.map((did) => {
      const d = docById(did);
      const mine = ids.filter((i) => docOf(i).id == did);
      const qs: string[] = [];
      mine.forEach((i) =>
        KEYS.forEach((k) => {
          const c = F(i, k);
          if (!c && mentioned(k, ids).length)
            qs.push(`- ${CAT[k][1]} (${lv(i)}): your document does not mention this. Is it covered?`);
          else if (c && c.s == "u") qs.push(`- ${CAT[k][1]}: I could not confirm the amount on page ${c.p}. What is it?`);
          else if (c && c.s == "k")
            qs.push(`- ${CAT[k][1]}: the document gives two different values (${c.d}). Which is correct?`);
        }),
      );
      const groups = d.liveContacts ?? [];
      // uploaded documents: an email address the engine proved printed in this document
      const live = groups
        .filter((g) => g.kind == "email")
        .map((g) => ({ g, rank: Math.min(...g.purposes.map((p) => EMAIL_ORDER.indexOf(p.purpose))) }))
        .sort((a, b) => a.rank - b.rank)[0]?.g;
      const em = live ? ["Email", live.value] : d.contacts.find((c) => c[0] == "Email");
      const body = `Hello,\n\nI have questions about ${d.family} (${mine.map(lv).join(", ")}). My member number: ____\n\n${qs.slice(0, 8).join("\n")}\n\nThank you.`;
      const req = `Hello,\n\nPlease send me the Summary of Benefits and Coverage (or the full written plan terms) for ${d.family}.\n\nThank you.`;
      return {
        docId: did,
        family: d.family,
        levels: mine.map(lv),
        contacts: d.contacts.map((c) => ({ kind: c[0], value: c[1], label: c[2], page: c[3] })),
        groups,
        contactsRead: d.liveContacts !== undefined,
        questions: qs,
        email: em ? em[1] : null,
        questionsHref: em
          ? `mailto:${em[1]}?subject=${encodeURIComponent("Question about " + d.family)}&body=${encodeURIComponent(body)}`
          : null,
        requestHref: em
          ? `mailto:${em[1]}?subject=${encodeURIComponent("Request for plan documents")}&body=${encodeURIComponent(req)}`
          : null,
      };
    });
  }

  function readingStats(docId: string): ReadingStats {
    const d = docById(docId);
    const keys = new Set<string>();
    const u = new Set<string>();
    const k = new Set<string>();
    d.plans.forEach((p) =>
      Object.entries(FACTS[p]).forEach(([c, f]) => {
        keys.add(c);
        if (f?.s == "u") u.add(c);
        if (f?.s == "k") k.add(c);
      }),
    );
    return { n: keys.size, u: u.size, k: k.size };
  }

  /** Swap a plan with its neighbour (-1 left, +1 right) among the selected plans. */
  function movePlan(order: string[], selected: string[], id: string, dir: -1 | 1): string[] {
    const o = selected[selected.indexOf(id) + dir];
    if (!o) return order;
    const next = [...order];
    const i1 = next.indexOf(id);
    const i2 = next.indexOf(o);
    next[i1] = o;
    next[i2] = id;
    return next;
  }

  return {
    CAT,
    DOCS,
    FACTS,
    PLANS,
    KEYS,
    tier,
    docById,
    docOf,
    nm,
    lv,
    F,
    printed,
    pageLabel,
    loadedPlans,
    selectedPlans,
    mentioned,
    score,
    needsScored,
    gaugeTone,
    unscoredNeeds,
    unconfirmedNeeds,
    rowMarks,
    famGroups,
    sameForAllLevels,
    docNotices,
    capacity,
    counts,
    filterSummary,
    sections,
    singlePlanKeys,
    whatIf,
    contactCards,
    readingStats,
    movePlan,
  };
}

export type DemoModel = ReturnType<typeof demoModel>;

/** Reading screen stages (one bar segment each). */
export const READING_STAGES = ["Uploaded", "Reading pages and tables", "Finding values", "Verifying (two keys)", "Done"];
