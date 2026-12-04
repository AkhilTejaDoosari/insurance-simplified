/**
 * Owner order 2026-12-04 (live demo): the whole app uses the visitor's system font, numbers
 * included (tabular figures), with no monospace family and no slashed zeros anywhere, and
 * no bundled web font (SF Pro's licence forbids web embedding; the Atkinson Hyperlegible
 * zero is slashed).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(__dirname, "..", "..");
const APP = join(WEB, "app");
const SYSTEM =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(css|tsx?)$/.test(n)) out.push(p);
  }
  return out;
}
const sources = files(APP).map((p) => ({ p: p.slice(WEB.length + 1), s: readFileSync(p, "utf8") }));
const css = sources.filter((f) => f.p.endsWith(".css"));
const squash = (s: string) => s.replace(/\s+/g, " ");

describe("system font everywhere", () => {
  it("no monospace family, slashed zero or font feature anywhere in the app's styles or components", () => {
    const bad = sources.flatMap(({ p, s }) =>
      [/monospace/i, /slashed-zero/i, /["']zero["']/, /font-feature-settings/i, /fontFeatureSettings/, /\bfont-mono\b/, /\bmono\b/i]
        .filter((re) => re.test(s))
        .map((re) => `${p}: ${re}`),
    );
    expect(bad).toEqual([]);
  });

  it("no bundled or named web font: no @fontsource import, @font-face, Bricolage, Atkinson, Inter or Instrument Sans", () => {
    const bad = sources.flatMap(({ p, s }) =>
      [/@fontsource/, /@font-face/, /Bricolage/i, /Atkinson/i, /\bInter\b/, /Instrument Sans/, /fonts\.googleapis/]
        .filter((re) => re.test(s))
        .map((re) => `${p}: ${re}`),
    );
    expect(bad).toEqual([]);
    const pkg = JSON.parse(readFileSync(join(WEB, "package.json"), "utf8")) as Record<string, Record<string, string>>;
    expect(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((n) => n.startsWith("@fontsource"))).toEqual([]);
  });

  it("the system stack is the one font of the page, headings and the results screens, with tabular numbers", () => {
    const g = squash(readFileSync(join(APP, "globals.css"), "utf8"));
    expect(g).toContain(`--font-system: ${SYSTEM};`);
    expect(g).toMatch(/html, body \{ font-family: var\(--font-system\); font-variant-numeric: tabular-nums; \}/);
    expect(g).toMatch(/h1, h2, h3, h4 \{ font-family: var\(--font-system\); \}/);
    const d = squash(readFileSync(join(APP, "demo", "demo.module.css"), "utf8"));
    expect(d).toContain("--display: var(--font-system);");
    expect(d).toContain("--text: var(--font-system);");
    expect(d).toMatch(/\.root \{[^}]*font-variant-numeric: tabular-nums;/);
    // every font-family in the app's CSS is the system stack (directly or through a variable)
    const families = css.flatMap(({ p, s }) =>
      [...s.matchAll(/font-family:\s*([^;]+);/g)].map((m) => `${p}: ${squash(m[1]).trim()}`),
    );
    const allowed = ["var(--font-system)", "var(--font)", "var(--text)", "var(--display)", "inherit"];
    expect(families.filter((f) => !allowed.includes(f.split(": ").slice(1).join(": ")))).toEqual([]);
  });
});
