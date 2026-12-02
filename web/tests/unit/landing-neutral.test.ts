/**
 * Owner §4 #39 (2026-12-02): the V2-preview has no "you pay" sentences. The landing page
 * ("/" and /demo) shows two example plain lines beside a demo excerpt; they use the one
 * neutral template ("For <label>, the document states <value>.").
 */
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Landing } from "@/app/demo/components/Landing";
import { DemoContext } from "@/app/demo/components/shared";

(globalThis as { React?: typeof React }).React ??= React;

const render = (live: boolean) =>
  renderToStaticMarkup(
    createElement(
      DemoContext.Provider,
      { value: { openSource: () => undefined } as never },
      createElement(Landing, { go: () => undefined, live }),
    ),
  );

describe("landing example plain lines are neutral (owner #39)", () => {
  for (const live of [true, false])
    it(`${live ? "/" : "/demo"}: no sentence says who pays`, () => {
      const html = render(live).replace(/&quot;/g, '"');
      expect(html).toContain("For Deductible, the document states $250 per Injury or Sickness.");
      expect(html).toContain('For Pre-existing conditions, the document states "excluded for the first 12 months".');
      expect(html).not.toMatch(/\byou pay\b/i);
      expect(html).not.toMatch(/another \$250/);
    });
});
