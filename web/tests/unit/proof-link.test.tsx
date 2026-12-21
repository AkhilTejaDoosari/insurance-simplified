// Owner decision 2026-12-20, step 2c/2d: the page link under a value says what it does.
// "See it in the PDF" only for a confirmed value (verified / not covered); a value we
// couldn't confirm, or that conflicts, says "Check it in the PDF" and never implies proof.
// Student and travel documents say they are experimental. Invented data only.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
(globalThis as Record<string, unknown>).React ??= React;

import { bundleFromEngine, loadDemoBundle, type DemoFact } from "@/app/demo/lib/demo-adapter";
import { demoModel } from "@/app/demo/lib/demo-logic";
import { Cell, DemoContext, type DemoActions } from "@/app/demo/components/shared";
import type { V2Document } from "@/app/lib/engine/client";

const cell = (fact: Partial<DemoFact> | undefined, card = false) => {
  const B = structuredClone(loadDemoBundle());
  // c1: a document whose printed page numbers are the PDF's own
  B.FACTS.c1!.ded = fact && { ...B.FACTS.c1!.ded!, p: 3, ...fact };
  const M = demoModel(B);
  const actions: DemoActions = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
  const html = renderToStaticMarkup(
    <DemoContext.Provider value={actions}>
      <Cell id="c1" k="ded" card={card} />
    </DemoContext.Provider>,
  );
  return html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");
};

describe("the page link under a value", () => {
  it.each([
    ["verified", "v"],
    ["not covered", "x"],
  ] as const)("%s: See it in the PDF, with the page", (_, s) => {
    const t = cell({ s });
    expect(t).toContain("See it in the PDF · Page 3");
    expect(t).not.toContain("Check it in the PDF");
  });

  it.each([
    ["couldn't confirm", { s: "u" }, false],
    ["conflicting", { s: "k", cp: [3, 4] }, false],
    ["found, not fully confirmed (card)", { s: "u", y: { v: "$50", r: "Why.", lim: "None." } }, true],
  ] as const)("%s: Check it in the PDF, never See it", (_, fact, card) => {
    const t = cell(fact as unknown as Partial<DemoFact>, card);
    expect(t).toContain("Check it in the PDF · Page 3");
    expect(t).not.toContain("See it in the PDF");
  });

  it("not mentioned: no page, so no link", () => {
    expect(cell(undefined)).not.toMatch(/in the PDF/);
  });

  it("keeps the shared page label, printed number included", () => {
    const B = loadDemoBundle();
    const M = demoModel(B);
    expect(M.pageLabel("g2", 3)).toBe("Page 3 (printed 1)"); // chat and export read this
  });
});

describe("the experimental notice", () => {
  const NOTICE = "Experimental: fewer details are found for this kind of document.";
  const notices = (kind?: V2Document["kind"]) => {
    const d: V2Document = {
      documentId: "d", filename: "made-up.pdf", pages: 2, facts: [], openItems: [], categories: [], categorySearch: {}, checksIncomplete: false,
      ...(kind ? { kind } : {}),
    };
    return demoModel(bundleFromEngine([d])).docNotices("d");
  };

  it.each(["international_student_plan", "travel_medical_plan"] as const)("%s shows it", (kind) => {
    expect(notices(kind)).toEqual([NOTICE]);
  });

  it.each(["sbc", "certificate_or_id_card", "marketing_brochure", "unknown", undefined] as const)("%s doesn't", (kind) => {
    expect(notices(kind)).not.toContain(NOTICE);
  });
});
