// The engine's paid-call ledger used up (`evaluation_budget_reservation`,
// engine/app/recovery/pipeline.py `_reserve`) or its token ledger used up
// (`evaluation_token_reservation`, `_reserve_tokens`; owner §4 #52) means "no paid call allowed right now", like
// its spend-cap refusals (D-053): the web shows the same "busy, try again later" state
// (checksBusy), never a plain "checks incomplete" and never a document fact.
import { describe, expect, it } from "vitest";
import { ENGINE_BUDGET_SPENT_REASONS, SPEND_CAP_REASONS, spendCapRefused, toV2Documents } from "@/app/lib/engine/client";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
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

describe("engine budget used up (evaluation_budget_reservation) shows as busy", () => {
  it("is a busy reason, kept apart from the three D-053 spend-cap codes", () => {
    // owner §4 #52 (2026-12-02): the token ledger joins the budget ledger
    expect([...ENGINE_BUDGET_SPENT_REASONS]).toEqual(["evaluation_budget_reservation", "evaluation_token_reservation"]);
    expect(SPEND_CAP_REASONS.has("evaluation_budget_reservation")).toBe(false);
    expect(SPEND_CAP_REASONS.has("evaluation_token_reservation")).toBe(false);
    expect(spendCapRefused(["evaluation_budget_reservation"])).toBe(true);
    expect(spendCapRefused(["timeout", "evaluation_budget_reservation"])).toBe(true);
    expect(spendCapRefused(["evaluation_token_reservation"])).toBe(true);
    expect(spendCapRefused(["provider_refused", "evaluation_token_reservation"])).toBe(true);
    // the per-document cost cap is not a "try again later" state
    expect(spendCapRefused(["document_cost_cap_reservation"])).toBe(false);
  });

  it("busy + incomplete; the facts stay what the document says; kept through read-back", () => {
    const plain = toV2Documents(docs, new Map([["d1", extraction({ checks_incomplete: false }) as never]]))[0];
    const [d] = toV2Documents(
      docs,
      new Map([["d1", extraction({ checks_incomplete: true, checks_incomplete_reasons: ["evaluation_budget_reservation"] }) as never]]),
    );
    expect(d.checksBusy).toBe(true);
    expect(d.checksIncomplete).toBe(true);
    expect(d.facts).toEqual(plain.facts);
    expect(d.facts.every((f) => f.state !== "verified")).toBe(true);
    const [saved] = confirmSavedEngineDocuments([d], [{ documentId: "d1", pages: ["", "$90 copay/visit"] }]);
    expect(saved.checksBusy).toBe(true);
  });

  it("token ledger used up: busy + incomplete, facts unchanged, kept through read-back", () => {
    const plain = toV2Documents(docs, new Map([["d1", extraction({ checks_incomplete: false }) as never]]))[0];
    const [d] = toV2Documents(
      docs,
      new Map([["d1", extraction({ checks_incomplete: true, checks_incomplete_reasons: ["evaluation_token_reservation"] }) as never]]),
    );
    expect(d.checksBusy).toBe(true);
    expect(d.checksIncomplete).toBe(true);
    expect(d.facts).toEqual(plain.facts);
    const [saved] = confirmSavedEngineDocuments([d], [{ documentId: "d1", pages: ["", "$90 copay/visit"] }]);
    expect(saved.checksBusy).toBe(true);
  });
});
