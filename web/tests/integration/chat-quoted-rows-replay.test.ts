// Owner order 2026-12-02 (P6 blocker), checked on real documents: every reply to the OLD pinned
// P6 question set (the 181 + 1 added questions of chat-fixed-set.test.ts, sha256 3cae86bf...)
// states a value only as one checked results-screen row of its session, word for word, with its
// page (tests/unit/chat-quoted-rows-check.ts). Offline: the validation PDFs' page text and the
// saved engine extractions, through the read-back gate as the route does; no model, no
// database, nothing written. Only aggregates are logged (the replies hold document words).
//
// Inputs (outside git, as chat-fixed-set.test.ts): P6_QUESTIONS, P6_EXTRACTIONS, P6_CORPUS.
// Without them this suite reports SKIPPED. The fresh set is never read here (it is run once).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { answerChat } from "@/app/lib/chat/answer";
import { chatPlans } from "@/app/lib/chat/plans";
import { toV2Documents } from "@/app/lib/engine/client";
import type { components } from "@/app/lib/engine/contract.gen";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { extractPages } from "@/app/lib/pdf/extract-pages";
import type { SessionDocument } from "@/app/lib/session";
import { loadQuestions, pinProblem } from "./chat-fixed-set-grade";
import { qualifierViolations, quotedRowViolations } from "../unit/chat-quoted-rows-check";

const env = (k: string) => process.env[k]?.trim() || undefined;
const QUESTIONS = env("P6_QUESTIONS");
const EXTRACTIONS = env("P6_EXTRACTIONS");
const CORPUS = env("P6_CORPUS");
const ready = Boolean(QUESTIONS && EXTRACTIONS && CORPUS && existsSync(QUESTIONS));

(ready ? describe : describe.skip)("P6 old pinned set: quoted rows only (offline replay, real PDFs)", () => {
  it("every reply states a value only as one checked results-screen row", { timeout: 600_000 }, async () => {
    const added = join(dirname(QUESTIONS!), "questions-added.tsv");
    expect(pinProblem(QUESTIONS!, "3cae86bf2b9be426f428c067da5ade868a393cb83b62eb2ef452b49340119c0d", 182)).toBeNull();
    expect(pinProblem(added, "549f65038a4fa15e0362c7821177250147a388f931f31abfa98123eb6d79b426", 2)).toBeNull();
    const questions = [...loadQuestions(QUESTIONS!), ...loadQuestions(added)];
    const pdfs = readdirSync(CORPUS!).filter((f) => f.endsWith(".pdf"));
    const docs = new Map<string, SessionDocument>();
    const document = async (prefix: string) => {
      const f = pdfs.find((x) => x.startsWith(prefix));
      if (!f) throw new Error(`no validation PDF for ${prefix}`);
      if (!docs.has(f)) {
        const { pageCount, pages } = await extractPages(new Uint8Array(readFileSync(join(CORPUS!, f))), `${prefix}.pdf`);
        docs.set(f, { documentId: f.replace(/\.pdf$/, ""), filename: `${prefix}.pdf`, pageCount, pages });
      }
      return docs.get(f)!;
    };
    const sessions = new Map<string, { documents: ReturnType<typeof toV2Documents>; pages: Record<string, string[]> }>();
    let stated = 0;
    let replies = 0;
    const bad: string[] = [];
    for (const q of questions) {
      if (!sessions.has(q.session)) {
        const session = await Promise.all(q.session.split("+").map(document));
        const extractions = new Map(
          session.map((d) => [d.documentId, JSON.parse(readFileSync(join(EXTRACTIONS!, `${d.documentId}.json`), "utf8")) as components["schemas"]["Extraction"]] as const),
        );
        sessions.set(q.session, {
          documents: confirmSavedEngineDocuments(toV2Documents(session, extractions), session),
          pages: Object.fromEntries(session.map((d) => [d.documentId, d.pages] as const)),
        });
      }
      const s = sessions.get(q.session)!;
      const planIds = q.levels ? chatPlans(s.documents).filter((p) => p.level?.toLowerCase().includes(q.levels.toLowerCase())).map((p) => p.id) : [];
      const r = answerChat({ question: q.question, documents: s.documents, pages: s.pages, planIds });
      replies++;
      stated += r.factIds.length;
      // question ids only: never document words in the test log
      for (const v of quotedRowViolations(r, s.documents)) bad.push(`${q.id}: ${v.split(":")[0]}`);
      // lane E5 (f091): a quoted row answers the network, tier and person the question names
      for (const v of qualifierViolations(q.question, r, s.documents)) bad.push(`${q.id}: ${v}`);
      expect(r.route, q.id).not.toBe("calculation");
      expect(r.route, q.id).not.toBe("not_mentioned");
    }
    console.info(`[p6-quoted-rows] ${replies} replies, ${sessions.size} sessions, ${stated} quoted rows, ${bad.length} violations`);
    expect(stated).toBeGreaterThan(0);
    expect(bad).toEqual([]);
  });
});
