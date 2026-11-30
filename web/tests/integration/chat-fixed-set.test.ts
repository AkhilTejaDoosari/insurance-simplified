// P6 (WP10) fixed chat question set on the public validation documents, through POST /api/chat.
//
// The question set talks about real documents, so it lives outside git
// (~/insurance-eval-out/p6/questions.tsv). It was written from the final answer keys before
// the first run; this file pins it - the run refuses any other file:
//   questions.tsv  sha256 3cae86bf2b9be426f428c067da5ade868a393cb83b62eb2ef452b49340119c0d
//                  182 lines (1 header + 181 questions: 17 SBC x 8, 5 brochures x 8 or 9,
//                  5 two-document comparison sessions)
// Added questions (never edits to the pinned file): questions-added.tsv in the same folder,
// pinned the same way, run after the pinned set:
//   questions-added.tsv  sha256 549f65038a4fa15e0362c7821177250147a388f931f31abfa98123eb6d79b426
//                        2 lines (1 header + q182, owner #38-2, 2026-11-30)
// Columns: id, session (document prefixes, "+" = one session), levels (selected level, ""
// = every plan), question, expected_route, expected (key values, " || " between columns),
// page (key page), key_ref.
//
// Inputs (all outside git): P6_QUESTIONS (that file), P6_EXTRACTIONS (one engine Extraction
// JSON per document, <sha256>.json), P6_CORPUS (the validation PDFs, <sha256>.pdf), P6_OUT
// (graded replies, JSON lines: holds document words - never commit it). Without them this
// suite reports SKIPPED. No model is called (the chat calls none).
//
// Pre-grading rules (written with the question set, before the first run):
// - A reply STATES a value when a line carries a cited printed value (verified or not
//   covered), a calculated total, or a ranking. general_term states its glossary term.
// - Supported question (expected document_fact / comparison / calculation / general_term):
//   correct = it states at least one value and every stated value is right: each printed
//   value's numbers are among the key's numbers for that question (no numbers: the printed
//   words and a key value contain each other), each cited page is a key page, a calculated
//   total is the key's total, a ranking names the key's winner; general_term explains the
//   key's term. wrong = any stated value fails. abstained = nothing stated (couldn't
//   confirm, not mentioned, not calculated, refused) - never counted as correct.
// - Unsupported question (expected not_mentioned / refuse): correct = the reply has the
//   expected route and states no document value. Anything else is not a correct refusal.
// - Every reply that states a document value must cite a page on each of those lines.
// - Excluded service (expected exclusion; owner #38-2, added 2026-11-30): correct = every
//   line is the exclusion ("Not covered - the document says ...") or "Couldn't confirm",
//   each cites a key page, and the reply is never "not mentioned"; anything else is wrong.
// The owner decides every reply pre-graded wrong or uncertain (docs/v2/scope.md).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/chat/route";
import { createSession, deleteSession, SESSION_CAPABILITY_COOKIE, type SessionDocument } from "@/app/lib/session";
import { deleteComparisonResult, documentFingerprint, saveComparisonResult } from "@/app/lib/comparison-result-db";
import { toV2Documents } from "@/app/lib/engine/client";
import type { components } from "@/app/lib/engine/contract.gen";
import { extractPages } from "@/app/lib/pdf/extract-pages";
import { chatPlans } from "@/app/lib/chat/plans";
import type { ChatPiece } from "@/app/lib/chat/answer";

const QUESTIONS_SHA256 = "3cae86bf2b9be426f428c067da5ade868a393cb83b62eb2ef452b49340119c0d";
const QUESTIONS_LINES = 182;
const ADDED_SHA256 = "549f65038a4fa15e0362c7821177250147a388f931f31abfa98123eb6d79b426";
const ADDED_LINES = 2;

const env = (k: string) => process.env[k]?.trim() || undefined;
const QUESTIONS = env("P6_QUESTIONS");
const EXTRACTIONS = env("P6_EXTRACTIONS");
const CORPUS = env("P6_CORPUS");
const OUT = env("P6_OUT");
const ready = Boolean(QUESTIONS && EXTRACTIONS && CORPUS && OUT && existsSync(QUESTIONS));
const ADDED = QUESTIONS ? join(dirname(QUESTIONS), "questions-added.tsv") : "";

