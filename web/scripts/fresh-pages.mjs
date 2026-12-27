// After the Amplify build: a browser asks for the newest page every time (AWS may still keep it
// for an hour; a release clears that). The build says "keep it for an hour", so after a release
// a kept page asked for files that were gone and showed only an error (D-156).
//   node scripts/fresh-pages.mjs [.amplify/deployment-manifest.json]
import { readFileSync, writeFileSync } from "node:fs";

const KEPT = "public, max-age=3600";
const FRESH = "public, max-age=0, s-maxage=3600";
const file = process.argv[2] ?? ".amplify/deployment-manifest.json";
const manifest = JSON.parse(readFileSync(file, "utf8"));
let changed = 0;
for (const route of manifest.routes) {
  if (route.target?.cacheControl !== KEPT) continue;
  route.target.cacheControl = FRESH;
  changed++;
}
const home = manifest.routes.find((r) => r.target?.targetUri === "/index.html");
const kept = manifest.routes.filter((r) => /max-age=[1-9]/.test(r.target?.cacheControl?.replace(/s-maxage=\d+/, "") ?? "") && !r.source.startsWith("^/_next/static/"));
if (home?.target.cacheControl !== FRESH || kept.length) {
  console.error("fresh-pages: the build's cache rules have changed; look at this script");
  process.exit(1);
}
writeFileSync(file, JSON.stringify(manifest, null, 2));
console.log(`fresh-pages: ${changed} rules`);
