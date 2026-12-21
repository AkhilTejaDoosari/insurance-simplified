/**
 * Owner order 2026-12-04 (demo-first): the match gauge shows only once the user has set
 * needs. The editor's presets are not needs the user chose: "needs set" = at least one
 * need turned on.
 */
import React, { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loadDemoBundle } from "@/app/demo/lib/demo-adapter";
import {
  demoModel,
  initialNeeds,
  needsSet,
  unsetNeeds,
  type NeedState,
} from "@/app/demo/lib/demo-logic";
import { ResultsMain } from "@/app/demo/components/ResultsMain";
import { DemoContext } from "@/app/demo/components/shared";

(globalThis as { React?: typeof React }).React ??= React;

const M = demoModel(loadDemoBundle());
const IDS = ["g2", "g3", "c1"];

describe("needs set", () => {
  it("the editor starts with the presets, none chosen", () => {
    const u = unsetNeeds();
    expect(u.map((n) => n.on)).toEqual([false, false, false, false, false]);
    expect(u.map(({ must, th }) => ({ must, th }))).toEqual(initialNeeds().map(({ must, th }) => ({ must, th })));
    expect(needsSet(u)).toBe(false);
  });

  it("is set once one need is turned on, and unset when all are off again", () => {
    const one = unsetNeeds().map((n, i) => (i == 2 ? { ...n, on: true } : n));
    expect(needsSet(one)).toBe(true);
    expect(needsSet(one.map((n) => ({ ...n, on: false })))).toBe(false);
  });
  // the Not scored line's casing ("condition I had before covered", "ER …") is checked
  // in match-keyed.test.ts "names the needs no selected document mentions"
});

function render(needs: NeedState[]) {
  const actions = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
  const html = renderToStaticMarkup(
    createElement(
      DemoContext.Provider,
      { value: actions },
      createElement(ResultsMain, {
        ids: IDS,
        needs,
        cut: 2,
        swipe: false,
        animateGauges: false,
        filterRef: createRef<HTMLDivElement>(),
        onShowEverything: () => undefined,
        onMove: () => undefined,
        onOpenSidebar: () => undefined,
      }),
    ),
  );
  return { html, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}

describe("match gauge before and after needs are set", () => {
  it("before: no gauge, no breakdown, no Not scored line; one line inviting to set needs", () => {
    const { html, text } = render(unsetNeeds());
    expect(html).not.toMatch(/percent match/);
    expect(text).not.toContain("match to your needs");
    expect(text).not.toContain("Breakdown");
    expect(text).not.toContain("Not scored");
    expect(text).not.toContain("The match score above always uses everything.");
    expect(text).toContain("Set what matters to you to see a match score.");
    expect(text).toContain("Your needs");
  });

  it("after: the gauge works as before", () => {
    const { html, text } = render(initialNeeds());
    expect([...html.matchAll(/aria-label="(\d+) percent match"/g)]).toHaveLength(IDS.length);
    expect(text).toContain("match to your needs");
    expect(text).toContain("The match score above always uses everything.");
    expect(text).not.toContain("Set what matters to you to see a match score.");
  });
});
