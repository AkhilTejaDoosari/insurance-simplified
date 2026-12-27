import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
(globalThis as Record<string, unknown>).React ??= React;

import { openPoints, type OwnerAnswers } from "@/app/privacy/notice";

const NONE: OwnerAnswers = { contactEmail: null, approvedOn: null };
const ALL: OwnerAnswers = { contactEmail: "privacy@example.org", approvedOn: "2027-01-02" };

async function text(answers: OwnerAnswers): Promise<string> {
  vi.resetModules();
  vi.doMock("@/app/privacy/notice", () => ({ OWNER_ANSWERS: answers, openPoints }));
  const { default: PrivacyPage } = await import("@/app/privacy/page");
  return renderToStaticMarkup(createElement(PrivacyPage))
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
}

afterEach(() => {
  vi.doUnmock("@/app/privacy/notice");
  vi.resetModules();
});

describe("privacy page (T025, FR-016)", () => {
  it("names everyone who receives data", async () => {
    const t = await text(NONE);
    for (const who of ["Anthropic", "Google", "Amazon", "GitHub"]) expect(t).toContain(who);
    // the database moved to Amazon (D-149), and Amazon keeps backups of it
    expect(t).not.toContain("Supabase");
    expect(t).toContain("deleted text can stay in a backup for about a day longer");
    expect(t).toContain("Gets the text of every page first");
  });

  it("says it is a draft while an answer is missing, and claims nothing unconfirmed", async () => {
    const t = await text(NONE);
    expect(t).toContain("This is a draft and not in force yet.");
    expect(t).toContain("[Contact address: to be added]");
    expect(t).not.toContain("Vercel");
    expect(t).not.toContain("In force since");
    expect(openPoints({ ...ALL, contactEmail: null })).toEqual(["The contact address."]);
  });

  it("drops the draft note once everything is answered", async () => {
    const t = await text(ALL);
    expect(t).not.toContain("draft");
    expect(t).toContain("In force since January 2, 2027.");
    expect(t).toContain("privacy@example.org");
  });
});
