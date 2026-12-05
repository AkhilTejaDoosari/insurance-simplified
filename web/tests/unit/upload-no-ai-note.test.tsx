import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
(globalThis as Record<string, unknown>).React ??= React;

import { UPLOAD_NO_AI_NOTE, UploadNoAiNotice, showUploadNoAiNote } from "@/app/demo/components/LiveScreens";

/** Owner order 2026-12-05 (D, upload honesty): an upload's results on a deployment with no AI
 *  provider for uploads say so in one plain line; a configured provider hides it. */
describe("upload results note when no AI provider reads uploads", () => {
  it("has the owner's words", () => {
    expect(UPLOAD_NO_AI_NOTE).toBe(
      "Demo: your upload is read without AI checks, so values show as Couldn't confirm with the page to check. Try the sample to see verified results.",
    );
    const html = renderToStaticMarkup(React.createElement(UploadNoAiNotice));
    expect(html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'")).toBe(UPLOAD_NO_AI_NOTE);
  });

  it("shows on an upload's results when the server says no provider reads uploads", () => {
    expect(showUploadNoAiNote({ live: true, isSample: false, cloudUploads: false })).toBe(true);
  });

  it("is hidden when a provider is configured", () => {
    expect(showUploadNoAiNote({ live: true, isSample: false, cloudUploads: true })).toBe(false);
  });

  it("is hidden on the sample, before the server answers, and in the offline demo", () => {
    expect(showUploadNoAiNote({ live: true, isSample: true, cloudUploads: false })).toBe(false);
    expect(showUploadNoAiNote({ live: true, isSample: false, cloudUploads: null })).toBe(false);
    expect(showUploadNoAiNote({ live: false, isSample: false, cloudUploads: false })).toBe(false);
  });
});
