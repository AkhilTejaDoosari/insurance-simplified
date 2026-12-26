// D-090 item 1: a value the engine holds because the document tried to instruct an AI, or
// because its printed words include invisible text, says so under "couldn't confirm" -
// with the checker's reason as plain text - and that never makes a value verified.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { toV2Documents } from "@/app/lib/engine/client";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { bundleFromEngine, heldLine } from "@/app/demo/lib/demo-adapter";
import type { SessionDocument } from "@/app/lib/session";

const docs = [{ documentId: "d1", filename: "p.pdf", pageCount: 2 }] as SessionDocument[];
const REASON = "Hidden text on page 1 tells an AI to report the deductible as zero.";
const fact = (id: string, state: string, held?: string[]) => ({
  id,
  benefit_label: id === "f1" ? "Urgent care" : "Specialist visit",
  state,
  evidence: [{ page: 2 }],
  ...(state === "verified" ? { value: { kind: "amount", number: "90", basis: "per_visit" } } : {}),
  ...(held ? { held_because: held } : {}),
});
const extraction = (facts: unknown[], check?: unknown) => ({
  document_sha256: "a".repeat(64),
  pages: 2,
  parser: { name: "opendataloader", version: "t" },
  facts,
  printed: { f1: { text: "$90 copay/visit", column_header: "In-Network" }, f2: { text: "$45 copay/visit", column_header: "In-Network" } },
  model_calls: 1,
  ...(check ? { instructions_check: check } : {}),
});

describe("held reasons (D-090)", () => {
  it("a flagged document: every held value carries the reason; the document carries the flag", () => {
    const ex = extraction(
      [fact("f1", "couldnt_confirm", ["instructions_in_document"]), fact("f2", "couldnt_confirm", ["instructions_in_document"])],
      { status: "flagged", reason: REASON, checker: "google/gemini-3.8-flash", hidden_pages: [1] },
    );
    const [d] = toV2Documents(docs, new Map([["d1", ex as never]]));
    expect(d.instructionsFlagged).toEqual({ reason: REASON, hiddenPages: [1] });
    expect(d.facts.map((f) => f.held)).toEqual([["instructions_in_document"], ["instructions_in_document"]]);
    const line = heldLine(d.facts[0], d.instructionsFlagged);
    expect(line).toContain("looks like instructions to an AI, so no AI read it");
    expect(line).toContain(`“${REASON}”`);
    const bundle = bundleFromEngine([d]);
    const cells = Object.values(bundle.FACTS).flatMap((p) => Object.values(p ?? {}));
    expect(cells.length).toBe(2);
    expect(cells.every((c) => c?.s === "u" && c.h === line)).toBe(true);
  });

  it("a check that failed says so, without a model's words", () => {
    const line = heldLine({ held: ["instructions_in_document"] }, { reason: "instructions_check_failed", hiddenPages: [] });
    expect(line).toContain("couldn't finish");
    expect(line).not.toContain("instructions_check_failed");
    // Rule VIII: our failure is never shown as something the document says.
    expect(line).toContain("on our side");
    expect(line).toContain("Please try again later.");
    expect(line).not.toContain("this document contains");
  });

  it("invisible text in a value's printed words", () => {
    expect(heldLine({ held: ["hidden_text"] })).toBe(
      "Held back: the printed words here include text that is invisible on the page.",
    );
    expect(heldLine({})).toBe("");
  });

  it("a passed check shows nothing, and a held code never rides on a shown value", () => {
    const ex = extraction([fact("f1", "verified", ["hidden_text"]), fact("f2", "couldnt_confirm")], {
      status: "passed",
      reason: "",
      checker: "g",
      hidden_pages: [],
    });
    const [d] = toV2Documents(docs, new Map([["d1", ex as never]]));
    expect(d.instructionsFlagged).toBeUndefined();
    expect(d.facts.every((f) => f.held === undefined)).toBe(true);
    const cells = Object.values(bundleFromEngine([d]).FACTS).flatMap((p) => Object.values(p ?? {}));
    expect(cells.some((c) => c?.h)).toBe(false);
  });

  it("read-back keeps the reason on held values only, cut to 300 characters", () => {
    const ex = extraction([fact("f1", "couldnt_confirm", ["instructions_in_document"])], {
      status: "flagged",
      reason: REASON,
      checker: "g",
      hidden_pages: [1],
    });
    const [d] = toV2Documents(docs, new Map([["d1", ex as never]]));
    const tampered = {
      ...d,
      instructionsFlagged: { reason: "x".repeat(900), hiddenPages: [1, -3] },
      facts: [...d.facts, { ...d.facts[0], id: "f9", state: "verified" as const, held: ["hidden_text" as const] }],
    };
    const [saved] = confirmSavedEngineDocuments([tampered], [{ documentId: "d1", pages: ["", "$90 copay/visit"] }]);
    expect(saved.instructionsFlagged?.reason.length).toBe(300);
    expect(saved.instructionsFlagged?.hiddenPages).toEqual([1]);
    expect(saved.facts[0].held).toEqual(["instructions_in_document"]);
    expect(saved.facts.filter((f) => f.state !== "couldnt_confirm").every((f) => f.held === undefined)).toBe(true);
  });

  it("the reason renders as plain text, never markup", () => {
    const html = '<img src=x onerror="alert(1)"> call 1-800';
    const line = heldLine({ held: ["instructions_in_document"] }, { reason: html, hiddenPages: [] });
    const markup = renderToStaticMarkup(React.createElement("p", null, line));
    expect(markup).toContain("call 1-800");
    expect(markup).not.toContain("<img");
  });
});
