// Chat names a plan the way the results screen does (D-063, D-065): the family name the
// engine proved printed in the document; "Plan in <file>" when the engine found none; the
// file name only for results saved before D-063 (no family at all). Invented documents.
import { describe, expect, it } from "vitest";
import { answerChat, replyText } from "@/app/lib/chat/answer";
import { chatPlans, namedPlans } from "@/app/lib/chat/plans";
import { bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { FAMILY_NOT_FROM_DOCUMENT, type V2Document } from "@/app/lib/engine/client";
import { BETA, GAMMA, ALPHA } from "./chat-fixtures";

const printed: V2Document = {
  ...BETA,
  documentId: "d-zeta",
  filename: "scan_0042.pdf",
  family: { name: "Zeta Wanderer Cover", fromDocument: true, page: 1 },
};
const notPrinted: V2Document = {
  ...GAMMA,
  documentId: "d-eta",
  filename: "eta-health.pdf",
  family: { name: FAMILY_NOT_FROM_DOCUMENT, fromDocument: false, page: null },
};
const legacy: V2Document = { ...ALPHA }; // saved before D-063: no family
const DOCS = [printed, notPrinted, legacy];

/** The name the results screen shows for each plan id: the document's family header,
 *  plus the level under it when the document prints levels. */
function screenNames(docs: V2Document[]): Record<string, string> {
  const b = bundleFromEngine(docs);
  const out: Record<string, string> = {};
  for (const [id, ref] of Object.entries(b.PLANS)) {
    const doc = b.DOCS.find((d) => d.id === ref[0])!;
    // a document without printed levels has one plan under the placeholder level "Plan"
    const printsLevels = Boolean(docs.find((d) => d.documentId === ref[0])!.levels?.length);
    out[id] = printsLevels ? `${doc.family} ${ref[1]}` : doc.family;
  }
  return out;
}

describe("chat plan names = results screen plan names", () => {
  it("uses the printed family name, 'Plan in <file>' when not printed, the file name before D-063", () => {
    const names = Object.fromEntries(chatPlans(DOCS).map((p) => [p.id, p.name]));
    expect(names).toEqual(screenNames(DOCS));
    expect(names["d-zeta~1"]).toBe("Zeta Wanderer Cover Standard");
    expect(names["d-zeta~2"]).toBe("Zeta Wanderer Cover Gold");
    expect(names["d-eta~1"]).toBe("Plan in eta-health.pdf Gold");
    expect(names["d-alpha"]).toBe("Alpha student plan");
  });

  it("a family name the engine did not tie to a page is never shown as printed", () => {
    const unproven: V2Document = { ...printed, family: { name: "Zeta Wanderer Cover", fromDocument: true, page: null } };
    const names = chatPlans([unproven]).map((p) => p.name);
    expect(names).toEqual(Object.values(screenNames([unproven])));
    expect(names.every((n) => n.startsWith("Plan in scan_0042.pdf"))).toBe(true);
  });

  it("a question can name the plan by its printed family name", () => {
    const plans = chatPlans(DOCS);
    expect(namedPlans("What is the deductible on Wanderer?", plans, DOCS).map((p) => p.documentId)).toEqual(["d-zeta", "d-zeta"]);
  });

  it("the answer names the plan with the printed family name", () => {
    const pages = { "d-zeta": ["x"], "d-eta": ["x"], "d-alpha": ["x", "x", "x"] };
    const r = answerChat({ question: "What is the deductible?", documents: DOCS, pages, planIds: ["d-zeta~1"] });
    expect(replyText(r)).toContain("Zeta Wanderer Cover Standard");
    expect(replyText(r)).not.toContain("Scan 0042");
  });
});
