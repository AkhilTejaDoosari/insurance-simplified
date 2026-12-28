/**
 * P7b results screen (docs/v2/scope.md "Product"; D-063): plan headers from the engine's
 * family name, "same for all N levels", the document kind and scanned pages. Made-up
 * documents only.
 */
import React, { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bundleFromEngine, parseDemoBundle, type DemoBundle } from "@/app/demo/lib/demo-adapter";
import { demoModel, initialNeeds, type DemoModel } from "@/app/demo/lib/demo-logic";
import { ResultsMain } from "@/app/demo/components/ResultsMain";
import { Sidebar } from "@/app/demo/components/Sidebar";
import { DemoContext } from "@/app/demo/components/shared";
import { toV2Documents, type V2Document, type V2Fact } from "@/app/lib/engine/client";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import type { SessionDocument } from "@/app/lib/session";

(globalThis as { React?: typeof React }).React ??= React;

const CATS = [
  { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "" },
  { key: "coins", name: "Coinsurance", tier: 1, order: 2, explain: "" },
];
const value = (n: string, basis: NonNullable<V2Fact["value"]>["basis"] = "per_year") =>
  ({ kind: "amount", number: n, currency: "USD", basis, year_kind: null, text: null, counts_toward_deductible: null }) as V2Fact["value"];
const fact = (o: Partial<V2Fact>): V2Fact => ({
  id: "f",
  label: "Deductible",
  column: "",
  state: "verified",
  quote: "$500 per year",
  page: 2,
  categoryKey: "ded",
  value: value("500"),
  ...o,
});
const doc = (id: string, o: Partial<V2Document> = {}): V2Document => ({
  documentId: id,
  filename: `${id}-plan.pdf`,
  pages: 4,
  facts: [fact({ id: `${id}1` })],
  openItems: [],
  categories: CATS,
  categorySearch: {},
  checksIncomplete: false,
  ...o,
});

function render(M: DemoModel, ids: string[]) {
  const actions = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
  const html = renderToStaticMarkup(
    createElement(
      DemoContext.Provider,
      { value: actions },
      createElement(ResultsMain, {
        ids,
        needs: initialNeeds(),
        cut: 3,
        swipe: false,
        animateGauges: false,
        filterRef: createRef<HTMLDivElement>(),
        onShowEverything: () => undefined,
        onMove: () => undefined,
        onOpenSidebar: () => undefined,
      }),
    ),
  );
  return { html, text: textOf(html) };
}
const textOf = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ");

/* ------------------------------------------------------------------ engine -> V2 document */

describe("toV2Documents carries the family name and document kind (D-063)", () => {
  const docs = [{ documentId: "d1", filename: "p.pdf", pageCount: 3 }] as SessionDocument[];
  const base = {
    document_sha256: "a".repeat(64),
    pages: 3,
    parser: { name: "opendataloader", version: "t" },
    facts: [],
    printed: {},
  };

  it("a printed name with its page, the kind and the scanned pages", () => {
    const ex = {
      ...base,
      plan_family: { id: "fam", name: "Made-Up Student Care", name_source: "document", rule: "cover_title", evidence: [{ page: 1 }, { page: 1 }], level_ids: [] },
      document_class: { kind: "certificate_or_id_card", rule: "certificate_title", evidence: [{ page: 1 }], scanned: false, scanned_pages: [3, 2] },
    };
    const [d] = toV2Documents(docs, new Map([["d1", ex as never]]));
    expect(d.family).toEqual({ name: "Made-Up Student Care", fromDocument: true, page: 1 });
    expect(d.kind).toBe("certificate_or_id_card");
    expect(d.scanned).toBe(false);
    expect(d.scannedPages).toEqual([2, 3]);
  });

  it("a name not from the document carries no page; a printed name with no evidence is not trusted", () => {
    const neutral = { ...base, plan_family: { id: "fam", name: "Plan in this document", name_source: "not_from_document", rule: "none", evidence: [] } };
    expect(toV2Documents(docs, new Map([["d1", neutral as never]]))[0].family).toEqual({
      name: "Plan in this document",
      fromDocument: false,
      page: null,
    });
    const unproven = { ...base, plan_family: { id: "fam", name: "Invented Name", name_source: "document", rule: "cover_title", evidence: [] } };
    expect(toV2Documents(docs, new Map([["d1", unproven as never]]))[0].family).toMatchObject({ fromDocument: false, page: null });
  });

  it("results saved before D-063 (fields null or absent) carry neither", () => {
    for (const ex of [base, { ...base, plan_family: null, document_class: null }]) {
      const [d] = toV2Documents(docs, new Map([["d1", ex as never]]));
      expect(d).not.toHaveProperty("family");
      expect(d).not.toHaveProperty("kind");
      expect(d).not.toHaveProperty("scanned");
      expect(d).not.toHaveProperty("scannedPages");
    }
  });
});

