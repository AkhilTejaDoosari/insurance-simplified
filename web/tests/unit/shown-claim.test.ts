/**
 * The shown claim (app/lib/engine/shown-claim.ts, work order step 4): the conditions a
 * verified value travels with, and the two display slots behind flags that are OFF by
 * default ("Found, not fully confirmed" with a reason; "Two different values, pages X and
 * Y"). Invented plans only.
 */
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { carried, conflictText, shownConditions } from "@/app/lib/engine/shown-claim";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import type { V2Document, V2Fact } from "@/app/lib/engine/client";
import { bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { demoModel } from "@/app/demo/lib/demo-logic";
import { Cell, DemoContext } from "@/app/demo/components/shared";
import { screenRows, rowPieces } from "@/app/lib/chat/screen-rows";

(globalThis as { React?: typeof React }).React ??= React;

const perVisit = (n: string) =>
  ({ kind: "amount", number: n, currency: "USD", text: null, basis: "per_visit", year_kind: null, counts_toward_deductible: null }) as V2Fact["value"];
const vf = (o: Partial<V2Fact> & Pick<V2Fact, "id" | "label" | "quote" | "page">): V2Fact => ({
  column: "",
  state: "verified",
  categoryKey: null,
  value: null,
  ...o,
});
const CATS = [
  { key: "spec", name: "Specialist visit", tier: 1, order: 1, explain: "" },
  { key: "pt", name: "Physical therapy", tier: 2, order: 2, explain: "" },
  { key: "er", name: "Emergency room", tier: 1, order: 3, explain: "" },
  { key: "uc", name: "Urgent care", tier: 2, order: 4, explain: "" },
];
const PAGES = [
  "Made-Up Plan",
  "Specialist visit $40 copay per visit\nPhysical therapy $25 copay per visit after deductible\nUrgent care $50 copay or $75 copay",
  "Emergency room $150 copay per visit",
  "Emergency room $250 copay per visit",
];
const DOC: V2Document = {
  documentId: "d1",
  filename: "made-up.pdf",
  pages: 4,
  facts: [
    // a condition not printed on its page: couldn't confirm (D-104)
    vf({ id: "f-spec", label: "Specialist visit", quote: "$40 copay per visit", page: 2, categoryKey: "spec", value: perVisit("40"), conditions: ["limited to 12 visits"] }),
    // a condition inside its printed words: verified, nothing extra to list
    vf({ id: "f-pt", label: "Physical therapy", quote: "$25 copay per visit after deductible", page: 2, categoryKey: "pt", value: perVisit("25"), conditions: ["after deductible"] }),
    // the engine's conflict, its two pages
    vf({ id: "f-er", label: "Emergency room", quote: "$150 copay per visit", page: 3, categoryKey: "er", state: "conflicting", conflictPages: [3, 4] }),
    // several amounts saved as couldn't confirm
    vf({ id: "f-uc", label: "Urgent care", quote: "$50 copay or $75 copay", page: 2, categoryKey: "uc", state: "couldnt_confirm" }),
  ],
  openItems: [],
  categories: CATS,
  categorySearch: {},
  checksIncomplete: false,
};
const SESSION = [{ documentId: "d1", pages: PAGES }];

function card(docs: V2Document[], key: string): string {
  const M = demoModel(bundleFromEngine(docs));
  const value = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
  const html = renderToStaticMarkup(createElement(DemoContext.Provider, { value }, createElement(Cell, { id: "d1", k: key })));
  return html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
}

afterEach(() => vi.unstubAllEnvs());

describe("shownConditions: every stored condition of a verified value, once, unless its printed words carry it", () => {
  it("lists conditions outside the printed words, verified only", () => {
    expect(shownConditions({ state: "verified", quote: "$40 copay", conditions: ["Prior authorization required", " prior  authorization required "] })).toEqual([
      "Prior authorization required",
    ]);
    expect(shownConditions({ state: "verified", quote: "$40 copay after deductible", conditions: ["after deductible"] })).toEqual([]);
    expect(shownConditions({ state: "couldnt_confirm", quote: "$40", conditions: ["limited to 12 visits"] })).toEqual([]);
  });
  it("never counts a number as carried by a longer one", () => {
    expect(carried("limited to 12 visits", "limited to 120 visits")).toBe(false);
    expect(shownConditions({ state: "verified", quote: "$40, limited to 120 visits", conditions: ["limited to 12 visits"] })).toEqual([
      "limited to 12 visits",
    ]);
  });
});

describe("flags OFF (default): nothing new shows for these states", () => {
  it("a couldn't-confirm value keeps its words, no reason, no 'Found'", () => {
    const docs = confirmSavedEngineDocuments([DOC], SESSION);
    expect(docs[0].facts.every((f) => f.found === undefined && f.conflictPages === undefined)).toBe(true);
    for (const k of ["spec", "uc"]) {
      const t = card(docs, k);
      expect(t).toContain("Couldn't confirm");
      expect(t).not.toContain("Found, not fully confirmed");
    }
    expect(card(docs, "er")).not.toContain("Two different values");
  });
  it("a stored reason is never trusted", () => {
    const tampered = { ...DOC, facts: DOC.facts.map((f) => ({ ...f, found: "several_amounts" as const })) };
    const docs = confirmSavedEngineDocuments([tampered], SESSION);
    expect(docs[0].facts.some((f) => f.found !== undefined)).toBe(false);
  });
});

describe("flags ON: the yellow reason and the conflict slot", () => {
  it("'Found, not fully confirmed' with the read-back's reason", () => {
    vi.stubEnv("DISPLAY_FOUND_NOT_CONFIRMED", "1");
    const docs = confirmSavedEngineDocuments([DOC], SESSION);
    const byId = Object.fromEntries(docs[0].facts.map((f) => [f.id, f]));
    expect(byId["f-spec"].found).toBe("condition_not_printed");
    expect(byId["f-uc"].found).toBe("several_amounts");
    expect(byId["f-pt"].found).toBeUndefined();
    const t = card(docs, "spec");
    expect(t).toContain("Found, not fully confirmed");
    expect(t).toContain("A condition read with this value isn't printed on page 2.");
    expect(card(docs, "uc")).toContain("it isn't clear which one applies");
  });
  it("'Two different values, pages 3 and 4'", () => {
    vi.stubEnv("DISPLAY_CONFLICT_PAGES", "1");
    const docs = confirmSavedEngineDocuments([DOC], SESSION);
    expect(card(docs, "er")).toContain("Two different values, pages 3 and 4");
    expect(conflictText([5, 5])).toBe("Two different values on page 5");
  });
  it("a conflict page outside the document is never shown", () => {
    vi.stubEnv("DISPLAY_CONFLICT_PAGES", "1");
    const bad = { ...DOC, facts: DOC.facts.map((f) => (f.id === "f-er" ? { ...f, conflictPages: [3, 9] } : f)) };
    expect(card(confirmSavedEngineDocuments([bad], SESSION), "er")).not.toContain("Two different values");
  });
  it("the flags never change a state: the verified set is the same on and off", () => {
    const off = confirmSavedEngineDocuments([DOC], SESSION)[0].facts.map((f) => [f.id, f.state]);
    vi.stubEnv("DISPLAY_FOUND_NOT_CONFIRMED", "1");
    vi.stubEnv("DISPLAY_CONFLICT_PAGES", "1");
    const on = confirmSavedEngineDocuments([DOC], SESSION)[0].facts.map((f) => [f.id, f.state]);
    expect(on).toEqual(off);
  });
});

describe("chat states a verified value only with its conditions", () => {
  it("rowPieces carries the row's conditions", () => {
    const doc: V2Document = {
      ...DOC,
      facts: [vf({ id: "f-spec", label: "Specialist visit", quote: "$40 copay per visit", page: 2, categoryKey: "spec", value: perVisit("40"), conditions: ["Specialist visit"] })],
    };
    const [confirmed] = confirmSavedEngineDocuments([doc], SESSION);
    const row = screenRows([confirmed]).rowOf("d1", "d1", "f-spec");
    expect(row?.conditions).toEqual(["Specialist visit"]);
    const text = rowPieces(row!, 0).map((p) => ("text" in p ? p.text : "")).join("");
    expect(text).toContain("$40");
    expect(text).toContain("conditions: Specialist visit");
  });
});
