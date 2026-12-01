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
//
// FRESH SET (owner, 2026-11-30): a second set written by a separate writer that never saw
// the set above, ~/insurance-eval-out/p6-fresh/questions.tsv (README.md beside it). It is
// RUN ONCE - that run is the honest number - and pinned here; the run refuses any other file:
//   questions.tsv  sha256 e9f7c0496eb10e10966fe6aa0cc4bb600b3038b2315ccf152f3160d005b1ecfe
//                  194 lines (1 header + f001-f193: 17 SBC x 8, 5 brochures x 9,
//                  6 two-document sessions x 2)
// Same 8 columns. Inputs: P6_FRESH (that file), P6_EXTRACTIONS and P6_CORPUS (as above; the
// extractions regenerated from main for this run), P6_FRESH_OUT (graded replies, JSON lines,
// outside git - holds document words). Without them this suite reports SKIPPED.
// Run once: if P6_FRESH_OUT exists the suite fails with "already ran". The file is claimed
// (created) only after a preflight that opens every session and matches every level, so a
// setup mistake does not use up the run; from then on a crash still counts as the run.
// A reply that is not HTTP 200 is recorded (outcome "error") and the run goes on; the suite
// then fails, listing them.
// Pre-grading rules for the fresh set (written here before its run): the rules above,
// unchanged, plus only what its columns need:
// - Two-document rows: `page` lists one key page per document, in session order. A cited
//   page is a key page only when it is the key page of the document it cites. One-document
//   rows keep the rule above (any listed page).
// - Rankings: the fresh key names the winner in free words ("...; the <plan> is lower",
//   "<plan> pays more"), not as its first word, so no ranking is auto-graded: a reply
//   whose other stated values pass and that ranks is "uncertain"; the owner decides it.
// - general_term keys of the form "X (Y)" name one term two ways ("copay (copayment)"). The
//   rule above is unchanged (the reply starts with the whole key); a reply that fails it but
//   starts with X or with Y is "uncertain"; the owner decides it.
// - Each graded line also carries flags for judgement (never a change of outcome): asked
//   which plan, said not mentioned on a supported question, route differs, printed words
//   matched by containment only. The review pack lists flagged replies as uncertain.
import { closeSync, existsSync, readFileSync, readdirSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/chat/route";
import { createSession, deleteSession, SESSION_CAPABILITY_COOKIE, type SessionDocument } from "@/app/lib/session";
import { deleteComparisonResult, documentFingerprint, saveComparisonResult } from "@/app/lib/comparison-result-db";
import { toV2Documents } from "@/app/lib/engine/client";
import type { components } from "@/app/lib/engine/contract.gen";
import { extractPages } from "@/app/lib/pdf/extract-pages";
import { chatPlans } from "@/app/lib/chat/plans";
import {
  claimOnce,
  grade,
  isInside,
  keyPageOf,
  lineCount,
  lineText,
  loadQuestions,
  pinProblem,
  sha256,
  stated,
  type Reply,
} from "./chat-fixed-set-grade";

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
const FRESH_SHA256 = "e9f7c0496eb10e10966fe6aa0cc4bb600b3038b2315ccf152f3160d005b1ecfe";
const FRESH_LINES = 194;
const FRESH = env("P6_FRESH");
const FRESH_OUT = env("P6_FRESH_OUT");
const freshReady = Boolean(FRESH && EXTRACTIONS && CORPUS && FRESH_OUT && existsSync(FRESH));
const REPO_ROOT = resolve(__dirname, "../../..");

type Extraction = components["schemas"]["Extraction"];

const prefixOf = (documentId: string) => documentId.slice(0, 6);

interface OpenSession {
  sessionId: string;
  capability: string;
  /** The session's documents, in the order the question file names them. */
  documentIds: string[];
  planIds: (levels: string) => string[];
}

/** One chat session per question-file session key ("a+b" = one session, two documents):
 *  the validation PDFs' page text, the saved engine extractions as the session's result. */
function sessionOpener(extractionsDir: string, corpusDir: string) {
  const pdfs = readdirSync(corpusDir).filter((f) => f.endsWith(".pdf"));
  const shaOf = (prefix: string) => {
    const f = pdfs.find((x) => x.startsWith(prefix));
    if (!f) throw new Error(`no validation PDF for ${prefix}`);
    return f.replace(/\.pdf$/, "");
  };
  const docCache = new Map<string, SessionDocument>();
  const document = async (prefix: string): Promise<SessionDocument> => {
    const sha = shaOf(prefix);
    if (!docCache.has(sha)) {
      const bytes = readFileSync(join(corpusDir, `${sha}.pdf`));
      const { pageCount, pages } = await extractPages(new Uint8Array(bytes), `${prefix}.pdf`);
      docCache.set(sha, { documentId: sha, filename: `${prefix}.pdf`, pageCount, pages });
    }
    return docCache.get(sha)!;
  };
  const bySession = new Map<string, OpenSession>();
  const open = async (key: string) => {
    if (bySession.has(key)) return bySession.get(key)!;
    const docs = await Promise.all(key.split("+").map(document));
    const extractions = new Map(
      docs.map((d) => [d.documentId, JSON.parse(readFileSync(join(extractionsDir, `${d.documentId}.json`), "utf8")) as Extraction] as const),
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
    const entry: OpenSession = {
      sessionId: session.sessionId,
      capability,
      documentIds: docs.map((d) => d.documentId),
      planIds: (levels: string) =>
        levels ? plans.filter((p) => p.level?.toLowerCase().includes(levels.toLowerCase())).map((p) => p.id) : [],
    };
    bySession.set(key, entry);
    return entry;
  };
  return { open, opened: () => bySession.size };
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
    const { open, opened } = sessionOpener(EXTRACTIONS!, CORPUS!);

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
    console.info(`[p6] ${questions.length} questions, ${opened()} sessions\n${JSON.stringify(tally, null, 1)}`);
  });
});

