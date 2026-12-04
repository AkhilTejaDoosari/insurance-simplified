// Made-up sample data for the sample-comparison tests (never real documents): the synthetic
// fixtures tests/fixtures/plan-a.pdf and plan-b.pdf (scripts/gen-fixtures.ts) and made-up
// engine extractions whose quotes those PDFs print.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Extraction } from "@/app/lib/engine/client";
import {
  SAMPLE_TEMPLATE_KEY,
  SAMPLES_FOLDER,
  isSampleObjectKey,
  type SampleObjectStore,
} from "@/app/lib/storage/sample-objects";

export const fixturePdf = (name: "plan-a.pdf" | "plan-b.pdf") =>
  new Uint8Array(readFileSync(join(__dirname, "../../fixtures", name)));

export const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** A made-up engine extraction: one verified amount and one couldn't-confirm line. */
export function madeUpExtraction(documentSha: string, pages: number, quote: string, other: string): Extraction {
  const ev = (page: number) => ({ document_sha256: documentSha, page, printed_page: null, value_span: null, row_label_span: null, column_header_spans: [], bbox: null });
  return {
    document_sha256: documentSha,
    pages,
    facts: [
      {
        id: "f1",
        plan_id: "p1",
        benefit_label: "Emergency care copay",
        category_key: "er",
        state: "verified",
        value: { kind: "amount", number: "100", currency: "USD", text: null, basis: "per_visit", year_kind: null, counts_toward_deductible: null },
        qualifiers: {},
        evidence: [ev(1)],
      },
      { id: "f2", plan_id: "p1", benefit_label: "Network", category_key: null, state: "couldnt_confirm", value: null, qualifiers: {}, evidence: [ev(2)] },
    ],
    printed: { f1: { text: quote, column_header: "" }, f2: { text: other, column_header: "" } },
    plan_levels: [],
    open_items: [],
    contacts: [],
    categories: [{ key: "er", name: "ER visit", tier: 1, order: 1, explain: "Emergency room care." }],
    category_search: {},
    model_calls: 0,
  } as unknown as Extraction;
}

/** In-memory Storage: one bucket, keys -> bytes. */
export class MemoryBucket {
  objects = new Map<string, Uint8Array>();
  log: string[] = [];
  failCopy = false;
  failGetTemplate = false;

  sampleStore(): SampleObjectStore {
    const b = this;
    const need = (k: string) => {
      if (!isSampleObjectKey(k)) throw new Error("not a sample key");
      return k;
    };
    return {
      async getTemplate() {
        if (b.failGetTemplate) throw new Error("storage down");
        return b.objects.get(SAMPLE_TEMPLATE_KEY);
      },
      async putTemplate(bytes) {
        b.log.push("putTemplate");
        b.objects.set(SAMPLE_TEMPLATE_KEY, new Uint8Array(bytes));
      },
      async getPdf(key) {
        return b.objects.get(need(key));
      },
      async putPdf(key, bytes) {
        if (b.objects.has(need(key))) throw new Error("exists");
        b.log.push("putPdf");
        b.objects.set(key, new Uint8Array(bytes));
      },
      async copyToSession(from, to) {
        if (b.failCopy) throw new Error("copy failed");
        const src = b.objects.get(need(from));
        if (!src || !to.startsWith("sessions/") || b.objects.has(to)) throw new Error("copy refused");
        b.log.push(`copy ${to}`);
        b.objects.set(to, src);
      },
      async listKeys() {
        return [...b.objects.keys()].filter((k) => k.startsWith(`${SAMPLES_FOLDER}/`));
      },
      async remove(keys) {
        let n = 0;
        for (const k of keys) if (b.objects.delete(need(k))) n++;
        return n;
      },
    };
  }
}
