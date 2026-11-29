/**
 * The plans a chat answer can name, from the session's saved engine results (WP6, D-049):
 * a document that prints plan levels as table columns is one plan per level, in document
 * order; any other document is one plan. Ids are the results screen's own plan ids
 * (`bundleFromEngine`): `<documentId>~<n>` for the n-th level, else the document id.
 */
import type { V2Document, V2Fact } from "@/app/lib/engine/client";
import { GENERIC, hasPhrase, words } from "./text";

export interface ChatPlan {
  id: string;
  documentId: string;
  /** The printed level name, or null when the document prints no levels. */
  level: string | null;
  /** Family (from the file name) and level, as the answer names the plan. */
  name: string;
}

/** The file name as a family name (same rule as the results screen). */
export function familyName(filename: string): string {
  const base = filename.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : filename;
}

export function chatPlans(documents: V2Document[]): ChatPlan[] {
  return documents.flatMap((d): ChatPlan[] => {
    const family = familyName(d.filename);
    const levels = d.levels ?? [];
    if (!levels.length) return [{ id: d.documentId, documentId: d.documentId, level: null, name: family }];
    return levels.map((level, i) => ({
      id: `${d.documentId}~${i + 1}`,
      documentId: d.documentId,
      level,
      name: `${family} ${level}`,
    }));
  });
}

/** The facts that belong to a plan: its level's own values and the document's shared ones. */
export function factsOf(plan: ChatPlan, doc: V2Document): V2Fact[] {
  return doc.facts.filter((f) => !f.planLevel || f.planLevel === plan.level);
}

/** Words of a file name that are not insurance words and not benefit words: the only
 *  family words a question can name a plan by. */
function familyWords(plan: ChatPlan, documents: V2Document[], all: ChatPlan[]): string[] {
  const doc = documents.find((d) => d.documentId === plan.documentId);
  if (!doc) return [];
  const benefitWords = new Set(documents.flatMap((d) => d.facts.flatMap((f) => words(f.label))));
  const own = words(familyName(doc.filename)).filter(
    (w) => w.length >= 4 && !/\d/.test(w) && !GENERIC.has(w) && !benefitWords.has(w) && !FILE_WORDS.has(w),
  );
  // a word another document's name also has names neither
  const others = new Set(
    all
      .filter((p) => p.documentId !== plan.documentId)
      .flatMap((p) => {
        const d = documents.find((x) => x.documentId === p.documentId);
        return d ? words(familyName(d.filename)) : [];
      }),
  );
  return own.filter((w) => !others.has(w));
}

const FILE_WORDS = new Set(
  "summary benefit coverage sbc brochure student health insurance medical travel international document final draft copy scan pdf english".split(
    " ",
  ),
);

/** The plans a question names: by printed level name ("Gold", "Platinum"), or by a word of
 *  its file name that names no other document. Empty when it names none. */
export function namedPlans(question: string, plans: ChatPlan[], documents: V2Document[]): ChatPlan[] {
  const byLevel = plans.filter((p) => p.level && hasPhrase(question, p.level));
  // a longer level name wins over one it contains ("Gold Plus" over "Gold")
  const levels = byLevel.filter(
    (p) => !byLevel.some((o) => o.level !== p.level && o.level!.length > p.level!.length && hasPhrase(o.level!, p.level!)),
  );
  const qWords = new Set(words(question));
  const byFamily = plans.filter((p) => familyWords(p, documents, plans).some((w) => qWords.has(w)));
  if (levels.length && byFamily.length) {
    // "the Gold level of Alpha": both must hold
    const both = levels.filter((p) => byFamily.some((f) => f.documentId === p.documentId));
    return both.length ? both : levels;
  }
  if (levels.length) return levels;
  return byFamily;
}

/** Words a question uses to name plans (removed before looking for the benefit). */
export function planNameWords(plans: ChatPlan[], documents: V2Document[]): Set<string> {
  const out = new Set<string>();
  for (const p of plans) {
    if (p.level) for (const w of words(p.level)) out.add(w);
    for (const w of familyWords(p, documents, plans)) out.add(w);
  }
  return out;
}
