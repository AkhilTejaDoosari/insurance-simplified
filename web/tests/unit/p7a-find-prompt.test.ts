/** P7a: the find-my-documents prompt is a template (no AI call) that never asks for
 *  immigration status or ID numbers and demands official, opened, unranked sources. */
import { describe, expect, it } from "vitest";
import { OPT, REQUIREMENTS, WHERE, WHO, buildPrompt, type PromptInput } from "@/app/demo/lib/demo-prompt";

const base: PromptInput = {
  country: "US",
  city: "Texas, Denton",
  code: "76201",
  age: "27",
  who: "Just me",
  how: OPT.US.how[0],
  requirement: "None",
  matters: "",
};

const ok = (i: PromptInput) => {
  const r = buildPrompt(i);
  if (!r.ok) throw new Error(r.error);
  return r.prompt;
};

describe("buildPrompt", () => {
  it("needs a place and an age between 0 and 120", () => {
    expect(buildPrompt({ ...base, city: " " })).toEqual({ ok: false, error: "Enter your state and city, and your age." });
    expect(buildPrompt({ ...base, age: "" })).toEqual({ ok: false, error: "Enter your state and city, and your age." });
    expect(buildPrompt({ ...base, age: "121" })).toEqual({ ok: false, error: "Enter an age between 0 and 120." });
  });

  it("states the user's answers, the US sources and document types", () => {
    const p = ok(base);
    expect(p).toContain("- Location: United States, Texas, Denton, ZIP code 76201");
    expect(p).toContain("- Age: 27; cover: Just me");
    expect(p).toContain(`- How I'll get coverage: ${OPT.US.how[0]}`);
    expect(p).toContain(`- What matters to me: ${OPT.US.ex}`); // the example when left blank
    expect(p).toContain(OPT.US.src);
    expect(p).toContain("benefits summary (SBC)");
    expect(p).not.toContain("It must meet");
  });

  it("adds a requirement only when one is chosen", () => {
    expect(ok({ ...base, requirement: "My school's rules" })).toContain("- It must meet: My school's rules");
  });

  it("demands official sources, links actually opened, honesty about browsing, and no ranking", () => {
    const p = ok(base);
    expect(p).toMatch(/using only .*official|DIRECT link to the official PDF/);
    expect(p).toContain("No comparison or lead sites that collect my contact details.");
    expect(p).toContain("Only include links you actually opened during this search.");
    expect(p).toContain("If you cannot browse the web, tell me instead of guessing links.");
    expect(p).toContain("Do not rank or recommend.");
  });

  it("never asks for or includes immigration status or ID numbers", () => {
    const words = /immigration|visa status|passport|social security|SSN|aadhaar|\bID number|member number/i;
    for (const country of ["US", "IN"] as const) {
      const p = ok({ ...base, country, how: OPT[country].how[0], who: WHO(country)[0] });
      expect(p).not.toMatch(words);
      for (const x of [...OPT[country].how, ...WHO(country), ...REQUIREMENTS]) expect(x).not.toMatch(words);
    }
  });

  it("the guide tells where documents usually are, how to save a web page, and what to ask by phone", () => {
    const where = Object.fromEntries(WHERE);
    expect(where["Insurance through work"]).toContain("Summary of Benefits and Coverage");
    expect(where["Only a web page"]).toContain("Save as PDF");
    expect(where["Only by phone"]).toMatch(/email the written terms/);
  });
});