/* ------------------------------------------------------------------ read-back */

describe("a saved family name and kind are re-checked before a reload shows them", () => {
  const session = [{ documentId: "d1", pages: ["MADE-UP STUDENT CARE\nSchedule of benefits", "Deductible $500 per year", "", ""] }];
  const saved = (o: Partial<V2Document>) => [{ ...doc("d1"), ...o }];

  it("keeps a name printed on its page", () => {
    const [d] = confirmSavedEngineDocuments(saved({ family: { name: "Made-Up Student Care", fromDocument: true, page: 1 } }), session);
    expect(d.family).toEqual({ name: "Made-Up Student Care", fromDocument: true, page: 1 });
  });

  it("a name edited, or moved to a page that does not print it, is no longer from the document", () => {
    for (const family of [
      { name: "Best Plan Ever", fromDocument: true, page: 1 },
      { name: "Made-Up Student Care", fromDocument: true, page: 2 },
      { name: "Made-Up Student Care", fromDocument: true, page: 9 },
    ]) {
      const [d] = confirmSavedEngineDocuments(saved({ family }), session);
      expect(d.family).toEqual({ name: "Plan in this document", fromDocument: false, page: null });
    }
  });

  it("keeps only known kinds and real scanned page numbers", () => {
    const [d] = confirmSavedEngineDocuments(
      saved({ kind: "best_plan" as never, scanned: "yes" as never, scannedPages: [3, 3, 0, 99, 1.5, 4] }),
      session,
    );
    expect(d).not.toHaveProperty("kind");
    expect(d.scanned).toBe(false);
    expect(d.scannedPages).toEqual([3, 4]);
    const [ok] = confirmSavedEngineDocuments(saved({ kind: "sbc", scanned: true, scannedPages: [] }), session);
    expect(ok).toMatchObject({ kind: "sbc", scanned: true, scannedPages: [] });
  });

  it("an older saved result stays as it was (no family, no kind)", () => {
    const [d] = confirmSavedEngineDocuments(saved({}), session);
    expect(d).not.toHaveProperty("family");
    expect(d).not.toHaveProperty("kind");
    expect(d).not.toHaveProperty("scannedPages");
  });
});

/* ------------------------------------------------------------------ plan headers */

