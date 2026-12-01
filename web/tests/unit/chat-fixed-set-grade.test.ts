// P6 fixed-set pre-grading (tests/integration/chat-fixed-set-grade.ts) on made-up questions
// and replies only. Proves the 181-question set's rules are unchanged by default and the
// fresh set's two additions (per-document key pages, rankings left to the owner) and its
// run-once guards.
import { closeSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ChatPiece } from "@/app/lib/chat/answer";
import {
  claimOnce,
  grade,
  isInside,
  keyPageOf,
  loadQuestions,
  pinProblem,
  sha256,
  type Citation,
  type Question,
  type Reply,
} from "../integration/chat-fixed-set-grade";

const A = "aaaaaa" + "0".repeat(58);
const B = "bbbbbb" + "1".repeat(58);
const prefixOf = (id: string) => id.slice(0, 6);

const q = (over: Partial<Question>): Question => ({
  id: "t001",
  session: "aaaaaa",
  levels: "",
  question: "What is the deductible?",
  route: "document_fact",
  expected: "$500 individual / $1,000 family",
  pages: [2],
  keyRef: "",
  ...over,
});
const cite = (documentId: string, page: number): Citation => ({ documentId, page, quote: "made-up words", evidenceId: `ev-${page}` });
const value = (label: string, v: string, c: number): ChatPiece[] => [{ text: `${label}: ` }, { text: v, strong: true }, { text: " " }, { cite: c, label: "page" }];
const reply = (over: Partial<Reply>): Reply => ({ route: "document_fact", tag: "From your documents", text: "", lines: [], factIds: [], citations: [], ...over });

describe("fixed-set pre-grade: the 181-question set's rules (defaults)", () => {
  it("a printed value whose numbers are the key's, on a key page, is correct", () => {
    const g = grade(q({}), reply({ lines: [value("Deductible", "$500", 0)], citations: [cite(A, 2)] }), prefixOf);
    expect(g).toMatchObject({ supported: true, outcome: "correct", cites: true });
  });

  it("a number not in the key, or a page that is not a key page, is wrong", () => {
    expect(grade(q({}), reply({ lines: [value("Deductible", "$750", 0)], citations: [cite(A, 2)] }), prefixOf).outcome).toBe("wrong");
    expect(grade(q({}), reply({ lines: [value("Deductible", "$500", 0)], citations: [cite(A, 3)] }), prefixOf).outcome).toBe("wrong");
  });

  it("any listed page counts for any document by default", () => {
    const two = q({ session: "aaaaaa+bbbbbb", route: "comparison", pages: [3, 4], expected: "$500 || $800" });
    const r = reply({ route: "comparison", lines: [value("A", "$500", 0), value("B", "$800", 1)], citations: [cite(A, 4), cite(B, 3)] });
    expect(grade(two, r, prefixOf).outcome).toBe("correct");
  });

  it("nothing stated is abstained, never correct", () => {
    const r = reply({ lines: [[{ text: "Couldn't confirm - check page 2 " }, { cite: 0, label: "page" }]], citations: [cite(A, 2)] });
    expect(grade(q({}), r, prefixOf).outcome).toBe("abstained");
  });

  it("a ranking names the key's first-word winner", () => {
    const cmp = q({ session: "aaaaaa+bbbbbb", route: "comparison", expected: "bbbbbb lower ($10 vs $15)", pages: [2] });
    const rank = (who: string): Reply =>
      reply({ route: "comparison", lines: [[{ text: `Lowest: Plan ${who}` }]], citations: [cite(A, 2), cite(B, 2)] });
    expect(grade(cmp, rank("bbbbbb"), prefixOf).outcome).toBe("correct");
    expect(grade(cmp, rank("aaaaaa"), prefixOf).outcome).toBe("wrong");
  });

  it("unsupported: same route and nothing stated is correct; a value is wrong; another route is not refused", () => {
    const un = q({ route: "not_mentioned", expected: "", pages: [] });
    expect(grade(un, reply({ route: "not_mentioned" }), prefixOf).outcome).toBe("correct");
    expect(grade(un, reply({ route: "document_fact", lines: [value("X", "$5", 0)], citations: [cite(A, 1)] }), prefixOf).outcome).toBe("wrong");
    expect(grade(un, reply({ route: "refuse" }), prefixOf).outcome).toBe("not_refused");
  });

  it("exclusion: the exclusion line on a key page is correct; not mentioned is wrong", () => {
    const ex = q({ route: "exclusion", expected: "Cosmetic surgery", pages: [6, 5] });
    const line: ChatPiece[] = [{ text: 'Not covered - the document says "Cosmetic surgery" ' }, { cite: 0, label: "page" }];
    expect(grade(ex, reply({ lines: [line], citations: [cite(A, 5)] }), prefixOf).outcome).toBe("correct");
    expect(grade(ex, reply({ route: "not_mentioned", lines: [line], citations: [cite(A, 5)] }), prefixOf).outcome).toBe("wrong");
    expect(grade(ex, reply({ lines: [line], citations: [cite(A, 7)] }), prefixOf).outcome).toBe("wrong");
  });

  it("general term: the reply starts with the key's term", () => {
    const gt = q({ route: "general_term", expected: "Coinsurance", pages: [] });
    expect(grade(gt, reply({ route: "general_term", text: "Coinsurance is your share..." }), prefixOf).outcome).toBe("correct");
    expect(grade(gt, reply({ route: "general_term", text: "Copay is..." }), prefixOf).outcome).toBe("wrong");
  });
});

