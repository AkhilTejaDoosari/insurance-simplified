/**
 * Yellow, "Depends on another document" (owner 2026-12-12, beta.1 plan 2 lane X). The engine
 * sends a couldn't-confirm fact with `found_not_confirmed` reason `outside_reference`: its
 * value, the page of this PDF where the reference to the other document is printed and the
 * printed reference words. Behind its own flag DISPLAY_YELLOW_OUTSIDE_REFERENCE (off by
 * default, separate from DISPLAY_FOUND_NOT_CONFIRMED): with it off nothing new is shown.
 * With it on the web re-confirms the value and the reference words on their page or drops
 * it. Card only - never compare, match score, chat or export. Invented plans only.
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

const FLAG = "DISPLAY_YELLOW_OUTSIDE_REFERENCE";
const SHA = "d".repeat(64);
const REF = "Please refer to your preventive schedule for additional information.";
const PAGE2 = `Preventive care $0 copay per visit Deductible does not apply. ${REF} Specialist visit $40 copay per visit`;
const PAGES = ["Made-Up Plan cover", PAGE2, "Other costs page"];
const perVisit = (n: string) =>
  ({ kind: "amount", number: n, currency: "USD", text: null, basis: "per_visit", year_kind: null, counts_toward_deductible: null }) as NonNullable<V2Fact["value"]>;

function engineYellow(o: Record<string, unknown> = {}, found: Record<string, unknown> = {}) {
  return {
    id: "f-o",
    plan_id: "doc-1",
    benefit_label: "Preventive care",
    category_key: "prev",
    state: "couldnt_confirm",
    scope: "shared",
    qualifiers: { network_tier: "unspecified", person_level: "unspecified", condition: null, plan_level_id: null, covered_person: null },
    value: null,
    semantics: { negated: false, exceptions: [], conditions: ["Deductible does not apply."], limits: [] },
    evidence: [{ document_sha256: SHA, page: 2, value_span: { page: 2, start: 0, end: 10 } }],
    provenance: { parser: { name: "opendataloader", version: "t" }, created_at: "2026-12-12T00:00:00Z" },
    check_page: 2,
    held_because: [],
    found_not_confirmed: { reason: "outside_reference", value: perVisit("0"), limitation_text: null, reference_page: 2, reference_words: [REF], ...found },
    ...o,
  };
}
const extraction = (facts: unknown[]) => ({
  document_sha256: SHA,
  pages: 3,
  plan_levels: [],
  facts,
  printed: Object.fromEntries((facts as { id: string }[]).map((f) => [f.id, { text: "$0 copay per visit", column_header: "In-Network" }])),
  categories: [{ key: "prev", name: "Preventive care", tier: 1, order: 1, explain: "" }],
  category_search: {},
  open_items: [],
});
const SESSION_DOC = { documentId: "doc-1", filename: "made-up.pdf", pageCount: 3 } as SessionDocument;
const SESSION = [{ documentId: "doc-1", pages: PAGES }];

function firstView(facts: unknown[]): V2Document[] {
  const docs = toV2Documents([SESSION_DOC], new Map([["doc-1", extraction(facts) as never]]));
  return confirmSavedEngineDocuments(docs, SESSION);
}

function render(docs: V2Document[], card: boolean): string {
  const M = demoModel(bundleFromEngine(docs));
  const value = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
  const html = renderToStaticMarkup(createElement(DemoContext.Provider, { value }, createElement(Cell, { id: "doc-1", k: "prev", card })));
  return html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
}

afterEach(() => vi.unstubAllEnvs());

describe("its own flag, off by default", () => {
  it("with the flag off (default) it is a plain couldn't confirm on every surface", () => {
    const [d] = firstView([engineYellow()]);
    expect(d.facts[0].yellow).toBeUndefined();
    const t = render([d], true);
    expect(t).not.toContain("Found, not fully confirmed");
    expect(t).not.toContain("Depends on another document");
    expect(t).not.toContain(REF);
  });

  it("DISPLAY_FOUND_NOT_CONFIRMED alone does not switch it on", () => {
    vi.stubEnv("DISPLAY_FOUND_NOT_CONFIRMED", "1");
    expect(firstView([engineYellow()])[0].facts[0].yellow).toBeUndefined();
  });

  it("its flag does not touch the limitations yellow", () => {
    const governing = engineYellow({ id: "f-g" }, { reason: "governing_text_unverified", reference_page: null, reference_words: [] });
    expect(firstView([governing])[0].facts[0].yellow).toBeUndefined(); // off by default too (D-159)
    vi.stubEnv(FLAG, "1");
    expect(firstView([governing])[0].facts[0].yellow).toBeUndefined();
    vi.stubEnv("DISPLAY_FOUND_NOT_CONFIRMED", "1");
    expect(firstView([governing])[0].facts[0].yellow?.reason).toBe("governing_text_unverified");
  });
});

describe("with the flag on, the card shows it re-confirmed on its page", () => {
  beforeEach(() => vi.stubEnv(FLAG, "1"));

  it("carries the value, the reference page and the printed reference words; never verified", () => {
    const f = firstView([engineYellow()])[0].facts[0];
    expect(f).toMatchObject({ state: "couldnt_confirm", value: null, page: 2 });
    expect(f.yellow).toMatchObject({ reason: "outside_reference", referencePage: 2, reference: [REF], limitation: null });
    expect(f.yellow?.value?.number).toBe("0");
  });

  it("shows the value, 'Depends on another document — check page 2', the printed words and the conditions", () => {
    const t = render(firstView([engineYellow()]), true);
    expect(t).toContain("Found, not fully confirmed");
    expect(t).toContain("$0");
    expect(t).toContain("Depends on another document — check page 2");
    expect(t).toContain(`“${REF}”`);
    expect(t).toContain("Deductible does not apply");
    expect(t).not.toContain("Verified");
  });

  it("the page link goes to the page where the reference is printed", () => {
    const docs = firstView([engineYellow({}, { reference_page: 3, reference_words: ["Other costs page"] })]);
    expect(demoModel(bundleFromEngine(docs)).F("doc-1", "prev")?.y?.rp).toBe(3);
    const t = render(docs, true);
    expect(t).toContain("Depends on another document — check page 3");
    expect(t).toContain("Page 3"); // the one-click page button
  });

  it("a comparison cell shows it as plain couldn't confirm, without the value or the words", () => {
    const t = render(firstView([engineYellow()]), false);
    expect(t).toContain("Couldn't confirm");
    expect(t).not.toContain("Found, not fully confirmed");
    expect(t).not.toContain("Depends on another document");
    expect(t).not.toContain(REF);
  });
});

describe("the read-back drops one it cannot re-confirm (flag on)", () => {
  beforeEach(() => vi.stubEnv(FLAG, "1"));
  const reread = (change: (f: V2Fact) => V2Fact) => {
    const [d] = firstView([engineYellow()]);
    return confirmSavedEngineDocuments([{ ...d, facts: d.facts.map(change) }], SESSION)[0].facts[0];
  };

  it("keeps an untouched one on reload", () => {
    expect(reread((f) => JSON.parse(JSON.stringify(f)) as V2Fact).yellow?.reason).toBe("outside_reference");
  });

  it.each([
    ["reference words the page does not print", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, reference: ["Call us for the schedule."] } })],
    ["reference words printed on another page", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, referencePage: 1 } })],
    ["no reference words", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, reference: [] } })],
    ["no reference page", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, referencePage: undefined } })],
    ["a page the document does not have", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, referencePage: 9 } })],
    ["limitation words on this kind", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, limitation: REF } })],
    ["a value whose number is not printed", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, value: perVisit("25") } })],
    ["a condition the page does not print", (f: V2Fact) => ({ ...f, yellow: { ...f.yellow!, conditions: ["after 90 days"] } })],
    ["a held value", (f: V2Fact) => ({ ...f, held: ["hidden_text" as const] })],
    ["a verified fact", (f: V2Fact) => ({ ...f, state: "verified" as const, value: perVisit("0") })],
  ])("%s", (_name, change) => {
    expect(reread(change).yellow).toBeUndefined();
  });

  it("a saved one is dropped once the flag is off again", () => {
    const [d] = firstView([engineYellow()]);
    vi.stubEnv(FLAG, "");
    expect(confirmSavedEngineDocuments([d], SESSION)[0].facts[0].yellow).toBeUndefined();
  });
});

describe("never a verified value anywhere else (flag on)", () => {
  beforeEach(() => vi.stubEnv(FLAG, "1"));

  it("the match score treats it as unknown", () => {
    const M = demoModel(bundleFromEngine(firstView([engineYellow()])));
    expect(M.F("doc-1", "prev")).toMatchObject({ s: "u", n: 0, d: "Check page 2" });
  });

  it("the export says couldn't confirm and never prints the value or the reference words", () => {
    const table = tableFromEngineDocuments([SESSION_DOC], firstView([engineYellow()]));
    expect(table.rows[0].values[0].display).toBe("Couldn't confirm - check page 2");
    expect(JSON.stringify(table)).not.toContain(REF);
  });

  it("chat gives it no verified value", () => {
    const [d] = firstView([engineYellow()]);
    const row = screenRows([d]).rowOf("doc-1", "doc-1", "f-o");
    expect(row).not.toBeNull();
    expect(row!.state).toBe("u");
    const text = rowPieces(row!, 0).map((p) => ("text" in p ? p.text : "")).join("");
    expect(text).not.toContain(REF);
    expect(text).not.toContain("Depends on another document");
  });
});
