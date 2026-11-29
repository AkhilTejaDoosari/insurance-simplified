// "Not covered" text colour is #B42536 (owner, 2026-11-29) in both token sets that draw
// it, and stays WCAG AA (>= 4.5:1) on every background it is drawn on.
//   app/globals.css     V2 palette (last :root block): --bad-ink on --bad-bg / --surface
//   app/demo/demo.module.css: --signal-ink on --signal-soft / --paper / --mist
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

/** The value of `name` in the LAST declaration in the file (later blocks win). */
function token(text: string, name: string): string {
  const all = [...text.matchAll(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`, "g"))];
  expect(all.length, name).toBeGreaterThan(0);
  return all[all.length - 1][1].toLowerCase();
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('"Not covered" colour', () => {
  it("is #B42536 in the live V2 tokens and is AA on its backgrounds", () => {
    const g = css("app/globals.css");
    expect(token(g, "--bad-ink")).toBe("#b42536");
    for (const bg of ["--bad-bg", "--surface", "--bg"]) expect(contrast("#b42536", token(g, bg)), bg).toBeGreaterThanOrEqual(4.5);
  });

  it("is #B42536 in the screens' module tokens and is AA on its backgrounds", () => {
    const d = css("app/demo/demo.module.css");
    expect(token(d, "--signal-ink")).toBe("#b42536");
    for (const bg of ["--signal-soft", "--paper", "--mist"]) expect(contrast("#b42536", token(d, bg)), bg).toBeGreaterThanOrEqual(4.5);
  });

  it("the not-covered badge and icon use the text token, not the logo red", () => {
    const d = css("app/demo/demo.module.css");
    expect(d).toMatch(/\.b\.x\s*\{\s*color:\s*var\(--signal-ink\);/);
    expect(d).toMatch(/\.noIc\s*\{\s*color:\s*var\(--signal-ink\);/);
    expect(css("app/globals.css")).toMatch(/\.v2-b\.signal\s*\{\s*background:\s*var\(--bad-bg\);\s*color:\s*var\(--bad-ink\);/);
  });
});
