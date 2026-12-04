import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
(globalThis as Record<string, unknown>).React ??= React;

import Layout from "@/app/layout";
import DemoBanner, { DEMO_BANNER_TEXT } from "@/app/components/DemoBanner";

/** Owner order 2026-12-04 (demo-first): every page of the live app and /demo carries the demo
 *  notice. It is in the root layout, so `/`, every DemoApp screen, /demo, /view/... and the
 *  error and not-found pages (rendered inside the root layout) all show it. */
const TEXT = "Demo - use sample or public plan documents, not personal medical information. Deleted after 24 hours.";

describe("demo banner (owner 2026-12-04)", () => {
  it("has the owner's exact words", () => {
    expect(DEMO_BANNER_TEXT).toBe(TEXT);
  });

  it("is a labelled note with no way to dismiss it", () => {
    const html = renderToStaticMarkup(React.createElement(DemoBanner));
    expect(html).toContain('role="note"');
    expect(html).toContain('aria-label="Demo notice"');
    expect(html).toContain(TEXT);
    expect(html).not.toMatch(/<button|<a\s/i);
  });

  it("is rendered by the root layout before the header and the page", () => {
    const html = renderToStaticMarkup(
      React.createElement(Layout, { children: React.createElement("main", { id: "page-content" }) }),
    );
    const banner = html.indexOf(TEXT);
    expect(banner).toBeGreaterThan(-1);
    expect(banner).toBeLessThan(html.indexOf("site-header"));
    expect(banner).toBeLessThan(html.indexOf('id="page-content"'));
    expect(html.split(TEXT).length - 1).toBe(1);
  });

  it("sits in the page flow (never fixed or sticky, so it covers nothing) with readable contrast", () => {
    const css = readFileSync(join(__dirname, "../../app/globals.css"), "utf8");
    const rule = /\.demo-banner\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).not.toBe("");
    expect(rule).not.toMatch(/position:\s*(fixed|sticky|absolute)/);
    const color = /(?:^|;)\s*color:\s*(#[0-9a-f]{6})/i.exec(rule)?.[1];
    const background = /background(?:-color)?:\s*(#[0-9a-f]{6})/i.exec(rule)?.[1];
    expect(color && background).toBeTruthy();
    expect(contrast(color!, background!)).toBeGreaterThanOrEqual(7);
  });
});

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
