/**
 * The engine's comparison (POST /v1/compare, D-070) as the results screen shows it.
 * Client-safe: no server imports.
 *
 * The engine decides the sections (in all / in some / only one), the importance groups
 * (incl. admin), the "Differs" / "Different basis" markers and every cell's state: the web
 * never computes any of them. What a cell SHOWS is joined back onto the session's facts
 * after the read-back gate (`confirmSavedEngineDocuments`): a cell is a confirmed fact
 * with its printed words and page, "couldn't confirm - check page N", or "not mentioned
 * in this document" - and "not mentioned" only where the engine said so after searching.
 * Anything that cannot be joined or proven fails closed (`CompareRefused`): the screen
 * then says it couldn't compare, never a grouping of its own.
 */
import type { components } from "@/app/lib/engine/contract.gen";
import type { Extraction, V2Document, V2Fact } from "@/app/lib/engine/client";
import { excludedByList, headlineOf, indianHealthOnly } from "@/app/lib/engine/headline";

type EngineComparison = components["schemas"]["Comparison"];
type EngineCell = components["schemas"]["Fact"];
export type EngineComparePlan = components["schemas"]["ComparePlan"];
export type ImportanceGroup = components["schemas"]["ImportanceGroup"];
export type CompareSection = components["schemas"]["Section"];
/** The two markers the screen shows (D-065); "same for all levels" is not one of them. */
export type CompareMarker = "differs" | "different_basis";

export type CompareCellView =
  /** The plan states it: a fact that passed the read-back gate (its state may have been
   *  lowered to couldn't confirm there). `out`: the in-network price wasn't confirmed, and
   *  this is the out-of-network fact shown under that headline (headline.ts). */
  | { kind: "fact"; fact: V2Fact; out?: V2Fact }
  /** Couldn't confirm: the engine found the benefit printed on this page (or a value it
   *  could not settle there). */
  | { kind: "check"; page: number }
  /** Not mentioned in this document: the engine searched the whole document. */
  | { kind: "not_mentioned"; mentionedBy: string[] };

export interface CompareRowView {
  key: string;
  label: string;
  categoryKey: string | null;
  /** The dictionary's general explanation of the row's category ("" for none). */
  explain: string;
  group: ImportanceGroup;
  section: CompareSection;
  markers: CompareMarker[];
  /** One cell per compared plan (the web's plan ids). */
  cells: Record<string, CompareCellView>;
}

export interface CompareView {
  /** The web's plan ids, in the order they were compared. */
  planIds: string[];
  rows: CompareRowView[];
}

/** The comparison could not be asked for or proven: the screen says it couldn't compare. */
export class CompareRefused extends Error {
  constructor(public readonly reason: string) {
    super(`compare refused: ${reason}`);
  }
}

const GROUPS: ReadonlySet<string> = new Set(["must_know", "important", "good_to_know", "admin"]);
const SECTIONS: ReadonlySet<string> = new Set(["in_all", "in_some", "only_one"]);
const MARKERS: ReadonlySet<string> = new Set(["differs", "different_basis"]);

/** The plans of one document as the screen names them: one per printed plan level (in
 *  document order), else the document itself (`level` null). One rule for the results
 *  screen and the comparison request. */
export function plansOfDocument(doc: Pick<V2Document, "documentId" | "levels">): { id: string; level: string | null }[] {
  const levels = doc.levels ?? [];
  if (!levels.length) return [{ id: doc.documentId, level: null }];
  return levels.map((level, i) => ({ id: `${doc.documentId}~${i + 1}`, level }));
}

export interface PlanBinding {
  /** The web's plan id. */
  planId: string;
  documentId: string;
  /** The printed level name, or null for a document's whole plan. */
  level: string | null;
  /** What the engine is asked to compare (its own plan id `p1`, `p2` ...). */
  request: EngineComparePlan;
}

const SHA = /^[0-9a-f]{64}$/;

/** A saved extraction is sent back only when it is one of this document's, page for page. */
function usableExtraction(x: unknown, pageCount: number): x is Extraction {
  const e = x as Partial<Extraction> | null;
  return (
    !!e &&
    typeof e === "object" &&
    typeof e.document_sha256 === "string" &&
    SHA.test(e.document_sha256) &&
    e.pages === pageCount &&
    Array.isArray(e.facts)
  );
}

/**
 * The engine plans for the selected web plan ids. Each must be a plan of a confirmed
 * document with its saved extraction; a printed level must be exactly one of that
 * extraction's levels by its printed name. Anything else refuses the whole comparison.
 */
export function bindPlans(
  planIds: readonly string[],
  docs: readonly V2Document[],
  extractions: Readonly<Record<string, unknown>>,
  sessionDocs: readonly { documentId: string; pages: string[]; sha256?: string }[],
): { bindings: PlanBinding[]; documents: { extraction: Extraction; pages: string[] }[] } {
  if (!planIds.length || planIds.length > 25 || new Set(planIds).size !== planIds.length)
    throw new CompareRefused("plans");
  const bindings: PlanBinding[] = [];
  const used = new Map<string, { extraction: Extraction; pages: string[] }>();
  planIds.forEach((planId, i) => {
    const doc = docs.find((d) => plansOfDocument(d).some((p) => p.id === planId));
    if (!doc) throw new CompareRefused("unknown plan");
    const plan = plansOfDocument(doc).find((p) => p.id === planId)!;
    const session = sessionDocs.find((d) => d.documentId === doc.documentId);
    const ex = extractions[doc.documentId];
    if (!session || !usableExtraction(ex, session.pages.length)) throw new CompareRefused("no saved extraction");
    if (session.sha256 && session.sha256 !== ex.document_sha256) throw new CompareRefused("another document");
    const levels = ex.plan_levels ?? [];
    let levelId: string | null = null;
    if (plan.level === null) {
      if (levels.length) throw new CompareRefused("levels");
    } else {
      const hits = levels.filter((l) => l.name === plan.level);
      if (hits.length !== 1) throw new CompareRefused("levels");
      levelId = hits[0].id;
    }
    used.set(doc.documentId, { extraction: ex, pages: session.pages });
    bindings.push({
      planId,
      documentId: doc.documentId,
      level: plan.level,
      request: { plan_id: `p${i + 1}`, document_sha256: ex.document_sha256, level_id: levelId },
    });
  });
  if (used.size > 5) throw new CompareRefused("documents");
  return { bindings, documents: [...used.values()] };
}