(freshReady ? describe : describe.skip)("P6 fresh chat question set (run once; validation, real PDFs)", () => {
  it("uses exactly the pinned fresh question file", () => {
    expect(sha256(FRESH!)).toBe(FRESH_SHA256);
    expect(lineCount(FRESH!)).toBe(FRESH_LINES);
  });

  it("answers every fresh question once through POST /api/chat and pre-grades it", { timeout: 900_000 }, async () => {
    // refusals first: nothing is opened or asked before these pass
    if (existsSync(FRESH_OUT!)) throw new Error(`already ran: ${FRESH_OUT} exists - the fresh set is run once`);
    if (isInside(FRESH_OUT!, REPO_ROOT)) throw new Error("P6_FRESH_OUT must be outside the repository (it holds document words)");
    const pin = pinProblem(FRESH!, FRESH_SHA256, FRESH_LINES);
    if (pin) throw new Error(`P6_FRESH is not the pinned fresh question file: ${pin}`);
    const questions = loadQuestions(FRESH!);

    // preflight: every session opens (PDF + extraction) and every level names a plan
    const { open, opened } = sessionOpener(EXTRACTIONS!, CORPUS!);
    const problems: string[] = [];
    for (const q of questions) {
      const s = await open(q.session);
      if (q.levels && !s.planIds(q.levels).length) problems.push(`${q.id}: level "${q.levels}" names no plan of ${q.session}`);
    }
    expect(problems, "preflight (the run is not claimed)").toEqual([]);

    // the run is claimed from here on: a crash after this line still counts as the run
    const fd = claimOnce(FRESH_OUT!);
    const write = (o: unknown) => writeSync(fd, JSON.stringify(o) + "\n");
    const extractionDigests = Object.fromEntries(
      [...new Set(questions.flatMap((q) => q.session.split("+")))]
        .sort()
        .map((prefix) => {
          const f = readdirSync(EXTRACTIONS!).find((x) => x.startsWith(prefix) && x.endsWith(".json"));
          return [prefix, f ? sha256(join(EXTRACTIONS!, f)) : null];
        }),
    );
    write({ meta: "start", set: "p6-fresh", questions_sha256: FRESH_SHA256, questions: questions.length, started: new Date().toISOString(), extraction_sha256: extractionDigests });

    const tally: Record<string, Record<string, number>> = {};
    const add = (route: string, k: string) => {
      tally[route] ??= {};
      tally[route][k] = (tally[route][k] ?? 0) + 1;
    };
    const errors: string[] = [];
    try {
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
        const base = {
          id: q.id,
          session: q.session,
          levels: q.levels,
          question: q.question,
          expected_route: q.route,
          expected: q.expected,
          key_pages: q.pages,
          key_ref: q.keyRef,
          status: res.status,
        };
        if (res.status !== 200) {
          errors.push(`${q.id}: HTTP ${res.status}`);
          add(q.route, "error");
          const body = (await res.json().catch(() => ({}))) as { error?: unknown };
          write({ ...base, outcome: "error", error: typeof body.error === "string" ? body.error : null, cites: false, flags: [] });
          continue;
        }
        const r = (await res.json()) as Reply;
        const reply = {
          route: r.route,
          tag: r.tag,
          text: r.text,
          clarify: r.clarify ?? null,
          citations: (r.citations ?? []).map((c) => ({ doc: prefixOf(c.documentId), page: c.page, quote: c.quote, evidenceId: c.evidenceId })),
        };
        let g: ReturnType<typeof grade>;
        let statedValues: unknown[] = [];
        try {
          g = grade(q, r, prefixOf, { pageOk: keyPageOf(q, s.documentIds), rank: "owner", termNames: true });
          statedValues = r.lines
            .map((l) => ({ line: lineText(l), s: stated(l) }))
            .filter((x) => x.s)
            .map(({ line, s }) => ({
              kind: s!.kind,
              value: s!.value,
              line,
              cited: s!.cited.map((c) => ({ doc: prefixOf(r.citations[c].documentId), page: r.citations[c].page })),
            }));
        } catch (e) {
          // the run is claimed: record the reply for the owner instead of stopping
          errors.push(`${q.id}: pre-grade failed`);
          g = { supported: true, outcome: "uncertain", cites: false, flags: [`pre-grade failed: ${(e as Error).message}`] };
        }
        add(q.route, g.outcome);
        add(q.route, `route ${r.route === q.route ? "same" : "other"}`);
        if (g.supported && g.outcome !== "abstained") add(q.route, g.cites ? "cites page" : "missing page");
        write({ ...base, ...reply, stated: statedValues, outcome: g.outcome, cites: g.cites, flags: g.flags });
      }
      write({ meta: "end", finished: new Date().toISOString(), sessions: opened(), errors: errors.length, tally });
    } finally {
      closeSync(fd);
    }
    // aggregates only: never document words in the test log
    console.info(`[p6-fresh] ${questions.length} questions, ${opened()} sessions\n${JSON.stringify(tally, null, 1)}`);
    expect(errors, "every fresh question answered with HTTP 200 and pre-graded").toEqual([]);
  });
});
