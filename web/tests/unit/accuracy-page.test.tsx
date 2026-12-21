import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
(globalThis as Record<string, unknown>).React ??= React;

import AccuracyPage from "@/app/accuracy/page";
import { ACCURACY, mean, percent } from "@/app/accuracy/numbers";

/** Owner batch 2026-12-20, step 2b: "How accurate is this?" shows measured numbers only, all
 *  from app/accuracy/numbers.ts, and never promises more than was measured. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ");

afterEach(() => {
  vi.doUnmock("@/app/accuracy/numbers");
  vi.resetModules();
});

describe("accuracy page", () => {
  it("computes the mean and the percent", () => {
    expect(mean([10, 20, 60])).toBe(30);
    expect(percent(30, 120, 0)).toBe("25%");
    expect(percent(1, 3, 1)).toBe("33.3%");
  });

  it("shows the headline percent, runs, documents and cost from the constants", () => {
    const t = text(renderToStaticMarkup(createElement(AccuracyPage)));
    const { sbc } = ACCURACY;
    const confirmed = mean(sbc.confirmedPerRun);
    expect(t).toContain(percent(confirmed, sbc.keyedValues, 1));
    for (const run of sbc.confirmedPerRun) expect(t).toContain(String(run));
    expect(t).toContain(`${sbc.documents} public SBC documents`);
    expect(t).toContain(`$${sbc.aiCostPerDocumentUsd}`);
  });

  it("follows the constants when they are replaced", async () => {
    vi.resetModules();
    vi.doMock("@/app/accuracy/numbers", async (original) => ({
      ...(await original<typeof import("@/app/accuracy/numbers")>()),
      ACCURACY: {
        measuredOn: "2027-03-05",
        sbc: {
          documents: 21,
          keyedValues: 1000,
          confirmedPerRun: [600, 610, 620, 650],
          wrongShownAsConfirmed: 7,
          hiddenConditions: 9,
          aiCostPerDocumentUsd: 0.123,
        },
        student: { documents: 11, keyedValues: 200, confirmedMean: 46 },
        travel: { documents: 13, keyedValues: 200, confirmedMean: 58 },
      },
    }));
    const { default: Page } = await import("@/app/accuracy/page");
    const t = text(renderToStaticMarkup(createElement(Page)));
    for (const shown of ["March 5, 2027", "62.0%", "1,000", "21 public", "4 fresh", "$0.123", "23%", "29%"])
      expect(t).toContain(shown);
    expect(t).toMatch(/\b7 wrong values shown as confirmed/i);
    expect(t).toMatch(/\b9 confirmed values shown without/i);
    // none of today's measured numbers is typed into the page itself
    const { sbc, student, travel } = ACCURACY;
    const today = [sbc.keyedValues, ...sbc.confirmedPerRun, sbc.aiCostPerDocumentUsd, student.keyedValues, travel.keyedValues];
    for (const old of today) expect(t).not.toContain(String(old));
  });

  it("never promises more than was measured", () => {
    const t = text(renderToStaticMarkup(createElement(AccuracyPage)));
    expect(t).not.toMatch(/never wrong|100\s?% accurate|guarantee/i);
    expect(t).toContain("is not a promise");
    expect(t).toContain("documents we also used while building");
    expect(t).toContain("Information, not advice");
  });

  it("says the numbers hold for AI-checked uploads, and that AI reading is limited (owner 2026-12-21)", () => {
    const t = text(renderToStaticMarkup(createElement(AccuracyPage)));
    expect(t).toContain("documents read with the AI checks on");
    expect(t).toContain("daily limit, for each visitor and for the whole site");
  });
});