const pageOf = (cell: EngineCell): number | null => cell.check_page ?? cell.evidence?.[0]?.page ?? null;

/**
 * The engine's comparison joined onto the confirmed facts (module comment). Throws
 * `CompareRefused` when the answer is not about exactly the plans asked for, a cell is
 * missing or cannot be shown with a page, or a section contradicts its cells.
 */
export function toCompareView(
  cmp: EngineComparison,
  bindings: readonly PlanBinding[],
  docs: readonly V2Document[],
): CompareView {
  const byEngine = new Map(bindings.map((b) => [b.request.plan_id, b] as const));
  if (
    !cmp ||
    !Array.isArray(cmp.plan_ids) ||
    !Array.isArray(cmp.rows) ||
    cmp.plan_ids.length !== bindings.length ||
    cmp.plan_ids.some((id, i) => id !== bindings[i].request.plan_id)
  )
    throw new CompareRefused("plans answered");
  const docById = new Map(docs.map((d) => [d.documentId, d] as const));
  const explain = new Map(docs.flatMap((d) => d.categories).map((c) => [c.key, c.explain] as const));
  const keys = new Set<string>();
  const rows = cmp.rows.map((row): CompareRowView => {
    if (!row || typeof row.key !== "string" || keys.has(row.key) || typeof row.label !== "string" || !row.label)
      throw new CompareRefused("row");
    keys.add(row.key);
    if (!GROUPS.has(row.group) || !SECTIONS.has(row.section)) throw new CompareRefused("row");
    let lowered = false;
    const cells: Record<string, CompareCellView> = {};
    for (const b of bindings) {
      const cell = row.cells?.[b.request.plan_id];
      if (!cell) throw new CompareRefused("cell");
      const doc = docById.get(b.documentId)!;
      const inRange = (p: number | null): p is number => Number.isInteger(p) && (p as number) >= 1 && (p as number) <= doc.pages;
      if (cell.state === "not_mentioned") {
        cells[b.planId] = {
          kind: "not_mentioned",
          mentionedBy: (cell.mentioned_by_plan_ids ?? [])
            .map((id) => byEngine.get(id)?.planId)
            .filter((id): id is string => Boolean(id)),
        };
        continue;
      }
      const fact = doc.facts.find((f) => f.id === cell.id);
      // a fact of this document under this plan's column (or shared by every level)
      if (fact && (!fact.planLevel || fact.planLevel === b.level)) {
        if (fact.state === cell.state || fact.state === "couldnt_confirm") {
          if (cell.state === "verified" && fact.state !== "verified") lowered = true;
          const details = (row.details?.[b.request.plan_id] ?? [])
            .map((d) => doc.facts.find((f) => f.id === d.id && f.state === d.state))
            .filter((f): f is V2Fact => Boolean(f) && (!f!.planLevel || f!.planLevel === b.level));
          // the engine's cell can be a price only for Indian Health Care Providers, or the
          // exclusions list's "Not covered" beside a price not confirmed: headline.ts decides
          const special = indianHealthOnly(fact) || excludedByList(fact);
          const h = headlineOf([fact, ...details.filter((f) => special || f.outOfNetwork)])!;
          const shown = special ? h.fact : fact;
          // "Differs" is about prices the row no longer headlines side by side
          if (h.out || shown !== fact || indianHealthOnly(fact)) lowered = true;
          cells[b.planId] = { kind: "fact", fact: shown, ...(h.out ? { out: h.out } : {}) };
          continue;
        }
        // the saved fact and the engine disagree: never the stronger of the two
        lowered = true;
        cells[b.planId] = { kind: "check", page: fact.page };
        continue;
      }
      const page = pageOf(cell);
      if (!inRange(page)) throw new CompareRefused("no page");
      if (cell.state !== "couldnt_confirm") lowered = true;
      cells[b.planId] = { kind: "check", page };
    }
    if (bindings.length > 1) {
      const said = Object.values(cells).filter((c) => c.kind !== "not_mentioned").length;
      const expected = said === bindings.length ? "in_all" : said === 1 ? "only_one" : "in_some";
      if (said === 0 || row.section !== expected) throw new CompareRefused("section");
    }
    return {
      key: row.key,
      label: row.label,
      categoryKey: row.category_key ?? null,
      explain: (row.category_key && explain.get(row.category_key)) || "",
      group: row.group,
      section: row.section,
      // a marker about values the screen can no longer show is dropped, never replaced
      markers: lowered ? [] : (row.markers ?? []).filter((m): m is CompareMarker => MARKERS.has(m)),
      cells,
    };
  });
  return { planIds: bindings.map((b) => b.planId), rows };
}
