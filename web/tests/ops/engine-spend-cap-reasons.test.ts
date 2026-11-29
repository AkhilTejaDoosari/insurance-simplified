// The engine refuses every model call without a usable spend cap (D-053) and says so in
// `checks_incomplete_reasons` (spend_cap_not_set / spend_cap_invalid /
// spend_cap_zero_paid_call). The web shows that as the same "busy, try again later"
// state as its own spend cap (checksBusy -> ChecksNotice busy), never as a document fact:
// the document's facts are unchanged, nothing becomes verified.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React, { createElement } from "react";
// components compile with the classic JSX runtime and read `React` at render time
(globalThis as Record<string, unknown>).React ??= React;
import { SPEND_CAP_REASONS, spendCapRefused, toV2Documents } from "@/app/lib/engine/client";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { ChecksNotice } from "@/app/demo/components/LiveScreens";
import { BUSY_MESSAGE } from "@/app/lib/ops/spend-cap";
import type { SessionDocument } from "@/app/lib/session";

const docs = [{ documentId: "d1", filename: "p.pdf", pageCount: 2 }] as SessionDocument[];
const extraction = (extra: Record<string, unknown>) => ({
  document_sha256: "a".repeat(64),
  pages: 2,
  parser: { name: "opendataloader", version: "t" },
  facts: [{ id: "f1", benefit_label: "Urgent care", state: "couldnt_confirm", evidence: [{ page: 2 }] }],
  printed: { f1: { text: "$90 copay/visit", column_header: "In-Network" } },
  model_calls: 0,
  ...extra,
});

describe("engine spend-cap reasons (D-053)", () => {
  it("recognises exactly the three spend-cap codes", () => {
    expect([...SPEND_CAP_REASONS].sort()).toEqual(["spend_cap_invalid", "spend_cap_not_set", "spend_cap_zero_paid_call"]);
    for (const r of SPEND_CAP_REASONS) expect(spendCapRefused([r])).toBe(true);
    expect(spendCapRefused(["provider_refused", "timeout"])).toBe(false);
    expect(spendCapRefused(undefined)).toBe(false);
    expect(spendCapRefused([42, null])).toBe(false);
  });

  for (const reason of ["spend_cap_not_set", "spend_cap_invalid", "spend_cap_zero_paid_call"]) {
    it(`${reason}: busy + incomplete; the facts stay what the document says`, () => {
      const plain = toV2Documents(docs, new Map([["d1", extraction({ checks_incomplete: false }) as never]]))[0];
      const [d] = toV2Documents(
        docs,
        new Map([["d1", extraction({ checks_incomplete: true, checks_incomplete_reasons: [reason] }) as never]]),
      );
      expect(d.checksBusy).toBe(true);
      expect(d.checksIncomplete).toBe(true);
      expect(d.facts).toEqual(plain.facts); // no fact added, changed or verified
      expect(d.facts.every((f) => f.state !== "verified")).toBe(true);
      // kept through the saved-result read-back
      const [saved] = confirmSavedEngineDocuments([d], [{ documentId: "d1", pages: ["", "$90 copay/visit"] }]);
      expect(saved.checksBusy).toBe(true);
    });
  }

  it("is incomplete even if the engine forgot the flag, and other reasons are not busy", () => {
    const [d] = toV2Documents(docs, new Map([["d1", extraction({ checks_incomplete_reasons: ["spend_cap_not_set"] }) as never]]));
    expect(d.checksIncomplete).toBe(true);
    const [other] = toV2Documents(
      docs,
      new Map([["d1", extraction({ checks_incomplete: true, checks_incomplete_reasons: ["provider_refused"] }) as never]]),
    );
    expect(other.checksBusy).toBeUndefined();
    expect(other.checksIncomplete).toBe(true);
  });

  it("the notice says busy, try again later; without busy it keeps its usual words", () => {
    const busy = renderToStaticMarkup(createElement(ChecksNotice, { busy: true }));
    expect(busy).toContain(BUSY_MESSAGE.replace("'", "&#x27;"));
    expect(busy).not.toContain("Some checks couldn");
    expect(renderToStaticMarkup(createElement(ChecksNotice))).toContain("Some checks couldn&#x27;t run right now");
  });
});
