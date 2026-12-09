// Owner decision 2026-12-09, item 4: click a fact -> the PDF opens on its page with the
// printed words highlighted from the engine's stored evidence box; with no box, today's
// "Look for ..." - and the fallback can be counted. The box is only ever the engine's.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
(globalThis as Record<string, unknown>).React ??= React;

import { toV2Documents, type V2Document, type V2Fact } from "@/app/lib/engine/client";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { boxCoverage, boxToCssRect, validBox, viewerMode } from "@/app/lib/pdf/evidence-box";
import { bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { demoModel } from "@/app/demo/lib/demo-logic";
import { PdfViewer } from "@/app/demo/components/PdfViewer";
import { DemoContext, type DemoActions } from "@/app/demo/components/shared";
import type { SessionDocument } from "@/app/lib/session";

const BOX = { x0: 72, y0: 140.5, x1: 210, y1: 152 };
const docs = [{ documentId: "d1", filename: "made-up.pdf", pageCount: 3 }] as SessionDocument[];
const engineFact = (id: string, evidence: unknown[]) => ({
  id,
  benefit_label: id === "f1" ? "Deductible" : "Urgent care",
  category_key: id === "f1" ? "ded" : "urgent",
  state: "verified",
  evidence,
  value: { kind: "amount", number: id === "f1" ? "250" : "90", currency: "USD", basis: id === "f1" ? "per_year" : "per_visit" },
});
const extraction = (facts: unknown[]) => ({
  document_sha256: "a".repeat(64),
  pages: 3,
  parser: { name: "pdfplumber", version: "t" },
  facts,
  printed: { f1: { text: "$250 per policy year", column_header: "" }, f2: { text: "$90 per visit", column_header: "" } },
  categories: [
    { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "Paid first." },
    { key: "urgent", name: "Urgent care", tier: 2, order: 1, explain: "Same-day care." },
  ],
  model_calls: 0,
});
const v2 = (facts: unknown[]): V2Document[] => toV2Documents(docs, new Map([["d1", extraction(facts) as never]]));

describe("the box is carried from the engine's evidence only", () => {
  it("the first evidence item's bbox and page go onto the fact", () => {
    const [d] = v2([engineFact("f1", [{ page: 2, bbox: BOX }, { page: 3, bbox: { x0: 1, y0: 1, x1: 2, y1: 2 } }])]);
    expect(d.facts[0].page).toBe(2);
    expect(d.facts[0].box).toEqual(BOX);
  });

  it("no bbox in the evidence: no box on the fact (never computed in the web)", () => {
    const [d] = v2([engineFact("f1", [{ page: 2 }]), engineFact("f2", [{ page: 2, bbox: null }])]);
    expect(d.facts.map((f) => "box" in f)).toEqual([false, false]);
  });

  it("only the first evidence item counts: a box on a later item is not borrowed", () => {
    const [d] = v2([engineFact("f1", [{ page: 2 }, { page: 2, bbox: BOX }])]);
    expect(d.facts[0].box).toBeUndefined();
  });

  it("a malformed box is no box (never repaired)", () => {
    for (const bad of [{ x0: 10, y0: 10, x1: 5, y1: 20 }, { x0: -1, y0: 0, x1: 5, y1: 5 }, { x0: 0, y0: 0, x1: 5 }, "box", { x0: 0, y0: 0, x1: 0, y1: 5 }])
      expect(validBox(bad)).toBeUndefined();
    const [d] = v2([engineFact("f1", [{ page: 2, bbox: { x0: 10, y0: 10, x1: 5, y1: 20 } }])]);
    expect(d.facts[0].box).toBeUndefined();
  });

  it("the demo model's cell carries the box, and a fact without one carries none", () => {
    const [d] = v2([engineFact("f1", [{ page: 2, bbox: BOX }]), engineFact("f2", [{ page: 2 }])]);
    const b = bundleFromEngine([d]);
    const cells = b.FACTS[Object.keys(b.PLANS)[0]]!;
    expect(cells.ded?.bx).toEqual(BOX);
    expect(cells.ded?.p).toBe(2);
    expect(cells.urgent && "bx" in cells.urgent).toBe(false);
  });

  it("a saved result keeps its box only while the printed words are still on that page", () => {
    const [d] = v2([engineFact("f1", [{ page: 2, bbox: BOX }])]);
    const kept = confirmSavedEngineDocuments([d], [{ documentId: "d1", pages: ["", "Deductible $250 per policy year", ""] }]);
    expect(kept[0].facts[0].box).toEqual(BOX);
    const moved = confirmSavedEngineDocuments([d], [{ documentId: "d1", pages: ["", "nothing here", ""] }]);
    expect(moved[0].facts[0].box).toBeUndefined();
    const edited = confirmSavedEngineDocuments(
      [{ ...d, facts: [{ ...d.facts[0], box: { x0: 9, y0: 9, x1: 1, y1: 1 } }] }],
      [{ documentId: "d1", pages: ["", "Deductible $250 per policy year", ""] }],
    );
    expect(edited[0].facts[0].box).toBeUndefined();
  });
});

describe("box to canvas: PDF points, top-left origin, scaled", () => {
  const page = { width: 612, height: 792 };

  it("scales without flipping y (the box is already top-left origin)", () => {
    expect(boxToCssRect({ x0: 100, y0: 50, x1: 200, y1: 60 }, page, 1.5, 0)).toEqual({ left: 150, top: 75, width: 150, height: 15 });
  });

  it("adds the padding around the words and clips it to the page", () => {
    expect(boxToCssRect({ x0: 100, y0: 50, x1: 200, y1: 60 }, page, 2, 2)).toEqual({ left: 196, top: 96, width: 208, height: 28 });
    expect(boxToCssRect({ x0: 1, y0: 0, x1: 612, y1: 10 }, page, 1, 2)).toEqual({ left: 0, top: 0, width: 612, height: 12 });
  });

  it("a box that is not on this page gives no rectangle", () => {
    expect(boxToCssRect({ x0: 100, y0: 700, x1: 200, y1: 900 }, page, 1)).toBeNull();
    expect(boxToCssRect({ x0: 100, y0: 50, x1: 700, y1: 60 }, page, 1)).toBeNull();
    expect(boxToCssRect({ x0: 100, y0: 50, x1: 200, y1: 60 }, page, 0)).toBeNull();
  });
});

describe("the viewer picks box mode or look-for mode", () => {
  it("viewerMode: a box -> box; none, or a page that could not be drawn -> look-for", () => {
    expect(viewerMode(BOX)).toBe("box");
    expect(viewerMode(undefined)).toBe("look-for");
    expect(viewerMode(BOX, true)).toBe("look-for");
    expect(viewerMode({ x0: 5, y0: 5, x1: 1, y1: 1 })).toBe("look-for");
  });

  const render = (withBox: boolean) => {
    const [d] = v2([engineFact("f1", [{ page: 2, ...(withBox ? { bbox: BOX } : {}) }])]);
    const M = demoModel(bundleFromEngine([d]));
    const planId = Object.keys(M.PLANS)[0];
    const actions: DemoActions = {
      M,
      openSource: () => undefined,
      openPdf: () => undefined,
      pdfUrl: (docId, page) => `/api/document/s1/${docId}/made-up.pdf#page=${page}`,
      pdfNote: "Your uploaded document.",
    };
    return renderToStaticMarkup(
      <DemoContext.Provider value={actions}>
        <PdfViewer target={{ kind: "src", planId, key: "ded" }} onClose={() => undefined} />
      </DemoContext.Provider>,
    );
  };

  it("a fact with a stored box opens its page in box mode, keeping the original-PDF link", () => {
    const html = render(true);
    expect(html).toContain('data-viewer-mode="box"');
    expect(html).toContain('data-testid="pdf-box-page"');
    expect(html).toContain("Highlighted on the page");
    expect(html).not.toContain("<iframe");
    expect(html).toContain('href="/api/document/s1/d1/made-up.pdf#page=2"');
  });

  it("a fact without a box opens the original PDF at its page with Look for", () => {
    const html = render(false);
    expect(html).toContain('data-viewer-mode="look-for"');
    expect(html).toContain("Look for <mark>");
    expect(html).toContain('src="/api/document/s1/d1/made-up.pdf#page=2"');
    expect(html).not.toContain("pdf-box-page");
  });

  it("a comparison cell (pdf target) with a box opens in box mode too", () => {
    const [d] = v2([engineFact("f1", [{ page: 2, bbox: BOX }])]);
    const M = demoModel(bundleFromEngine([d]));
    const actions: DemoActions = {
      M,
      openSource: () => undefined,
      openPdf: () => undefined,
      pdfUrl: (docId, page) => `/x/${docId}#page=${page}`,
      pdfNote: "",
    };
    const html = renderToStaticMarkup(
      <DemoContext.Provider value={actions}>
        <PdfViewer target={{ kind: "pdf", docId: "d1", page: 2, title: "T", look: "Row Deductible", box: BOX }} onClose={() => undefined} />
      </DemoContext.Provider>,
    );
    expect(html).toContain('data-viewer-mode="box"');
  });
});

describe("the fallback count", () => {
  it("counts verified facts with and without a box; other states are not counted", () => {
    const f = (state: V2Fact["state"], box?: typeof BOX) => ({ state, ...(box ? { box } : {}) });
    expect(
      boxCoverage([f("verified", BOX), f("verified"), f("verified", BOX), f("couldnt_confirm", BOX), f("not_covered")]),
    ).toEqual({ withBox: 2, withoutBox: 1 });
    expect(boxCoverage([])).toEqual({ withBox: 0, withoutBox: 0 });
  });
});
