/**
 * Yellow, "Found, not fully confirmed" (owner 2026-12-12, beta.1 lane L1). The engine sends a
 * couldn't-confirm fact with `found_not_confirmed` (reason `governing_text_unverified`): its
 * value, and the printed words a reader proposed for the row's limitations cell. The web
 * re-confirms the value and the limitation words on the page (as a verified value) or drops
 * it to plain couldn't confirm. It shows on the card only - never in a comparison cell, the
 * match score, the chat's verified answers or the export's values. Invented plans only.
 */
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toV2Documents, type V2Document, type V2Fact } from "@/app/lib/engine/client";
import { confirmSavedEngineDocuments, tableFromEngineDocuments } from "@/app/lib/engine/read-back";
import { bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { demoModel } from "@/app/demo/lib/demo-logic";
import { Cell, DemoContext } from "@/app/demo/components/shared";
import { screenRows, rowPieces } from "@/app/lib/chat/screen-rows";
import type { SessionDocument } from "@/app/lib/session";

(globalThis as { React?: typeof React }).React ??= React;

const SHA = "c".repeat(64);
const LIMIT = "Prior authorization required for imaging";
const PAGE2 = `Diagnostic test $50 copay per test ${LIMIT} Specialist visit $40 copay per visit`;
const PAGES = ["Made-Up Plan cover", PAGE2];
const perTest = (n: string) =>
  ({ kind: "amount", number: n, currency: "USD", text: null, basis: "per_visit", year_kind: null, counts_toward_deductible: null }) as NonNullable<V2Fact["value"]>;

/** The engine's yellow fact (couldn't confirm, its value only in `found_not_confirmed`). */
function engineYellow(o: Record<string, unknown> = {}) {
  return {
    id: "f-y",
    plan_id: "doc-1",
    benefit_label: "Diagnostic test",
    category_key: "dx",
    state: "couldnt_confirm",
    scope: "shared",
    qualifiers: { network_tier: "unspecified", person_level: "unspecified", condition: null, plan_level_id: null, covered_person: null },
    value: null,
    semantics: { negated: false, exceptions: [], conditions: [], limits: [] },
    evidence: [{ document_sha256: SHA, page: 2, value_span: { page: 2, start: 0, end: 10 } }],
    provenance: { parser: { name: "opendataloader", version: "t" }, created_at: "2026-12-12T00:00:00Z" },
    check_page: 2,
    held_because: [],
    found_not_confirmed: { reason: "governing_text_unverified", value: perTest("50"), limitation_text: LIMIT },
    ...o,
  };
}
const extraction = (facts: unknown[]) => ({
  document_sha256: SHA,
  pages: 2,
  plan_levels: [],
  facts,
  printed: Object.fromEntries((facts as { id: string }[]).map((f) => [f.id, { text: "$50 copay per test", column_header: "In-Network" }])),
  categories: [{ key: "dx", name: "Diagnostic test", tier: 1, order: 1, explain: "" }],
  category_search: {},
  open_items: [],
});
const SESSION_DOC = { documentId: "doc-1", filename: "made-up.pdf", pageCount: 2 } as SessionDocument;
const SESSION = [{ documentId: "doc-1", pages: PAGES }];

function firstView(facts: unknown[]): V2Document[] {
  const docs = toV2Documents([SESSION_DOC], new Map([["doc-1", extraction(facts) as never]]));
  return confirmSavedEngineDocuments(docs, SESSION);
}

function render(docs: V2Document[], card: boolean): string {
  const M = demoModel(bundleFromEngine(docs));
  const value = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
  const html = renderToStaticMarkup(createElement(DemoContext.Provider, { value }, createElement(Cell, { id: "doc-1", k: "dx", card })));
  return html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
}

// Yellow is off by default (constitution II, D-159); these tests switch it on.
beforeEach(() => vi.stubEnv("DISPLAY_FOUND_NOT_CONFIRMED", "1"));
afterEach(() => vi.unstubAllEnvs());

describe("the engine's yellow reaches the card, re-confirmed on its page", () => {
  it("carries the value, the reason and the printed limitation words; never verified", () => {
    const [d] = firstView([engineYellow()]);
    const f = d.facts[0];
    expect(f).toMatchObject({ state: "couldnt_confirm", value: null, page: 2, quote: "$50 copay per test" });
    expect(f.yellow).toMatchObject({ reason: "governing_text_unverified", limitation: LIMIT });
    expect(f.yellow?.value?.number).toBe("50");
  });

  it("shows on the card: value, reason, the limitation words as not confirmed for this row, the page", () => {
    const t = render(firstView([engineYellow()]), true);
    expect(t).toContain("Found, not fully confirmed");
    expect(t).toContain("$50");
    expect(t).toContain("couldn't confirm the limitations for this row");
    expect(t).toContain(`“${LIMIT}”`);
    expect(t).toContain("not confirmed for this row");
    expect(t).toContain("Page 2");
  });

  it("without a printed limitation it says so and gives the page, never inventing words", () => {
    const t = render(firstView([engineYellow({ found_not_confirmed: { reason: "governing_text_unverified", value: perTest("50"), limitation_text: null } })]), true);
    expect(t).toContain("Found, not fully confirmed");
    expect(t).toContain("No limitations text could be confirmed for this row - check page 2.");
  });

  it("a comparison cell shows it as plain couldn't confirm, without the value", () => {
    const t = render(firstView([engineYellow()]), false);
    expect(t).toContain("Couldn't confirm");
    expect(t).not.toContain("Found, not fully confirmed");
    expect(t).toContain("Check page 2"); // the printed words stay; no value is shown
    expect(t).not.toContain("couldn't confirm the limitations");
    expect(t).not.toContain(LIMIT);
  });

  it("with the flag off (default) it is plain couldn't confirm, also one saved before", () => {
    const saved = firstView([engineYellow()]);
    expect(saved[0].facts[0].yellow).toBeDefined();
    vi.stubEnv("DISPLAY_FOUND_NOT_CONFIRMED", "");
    expect(confirmSavedEngineDocuments(saved, SESSION)[0].facts[0].yellow).toBeUndefined();
    const docs = firstView([engineYellow()]);
    expect(docs[0].facts[0].yellow).toBeUndefined();
    const t = render(docs, true);
    expect(t).toContain("Couldn't confirm");
    expect(t).not.toContain("Found, not fully confirmed");
    expect(t).toContain("Page 2");
  });

  it("with the flag on it carries its own reason only", () => {
    const f = firstView([engineYellow()])[0].facts[0];
    expect(f.yellow).toBeDefined();
    expect(f.found).toBeUndefined();
  });
});

describe("the read-back drops a yellow it cannot re-confirm to plain couldn't confirm", () => {
  const saved = () => firstView([engineYellow()]);
  const reread = (change: (f: V2Fact) => V2Fact, pages = PAGES) => {
    const [d] = saved();
    return confirmSavedEngineDocuments([{ ...d, facts: d.facts.map(change) }], [{ documentId: "doc-1", pages }])[0].facts[0];
  };

  it("keeps an untouched yellow on reload", () => {
    expect(reread((f) => JSON.parse(JSON.stringify(f)) as V2Fact).yellow).toBeDefined();
  });

  it.each([
    ["a value whose number is not printed", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, value: perTest("500") } })],
    ["limitation words the page does not print", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, limitation: "No limits apply" } })],
    ["a condition the page does not print", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, conditions: ["after 90 days"] } })],
    ["another reason", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, reason: "external_reference" as never } })],
    ["a held value", (f: V2Fact) => ({ ...f, held: ["hidden_text" as const] })],
    ["a verified fact", (f: V2Fact) => ({ ...f, state: "verified" as const, value: perTest("50") })],
    ["a quote moved to another page", (f: V2Fact) => ({ ...f, page: 1 })],
    ["a covered claim", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, value: { ...perTest("50"), kind: "covered", number: null, currency: null } as NonNullable<V2Fact["value"]> } })],
  ])("%s", (_name, change) => {
    expect(reread(change).yellow).toBeUndefined();
  });

  it("a cell printing several amounts the value does not carry is never yellow", () => {
    const pages = ["cover", `Diagnostic test $50 copay or $75 copay per test ${LIMIT}`];
    const [d] = confirmSavedEngineDocuments(
      toV2Documents([SESSION_DOC], new Map([["doc-1", { ...extraction([engineYellow()]), printed: { "f-y": { text: "$50 copay or $75 copay per test", column_header: "" } } } as never]])),
      [{ documentId: "doc-1", pages }],
    );
    expect(d.facts[0].yellow).toBeUndefined();
  });
});

describe("a yellow is never a verified value anywhere else", () => {
  it("the match score treats it as unknown, as any couldn't confirm", () => {
    const M = demoModel(bundleFromEngine(firstView([engineYellow()])));
    expect(M.F("doc-1", "dx")).toMatchObject({ s: "u", n: 0, d: "Check page 2" });
  });

  it("the export says couldn't confirm and never prints the yellow value or limitation", () => {
    const docs = firstView([engineYellow()]);
    const table = tableFromEngineDocuments([SESSION_DOC], docs);
    const text = JSON.stringify(table);
    expect(table.rows[0].values[0].display).toBe("Couldn't confirm - check page 2");
    expect(text).not.toContain(LIMIT);
  });

  it("chat gives it no verified value", () => {
    const [d] = firstView([engineYellow()]);
    const row = screenRows([d]).rowOf("doc-1", "doc-1", "f-y");
    expect(row).not.toBeNull();
    expect(row!.state).toBe("u");
    const text = rowPieces(row!, 0).map((p) => ("text" in p ? p.text : "")).join("");
    expect(text).not.toContain(LIMIT);
    expect(text).not.toMatch(/\$50(?! copay per test)/);
  });
});
