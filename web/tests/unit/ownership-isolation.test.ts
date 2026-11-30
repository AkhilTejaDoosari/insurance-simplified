// Todo 62 ownership seam: a scope id is an opaque session id, never free text.
//
// lane D 2026-11-29: the FTS leg (app/lib/rag/postgres-fts.ts) was removed with the V1
// chat retrieval. 2026-11-29 (no embeddings on upload): the vector leg
// (PostgresVectorStore.queryTopK / upsertChunks over match_chunks) was removed with the
// pgvector store; nothing reads or writes vectors. Both are mapped in
// tests/CHAT-V1-TEST-MAP.md. Scope before every remaining durable write and delete:
// tests/unit/postgres-vector.test.ts.
//
// What this does NOT prove (stated honestly): DB-enforced RLS
// (tests/integration/rls-isolation.test.ts covers that against a live database).
import { describe, expect, it } from "vitest";
import {
  UnscopedQueryError,
  isOpaqueScopeId,
  requireScopeId,
} from "@/app/lib/rag/ownership";

const OWNER_A = "sess-owner-a-01";

describe("scope id hygiene", () => {
  it("accepts opaque session ids, rejects free text", () => {
    expect(isOpaqueScopeId(OWNER_A)).toBe(true);
    expect(isOpaqueScopeId("it-pgvector-abc123")).toBe(true);
    expect(isOpaqueScopeId("")).toBe(false);
    expect(isOpaqueScopeId("my diabetes medication question")).toBe(false);
    expect(isOpaqueScopeId(undefined)).toBe(false);
    expect(requireScopeId(OWNER_A, "test")).toBe(OWNER_A);
    expect(() => requireScopeId("raw health text here", "test")).toThrow(UnscopedQueryError);
  });
});
