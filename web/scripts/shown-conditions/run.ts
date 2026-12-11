/**
 * Step B invariant, by surface (owner 2026-12-11): verified values shown without a MATERIAL
 * condition the engine verified with them, measured beside false verified (FV).
 *
 *   npx tsx scripts/shown-conditions/run.ts --pdfs DIR [--type PREFIX=student ...]
 *       [--default-type sbc] [--out FILE] RUN_DIR [RUN_DIR ...]
 *
 * Offline: a run's saved extractions (`image_arms --save-extractions`) and the PDFs' text as
 * the upload reads it (`extractPages`), through the web's own code: `toV2Documents` (first
 * view) and `confirmSavedEngineDocuments` (read-back, D-104; every surface reads through it).
 * A value counts on a surface when it is VERIFIED there and one of its engine conditions is
 * MATERIAL (`material.ts`) and not in the words that surface shows for it:
 *   card     - the shown value, the plain line (only when `plainChecked`), the printed words
 *   compare  - the same `Cell` as the card (one fact per row; the row choice is not replayed)
 *   chat     - the row label, the shown value, the printed words (`screen-rows.ts` rowPieces)
 *   export   - the row name (label and column) and the printed words (`tableFromEngineDocuments`)
 * Writes derived document data with --out: keep it under .local/.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { extractPages } from "@/app/lib/pdf/extract-pages";
import { toV2Documents, type Extraction, type V2Fact } from "@/app/lib/engine/client";
import { shownValue } from "@/app/lib/engine/shown-value";
import { shownLine } from "@/app/lib/engine/plain-line";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { materiality } from "./material";

const SURFACES = ["card", "compare", "chat", "export"] as const;
type Surface = (typeof SURFACES)[number];
const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const has = (text: string, c: string) => letters(text).includes(letters(c));

function surfaceText(f: V2Fact): Record<Surface, string> {
  const column = [f.column, f.planLevel, f.person].filter(Boolean).join(" ");
  const card = [shownValue(f), f.plainChecked === true ? shownLine(f) : "", f.quote].join(" ");
  return {
    card,
    compare: card,
    chat: [f.label, shownValue(f), f.quote].join(" "),
    export: [f.label, column, f.quote].join(" "),
  };
}

function args(argv: string[]) {
  const out = { pdfs: "", types: {} as Record<string, string>, dflt: "", file: "", runs: [] as string[] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--pdfs") out.pdfs = argv[++i];
    else if (a === "--type") { const [p, t] = argv[++i].split("="); out.types[p] = t; }
    else if (a === "--default-type") out.dflt = argv[++i];
    else if (a === "--out") out.file = argv[++i];
    else out.runs.push(a);
  }
  return out;
}

type Count = Record<string, number>;
const bump = (c: Count, k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };

async function main() {
  const a = args(process.argv.slice(2));
  const report: Record<string, unknown> = {};
  const rows: unknown[] = [];
  for (const run of a.runs) {
    const byType: Record<string, Count> = {};
    for (const file of readdirSync(join(run, "extractions")).filter((f) => f.endsWith(".json")).sort()) {
      const sha = file.replace(/\.json$/, "");
      const type = Object.entries(a.types).find(([p]) => sha.startsWith(p))?.[1] ?? a.dflt;
      const c = (byType[type] ??= {});
      const ex = JSON.parse(readFileSync(join(run, "extractions", file), "utf8")) as Extraction;
      const { pages, pageCount } = await extractPages(new Uint8Array(readFileSync(join(a.pdfs, `${sha}.pdf`))), `${sha}.pdf`);
      const session = [{ documentId: sha, filename: `${sha}.pdf`, pageCount, pages }];
      const [v2] = toV2Documents(session as never, new Map([[sha, ex]]));
      const [after] = confirmSavedEngineDocuments([v2], session);
      const engine = new Map(ex.facts.map((f) => [f.id, f]));
      bump(c, "verified_first_view", v2.facts.filter((f) => f.state === "verified").length);
      for (const f of after.facts) {
        if (f.state !== "verified") continue;
        bump(c, "verified_after_read_back");
        const conds = engine.get(f.id)?.semantics?.conditions ?? [];
        const shown = { column: [f.column, f.planLevel, f.person].filter(Boolean).join(" "), label: f.label, value: shownValue(f) };
        const judged = conds.filter((k) => k.trim()).map((k) => ({ text: k, ...materiality(k, shown), inQuote: has(f.quote, k) }));
        const material = judged.filter((k) => k.material && !k.inQuote);
        for (const k of judged) if (!k.inQuote) bump(c, k.material ? (k.rule === "default" ? "conditions_material_default" : "conditions_material_rule") : "conditions_not_material");
        if (material.length) bump(c, "facts_with_material_condition");
        if (judged.some((k) => !k.inQuote && !k.material) && !material.length) bump(c, "facts_with_only_not_material");
        const texts = surfaceText(f);
        const missing: Partial<Record<Surface, boolean>> = {};
        for (const s of SURFACES) {
          missing[s] = material.some((k) => !has(texts[s], k.text));
          if (missing[s]) bump(c, `hidden_material_${s}`);
        }
        rows.push({ run: basename(run), type, doc: sha.slice(0, 8), id: f.id, page: f.page, label: f.label, column: shown.column,
          value: shown.value, quote: f.quote, plain: f.plainChecked === true ? shownLine(f) : "", conditions: judged, missing });
      }
    }
    report[basename(run)] = byType;
  }
  console.log(JSON.stringify(report, null, 1));
  if (a.file) writeFileSync(a.file, JSON.stringify(rows));
}

main();
