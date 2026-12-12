/**
 * Step B invariant, by surface (owner 2026-12-11): verified values shown without a MATERIAL
 * condition the engine verified with them, measured beside false verified (FV).
 *
 *   npx tsx scripts/shown-conditions/run.ts --pdfs DIR [--type PREFIX=student ...]
 *       [--default-type sbc] --out FILE RUN_DIR [RUN_DIR ...]
 *   (engine/) uv run python -m evaluation.shown_conditions --web-rows FILE
 *
 * Offline: a run's saved extractions (`image_arms --save-extractions`) and the PDFs' text as
 * the upload reads it (`extractPages`), through the web's own code: `toV2Documents` (first
 * view) and `confirmSavedEngineDocuments` (read-back, D-104; every surface reads through it).
 * One row per value VERIFIED after read-back; each engine condition outside its printed words
 * says whether that surface shows it. Material vs not material is decided in one place,
 * `engine/evaluation/shown_conditions.py` (`materiality`), which counts the rows. Surfaces
 * (the listed conditions come from the one shared rule, `shown-claim.ts`):
 *   card     - the shown value, the plain line (only when `plainChecked`), the printed words,
 *              the conditions the card lists (`cardConditions` of `shownConditions`)
 *   compare  - the same `Cell` as the card (one fact per row; the row choice is not replayed)
 *   chat     - the row label, the shown value, its conditions, the printed words (`rowPieces`)
 *   export   - the row name (label and column), the printed words and the conditions line
 *              (`tableFromEngineDocuments` -> `conditionLines`)
 * Reload: the saved documents (JSON, as stored) read back again, as GET /api/results does;
 * its rows are written under the run name `<run>#reload` (every surface reads saved data).
 * Writes derived document data with --out: keep it under .local/.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { extractPages } from "@/app/lib/pdf/extract-pages";
import { toV2Documents, type Extraction, type V2Fact } from "@/app/lib/engine/client";
import { shownValue } from "@/app/lib/engine/shown-value";
import { shownLine } from "@/app/lib/engine/plain-line";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { cardConditions, shownConditions } from "@/app/lib/engine/shown-claim";

const SURFACES = ["card", "compare", "chat", "export"] as const;
type Surface = (typeof SURFACES)[number];
const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const has = (text: string, c: string) => letters(text).includes(letters(c));

function surfaceText(f: V2Fact): Record<Surface, string> {
  const column = [f.column, f.planLevel, f.person].filter(Boolean).join(" ");
  const line = f.plainChecked === true ? shownLine(f) : "";
  const conditions = shownConditions(f);
  const card = [shownValue(f), line, f.quote, ...cardConditions(conditions, line)].join(" ");
  return {
    card,
    compare: card,
    chat: [f.label, shownValue(f), ...conditions, f.quote].join(" "),
    export: [f.label, column, f.quote, ...conditions].join(" "),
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
    const reloadName = `${basename(run)}#reload`;
    for (const file of readdirSync(join(run, "extractions")).filter((f) => f.endsWith(".json")).sort()) {
      const sha = file.replace(/\.json$/, "");
      const type = Object.entries(a.types).find(([p]) => sha.startsWith(p))?.[1] ?? a.dflt;
      const c = (byType[type] ??= {});
      const ex = JSON.parse(readFileSync(join(run, "extractions", file), "utf8")) as Extraction;
      const { pages, pageCount } = await extractPages(new Uint8Array(readFileSync(join(a.pdfs, `${sha}.pdf`))), `${sha}.pdf`);
      const session = [{ documentId: sha, filename: `${sha}.pdf`, pageCount, pages }];
      const [v2] = toV2Documents(session as never, new Map([[sha, ex]]));
      const [after] = confirmSavedEngineDocuments([v2], session);
      // reload: the saved result as stored (JSON) read back again (GET /api/results)
      const [reload] = confirmSavedEngineDocuments([JSON.parse(JSON.stringify(v2)) as typeof v2], session);
      const engine = new Map(ex.facts.map((f) => [f.id, f]));
      bump(c, "verified_first_view", v2.facts.filter((f) => f.state === "verified").length);
      const verifiedIds = (d: typeof after) => d.facts.filter((f) => f.state === "verified").map((f) => f.id).join("|");
      if (verifiedIds(after) !== verifiedIds(reload)) bump(c, "reload_verified_set_differs");
      for (const [name, docs] of [[basename(run), after], [reloadName, reload]] as const)
        for (const f of docs.facts) {
          if (f.state !== "verified") continue;
          if (name === reloadName) bump(c, "verified_reload");
          else bump(c, "verified_after_read_back");
          const texts = surfaceText(f);
          const conditions = (engine.get(f.id)?.semantics?.conditions ?? [])
            .filter((k) => k.trim() && !has(f.quote, k))
            .map((k) => ({ text: k, shown: Object.fromEntries(SURFACES.map((s) => [s, has(texts[s], k)])) as Record<Surface, boolean> }));
          if (conditions.length && name !== reloadName) bump(c, "verified_with_condition_outside_quote");
          rows.push({ run: name, type, doc: sha.slice(0, 8), id: f.id, page: f.page, label: f.label,
            column: [f.column, f.planLevel, f.person].filter(Boolean).join(" "), value: shownValue(f), quote: f.quote,
            plain: f.plainChecked === true ? shownLine(f) : "", conditions });
        }
    }
    report[basename(run)] = byType;
  }
  console.log(JSON.stringify(report, null, 1));
  if (a.file) writeFileSync(a.file, JSON.stringify(rows));
}

main();