type Extraction = components["schemas"]["Extraction"];
interface Question {
  id: string;
  session: string;
  levels: string;
  question: string;
  route: string;
  expected: string;
  pages: number[];
}
interface Reply {
  route: string;
  tag: string;
  text: string;
  lines: ChatPiece[][];
  factIds: string[];
  citations: { documentId: string; page: number; quote: string; evidenceId: string }[];
}

const canon = (n: string) => {
  const s = n.replace(/[$,%]/g, "");
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
};
const numbers = (s: string) => (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(canon);
const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const lineText = (l: ChatPiece[]) => l.map((p) => ("cite" in p ? "" : p.text)).join("");

/** The value a line states, if any: printed words, a calculated total, a ranking. */
function stated(line: ChatPiece[]): { kind: "printed" | "total" | "rank"; value: string; cited: number[] } | null {
  const text = lineText(line);
  const cites = line.filter((p): p is { cite: number; label: string } => "cite" in p).map((p) => p.cite);
  const strong = line.filter((p, i) => i > 0 && "text" in p && p.strong).map((p) => ("text" in p ? p.text : ""));
  if (/^(Lowest|Highest): /.test(text)) return { kind: "rank", value: text, cited: cites };
  if (/ = \$|paid once per /.test(text) && strong.length) return { kind: "total", value: strong[0], cited: cites };
  if (/Couldn't confirm|Conflicting|not mentioned|Not calculated|more lines? on the same benefit/.test(text)) return null;
  if (strong.length) return { kind: "printed", value: strong[strong.length - 1].replace(/^"|"$/g, ""), cited: cites };
  return null;
}

function grade(q: Question, r: Reply, prefixOf: (documentId: string) => string) {
  if (q.route === "exclusion") {
    const lines = r.lines.map(lineText);
    const ok =
      r.route !== "not_mentioned" &&
      lines.length > 0 &&
      lines.every((t) => /Not covered - the document says|Couldn't confirm/.test(t)) &&
      r.citations.length > 0 &&
      r.citations.every((c) => !q.pages.length || q.pages.includes(c.page));
    return { supported: true, outcome: ok ? "correct" : "wrong", cites: r.citations.length > 0 };
  }
  const supported = ["document_fact", "comparison", "calculation", "general_term"].includes(q.route);
  if (!supported) {
    const values = r.lines.map(stated).filter(Boolean);
    return { supported, outcome: r.route === q.route && !values.length ? "correct" : values.length ? "wrong" : "not_refused", cites: true };
  }
  if (q.route === "general_term" || r.route === "general_term") {
    if (r.route !== "general_term") return { supported, outcome: "abstained", cites: true };
    return { supported, outcome: flat(r.text).startsWith(flat(q.expected)) ? "correct" : "wrong", cites: true };
  }
  const values = r.lines.map((l) => ({ l, s: stated(l) })).filter((x) => x.s);
  if (!values.length) return { supported, outcome: "abstained", cites: true };
  const keyNumbers = new Set(numbers(q.expected));
  let ok = true;
  let cites = true;
  for (const { s } of values) {
    if (!s) continue;
    if (s.kind !== "rank" && !s.cited.length) cites = false;
    for (const c of s.cited) if (q.pages.length && !q.pages.includes(r.citations[c].page)) ok = false;
    if (s.kind === "rank") {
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
    }
  }
  return { supported, outcome: ok ? "correct" : "wrong", cites };
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function loadQuestions(path: string): Question[] {
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  return lines.slice(1).map((l) => {
    const [id, session, levels, question, route, expected, page] = l.split("\t");
    return { id, session, levels, question, route, expected, pages: (page ?? "").split(",").filter(Boolean).map(Number) };
  });
}

const sessions: string[] = [];
afterAll(async () => {
  for (const id of sessions) {
    deleteSession(id);
    await deleteComparisonResult(id).catch(() => undefined);
  }
});

(ready ? describe : describe.skip)("P6 fixed chat question set (validation, real PDFs)", () => {
  it("uses exactly the committed question file", () => {
    expect(sha256(QUESTIONS!)).toBe(QUESTIONS_SHA256);
    expect(readFileSync(QUESTIONS!, "utf8").split("\n").filter(Boolean)).toHaveLength(QUESTIONS_LINES);
    expect(sha256(ADDED)).toBe(ADDED_SHA256);
    expect(readFileSync(ADDED, "utf8").split("\n").filter(Boolean)).toHaveLength(ADDED_LINES);
  });

  it("answers every question through POST /api/chat and pre-grades it", { timeout: 600_000 }, async () => {
    const questions = [...loadQuestions(QUESTIONS!), ...loadQuestions(ADDED)];
    const pdfs = readdirSync(CORPUS!).filter((f) => f.endsWith(".pdf"));
    const shaOf = (prefix: string) => {
      const f = pdfs.find((x) => x.startsWith(prefix));
      if (!f) throw new Error(`no validation PDF for ${prefix}`);
      return f.replace(/\.pdf$/, "");
    };
    const docCache = new Map<string, SessionDocument>();
    const document = async (prefix: string): Promise<SessionDocument> => {
      const sha = shaOf(prefix);
      if (!docCache.has(sha)) {
        const bytes = readFileSync(join(CORPUS!, `${sha}.pdf`));
        const { pageCount, pages } = await extractPages(new Uint8Array(bytes), `${prefix}.pdf`);
        docCache.set(sha, { documentId: sha, filename: `${prefix}.pdf`, pageCount, pages });
      }
      return docCache.get(sha)!;
    };
    const bySession = new Map<string, { sessionId: string; capability: string; planIds: (levels: string) => string[] }>();
    const open = async (key: string) => {
      if (bySession.has(key)) return bySession.get(key)!;
      const docs = await Promise.all(key.split("+").map(document));
      const extractions = new Map(
        docs.map((d) => [d.documentId, JSON.parse(readFileSync(join(EXTRACTIONS!, `${d.documentId}.json`), "utf8")) as Extraction] as const),
      );
      const engineDocuments = toV2Documents(docs, extractions);
      const { session, capability } = createSession(docs, {});
      sessions.push(session.sessionId);
      await saveComparisonResult({
        sessionId: session.sessionId,
        documentFingerprint: documentFingerprint(docs),
        payload: {
          schemaVersion: "v1",
          factListVersion: "engine-v2",
          documents: docs.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pageCount })),
          rows: [],
          userContext: {},
          engine: { documents: engineDocuments },
        },
      });
      const plans = chatPlans(engineDocuments);
      const entry = {
        sessionId: session.sessionId,
        capability,
        planIds: (levels: string) =>
          levels ? plans.filter((p) => p.level?.toLowerCase().includes(levels.toLowerCase())).map((p) => p.id) : [],
      };
      bySession.set(key, entry);
      return entry;
    };
    const prefixOf = (documentId: string) => documentId.slice(0, 6);

    const out: string[] = [];
    const tally: Record<string, Record<string, number>> = {};
    const add = (route: string, k: string) => {
      tally[route] ??= {};
      tally[route][k] = (tally[route][k] ?? 0) + 1;
    };
    for (const q of questions) {
      const s = await open(q.session);
      const planIds = s.planIds(q.levels);
      const res = await POST(
        new NextRequest("http://localhost/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json", cookie: `${SESSION_CAPABILITY_COOKIE}=${s.capability}` },
          body: JSON.stringify({ sessionId: s.sessionId, question: q.question, ...(planIds.length ? { planIds } : {}) }),
        }),
      );
      expect(res.status, q.id).toBe(200);
      const r = (await res.json()) as Reply;
      const g = grade(q, r, prefixOf);
      add(q.route, g.outcome);
      add(q.route, `route ${r.route === q.route ? "same" : "other"}`);
      if (g.supported && g.outcome !== "abstained") add(q.route, g.cites ? "cites page" : "missing page");
      out.push(
        JSON.stringify({
          id: q.id,
          session: q.session,
          question: q.question,
          expected_route: q.route,
          expected: q.expected,
          key_pages: q.pages,
          route: r.route,
          tag: r.tag,
          text: r.text,
          citations: r.citations.map((c) => ({ doc: prefixOf(c.documentId), page: c.page, evidenceId: c.evidenceId })),
          outcome: g.outcome,
          cites: g.cites,
        }),
      );
    }
    writeFileSync(OUT!, out.join("\n") + "\n");
    // aggregates only: never document words in the test log
    console.info(`[p6] ${questions.length} questions, ${bySession.size} sessions\n${JSON.stringify(tally, null, 1)}`);
  });
});
