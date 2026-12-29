/**
 * QUOTED ROWS ONLY (owner order 2026-12-02, P6). The chat states a document value only by
 * quoting ONE checked row of the results screen: the same plan name, row label, value and
 * page the results screen renders from the same V2Document / V2Fact data. Nothing here
 * formats a value: every string comes from the results screen's own functions
 * (`bundleFromEngine` in app/demo/lib/demo-adapter.ts and `demoModel` in
 * app/demo/lib/demo-logic.ts), read-only.
 *
 * Which screen row a fact becomes is decided by `bundleFromEngine` too (a dictionary
 * category's first fact in a plan takes the category row; a second fact, or one under a
 * person column, is a row of its own). To learn that mapping without re-deriving it, the
 * bundle is built twice: once from the real facts (the strings), once from a copy whose
 * pages are replaced by a unique token per fact (the mapping: the token comes back as the
 * row's page). Row keys do not depend on pages, so both bundles have the same rows.
 *
 * Fail closed: when the screen bundle cannot be built, a fact id is not unique in its
 * document, or a row's page or printed words differ from its fact, that fact has no row
 * and the chat cannot quote it (it says "Couldn't confirm - check page N").
 */
import type { V2Document, V2Fact } from "@/app/lib/engine/client";
import { bundleFromEngine, type DemoState } from "@/app/demo/lib/demo-adapter";
import { demoModel } from "@/app/demo/lib/demo-logic";
import { conditionsText } from "@/app/lib/engine/shown-claim";

/** One cell of the results screen, with the strings the screen shows. */
export interface ScreenRow {
  planId: string;
  documentId: string;
  /** The plan as the results screen names it (`M.nm`). */
  plan: string;
  /** The screen's row key (`CAT` key). */
  key: string;
  /** The row label the screen shows (`CAT[key][1]`). */
  label: string;
  /** v verified, x not covered, u couldn't confirm, k conflicting. */
  state: DemoState;
  /** The value the screen shows (`d`). */
  value: string;
  /** "In the document:" - the printed words (`w`). */
  quote: string;
  /** The PDF page (`p`) and its label as the screen writes it (`M.pageLabel`). */
  page: number;
  pageLabel: string;
  /** The fact the row shows. */
  factId: string;
  /** The conditions the screen shows with a verified value (`c`, shown-claim.ts); the chat
   *  states the value only together with them. */
  conditions: string[];
  /** Whether the deductible comes before the price (`dn`, deductible-note.ts), or "". Without
   *  its amount: the chat states an amount only as a quoted row of its own. */
  deductible: string;
}

export interface ScreenRows {
  /** The row the results screen shows this fact as in this plan, or null. */
  rowOf(planId: string, documentId: string, factId: string): ScreenRow | null;
  /** The plan's name as the results screen shows it (falls back to `fallback`). */
  planName(planId: string, fallback: string): string;
  /** Every row the chat may quote: verified and not covered (both need two keys). */
  quotable: ScreenRow[];
}

/** Checked rows: the only rows whose value the chat may state. */
export const QUOTABLE: ReadonlySet<DemoState> = new Set<DemoState>(["v", "x"]);

const TOKEN_BASE = 1_000_000_000;
const EMPTY: ScreenRows = { rowOf: () => null, planName: (_id, fallback) => fallback, quotable: [] };

export function screenRows(documents: V2Document[]): ScreenRows {
  try {
    const real = bundleFromEngine(documents);
    const M = demoModel(real);
    const byToken = new Map<number, { documentId: string; fact: V2Fact }>();
    let n = 0;
    const probe = bundleFromEngine(
      documents.map((d) => ({
        ...d,
        facts: d.facts.map((f) => {
          const token = TOKEN_BASE + n++;
          byToken.set(token, { documentId: d.documentId, fact: f });
          return { ...f, page: token };
        }),
      })),
    );
    const duplicate = new Set<string>();
    for (const d of documents) {
      const seen = new Set<string>();
      for (const f of d.facts) {
        if (seen.has(f.id)) duplicate.add(`${d.documentId}\u0000${f.id}`);
        seen.add(f.id);
      }
    }
    const rows = new Map<string, ScreenRow>();
    for (const [planId, cells] of Object.entries(probe.FACTS)) {
      for (const [key, cell] of Object.entries(cells ?? {})) {
        const hit = cell ? byToken.get(cell.p) : undefined;
        const shown = real.FACTS[planId]?.[key];
        if (!hit || !shown) continue;
        const { documentId, fact } = hit;
        const id = `${documentId}\u0000${fact.id}`;
        if (duplicate.has(id) || real.PLANS[planId]?.[0] !== documentId) continue;
        // the screen's cell must be this fact's own page and printed words
        if (shown.p !== fact.page || shown.w !== fact.quote) continue;
        rows.set(`${planId}\u0000${id}`, {
          planId,
          documentId,
          plan: M.nm(planId),
          key,
          label: real.CAT[key][1],
          state: shown.s,
          value: shown.d,
          quote: shown.w,
          page: shown.p,
          pageLabel: M.pageLabel(planId, shown.p),
          factId: fact.id,
          conditions: shown.s === "v" ? (shown.c ?? []) : [],
          deductible: shown.s === "v" ? (shown.dn ?? "").replace(/ \(\$[^)]* for one person\)/, "") : "",
        });
      }
    }
    return {
      rowOf: (planId, documentId, factId) => rows.get(`${planId}\u0000${documentId}\u0000${factId}`) ?? null,
      planName: (planId, fallback) => (real.PLANS[planId] ? M.nm(planId) : fallback),
      quotable: [...rows.values()].filter((r) => QUOTABLE.has(r.state)),
    };
  } catch {
    return EMPTY;
  }
}

/** A quoted row as chat pieces: plan, row label, the screen's value, the printed words,
 *  the page. The one way a chat line states a document value. `cite` is the citation index. */
export function rowPieces(row: ScreenRow, cite: number): ({ text: string; strong?: boolean } | { cite: number; label: string })[] {
  const said = row.quote ? ` - the document says ` : "";
  if (row.state === "x")
    return [
      { text: `${row.plan}: `, strong: true },
      { text: `${row.label}: ${row.value}${said}` },
      ...(row.quote ? [{ text: `"${row.quote}"`, strong: true }] : []),
      { text: " " },
      { cite, label: row.pageLabel },
    ];
  // a verified value is stated only with the conditions it travels with (shown-claim.ts)
  const conditions = row.conditions.length ? [{ text: ` - conditions: ${conditionsText(row.conditions)}` }] : [];
  return [
    { text: `${row.plan}: `, strong: true },
    { text: `${row.label}: ` },
    { text: row.value, strong: true },
    ...conditions,
    { text: row.quote ? `${said}"${row.quote}" ` : " " },
    { cite, label: row.pageLabel },
  ];
}
