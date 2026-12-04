/** /api/sample with nothing configured: a plain refusal, never a 500 and never a session
 *  cookie (owner order 2026-12-04: with no sample the landing says so in plain words). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("/api/sample without a durable store", () => {
  beforeEach(() => {
    for (const name of ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_KEY", "SUPABASE_STORAGE_BUCKET", "DATABASE_URL"])
      vi.stubEnv(name, "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("POST refuses with the plain message and sets no capability", async () => {
    const { POST } = await import("@/app/api/sample/route");
    const res = await POST();
    expect(res.status).toBe(503);
    expect(res.headers.get("set-cookie")).toBeNull();
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE", message: "The sample comparison isn't available right now." });
  });
});
