/** P7a: "Contact the insurer" drafts open in the user's own mail app; nothing is sent by us. */
import { describe, expect, it } from "vitest";
import { buildDrafts } from "@/app/demo/lib/email-drafts";

const parse = (href: string) => {
  const [to, query] = href.slice("mailto:".length).split("?");
  const q = new URLSearchParams(query.replace(/\+/g, "%2B"));
  return { to, subject: q.get("subject"), body: q.get("body") };
};

const questions = Array.from({ length: 12 }, (_, i) => `- Benefit ${i + 1}: I could not confirm the amount on page ${i + 1}. What is it?`);

describe("ask about this plan", () => {
  it("names the plan and its levels, leaves the member number blank, and lists every open question", () => {
    const d = buildDrafts({ family: "Alpha Student Plan", levels: ["Basic", "Gold"], questions, email: null });
    const m = parse(d.ask.href);
    expect(m.to).toBe(""); // no address in the document: the user fills in "To"
    expect(m.subject).toBe("Question about Alpha Student Plan");
    expect(m.body).toContain("I have questions about Alpha Student Plan (Basic, Gold). My member number: ____");
    for (const q of questions) expect(m.body).toContain(q); // every one, none dropped
    expect(m.body).toBe(d.ask.body);
  });

  it("uses the document's address when it has one", () => {
    const d = buildDrafts({ family: "Beta", levels: [], questions: [], email: "claims@beta.example" });
    expect(d.ask.href.startsWith("mailto:claims@beta.example?subject=")).toBe(true);
    expect(d.request.href.startsWith("mailto:claims@beta.example?subject=")).toBe(true);
  });

  it("with no open questions, leaves a blank line for the user's own question", () => {
    const d = buildDrafts({ family: "Beta", levels: [], questions: [], email: null });
    expect(d.ask.body).toContain("- ____ (write your question here)");
    expect(d.ask.body).toContain("I have questions about Beta. My member number");
  });

  it("characters that mean something in a URL survive the link", () => {
    const d = buildDrafts({ family: "Plan A&B #1 + more", levels: [], questions: ["- 50%? yes"], email: null });
    const m = parse(d.ask.href);
    expect(m.subject).toBe("Question about Plan A&B #1 + more");
    expect(m.body).toContain("- 50%? yes");
  });
});

describe("request the plan documents", () => {
  it("US: asks for the Summary of Benefits and Coverage", () => {
    const d = buildDrafts({ family: "Alpha", levels: ["Gold"], questions: [], email: null });
    expect(parse(d.request.href).subject).toBe("Request for plan documents");
    expect(d.request.body).toContain("Summary of Benefits and Coverage (SBC) for Alpha (Gold)");
  });

  it("elsewhere: asks for the full written terms before buying", () => {
    const d = buildDrafts({ family: "Alpha", levels: [], questions: [], email: null, market: "generic" });
    expect(d.request.body).toContain("Before I buy, please send me the full written terms of Alpha");
    expect(d.request.body).not.toContain("Summary of Benefits and Coverage");
  });
});
