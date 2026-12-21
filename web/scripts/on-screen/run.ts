/**
 * What the screen shows for every engine fact (owner 2026-12-20: the accuracy page states
 * numbers a visitor can see). The engine may verify a value that the web then shows as
 * "Couldn't confirm" (several amounts in one cell, D-083; the read-back gate, D-104).
 *
 *   npx tsx scripts/on-screen/run.ts --pdfs DIR --out FILE RUN_DIR [RUN_DIR ...]
 *   (engine/) uv run python -m evaluation.on_screen RUN_DIR ... --web-states FILE
 *
 * Offline: a run's saved extractions and the PDFs' text as the upload reads it, through the
 * web's own code (`toV2Documents`, then `confirmSavedEngineDocuments`, which every surface
 * reads through). Writes {run: {sha: {fact id: state}}}: ids and states only.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { extractPages } from "@/app/lib/pdf/extract-pages";
import { toV2Documents, type Extraction } from "@/app/lib/engine/client";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";

async function main() {
  let pdfs = "";
  let file = "";
  const runs: string[] = [];
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--pdfs") pdfs = argv[++i];
    else if (argv[i] === "--out") file = argv[++i];
    else runs.push(argv[i]);
  }
  if (!pdfs || !file || !runs.length) throw new Error("usage: --pdfs DIR --out FILE RUN_DIR [RUN_DIR ...]");
  const out: Record<string, Record<string, Record<string, string>>> = {};
  for (const run of runs) {
    const docs: Record<string, Record<string, string>> = (out[basename(run)] = {});
    for (const f of readdirSync(join(run, "extractions")).filter((n) => n.endsWith(".json")).sort()) {
      const sha = f.replace(/\.json$/, "");
      const ex = JSON.parse(readFileSync(join(run, "extractions", f), "utf8")) as Extraction;
      const { pages, pageCount } = await extractPages(new Uint8Array(readFileSync(join(pdfs, `${sha}.pdf`))), `${sha}.pdf`);
      const session = [{ documentId: sha, filename: `${sha}.pdf`, pageCount, pages }];
      const [shown] = confirmSavedEngineDocuments(toV2Documents(session as never, new Map([[sha, ex]])), session);
      docs[sha] = Object.fromEntries(shown.facts.map((x) => [x.id, x.state]));
    }
  }
  writeFileSync(file, JSON.stringify(out));
}

main();
