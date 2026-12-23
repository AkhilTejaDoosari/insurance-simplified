// Known high and critical vulnerabilities in the web's locked dependencies (002 T021, FR-019).
//
//   node scripts/audit-deps.mjs
//
// Development packages count too: they run in CI and on the owner's computer. Moderate and low
// ones are only counted. A lookup that did not work fails with its own message: no answer is
// not "no vulnerabilities".
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NPM = "npm@10.9.11"; // runs on CI's Node 20
const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const run = spawnSync("npx", ["--yes", NPM, "audit", "--json"], { cwd: WEB, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
let report = null;
try {
  report = JSON.parse(run.stdout);
} catch {
  // reported below
}
const counts = report?.metadata?.vulnerabilities;
if (!report?.vulnerabilities || typeof counts?.high !== "number" || typeof counts?.critical !== "number") {
  console.error(run.stderr ?? "");
  console.error("::error title=Web audit::the advisory lookup did not work (see above). This is not a finding, and nothing was checked: run the job again.");
  process.exit(1);
}
const serious = Object.values(report.vulnerabilities).filter((v) => v.severity === "high" || v.severity === "critical");
for (const v of serious) {
  const urls = v.via.flatMap((x) => (typeof x === "object" ? [x.url] : [])).join(" ");
  console.error(`::error title=Web audit::${v.name} ${v.range}: ${v.severity} ${urls}`);
}
console.log(`web audit: ${serious.length} high or critical to fix; ${counts.moderate} moderate, ${counts.low} low (not blocking)`);
process.exit(serious.length || counts.high || counts.critical ? 1 : 0);
