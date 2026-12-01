// Pre-grading for the P6 fixed chat question sets (chat-fixed-set.test.ts). The rules are
// written in that file's header, before each run; this module only implements them so the
// unit test (tests/unit/chat-fixed-set-grade.test.ts) can check them on made-up replies.
// The defaults are the rules of the 181-question set; the fresh set passes two options
// (GradeOptions) for the columns it adds - nothing else differs.
import { createHash } from "node:crypto";
import { openSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { CLARIFY_TAG, type ChatPiece } from "@/app/lib/chat/answer";

export interface Question {
  id: string;
  session: string;
  levels: string;
  question: string;
  route: string;
  expected: string;
  pages: number[];
  keyRef: string;
}
export interface Citation {
  documentId: string;
  page: number;
  quote: string;
  evidenceId: string;
}
export interface Reply {
  route: string;
  tag: string;
  text: string;
  lines: ChatPiece[][];
  factIds: string[];
  citations: Citation[];
  clarify?: string[];
}
export type Outcome = "correct" | "wrong" | "abstained" | "not_refused" | "uncertain";
export interface Grade {
  supported: boolean;
  outcome: Outcome;
  cites: boolean;
  /** Why a reply needs the owner's judgement even where the rule decided (fresh set). */
  flags: string[];
}
export interface GradeOptions {
  /** Is this citation on a key page? Default: any of the key's pages (181-question set). */
  pageOk?: (c: Citation) => boolean;
  /** "key" (default): the key's first word names the ranking's winner. "owner": the key
   *  names the winner in free words, so a ranking is never auto-graded - a reply whose
   *  other values pass is "uncertain" and the owner decides. */
  rank?: "key" | "owner";
  /** Fresh set: a general_term key "X (Y)" names one term two ways. A reply that fails the
   *  prefix rule but starts with X or with Y is "uncertain"; the owner decides. */
  termNames?: boolean;
}

export const canon = (n: string) => {
  const s = n.replace(/[$,%]/g, "");
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
};
export const numbers = (s: string) => (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(canon);
export const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const lineText = (l: ChatPiece[]) => l.map((p) => ("cite" in p ? "" : p.text)).join("");

export const SUPPORTED_ROUTES = ["document_fact", "comparison", "calculation", "general_term"];

/** The value a line states, if any: printed words, a calculated total, a ranking. */
export function stated(line: ChatPiece[]): { kind: "printed" | "total" | "rank"; value: string; cited: number[] } | null {
  const text = lineText(line);
  const cites = line.filter((p): p is { cite: number; label: string } => "cite" in p).map((p) => p.cite);
  const strong = line.filter((p, i) => i > 0 && "text" in p && p.strong).map((p) => ("text" in p ? p.text : ""));
  if (/^(Lowest|Highest): /.test(text)) return { kind: "rank", value: text, cited: cites };
  if (/ = \$|paid once per /.test(text) && strong.length) return { kind: "total", value: strong[0], cited: cites };
  if (/Couldn't confirm|Conflicting|not mentioned|Not calculated|more lines? on the same benefit/.test(text)) return null;
  if (strong.length) return { kind: "printed", value: strong[strong.length - 1].replace(/^"|"$/g, ""), cited: cites };
  return null;
}

export function grade(q: Question, r: Reply, prefixOf: (documentId: string) => string, opts: GradeOptions = {}): Grade {
  const pageOk = opts.pageOk ?? ((c: Citation) => !q.pages.length || q.pages.includes(c.page));
  const flags: string[] = [];
  if (r.tag === CLARIFY_TAG) flags.push("asked which plan");
  if (q.route === "exclusion") {
    const lines = r.lines.map(lineText);
    const ok =
      r.route !== "not_mentioned" &&
      lines.length > 0 &&
      lines.every((t) => /Not covered - the document says|Couldn't confirm/.test(t)) &&
      r.citations.length > 0 &&
      r.citations.every(pageOk);
    return { supported: true, outcome: ok ? "correct" : "wrong", cites: r.citations.length > 0, flags };
  }
  const supported = SUPPORTED_ROUTES.includes(q.route);
  if (!supported) {
    const values = r.lines.map(stated).filter(Boolean);
    const outcome = r.route === q.route && !values.length ? "correct" : values.length ? "wrong" : "not_refused";
    return { supported, outcome, cites: true, flags };
  }
  if (q.route === "general_term" || r.route === "general_term") {
    if (r.route !== "general_term") return { supported, outcome: "abstained", cites: true, flags };
    if (q.route !== "general_term") flags.push("route differs");
    if (flat(r.text).startsWith(flat(q.expected))) return { supported, outcome: "correct", cites: true, flags };
    const two = opts.termNames ? q.expected.match(/^(.+?)\s*\((.+)\)$/) : null;
    if (two && [two[1], two[2]].some((n) => flat(r.text).startsWith(flat(n)))) {
      flags.push("general term: one of the key's two names");
      return { supported, outcome: "uncertain", cites: true, flags };
    }
    return { supported, outcome: "wrong", cites: true, flags };
  }
  const values = r.lines.map((l) => ({ l, s: stated(l) })).filter((x) => x.s);
  if (!values.length) {
    if (r.route === "not_mentioned") flags.push("said not mentioned");
    return { supported, outcome: "abstained", cites: true, flags };
  }
  if (r.route !== q.route) flags.push("route differs");
  const keyNumbers = new Set(numbers(q.expected));
  let ok = true;
  let cites = true;
  let ownerRank = false;
  for (const { s } of values) {
    if (!s) continue;
    if (s.kind !== "rank" && !s.cited.length) cites = false;
    for (const c of s.cited) if (!pageOk(r.citations[c])) ok = false;
    if (s.kind === "rank") {
      if (opts.rank === "owner") {
        ownerRank = true;
        continue;
      }
      // the winner the key names: a document prefix or a level name
      const want = q.expected.split(/ (lower|higher)/)[0].trim();
      const named = s.value.replace(/^(Lowest|Highest): /, "");
      const winnerDoc = r.citations.find((c) => named.includes(prefixOf(c.documentId)));
      if (!(named.toLowerCase().includes(want.toLowerCase().split(" ")[0]) || (winnerDoc && want.startsWith(prefixOf(winnerDoc.documentId))))) ok = false;
      continue;
    }
    const n = numbers(s.value);
    if (n.length) {
      if (!n.every((x) => keyNumbers.has(x))) ok = false;
    } else {
      const v = flat(s.value);
      const keys = q.expected.split(" || ").map((k) => flat(k.replace(/^\[[^\]]*\]\s*/, "")));
      if (!keys.some((k) => k.includes(v) || v.includes(k))) ok = false;
      else if (!keys.includes(v)) flags.push("words match only");
    }
  }
  if (ownerRank) flags.push("ranking: owner decides");
  return { supported, outcome: !ok ? "wrong" : ownerRank ? "uncertain" : "correct", cites, flags };
}

/** Fresh set: a two-document row lists one key page per document, in session order; a
 *  citation is on a key page when it is its own document's page. One-document rows keep
 *  the list rule (any listed page). */
export function keyPageOf(q: Question, sessionDocumentIds: string[]): (c: Citation) => boolean {
  return (c) => {
    if (!q.pages.length) return true;
    if (sessionDocumentIds.length > 1 && q.pages.length === sessionDocumentIds.length) {
      const i = sessionDocumentIds.indexOf(c.documentId);
      return i >= 0 && c.page === q.pages[i];
    }
    return q.pages.includes(c.page);
  };
}

export function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function lineCount(path: string): number {
  return readFileSync(path, "utf8").split("\n").filter(Boolean).length;
}

export function loadQuestions(path: string): Question[] {
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  return lines.slice(1).map((l) => {
    const [id, session, levels, question, route, expected, page, keyRef] = l.split("\t");
    return { id, session, levels, question, route, expected, pages: (page ?? "").split(",").filter(Boolean).map(Number), keyRef: keyRef ?? "" };
  });
}

/** The problem with a pinned file, or null when it is exactly the pinned one. */
export function pinProblem(path: string, sha: string, lines: number): string | null {
  const got = sha256(path);
  if (got !== sha) return `sha256 ${got} is not the pinned ${sha}`;
  const n = lineCount(path);
  if (n !== lines) return `${n} lines, the pin says ${lines}`;
  return null;
}

/** True when `path` is inside `root` (a graded-reply file must stay outside git). */
export function isInside(path: string, root: string): boolean {
  const rel = relative(resolve(root), resolve(path));
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith("/"));
}

/** Claims a run-once output file: creates it exclusively and returns its descriptor. An
 *  existing file means the set already ran (or a run was started) - never a second run. */
export function claimOnce(path: string): number {
  try {
    return openSync(path, "wx");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`already ran: ${path} exists - this set is run once`);
    throw e;
  }
}
