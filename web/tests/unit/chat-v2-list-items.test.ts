// V2 chat (lane E2, D-062 §2, D-067 §1): a service the document prints in a list - an SBC
// "Services Your Plan Generally Does NOT Cover" / "Other Covered Services" bullet, read by the
// engine as a fact whose label and quote are the printed item, couldn't confirm, with its page
// - never gets "not mentioned". Every service name here is made up.
import { describe, expect, it } from "vitest";
import { answerChat, replyText, type ChatReply } from "@/app/lib/chat/answer";
import type { V2Document } from "@/app/lib/engine/client";
import { ALPHA, ALPHA_PAGES, amount, fact } from "./chat-fixtures";

/** An SBC-shaped list item as the engine saves it: label = quote = the printed item. */
const item = (id: string, printed: string, page: number, state: "couldnt_confirm" | "not_covered" = "couldnt_confirm") =>
  fact({ id, label: printed, quote: printed, page, state });

const LISTS: V2Document = {
  ...ALPHA,
  documentId: "d-lists",
  filename: "lists-sbc.pdf",
  pages: 6,
  facts: [
    fact({ id: "s1", label: "Specialist visit", column: "Network Provider", quote: "$35 copay/visit", page: 2, value: amount(35, "per_visit") }),
    // "Services Your Plan Generally Does NOT Cover (Check your policy ...)": held
    item("l1", "Plimsor surgery", 4),
    item("l2", "Trevan loss", 4),
    item("l3", "Zumbling lessons", 4),
    item("l4", "ZORPfertility program", 4),
    item("l5", "Care services", 4),
    // "Other Covered Services": always couldn't confirm
    item("l6", "Quobble treatments", 5),
    // an unhedged list: the engine says not covered
    item("l7", "Drabble devices", 6, "not_covered"),
  ],
};
// the pages print the list items only (the page search must not be what answers)
const PAGES = { "d-lists": ["", "Specialist visit $35 copay/visit", "", "", "", ""] };
const ask = (question: string, docs: V2Document[] = [LISTS], pages: Record<string, string[]> = PAGES) =>
  answerChat({ question, documents: docs, pages });
const text = (r: ChatReply) => replyText(r);

/** Every line that sends the reader to a page cites that page. */
function citesEveryLine(r: ChatReply) {
  for (const line of r.lines) {
    const t = line.map((p) => ("cite" in p ? "" : p.text)).join("");
    if (/check page|prints|the document says/i.test(t)) expect(line.some((p) => "cite" in p), t).toBe(true);
  }
}

describe("a question naming a printed list item is never 'not mentioned'", () => {
  it("the item's own words: couldn't confirm with its page, nothing stated", () => {
    const r = ask("Is plimsor surgery covered?");
    expect(r.route).toBe("document_fact");
    expect(text(r)).toContain("Plimsor surgery: Couldn't confirm - check page 4");
    expect(text(r)).not.toContain("not mentioned");
    expect(r.factIds).toEqual([]);
    expect(r.citations).toEqual([{ documentId: "d-lists", page: 4, quote: "Plimsor surgery" }]);
    citesEveryLine(r);
  });

  it("'Does ...' is a stop word, not a benefit word the item must print", () => {
    // words() stems "does" to "doe"; it must not become a word the label has to hold
    const r = ask("Does the plan cover plimsor surgery?");
    expect(text(r)).toContain("Plimsor surgery: Couldn't confirm - check page 4");
    expect(text(r)).not.toContain("not mentioned");
  });

  it("an 'Other Covered Services' item is couldn't confirm, never covered", () => {
    const r = ask("Is quobble treatment covered?"); // singular asked, plural printed
    expect(text(r)).toContain("Quobble treatments: Couldn't confirm - check page 5");
    expect(text(r)).not.toMatch(/not mentioned|\bcovered\b/i);
    expect(r.factIds).toEqual([]);
  });

  it("an unhedged not-covered item asked in its own words is the exclusion line", () => {
    const r = ask("Are drabble devices covered?");
    expect(text(r)).toContain('Not covered - the document says "Drabble devices"');
    expect(r.citations).toEqual([{ documentId: "d-lists", page: 6, quote: "Drabble devices" }]);
  });

  it("item ⊆ question: the question names more words than the item prints", () => {
    const r = ask("Are trevan loss programs covered?");
    expect(r.route).toBe("document_fact");
    expect(text(r)).toContain('Couldn\'t confirm - page 4 prints "Trevan loss"');
    expect(text(r)).toContain("Check page 4");
    expect(text(r)).not.toContain("not mentioned");
    expect(r.factIds).toEqual([]);
    expect(r.citations).toEqual([{ documentId: "d-lists", page: 4, quote: "Trevan loss" }]);
    citesEveryLine(r);
  });

  it("item ⊆ question on a not-covered item: couldn't confirm (the extra words may be its exception), never covered", () => {
    const r = ask("Are drabble devices for toddlers covered?");
    expect(text(r)).toContain('Couldn\'t confirm - page 6 prints "Drabble devices"');
    expect(text(r)).not.toContain("not mentioned");
    expect(r.factIds).toEqual([]);
  });

  it("simple inflections: a different ending of the same printed word still names the item", () => {
    const r = ask("Are zumble lessons covered?"); // printed "Zumbling lessons"
    expect(text(r)).toContain("Couldn't confirm - page 4 prints these words");
    expect(text(r)).not.toContain("not mentioned");
    const plural = ask("Are trevan losses covered?"); // printed "Trevan loss"
    expect(text(plural)).toContain("Trevan loss: Couldn't confirm - check page 4");
  });

  it("a question without an insurance word that names a printed item is answered, not refused", () => {
    const r = ask("trevan loss programs?");
    expect(r.route).toBe("document_fact");
    expect(text(r)).toContain('page 4 prints "Trevan loss"');
  });

  it("a plan with no matching row in a calculation still checks its printed items before 'not mentioned'", () => {
    const RATES: V2Document = {
      ...ALPHA,
      documentId: "d-rates",
      filename: "rates.pdf",
      facts: [fact({ id: "p1", label: "Plimsor surgery", quote: "$100 copay/visit", page: 1, value: amount(100, "per_visit") })],
    };
    const HELD: V2Document = {
      ...ALPHA,
      documentId: "d-held",
      filename: "held.pdf",
      facts: [fact({ id: "h1", label: "Exclusions", quote: "Charges for plimsor surgery", page: 3, state: "couldnt_confirm" })],
    };
    const r = answerChat({
      question: "How much would I pay for 3 plimsor surgery visits?",
      documents: [RATES, HELD],
      pages: { "d-rates": ["Plimsor surgery $100 copay/visit"], "d-held": [] },
    });
    // owner order 2026-12-02: no computed totals
    expect(r.route).toBe("document_fact");
    expect(text(r)).not.toContain("= $300");
    expect(text(r)).toContain("Not calculated: this chat quotes checked values as printed and does no arithmetic");
    expect(text(r)).toContain("Couldn't confirm - page 3 prints these words");
    expect(text(r)).not.toContain("not mentioned");
  });
});

