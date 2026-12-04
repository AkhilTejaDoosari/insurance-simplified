import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
(globalThis as Record<string, unknown>).React ??= React;

import { LiveUpload } from "@/app/demo/components/LiveScreens";
import { consentToSend, fetchCloudUploads } from "@/app/demo/lib/upload-options";

/** Owner order 2026-12-04 (live demo, lane B8): the upload screen's consent checkbox is
 *  shown only when an AI provider is configured for uploads; its words never change; a
 *  hidden checkbox never sends consent. */

const LABEL = "Let Claude read the pages our own readers can&#x27;t settle, and let AI double-check the values";

function render(cloudUploads: boolean, consent = false): string {
  return renderToStaticMarkup(
    React.createElement(LiveUpload, {
      files: [],
      rejected: [],
      checking: false,
      consent,
      cloudUploads,
      onAdd: vi.fn(),
      onRemove: vi.fn(),
      onConsent: vi.fn(),
      onRead: vi.fn(),
      go: vi.fn(),
    }),
  );
}

describe("upload consent checkbox (owner 2026-12-04)", () => {
  it("is absent when no AI provider is configured for uploads", () => {
    const html = render(false);
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("Let Claude read the pages");
    expect(html).not.toContain("Anthropic");
    expect(html).toContain("Read my documents"); // the rest of the screen is unchanged
    expect(html).toContain("Deleted after 24 hours.");
  });

  it("is present, with its words unchanged, when one is", () => {
    const html = render(true);
    expect(html).toContain('type="checkbox"');
    expect(html.replace(/<[^>]+>/g, "")).toContain(LABEL);
    expect(html).toContain(
      "Those pages are sent to Anthropic&#x27;s Claude through our AI gateway (KodeKloud). Every value found is",
    );
    expect(html).toContain("nothing is marked verified.");
  });

  it("never sends consent while the checkbox is hidden", () => {
    expect(consentToSend(false, true)).toBe(false);
    expect(consentToSend(false, false)).toBe(false);
    expect(consentToSend(true, false)).toBe(false);
    expect(consentToSend(true, true)).toBe(true);
  });

  it("asks the server once per upload screen and treats anything but true as hidden", async () => {
    const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
    const yes = reply(200, { cloudUploads: true });
    expect(await fetchCloudUploads(yes)).toBe(true);
    expect(yes).toHaveBeenCalledWith("/api/upload-options", expect.objectContaining({ cache: "no-store" }));
    expect(await fetchCloudUploads(reply(200, { cloudUploads: false }))).toBe(false);
    expect(await fetchCloudUploads(reply(200, { cloudUploads: "true" }))).toBe(false);
    expect(await fetchCloudUploads(reply(500, { cloudUploads: true }))).toBe(false);
    const down = vi.fn(async () => {
      throw new TypeError("offline");
    });
    expect(await fetchCloudUploads(down)).toBe(false);
  });
});
