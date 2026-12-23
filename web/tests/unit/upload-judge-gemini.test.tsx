import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
(globalThis as Record<string, unknown>).React ??= React;

import { LiveUpload } from "@/app/demo/components/LiveScreens";
import { fetchUploadOptions } from "@/app/demo/lib/upload-options";
import { uploadOptions } from "@/app/lib/engine/meta";

/** #44 (owner order 2026-12-07): uploads are read by Claude and double-checked by a paid
 *  Gemini account when the engine reports it (GET /v1/meta `upload_judge`). The consent
 *  text names the provider that will actually see the lines; an unknown judge is null. */

const ENV = { ENGINE_URL: "https://engine.example.test", ENGINE_SERVICE_TOKEN: "t", OPS_DAILY_SPEND_CAP_USD: "5", OPS_MONTHLY_SPEND_CAP_USD: "5" };
const META = { engine_version: "x", contract_version: "x", document_model_version: "1.0" };
const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

function render(uploadJudge: "gemini_paid" | "openai" | null): string {
  return renderToStaticMarkup(
    React.createElement(LiveUpload, {
      files: [],
      rejected: [],
      checking: false,
      consent: false,
      cloudUploads: true,
      uploadJudge,
      onAdd: vi.fn(),
      onRemove: vi.fn(),
      onConsent: vi.fn(),
      onRead: vi.fn(),
      go: vi.fn(),
    }),
  );
}

describe("upload judge (#44)", () => {
  it("passes the engine's judge through, and only a known one", async () => {
    const opts = (body: unknown) => uploadOptions({ env: ENV, fetchImpl: answer(200, body) });
    expect(await opts({ ...META, cloud_uploads: true, upload_judge: "gemini_paid" })).toEqual({
      cloudUploads: true,
      uploadJudge: "gemini_paid",
    });
    expect((await opts({ ...META, cloud_uploads: true, upload_judge: "openai" })).uploadJudge).toBe("openai");
    expect((await opts({ ...META, cloud_uploads: true, upload_judge: "groq" })).uploadJudge).toBeNull();
    expect(await opts({ ...META, cloud_uploads: false, upload_judge: "gemini_paid" })).toEqual({
      cloudUploads: false,
      uploadJudge: null,
    });
  });

  it("the browser side treats the same answers the same way", async () => {
    expect(await fetchUploadOptions(answer(200, { cloudUploads: true, uploadJudge: "gemini_paid" }))).toEqual({
      cloudUploads: true,
      uploadJudge: "gemini_paid",
    });
    expect((await fetchUploadOptions(answer(200, { cloudUploads: true, uploadJudge: "x" }))).uploadJudge).toBeNull();
    expect(await fetchUploadOptions(answer(500, { cloudUploads: true, uploadJudge: "gemini_paid" }))).toEqual({
      cloudUploads: false,
      uploadJudge: null,
    });
  });

  it("the consent text names Google's Gemini, not OpenAI or a gateway, when Gemini judges", () => {
    const text = render("gemini_paid").replace(/<[^>]+>/g, "");
    expect(text).toContain("Google&#x27;s Gemini");
    expect(text).toContain("Anthropic&#x27;s Claude");
    expect(text).not.toContain("OpenAI");
    expect(text).not.toContain("KodeKloud");
    expect(text).toContain("nothing is marked verified.");
  });

  it("keeps the Claude + GPT text otherwise", () => {
    for (const judge of ["openai", null] as const) {
      const text = render(judge);
      expect(text).toContain("OpenAI&#x27;s GPT");
      expect(text).not.toContain("Gemini");
    }
  });
});