describe("plan headers (family name over its level columns)", () => {
  const levels = (id: string, o: Partial<V2Document> = {}) =>
    doc(id, {
      levels: ["Gold", "Silver"],
      facts: [
        fact({ id: `${id}1`, planLevel: "Gold" }),
        fact({ id: `${id}2`, planLevel: "Silver", quote: "$900 per year", value: value("900") }),
        fact({ id: `${id}3`, label: "Coinsurance", categoryKey: "coins", quote: "80%", value: { ...value("80"), kind: "percent" } as V2Fact["value"] }),
      ],
      ...o,
    });
  const named = levels("n", { family: { name: "Made-Up Student Care", fromDocument: true, page: 1 } });
  const unnamed = levels("u", { family: { name: "Plan in this document", fromDocument: false, page: null } });
  const old = doc("o");
  const B = bundleFromEngine([named, unnamed, old]);
  const M = demoModel(B);

  it("the family name comes from the document, with its page; else 'Plan in <file>'; old results keep the file name", () => {
    expect(B.DOCS.map((d) => [d.family, d.nameFrom, d.namePage])).toEqual([
      ["Made-Up Student Care", "document", 1],
      ["Plan in u-plan.pdf", "file", undefined],
      ["O plan", undefined, undefined],
    ]);
  });

  it("renders the family name over its levels with a link to the page that prints it", () => {
    const { html, text } = render(M, ["n~1", "n~2", "u~1", "u~2", "o"]);
    expect(html).toMatch(/<th colspan="2" scope="colgroup"[^>]*>(?:(?!<\/th>).)*Made-Up Student Care/i);
    expect(html).toContain('aria-label="Made-Up Student Care: the name as printed on page 1. Open the PDF"');
    expect(text).toContain("Plan in u-plan.pdf Name not printed in the document");
    // level names below, in document order
    expect(text).toMatch(/Gold .*Silver .*Gold .*Silver .*Plan/);
  });

  it("the same level name in two families is always shown with its family", () => {
    expect(M.nm("n~1")).toBe("Made-Up Student Care Gold");
    expect(M.nm("u~1")).toBe("Plan in u-plan.pdf Gold");
    const actions = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
    const side = textOf(
      renderToStaticMarkup(
        createElement(
          DemoContext.Provider,
          { value: actions },
          createElement(Sidebar, {
            loaded: B.DOCS.map((d) => d.id),
            sel: new Set(["n~1", "u~1"]),
            selected: ["n~1", "u~1"],
            adding: false,
            needs: initialNeeds(),
            closeRef: createRef<HTMLButtonElement>(),
            onClose: () => undefined,
            onToggleDoc: () => undefined,
            onTogglePlan: () => undefined,
            onAdd: () => undefined,
            onNeed: () => undefined,
          }),
        ),
      ),
    );
    expect(side).toContain("Showing: Made-Up Student Care Gold, Plan in u-plan.pdf Gold");
  });

  it("two documents with the same family name are two header groups, never one", () => {
    const twin = { ...unnamed, documentId: "t", filename: "u-plan.pdf" };
    const M2 = demoModel(bundleFromEngine([unnamed, twin]));
    expect(M2.famGroups(["u~1", "u~2", "t~1", "t~2"])).toEqual([
      { f: "Plan in u-plan.pdf", ids: ["u~1", "u~2"] },
      { f: "Plan in u-plan.pdf", ids: ["t~1", "t~2"] },
    ]);
  });

  it("the single-plan view names where the name comes from", () => {
    expect(render(M, ["n~1"]).html).toContain('aria-label="Made-Up Student Care: the name as printed on page 1. Open the PDF"');
    expect(render(M, ["u~1"]).text).toContain("The plan's name isn't printed in this document, so it is named after the file.");
    const old1 = render(M, ["o"]).text;
    expect(old1).not.toContain("name as printed");
    expect(old1).not.toContain("isn't printed");
  });
});

/* ------------------------------------------------------------------ same for all N levels */

describe('"Same for all N levels" merges only the same value, basis and state', () => {
  const cell = (o: Record<string, unknown>) => ({ s: "v", d: "$250", n: 250, b: "year", w: "Deductible $250", p: 3, pl: "", look: "", ...o });
  const bundle = (a: Record<string, unknown>, b: Record<string, unknown>, c: Record<string, unknown> = a): DemoBundle =>
    parseDemoBundle({
      CAT: { ded: [1, "Deductible", ""] },
      DOCS: [{ id: "g", file: "g.pdf", family: "Made-Up Care", type: "t", pages: 9, offset: 0, levels: ["A", "B", "C"], plans: ["a", "b", "c"], initial: true, contacts: [] }],
      PLANS: { a: ["g", "A"], b: ["g", "B"], c: ["g", "C"] },
      FACTS: { a: { ded: cell(a) }, b: { ded: cell(b) }, c: { ded: cell(c) } },
    });
  const merged = (B: DemoBundle) => {
    const M = demoModel(B);
    return M.sameForAllLevels(M.famGroups(["a", "b", "c"])[0], "ded");
  };

  it("merges when every level states the same value, basis and state", () => {
    expect(merged(bundle({}, {}))).toBe(3);
  });

  it("never merges the same number on a different basis", () => {
    expect(merged(bundle({}, { b: "incident" }))).toBe(0);
    expect(merged(bundle({ b: "" }, {}))).toBe(0);
  });

  it("never merges a different state, value kind or evidence", () => {
    expect(merged(bundle({}, { s: "u" }))).toBe(0);
    expect(merged(bundle({ k: "amount" }, { k: "percent" }, { k: "amount" }))).toBe(0);
    expect(merged(bundle({}, { p: 4 }))).toBe(0);
    expect(merged(bundle({}, { w: "Deductible: $250 per illness" }))).toBe(0);
  });

  it("engine results: the per-illness level is not merged with the per-year level", () => {
    const L = doc("l", {
      levels: ["Gold", "Silver"],
      facts: [
        fact({ id: "g", planLevel: "Gold", quote: "$250", value: value("250", "per_year") }),
        fact({ id: "s", planLevel: "Silver", quote: "$250", value: value("250", "per_incident") }),
      ],
    });
    const M = demoModel(bundleFromEngine([L]));
    expect(M.sameForAllLevels(M.famGroups(["l~1", "l~2"])[0], "ded")).toBe(0);
    const S = doc("s", { levels: ["Gold", "Silver"], facts: [fact({ id: "x", quote: "$250", value: value("250") })] });
    const MS = demoModel(bundleFromEngine([S]));
    expect(MS.sameForAllLevels(MS.famGroups(["s~1", "s~2"])[0], "ded")).toBe(2); // one shared fact
  });
});

