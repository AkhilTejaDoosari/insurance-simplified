// lane D 2026-11-29: the three chat-scoping tests of the removed V1 module
// app/lib/rag/selection-scope.ts are mapped in tests/CHAT-V1-TEST-MAP.md; the
// selection-request checks below are live code (extraction, export).
import { describe, expect, it } from "vitest";
import {
  parseSelectionRequest,
  validateSelectionScope,
} from "@/app/lib/extraction/selection-request";
import type { RegisteredComparisonTable as Table } from "@/app/lib/extraction/types";

const table: Table = {
  schemaVersion: "v1",
  factListVersion: "v1",
  documents: ["a", "b", "c"].map((id) => ({
    documentId: id,
    filename: `${id}.pdf`,
    pageCount: 1,
  })),
  plans: [
    {
      planId: "alpha",
      name: "Alpha",
      sources: [{ documentId: "a", page: 1, quote: "Alpha" }],
    },
  ],
  rows: [],
};
const payload = {
  resultFingerprint: "fp",
  planIds: [],
  tiers: {},
  legacyTiersByDocument: {},
  viewMode: "understand",
  documentId: "b",
};
describe("active-view selection boundary", () => {
  it("permits an authorized uploaded document without pretending it is a proven plan", () => {
    const parsed = parseSelectionRequest(payload);
    expect(parsed).toMatchObject({
      viewMode: "understand",
      documentId: "b",
      planIds: [],
    });
    expect(validateSelectionScope(parsed!, table)).toBeUndefined();
  });
  it("rejects foreign documents and proven plans from a different document", () => {
    const parsed = parseSelectionRequest({ ...payload, documentId: "foreign" });
    expect(validateSelectionScope(parsed!, table)).toBe("foreign-document");
    const wrongPlan = parseSelectionRequest({ ...payload, planIds: ["alpha"] });
    expect(validateSelectionScope(wrongPlan!, table)).toBe("foreign-plan");
  });
});
