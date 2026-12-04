// Seed the sample comparison's read-only template (owner order 2026-12-04, demo-first). The
// owner runs it once at deploy time against the demo Supabase project; running it again with
// the same inputs leaves the same state. 0 engine and 0 model calls.
//
//   cd web && SUPABASE_URL=… SUPABASE_SECRET_KEY=… SUPABASE_STORAGE_BUCKET=… \
//     ./node_modules/.bin/tsx scripts/seed-demo/seed.ts --pdf-dir <dir of <sha256>.pdf> \
//       --extraction-dir <dir of <sha256>.json engine extractions> \
//       --doc <sha prefix>=<file name visitors see>.pdf [--doc …]   (1 to 5)
//
// (Call tsx directly, not through npx: some npm setups echo the command line, paths included.)
// (SUPABASE_SERVICE_KEY is read when SUPABASE_SECRET_KEY is unset, as in the app.) The PDFs
// and extractions are read from the paths given at run time: nothing derived is in git. Only
// public plan documents belong here. Prints counts only - never names, paths, keys or URLs.
// The bucket must accept application/json (the template); the script checks it first and
// stops, naming the setting, when it does not.
//
// Exit codes: 0 done, 2 bad arguments or inputs, 3 bucket refuses JSON, 4 Storage failed.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { resolveSupabaseStorageConfig } from "@/app/lib/storage/objects";
import { supabaseSampleObjects } from "@/app/lib/storage/sample-objects";
import { bucketAcceptsJson, buildSampleTemplate, SeedError, writeSampleTemplate, type SeedDocument } from "./seed-lib";

function fail(code: number, message: string): never {
  console.error(`seed-demo: ${message}`);
  process.exit(code);
}

function parseArgs(argv: string[]) {
  let pdfDir = "";
  let extractionDir = "";
  const docs: { prefix: string; filename: string }[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i] ?? fail(2, `${a} needs a value`);
    if (a === "--pdf-dir") pdfDir = next();
    else if (a === "--extraction-dir") extractionDir = next();
    else if (a === "--doc") {
      const m = /^([0-9a-f]{6,64})=([^/\\]{1,200}\.pdf)$/i.exec(next());
      if (!m) fail(2, "--doc takes <sha256 prefix, 6+ hex>=<file name>.pdf");
      docs.push({ prefix: m[1].toLowerCase(), filename: m[2] });
    } else fail(2, "unknown argument (see the usage at the top of seed.ts)");
  }
  if (!pdfDir || !extractionDir || docs.length < 1 || docs.length > 5) {
    fail(2, "usage: --pdf-dir DIR --extraction-dir DIR --doc PREFIX=NAME.pdf (1 to 5 --doc)");
  }
  return { pdfDir, extractionDir, docs };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = resolveSupabaseStorageConfig();
  if (!config) fail(2, "set SUPABASE_URL, SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_KEY) and SUPABASE_STORAGE_BUCKET");
  if (!/^https:\/\//.test(config.url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(config.url)) {
    fail(2, "SUPABASE_URL must be https (or a local stack)");
  }

  const pdfNames = readdirSync(args.pdfDir).filter((n) => /^[0-9a-f]{64}\.pdf$/.test(n));
  const inputs: SeedDocument[] = [];
  for (const [i, d] of args.docs.entries()) {
    const matches = pdfNames.filter((n) => n.startsWith(d.prefix));
    if (matches.length !== 1) fail(2, `document ${i + 1}: the prefix must match exactly one <sha256>.pdf (found ${matches.length})`);
    const sha = matches[0].slice(0, 64);
    let extraction: unknown;
    try {
      extraction = JSON.parse(readFileSync(join(args.extractionDir, `${sha}.json`), "utf8"));
    } catch {
      fail(2, `document ${i + 1}: no readable <sha256>.json extraction`);
    }
    inputs.push({ bytes: new Uint8Array(readFileSync(join(args.pdfDir, matches[0]))), extraction, filename: d.filename });
  }

  const json = await bucketAcceptsJson(config);
  if (json === null) fail(4, "could not read the bucket's settings");
  if (!json) {
    fail(3, 'the bucket refuses application/json: add it to allowed_mime_types (["application/pdf","application/json"], infra/README.md §1.3), then run again');
  }

  let built;
  try {
    built = await buildSampleTemplate(inputs);
  } catch (err) {
    fail(2, err instanceof SeedError ? err.message : "could not build the template");
  }
  try {
    const c = await writeSampleTemplate(supabaseSampleObjects(config)!, built);
    console.log(
      `seed-demo: documents=${c.documents} pages=${c.pages} facts=${c.facts} pdf_uploaded=${c.pdfUploaded} pdf_kept=${c.pdfKept} removed=${c.removed}`,
    );
  } catch (err) {
    fail(4, err instanceof SeedError ? err.message : "Storage failed (nothing a visitor reads is half-written: run again)");
  }
}

main().catch(() => fail(4, "unexpected failure"));