/* ------------------------------------------------------------------ document kind */

describe("document kind and scanned pages", () => {
  const kinds = [
    ["sbc", "Benefits summary (SBC)"],
    ["international_student_plan", "International student plan"],
    ["travel_medical_plan", "Travel medical plan"],
    ["certificate_or_id_card", "Certificate / ID card"],
    ["marketing_brochure", "Marketing brochure"],
    ["unknown", "Unknown document type (read best effort)"],
  ] as const;

  it.each(kinds)("%s is labelled %s", (kind, label) => {
    const B = bundleFromEngine([doc("k", { kind })]);
    expect(B.DOCS[0].type).toBe(label);
    expect(render(demoModel(B), ["k"]).text).toContain(label);
  });

  it("a certificate or ID card says it only covers what it prints", () => {
    const { text } = render(demoModel(bundleFromEngine([doc("c", { kind: "certificate_or_id_card" })])), ["c"]);
    expect(text).toContain("This document only covers what it prints — upload the full plan document for the rest.");
  });

  it("a fully scanned document says it has no text we can read", () => {
    const B = bundleFromEngine([doc("s", { kind: "unknown", scanned: true, scannedPages: [1, 2, 3, 4], facts: [] })]);
    const { text } = render(demoModel(B), ["s"]);
    expect(text).toContain("Scanned document — it has no text we can read.");
    expect(text).not.toContain("are images and were not read");
  });

  it("scanned pages inside a document are named", () => {
    const one = render(demoModel(bundleFromEngine([doc("p", { kind: "sbc", scannedPages: [8] })])), ["p"]).text;
    expect(one).toContain("Page 8 is an image and was not read.");
    const many = render(demoModel(bundleFromEngine([doc("p", { kind: "sbc", scannedPages: [9, 10, 12] })])), ["p"]).text;
    expect(many).toContain("Pages 9, 10 and 12 are images and were not read.");
  });

  it("says the document's own sentence that costs are after the deductible, read from its page only", () => {
    const printed = "All copayment and coinsurance costs shown in this cha rt are after your  deductible has been met, if a deductible applies.";
    const saved = [doc("p", { kind: "sbc", afterDeductiblePage: 1 })];
    const at = (pages: string[]) =>
      render(demoModel(bundleFromEngine(confirmSavedEngineDocuments(saved, [{ documentId: "p", pages }]))), ["p"]).text;
    expect(at(["cover", printed])).toContain("Page 2 says: ");
    expect(at(["cover", printed])).toContain("are after your deductible has been met, if a deductible applies.");
    expect(at(["cover", "nothing of the kind"])).not.toContain("after your deductible"); // a saved page is not trusted
  });

  it("old saved results (no kind) render as before: no label, no notice", () => {
    const B = bundleFromEngine([doc("o")]);
    expect(B.DOCS[0].type).toBe("Uploaded document");
    const { text } = render(demoModel(B), ["o"]);
    for (const [, label] of kinds) expect(text).not.toContain(label);
    expect(text).not.toMatch(/only covers what it prints|Scanned document|were not read|was not read/);
  });
});
