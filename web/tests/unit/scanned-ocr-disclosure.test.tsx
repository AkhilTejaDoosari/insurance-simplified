import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
(globalThis as Record<string, unknown>).React ??= React;

import { ScannedOcrNote } from "@/app/demo/components/LiveScreens";
import PrivacyPage from "@/app/privacy/page";
import { SCANNED_PAGES_HREF, SCANNED_PAGES_POLICY } from "@/app/lib/privacy";

/** D-089 (owner 2026-12-08): scanned pages may go to Google Document AI; the upload screen
 *  says so in one line linking to the privacy page's section, which has the owner's words. */
describe("scanned-page OCR disclosure", () => {
  it("the upload line has the owner's words and links to the privacy section", () => {
    const html = renderToStaticMarkup(React.createElement(ScannedOcrNote));
    expect(html.replace(/<[^>]+>/g, "")).toBe(
      "Scanned documents may be read by a third-party OCR service. Learn more",
    );
    expect(html).toContain(`<a href="/privacy#scanned-pages">Learn more</a>`);
    expect(SCANNED_PAGES_HREF).toBe("/privacy#scanned-pages");
  });

  it("the privacy page has the section the line links to, with the owner's words", () => {
    const html = renderToStaticMarkup(React.createElement(PrivacyPage));
    expect(SCANNED_PAGES_POLICY).toBe(
      "Scanned pages of uploaded documents may be processed by Google Cloud Document AI to read text. " +
        "Extracted data is stored and personalised only on our servers.",
    );
    expect(html).toContain(`id="scanned-pages"`);
    expect(html).toContain(SCANNED_PAGES_POLICY);
  });
});
