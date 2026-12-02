import type { Page } from "@playwright/test";

/**
 * A stand-in for POST /api/compare (the engine's comparison, D-070) in the e2e runs that
 * mock upload and extract with invented documents. It answers in the route's own shape
 * with the engine's rules as documented in engine/app/compare.py, simplified for invented
 * data: a row per dictionary category (else per printed fact), each plan's first fact, a
 * plan that states nothing searched first (`categorySearch` page -> couldn't confirm, else
 * not mentioned), the section from how many plans state it. Markers only when a test asks
 * for them (`markers`): the web never computes one.
 */

interface MockFact {
  id: string;
  label: string;
  column?: string;
  planLevel?: string;
  person?: string;
  state: string;
  page: number;
  categoryKey: string | null;
}
interface MockDoc {
  documentId: string;
  levels?: string[];
  facts: MockFact[];
  categories: { key: string; name: string; tier: number; order: number; explain: string }[];
  categorySearch: Record<string, number | null | undefined>;
}
type Cell = { kind: "fact"; fact: MockFact } | { kind: "check"; page: number } | { kind: "not_mentioned"; mentionedBy: string[] };
interface MockRow {
  key: string;
  label: string;
  categoryKey: string | null;
  explain: string;
  group: string;
  section: string;
  markers: string[];
  cells: Record<string, Cell>;
}

const GROUP = ["", "must_know", "important", "good_to_know", "admin"];
const RANK: Record<string, number> = { verified: 0, not_covered: 1, conflicting: 2, couldnt_confirm: 3 };

export function compareFor(
  docs: MockDoc[],
  planIds: string[],
  markers: Record<string, string[]> = {},
  extra: { tier: number; row: Omit<MockRow, "group" | "section" | "markers"> }[] = [],
): { planIds: string[]; rows: MockRow[] } {
  const plans = planIds.map((id) => {
    const [docId, n] = id.split("~");
    const doc = docs.find((d) => d.documentId === docId)!;
    return { id, doc, level: n ? doc.levels![Number(n) - 1] : null };
  });
  const rows = new Map<string, { tier: number; order: number; row: Omit<MockRow, "group" | "section" | "markers"> }>();
  for (const p of plans) {
    const facts = p.doc.facts
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => (!f.planLevel || f.planLevel === p.level) && f.state in RANK)
      .sort((a, b) => RANK[a.f.state] - RANK[b.f.state] || a.i - b.i);
    for (const { f, i } of facts) {
      const cat = f.categoryKey && !f.person ? p.doc.categories.find((c) => c.key === f.categoryKey) : undefined;
      const columns = [f.column, f.person].filter(Boolean).join(" · ");
      const key = cat ? `row-${cat.key}` : `row-${p.doc.documentId}-${i}`;
      const entry = rows.get(key) ?? {
        tier: cat?.tier ?? 3,
        order: cat ? cat.order : 1000 + i,
        row: {
          key,
          label: cat ? cat.name : columns ? `${f.label} (${columns})` : f.label,
          categoryKey: cat?.key ?? null,
          explain: cat?.explain ?? "",
          cells: {},
        },
      };
      if (!entry.row.cells[p.id]) entry.row.cells[p.id] = { kind: "fact", fact: f };
      rows.set(key, entry);
    }
  }
  for (const e of extra) rows.set(e.row.key, { tier: e.tier, order: 2000, row: e.row });
  const out = [...rows.values()]
    .sort((a, b) => a.tier - b.tier || a.order - b.order)
    .map(({ tier, row }) => {
      const stating = plans.filter((p) => row.cells[p.id]).map((p) => p.id);
      for (const p of plans) {
        if (row.cells[p.id]) continue;
        const page = row.categoryKey ? p.doc.categorySearch[row.categoryKey] : null;
        row.cells[p.id] = page != null ? { kind: "check", page } : { kind: "not_mentioned", mentionedBy: stating };
      }
      const said = plans.filter((p) => row.cells[p.id].kind !== "not_mentioned").length;
      return {
        ...row,
        group: GROUP[tier],
        section: said === plans.length ? "in_all" : said === 1 ? "only_one" : "in_some",
        markers: markers[row.key] ?? [],
      };
    });
  return { planIds, rows: out };
}

/** Answers POST /api/compare for these documents; records each request body in `calls`. */
export async function mockCompare(
  page: Page,
  docs: MockDoc[],
  opts: {
    calls?: { sessionId: string; planIds: string[] }[];
    status?: () => number;
    markers?: Record<string, string[]>;
    extra?: Parameters<typeof compareFor>[3];
  } = {},
) {
  await page.route("**/api/compare", async (r) => {
    const body = r.request().postDataJSON() as { sessionId: string; planIds: string[] };
    opts.calls?.push(body);
    const status = opts.status?.() ?? 200;
    if (status !== 200)
      return r.fulfill({ status, json: { error: { code: "DEPENDENCY_UNAVAILABLE", message: "The plans couldn't be compared right now." } } });
    return r.fulfill({
      status: 200,
      json: { sessionId: body.sessionId, comparison: compareFor(docs, body.planIds, opts.markers, opts.extra) },
    });
  });
}
