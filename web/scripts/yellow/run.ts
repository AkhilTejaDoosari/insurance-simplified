/**
 * Yellow values the web still shows after its read-back gate (owner 2026-12-12, beta.1 L1).
 *
 *   npx tsx scripts/yellow/run.ts --pdfs DIR --out FILE RUN_DIR [RUN_DIR ...]
 *   (engine/) uv run python -m evaluation.yellow RUN_DIR ... --web-yellow FILE
 *
 * Offline: a run's saved extractions and the PDFs' text as the upload reads it
 * (`extractPages`), through the web's own code: `toV2Documents` (first view) and
 * `confirmSavedEngineDocuments` (every surface; also the reload of the stored JSON). One row
 * per yellow kept on BOTH first view and reload; counts per run on stdout. The
 * "depends on another document" kind counts only with DISPLAY_YELLOW_OUTSIDE_REFERENCE=1 in
 * the environment (its flag, as in the app). Writes derived
 * document data with --out: keep it under .local/.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { extractPages } from "@/app/lib/pdf/extract-pages";
import { toV2Documents, type Extraction } from "@/app/lib/engine/client";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";

function args(argv: string[]) {
  const out = { pdfs: "", file: "", runs: [] as string[] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--pdfs") out.pdfs = argv[++i];
    else if (a === "--out") out.file = argv[++i];
    else out.runs.push(a);
  }
  return out;
}

async function main() {
  const a = args(process.argv.slice(2));
  const report: Record<string, Record<string, number>> = {};
  const rows: unknown[] = [];
  for (const run of a.runs) {
    const c: Record<string, number> = { engine_yellow: 0, first_view: 0, reload: 0, kept: 0 };
    for (const file of readdirSync(join(run, "extractions")).filter((f) => f.endsWith(".json")).sort()) {
      const sha = file.replace(/\.json$/, "");
      const ex = JSON.parse(readFileSync(join(run, "extractions", file), "utf8")) as Extraction;
      c.engine_yellow += ex.facts.filter((f) => f.found_not_confirmed).length;
      const { pages, pageCount } = await extractPages(new Uint8Array(readFileSync(join(a.pdfs, `${sha}.pdf`))), `${sha}.pdf`);
      const session = [{ documentId: sha, filename: `${sha}.pdf`, pageCount, pages }];
      const [v2] = toV2Documents(session as never, new Map([[sha, ex]]));
      const [after] = confirmSavedEngineDocuments([v2], session);
      const [reload] = confirmSavedEngineDocuments([JSON.parse(JSON.stringify(v2)) as typeof v2], session);
      const again = new Set(reload.facts.filter((f) => f.yellow).map((f) => f.id));
      c.reload += again.size;
      for (const f of after.facts) {
        if (!f.yellow) continue;
        c.first_view += 1;
        if (!again.has(f.id)) continue;
        c.kept += 1;
        rows.push({
          run: basename(run),
          doc: sha,
          id: f.id,
          page: f.page,
          label: f.label,
          quote: f.quote,
          reason: f.yellow.reason,
          limitation: f.yellow.limitation,
          referencePage: f.yellow.referencePage ?? null,
          reference: f.yellow.reference ?? [],
        });
      }
    }
    report[basename(run)] = c;
  }
  console.log(JSON.stringify(report, null, 1));
  if (a.file) writeFileSync(a.file, JSON.stringify(rows));
}

main();
