/** P7a: upload checks in the browser (type, size, pages, text PDF) use the server's limits. */
import { describe, expect, it } from "vitest";
import {
  LIMITS_LINE,
  REASONS,
  checkFiles,
  checkFilesDeep,
  judgePdf,
  type PdfFacts,
} from "@/app/demo/lib/pdf-check";
import { MAX_FILE_BYTES as SERVER_MAX_BYTES, MAX_PAGES as SERVER_MAX_PAGES } from "@/app/lib/pdf/extract-pages";
import { MIN_EXTRACTED_CHARS } from "@/app/lib/ingestion/quality-gate";
import { MAX_FILE_BYTES, MAX_FILES, MAX_PAGES, MIN_TEXT_CHARS } from "@/app/lib/ingestion/limits";

const file = (name: string, size = 1000, type = "application/pdf") => {
  const f = new File([new Uint8Array(0)], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};

describe("limits", () => {
  it("the browser checks use the same limits as the server", () => {
    expect(MAX_FILE_BYTES).toBe(SERVER_MAX_BYTES);
    expect(MAX_PAGES).toBe(SERVER_MAX_PAGES);
    expect(MIN_TEXT_CHARS).toBe(MIN_EXTRACTED_CHARS);
    expect(MAX_FILES).toBe(5);
  });

  it("the line under the drop zone states the real limits", () => {
    expect(LIMITS_LINE).toBe("Up to 5 files, 20 MB and 200 pages each, with selectable text");
  });
});

describe("quick checks", () => {
  it("rejects non-PDFs, files over 20 MB, duplicates and a sixth file, each with its reason", () => {
    const one = file("a.pdf");
    const r = checkFiles(
      [one],
      [file("notes.txt", 10, "text/plain"), file("big.pdf", MAX_FILE_BYTES + 1), file("a.pdf"), file("b.pdf"), file("c.pdf"), file("d.pdf"), file("e.pdf"), file("f.pdf")],
    );
    expect(r.files.map((f) => f.name)).toEqual(["a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.pdf"]);
    expect(r.rejected).toEqual([
      { name: "notes.txt", reason: REASONS.type },
      { name: "big.pdf", reason: REASONS.size },
      { name: "a.pdf", reason: REASONS.duplicate },
      { name: "f.pdf", reason: REASONS.count },
    ]);
  });

  it("a file of exactly 20 MB is accepted", () => {
    expect(checkFiles([], [file("edge.pdf", MAX_FILE_BYTES)]).rejected).toEqual([]);
  });
});

describe("opening the PDF", () => {
  it.each<[PdfFacts | null, string | null]>([
    [{ kind: "opened", pages: 12, text: true }, null],
    [{ kind: "opened", pages: MAX_PAGES, text: true }, null],
    [{ kind: "opened", pages: MAX_PAGES + 1, text: true }, REASONS.pages(MAX_PAGES + 1)],
    [{ kind: "opened", pages: 3, text: false }, REASONS.scanned],
    [{ kind: "not-pdf" }, REASONS.header],
    [{ kind: "encrypted" }, REASONS.encrypted],
    [null, null], // the check couldn't run here: never a rejection, the server decides
  ])("%j -> %s", (facts, reason) => {
    expect(judgePdf(facts)).toBe(reason);
  });

  it("the scanned-PDF reason says it can't be read yet and what to do instead", () => {
    expect(REASONS.scanned).toMatch(/scanned PDF/);
    expect(REASONS.scanned).toMatch(/can't be read yet/);
    expect(REASONS.scanned).toMatch(/selectable text/);
  });

  it("only new files that pass the quick checks are opened; refused ones get their reason", async () => {
    const opened: string[] = [];
    const facts: Record<string, PdfFacts | null> = {
      "text.pdf": { kind: "opened", pages: 4, text: true },
      "scan.pdf": { kind: "opened", pages: 2, text: false },
      "long.pdf": { kind: "opened", pages: 250, text: true },
      "locked.pdf": { kind: "encrypted" },
      "odd.pdf": null,
    };
    const kept = file("kept.pdf");
    const r = await checkFilesDeep(
      [kept],
      ["text.pdf", "scan.pdf", "long.pdf", "locked.pdf", "notes.txt"].map((n) => file(n, 10, n.endsWith(".txt") ? "text/plain" : "application/pdf")),
      async (f) => {
        opened.push(f.name);
        return facts[f.name] ?? null;
      },
    );
    expect(opened).toEqual(["text.pdf", "scan.pdf", "long.pdf", "locked.pdf"]);
    expect(r.files.map((f) => f.name)).toEqual(["kept.pdf", "text.pdf"]);
    expect(r.rejected).toEqual([
      { name: "notes.txt", reason: REASONS.type },
      { name: "scan.pdf", reason: REASONS.scanned },
      { name: "long.pdf", reason: REASONS.pages(250) },
      { name: "locked.pdf", reason: REASONS.encrypted },
    ]);
  });

  it("a check that throws keeps the file (the server checks it)", async () => {
    const r = await checkFilesDeep([], [file("x.pdf")], async () => {
      throw new Error("worker failed");
    });
    expect(r.files.map((f) => f.name)).toEqual(["x.pdf"]);
    expect(r.rejected).toEqual([]);
  });
});
