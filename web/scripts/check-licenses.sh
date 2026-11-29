#!/usr/bin/env bash
# Production dependency license policy (one-way door #7). Permissive licenses
# only. Known exceptions:
#   - @img/sharp-libvips* (LGPL-3.0, Next.js image optimizer; dynamically
#     linked native library, used unmodified).
#   - @fontsource* font packages may also be OFL-1.1 (D-050). OFL-1.1 is
#     allowed for those packages only; anywhere else it fails the first pass.
set -euo pipefail
cd "$(dirname "$0")/.."
PERMISSIVE="MIT;Apache-2.0;ISC;0BSD;BSD-2-Clause;BSD-3-Clause;CC-BY-4.0;(MIT AND Zlib)"
SELF="insurance-simplified@$(node -p 'require("./package.json").version')"

# Pass 1: every production package except the scoped exceptions.
npx --yes license-checker-rseidelsohn@4 --production \
  --onlyAllow "$PERMISSIVE" \
  --excludePackages "$SELF" \
  --excludePackagesStartingWith "@img/sharp-libvips;@fontsource" >/dev/null

# Pass 2: font packages only - permissive or OFL-1.1.
npx --yes license-checker-rseidelsohn@4 --production --json \
  --excludePackages "$SELF" \
  | PERMISSIVE="$PERMISSIVE" node -e '
    const allowed = new Set(process.env.PERMISSIVE.split(";").concat("OFL-1.1"));
    const all = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const fonts = Object.entries(all).filter(([name]) => name.startsWith("@fontsource"));
    const bad = fonts.filter(([, info]) => ![].concat(info.licenses).every((l) => allowed.has(l)));
    if (bad.length) {
      for (const [name, info] of bad) console.error(`font license not allowed: ${name} ${info.licenses}`);
      process.exit(1);
    }
  '
echo "web licenses: ok"