describe("matching stays honest: no false 'page N prints'", () => {
  it("an unrelated service with nothing printed is still not mentioned", () => {
    const r = ask("Is glimmer surgery covered?");
    expect(r.route).toBe("refuse"); // owner order 2026-12-02: never "not mentioned"; no page = refusal
    expect(text(r)).toContain("I can't confirm that from your documents");
    expect(r.citations).toEqual([]);
  });

  it("an item matches only when every one of its content words is asked", () => {
    // "Trevan loss" needs both words; "loss" alone is a different, unprinted service here
    const r = ask("Is grobbit loss covered?");
    expect(r.route).toBe("refuse"); // owner order 2026-12-02: never "not mentioned"; no page = refusal
    expect(text(r)).not.toContain("Trevan");
  });

  it("one generic word never matches every item", () => {
    for (const q of ["Is care covered?", "What services are covered?", "What does the plan cover?", "Is coverage included?"]) {
      const r = ask(q);
      expect(r.route, q).toBe("refuse");
      expect(r.citations, q).toEqual([]);
      expect(text(r), q).not.toMatch(/page \d/);
    }
  });

  it("an item of generic words only names nothing", () => {
    // "Care services" is printed, but has no content word: "blarg care" is not it
    const r = ask("Is blarg care covered?");
    expect(r.route).toBe("refuse"); // owner order 2026-12-02: never "not mentioned"; no page = refusal
    expect(text(r)).not.toContain("Care services");
  });

  it("whole words only: a brand word that contains a term does not match it", () => {
    // printed "ZORPfertility program": "fertility" is not one of its words
    const r = ask("Is fertility covered?");
    expect(r.route).toBe("refuse"); // owner order 2026-12-02: never "not mentioned"; no page = refusal
    expect(text(r)).not.toContain("ZORPfertility");
    // and the other way: a printed "Fertility" is not named by a brand word
    const FERT: V2Document = { ...LISTS, documentId: "d-fert", facts: [item("f1", "Fertility", 2)] };
    const b = ask("Is ZORPfertility program covered?", [FERT], { "d-fert": ["", "", "", "", "", ""] });
    expect(b.route).toBe("refuse"); // owner order 2026-12-02
  });

  it("a table row's label is not a printed item: its value words decide, never its label alone", () => {
    // ALPHA's "Emergency Room" row (couldn't confirm, quote "$150 copay per visit"): asking
    // about another service at the emergency room does not make the row name that service
    const r = answerChat({ question: "Is zibble therapy covered in the emergency room?", documents: [ALPHA], pages: { "d-alpha": ALPHA_PAGES } });
    expect(r.route).toBe("refuse"); // owner order 2026-12-02: never "not mentioned"; no page = refusal
    expect(text(r)).not.toContain("prints");
  });
});
