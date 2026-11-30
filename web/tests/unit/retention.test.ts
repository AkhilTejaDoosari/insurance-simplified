// lane D 2026-11-29: the "scratch rebuild" test used the removed in-memory cosine index
// (V1 chat retrieval). The chunker and chunks.test.ts were removed later the same day
// (upload stores no chunks). Map: tests/CHAT-V1-TEST-MAP.md "Removed V1 retrieval code"
// and "No embeddings on upload".
import { describe, expect, it } from "vitest";
import {
  createSession,
  deleteSession,
  deleteSessionDocument,
  getSession,
  readDocumentFile,
  registerEvidence,
  saveDocumentFile,
} from "@/app/lib/session";

describe("P3-FG per-document delete seam", () => {
  it("makes the deleted document unreachable while survivors stay intact", () => {
    const { session } = createSession([
      { documentId: "doc-1", filename: "a.pdf", pageCount: 1, pages: ["alpha page one"] },
      { documentId: "doc-2", filename: "b.pdf", pageCount: 1, pages: ["beta page one"] },
    ]);
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    saveDocumentFile(session.sessionId, "doc-1", bytes);
    saveDocumentFile(session.sessionId, "doc-2", bytes);
    registerEvidence(session.sessionId, [
      { documentId: "doc-1", page: 1, quote: "alpha page one" },
      { documentId: "doc-2", page: 1, quote: "beta page one" },
    ]);

    expect(deleteSessionDocument(session.sessionId, "doc-1")).toBe(true);

    // Post-delete unreachable: metadata, bytes, evidence for doc-1.
    expect(getSession(session.sessionId)?.documents.map((d) => d.documentId)).toEqual([
      "doc-2",
    ]);
    expect(readDocumentFile(session.sessionId, "doc-1")).toBeUndefined();
    expect(
      Object.values(getSession(session.sessionId)?.evidence ?? {}).some(
        (e) => e.documentId === "doc-1",
      ),
    ).toBe(false);

    // Survivors intact.
    expect(readDocumentFile(session.sessionId, "doc-2")).toEqual(Buffer.from(bytes));
    expect(getSession(session.sessionId)?.documents).toHaveLength(1);

    // Unknown doc / session / unsafe ids refuse.
    expect(deleteSessionDocument(session.sessionId, "doc-1")).toBe(false);
    expect(deleteSessionDocument("sess-does-not-exist", "doc-2")).toBe(false);
    expect(deleteSessionDocument("../etc", "doc-2")).toBe(false);
    expect(deleteSessionDocument(session.sessionId, "../passwd")).toBe(false);

    expect(deleteSession(session.sessionId)).toBe(true);
    expect(getSession(session.sessionId)).toBeUndefined();
    expect(readDocumentFile(session.sessionId, "doc-2")).toBeUndefined();
  });
});
