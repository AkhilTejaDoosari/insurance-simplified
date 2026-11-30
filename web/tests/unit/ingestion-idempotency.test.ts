// P3-D idempotency tests: same bytes twice → single chunk set, stable provenance,
// content-key helpers. The upsertChunks hash-skip test ("single active embedding set")
// was removed with the pgvector store on 2026-11-29 (upload stores no vectors);
// mapped in tests/CHAT-V1-TEST-MAP.md.
import { describe, expect, it } from "vitest";
import { chunkDocument } from "@/app/lib/rag/chunks";
import { evidenceIdFor } from "@/app/lib/evidence-ids";
import {
  dedupeByChunkId,
  documentKeyForBytes,
  stableDocumentIdForKey,
} from "@/app/lib/ingestion/idempotency";

const PAGE =
  "Annual deductible: $250 in-network. Emergency care copay: $100. " +
  "Out-of-pocket maximum: $3,000 per covered person per plan year. " +
  "Prescription coverage included with prior authorization requirements.";

function bytesOf(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

describe("content keys", () => {
  it("maps identical bytes to the same key/id, different bytes elsewhere", () => {
    const a = bytesOf("same-pdf-bytes");
    const b = bytesOf("same-pdf-bytes");
    const c = bytesOf("other-pdf-bytes");
    expect(documentKeyForBytes(a)).toBe(documentKeyForBytes(b));
    expect(documentKeyForBytes(a)).not.toBe(documentKeyForBytes(c));
    expect(stableDocumentIdForKey(documentKeyForBytes(a))).toBe(
      stableDocumentIdForKey(documentKeyForBytes(b)),
    );
    expect(stableDocumentIdForKey(documentKeyForBytes(a))).not.toBe(
      stableDocumentIdForKey(documentKeyForBytes(c)),
    );
  });

  it("rejects non-sha256 keys instead of minting unstable ids", () => {
    expect(() => stableDocumentIdForKey("nope")).toThrow();
  });
});

describe("reprocessing identical bytes", () => {
  it("yields an identical single chunk set with stable provenance", () => {
    const key = documentKeyForBytes(bytesOf("fixture-bytes"));
    const documentId = stableDocumentIdForKey(key);
    const pages = [PAGE, `${PAGE} Second page tail.`];
    const first = chunkDocument(documentId, pages);
    const second = chunkDocument(documentId, pages);
    expect(first.length).toBeGreaterThan(0);
    expect(second.map((c) => c.chunkId)).toEqual(first.map((c) => c.chunkId));

    // A retry that concatenates both passes collapses to one copy.
    const retried = dedupeByChunkId([...first, ...second]);
    expect(retried.chunks.map((c) => c.chunkId)).toEqual(first.map((c) => c.chunkId));
    expect(retried.duplicateCount).toBe(first.length);

    // Provenance resolves identically across passes.
    for (const chunk of first) {
      expect(evidenceIdFor(chunk.documentId, chunk.page, chunk.text)).toBe(
        evidenceIdFor(second[0].documentId, chunk.page, chunk.text),
      );
    }
  });
});
