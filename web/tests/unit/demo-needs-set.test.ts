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
  NEED_DEFS,
  demoModel,
  initialNeeds,
  needsInWords,
  needsSet,
  sampleNeeds,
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

describe("sample comparison needs (owner 2026-12-04)", () => {
  it("open with the three amount needs on, presets unchanged, so the score shows", () => {
    const n = sampleNeeds();
    expect(NEED_DEFS.filter((_, i) => n[i].on).map((d) => d.k)).toEqual(["oop", "ded", "evac"]);
    expect(n.map(({ must, th }) => ({ must, th }))).toEqual(initialNeeds().map(({ must, th }) => ({ must, th })));
    expect(needsSet(n)).toBe(true);
  });

  it("are named by short name, joined naturally", () => {
    expect(needsInWords(sampleNeeds())).toBe("yearly max, deductible and evacuation");
    expect(needsInWords(unsetNeeds())).toBe("");
    const two = unsetNeeds().map((x, i) => (i == 0 || i == 3 ? { ...x, on: true } : x));
    expect(needsInWords(two)).toBe("yearly max and deductible");
    expect(needsInWords(unsetNeeds().map((x, i) => (i == 4 ? { ...x, on: true } : x)))).toBe("evacuation");
  });
});

function render(needs: NeedState[], basedOn = false) {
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
        basedOn,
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

describe("the sample's first view: score, then \"Based on: ... · Edit\" (owner 2026-12-04)", () => {
  it("sample: gauges and the Based on line with an Edit button", () => {
    const { html, text } = render(sampleNeeds(), true);
    expect([...html.matchAll(/aria-label="(\d+) percent match"/g)]).toHaveLength(IDS.length);
    expect(text).toContain("Based on: yearly max, deductible and evacuation · Edit");
    expect(html).toMatch(/<button[^>]*>Edit<\/button>/);
    expect(text).not.toContain("Set what matters to you to see a match score.");
  });

  it("sample with every need turned off: back to the invitation, no Based on line", () => {
    const { html, text } = render(unsetNeeds(), true);
    expect(html).not.toMatch(/percent match/);
    expect(text).not.toContain("Based on:");
    expect(text).toContain("Set what matters to you to see a match score.");
  });

  it("an upload never shows the Based on line (its score shows only once the user sets needs)", () => {
    expect(render(unsetNeeds()).text).not.toContain("Based on:");
    expect(render(initialNeeds()).text).not.toContain("Based on:");
  });
});
