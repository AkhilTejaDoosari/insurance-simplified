import { describe, expect, it, vi } from "vitest";
import { CLOUD_UPLOADS_CACHE_S, cloudUploadsAvailable, uploadOptions } from "@/app/lib/engine/meta";

/** Owner order 2026-12-04 (live demo, lane B8): the upload consent checkbox shows only when
 *  the engine says a consented upload can reach a cloud model (GET /v1/meta
 *  `cloud_uploads`). Anything else - no engine, an error, a timeout, an unexpected
 *  answer, no web spend cap - is false (fail closed: the checkbox stays hidden). */

const ENV = {
  ENGINE_URL: "https://engine.example.test/",
  ENGINE_SERVICE_TOKEN: "svc-token",
  OPS_DAILY_SPEND_CAP_USD: "5",
  OPS_MONTHLY_SPEND_CAP_USD: "5",
};
const META = { engine_version: "x", contract_version: "x", document_model_version: "1.0" };
const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

describe("cloudUploadsAvailable", () => {
  it("is true when the engine says so, asking /v1/meta with the service token and a short cache", async () => {
    const fetchImpl = answer(200, { ...META, cloud_uploads: true });
    expect(await cloudUploadsAvailable({ env: ENV, fetchImpl })).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit & { next?: { revalidate?: number } }];
    expect(url).toBe("https://engine.example.test/v1/meta");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer svc-token");
    expect(init.next?.revalidate).toBe(CLOUD_UPLOADS_CACHE_S);
    expect(CLOUD_UPLOADS_CACHE_S).toBeLessThanOrEqual(60);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("is false when the engine says false", async () => {
    expect(await cloudUploadsAvailable({ env: ENV, fetchImpl: answer(200, { ...META, cloud_uploads: false }) })).toBe(false);
  });

  it("is false, without asking anything, when no engine is configured", async () => {
    for (const env of [{ ...ENV, ENGINE_URL: "" }, { ...ENV, ENGINE_SERVICE_TOKEN: "" }]) {
      const fetchImpl = answer(200, { ...META, cloud_uploads: true });
      expect(await cloudUploadsAvailable({ env, fetchImpl })).toBe(false);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it("is false when the web's daily spend cap is not set (a consented read would be refused)", async () => {
    const fetchImpl = answer(200, { ...META, cloud_uploads: true });
    expect(await cloudUploadsAvailable({ env: { ...ENV, OPS_DAILY_SPEND_CAP_USD: "" }, fetchImpl })).toBe(false);
    expect(await cloudUploadsAvailable({ env: { ...ENV, OPS_DAILY_SPEND_CAP_USD: "0" }, fetchImpl })).toBe(false);
  });

  it("is false, without asking the engine, when the monthly cap is missing, invalid or below the daily one", async () => {
    const fetchImpl = answer(200, { ...META, cloud_uploads: true });
    for (const cap of [undefined, "", "0", "-5", "lots", "4.99"])
      expect(await cloudUploadsAvailable({ env: { ...ENV, OPS_MONTHLY_SPEND_CAP_USD: cap }, fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("is false on an error status, a body that is not JSON, or an unexpected answer", async () => {
    const replies = [
      answer(500, { ...META, cloud_uploads: true }),
      answer(401, { detail: { code: "SERVICE_AUTH_REQUIRED" } }),
      answer(200, "<html>proxy error</html>"),
      answer(200, META), // an older engine without the field
      answer(200, { ...META, cloud_uploads: "true" }),
      answer(200, { ...META, cloud_uploads: 1 }),
      answer(200, null),
    ];
    for (const fetchImpl of replies) expect(await cloudUploadsAvailable({ env: ENV, fetchImpl })).toBe(false);
  });

  it("is false when the engine cannot be reached", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await cloudUploadsAvailable({ env: ENV, fetchImpl })).toBe(false);
  });

  it("is false when the engine does not answer in time", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const started = Date.now();
    expect(await cloudUploadsAvailable({ env: ENV, fetchImpl, timeoutMs: 30 })).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  // 002: the engine's server sleeps when unused
  it("a sleeping engine is 'undecided', never remembered as 'no AI', and asked fresh once awake", async () => {
    const env = { ...ENV, AWS_ROLE_ARN: "arn:aws:iam::111122223333:role/insurance-app-web" };
    const asleep = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const undecided = { cloudUploads: false, uploadJudge: null, undecided: true };
    expect(await uploadOptions({ env, fetchImpl: asleep })).toEqual(undecided);
    expect(await uploadOptions({ env, fetchImpl: answer(502, "starting") })).toEqual(undecided);
    const awake = answer(200, { ...META, cloud_uploads: true });
    expect(await uploadOptions({ env, fetchImpl: awake })).toEqual({ cloudUploads: true, uploadJudge: null });
    const init = (awake.mock.calls[0] as unknown as [string, RequestInit & { next?: unknown }])[1];
    expect(init.cache).toBe("no-store");
    expect(init.next).toBeUndefined();
    // an engine that answers "no" has decided
    expect(await uploadOptions({ env, fetchImpl: answer(200, { ...META, cloud_uploads: false }) })).toEqual({ cloudUploads: false, uploadJudge: null });
    // without a sleeping server: as before
    expect(await uploadOptions({ env: ENV, fetchImpl: asleep })).toEqual({ cloudUploads: false, uploadJudge: null });
  });
});
