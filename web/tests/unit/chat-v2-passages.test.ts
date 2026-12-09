// Owner decision 2026-12-09, item 5: when the chat can't confirm, it quotes the related
// passage (short) and links its page - never a value (a value is stated only as a quoted
// checked row) and never a row the label-match guard held back. Made-up plan and words.
import { describe, expect, it } from "vitest";
import { answerChat, replyText, shortPassage } from "@/app/lib/chat/answer";
import type { V2Document } from "@/app/lib/engine/client";
import { ALPHA, amount, fact } from "./chat-fixtures";

const DOC: V2Document = {
  ...ALPHA,
  documentId: "d-pass",
  filename: "pass-plan.pdf",
  pages: 3,
  facts: [
    fact({ id: "v1", label: "Specialist visit", column: "Network Provider", quote: "$35 copay/visit", page: 1, value: amount(35, "per_visit") }),
    fact({ id: "u1", label: "Plimsor therapy", quote: "Covered when prescribed by a doctor, prior approval required", page: 2, state: "couldnt_confirm" }),
    fact({ id: "u2", label: "Zumble care", quote: "$40 copay after deductible", page: 2, state: "couldnt_confirm" }),
  ],
};
const PAGES = {
  "d-pass": [
    "Specialist visit $35 copay/visit",
    "Plimsor therapy Covered when prescribed by a doctor, prior approval required\nZumble care $40 copay after deductible",
    "Trevanic baths are arranged through the member services desk at your campus clinic",
  ],
};
const ask = (q: string) => replyText(answerChat({ question: q, documents: [DOC], pages: PAGES }));

describe("couldn't confirm quotes a short passage with its page (item 5)", () => {
  it("quotes the fact's printed words after its page link", () => {
    const t = ask("Is plimsor therapy covered?");
    expect(t).toContain("Plimsor therapy: Couldn't confirm - check page 2");
    expect(t).toContain('it prints: "Covered when prescribed by a doctor, prior approval required"');
  });

  it("never quotes printed words that hold an amount (not a checked value)", () => {
    const t = ask("What is the copay for zumble care?");
    expect(t).toContain("Zumble care: Couldn't confirm - check page 2");
    expect(t).not.toContain("$40");
    expect(t).not.toContain("it prints");
  });

  it("quotes the page line holding the question's words when only a page prints them", () => {
    const t = ask("Are trevanic baths covered?");
    expect(t).toContain("Couldn't confirm - page 3 uses these words");
    expect(t).toContain('page 3 says: "Trevanic baths are arranged through the member services desk at your campus clinic"');
  });

  it("a passage is short, whole words, cut with an ellipsis", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const p = shortPassage(long, long.indexOf("word30"));
    expect(p.length).toBeLessThanOrEqual(142);
    expect(p.startsWith("…") && p.endsWith("…")).toBe(true);
    expect(p).toContain("word30");
    expect(p.replace(/…/g, "").split(" ").every((w) => /^word\d+$/.test(w))).toBe(true);
    expect(shortPassage("  short   text ")).toBe("short text");
  });
});