describe("fixed-set pre-grade: fresh-set additions", () => {
  it("two-document rows: a cited page counts only for its own document", () => {
    const two = q({ session: "aaaaaa+bbbbbb", route: "comparison", pages: [3, 4], expected: "$500 || $800" });
    const opts = { pageOk: keyPageOf(two, [A, B]) };
    const good = reply({ route: "comparison", lines: [value("A", "$500", 0), value("B", "$800", 1)], citations: [cite(A, 3), cite(B, 4)] });
    const swapped = reply({ route: "comparison", lines: [value("A", "$500", 0), value("B", "$800", 1)], citations: [cite(A, 4), cite(B, 3)] });
    expect(grade(two, good, prefixOf, opts).outcome).toBe("correct");
    expect(grade(two, swapped, prefixOf, opts).outcome).toBe("wrong");
  });

  it("one-document rows keep the list rule; a document outside the session never counts", () => {
    const one = q({ pages: [3, 1] });
    expect(keyPageOf(one, [A])(cite(A, 1))).toBe(true);
    expect(keyPageOf(one, [A])(cite(A, 2))).toBe(false);
    expect(keyPageOf(q({ session: "aaaaaa+bbbbbb", pages: [3, 4] }), [A, B])(cite("cccccc", 3))).toBe(false);
    expect(keyPageOf(q({ pages: [] }), [A])(cite(A, 9))).toBe(true);
  });

  it("a ranking is left to the owner: uncertain when the other values pass, wrong when one fails", () => {
    const cmp = q({ session: "aaaaaa+bbbbbb", route: "comparison", pages: [1, 1], expected: "aaaaaa: $4,000 || bbbbbb: $515; the second plan is lower" });
    const opts = { pageOk: keyPageOf(cmp, [A, B]), rank: "owner" as const };
    const rankLine: ChatPiece[] = [{ text: "Lowest: Plan aaaaaa" }];
    const ok = reply({ route: "comparison", lines: [value("A", "$4,000", 0), value("B", "$515", 1), rankLine], citations: [cite(A, 1), cite(B, 1)] });
    const bad = reply({ route: "comparison", lines: [value("A", "$4,100", 0), rankLine], citations: [cite(A, 1)] });
    const g = grade(cmp, ok, prefixOf, opts);
    expect(g.outcome).toBe("uncertain");
    expect(g.flags).toContain("ranking: owner decides");
    expect(grade(cmp, bad, prefixOf, opts).outcome).toBe("wrong");
  });

  it("a general term the key names two ways: the whole key passes, one name is left to the owner", () => {
    const gt = q({ route: "general_term", expected: "copay (copayment)", pages: [] });
    const r = (text: string) => reply({ route: "general_term", text });
    expect(grade(gt, r("Copay (copayment): a fixed amount..."), prefixOf, { termNames: true }).outcome).toBe("correct");
    expect(grade(gt, r("Copayment: a fixed amount..."), prefixOf, { termNames: true })).toMatchObject({
      outcome: "uncertain",
      flags: ["general term: one of the key's two names"],
    });
    expect(grade(gt, r("Copayment: a fixed amount..."), prefixOf).outcome).toBe("wrong");
    expect(grade(gt, r("Deductible: ..."), prefixOf, { termNames: true }).outcome).toBe("wrong");
  });

  it("flags the replies that need judgement without changing their outcome", () => {
    const clar = grade(q({}), reply({ route: "refuse", tag: "Which plan?" }), prefixOf);
    expect(clar).toMatchObject({ outcome: "abstained", flags: ["asked which plan"] });
    expect(grade(q({}), reply({ route: "not_mentioned" }), prefixOf).flags).toEqual(["said not mentioned"]);
    const other = grade(q({}), reply({ route: "comparison", lines: [value("D", "$500", 0)], citations: [cite(A, 2)] }), prefixOf);
    expect(other).toMatchObject({ outcome: "correct", flags: ["route differs"] });
    const words = grade(q({ expected: "No charge after deductible" }), reply({ lines: [value("D", "No charge", 0)], citations: [cite(A, 2)] }), prefixOf);
    expect(words).toMatchObject({ outcome: "correct", flags: ["words match only"] });
  });
});

describe("fixed-set run guards", () => {
  let dir = "";
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

  it("a pinned file must match its sha256 and line count", () => {
    dir = mkdtempSync(join(tmpdir(), "p6-pin-"));
    const f = join(dir, "q.tsv");
    writeFileSync(f, "id\tsession\tlevels\tquestion\texpected_route\texpected\tpage\tkey_ref\nx1\taaaaaa\t\tQ?\tcomparison\t$1\t3,4\tk\n");
    expect(pinProblem(f, sha256(f), 2)).toBeNull();
    expect(pinProblem(f, "0".repeat(64), 2)).toMatch(/not the pinned/);
    expect(pinProblem(f, sha256(f), 3)).toMatch(/2 lines/);
    expect(loadQuestions(f)[0]).toMatchObject({ id: "x1", pages: [3, 4], keyRef: "k" });
  });

  it("the run-once output is claimed exclusively: a second claim fails with already ran", () => {
    dir = mkdtempSync(join(tmpdir(), "p6-once-"));
    const out = join(dir, "run.jsonl");
    const fd = claimOnce(out);
    expect(fd).toBeGreaterThan(0);
    expect(() => claimOnce(out)).toThrow(/already ran/);
    closeSync(fd);
    expect(readFileSync(out, "utf8")).toBe("");
  });

  it("knows a path inside the repository", () => {
    expect(isInside("/r/web/x.jsonl", "/r")).toBe(true);
    expect(isInside("/elsewhere/x.jsonl", "/r")).toBe(false);
    expect(isInside("/r2/x.jsonl", "/r")).toBe(false);
  });
});
