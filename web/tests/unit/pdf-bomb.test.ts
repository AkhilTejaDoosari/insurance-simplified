// A small PDF made to fill the server's memory or time is refused before or while it is read
// (audit 2026-12-26). Every file here is made up in the test.
import { deflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { extractPages } from "@/app/lib/pdf/extract-pages";
import { detectTables, type PositionedItem } from "@/app/lib/pdf/layout-tables";
import { classifyExtractorError } from "@/app/lib/ingestion/quality-gate";
import { unpacksTooLarge } from "@/app/lib/pdf/unpacked-size";

const MB = 1024 * 1024;

function pdf(content: Buffer, options: { pages?: number; dict?: string; contents?: string } = {}): Buffer {
  const pages = options.pages ?? 1;
  const kids = Array.from({ length: pages }, (_, i) => `${i + 5} 0 R`).join(" ");
  const objects: Buffer[] = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Count ${pages}/Kids[${kids}]>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ].map((s) => Buffer.from(s));
  objects.push(Buffer.concat([Buffer.from(`<<${options.dict ?? "/Filter/FlateDecode"}/Length ${content.length}>>stream\n`), content, Buffer.from("\nendstream")]));
  for (let i = 0; i < pages; i++) {
    objects.push(Buffer.from(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents ${options.contents ?? "4 0 R"}>>`));
  }
  const parts = [Buffer.from("%PDF-1.4\n")];
  let at = parts[0].length;
  const offsets = objects.map((o, i) => {
    const whole = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from("\nendobj\n")]);
    parts.push(whole);
    at += whole.length;
    return at - whole.length;
  });
  const xref = offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${xref}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`));
  return Buffer.concat(parts);
}
const text = (words: string) => `BT /F1 9 Tf 40 700 Td (${words}) Tj ET\n`;
const LINE = "Deductible 100 dollars per visit in the network of this made-up plan";
const refused = (file: Buffer) =>
  extractPages(file, "made-up.pdf").then(
    () => "read",
    (err) => classifyExtractorError(err).reason,
  );

describe("a PDF that unpacks to far more than its size", () => {
  it("is refused before it is opened, also when it calls itself a picture or is packed twice", async () => {
    const spaces = Buffer.concat([Buffer.alloc(200 * MB, 32), Buffer.from(text(LINE))]);
    const packed = deflateSync(spaces);
    expect(packed.length).toBeLessThan(MB / 4);
    expect(await refused(pdf(packed))).toBe("implausible_volume");
    expect(await refused(pdf(packed, { dict: "/Subtype/Image/Filter/FlateDecode" }))).toBe("implausible_volume");
    expect(await refused(pdf(deflateSync(packed), { dict: "/Filter[/FlateDecode/FlateDecode]" }))).toBe("implausible_volume");
  }, 30_000);

  it("is refused when the word stream has more on its line, or the packed data breaks off damaged", async () => {
    const packed = deflateSync(Buffer.alloc(200 * MB, 32));
    const junk = Buffer.from(pdf(packed).toString("latin1").replace(">>stream\n", ">>stream  %made up\n"), "latin1");
    expect(await unpacksTooLarge(junk)).toBe(true);
    const decoy = Buffer.from(pdf(packed).toString("latin1").replace(">>stream\n", ">>stream(4\n"), "latin1");
    expect(await unpacksTooLarge(decoy)).toBe(true); // "(4" looks like the start of packed data
    const oddHeader = Buffer.from(packed); // a window size zlib refuses and the PDF reader takes
    oddHeader[0] = 0x88;
    oddHeader[1] = 0x1c;
    expect(((0x88 << 8) | 0x1c) % 31).toBe(0);
    expect(await unpacksTooLarge(pdf(oddHeader))).toBe(true);
    const damaged = Buffer.from(packed);
    damaged.fill(0xff, damaged.length - 2_000);
    expect(await unpacksTooLarge(pdf(damaged))).toBe(true);
  }, 30_000);

  it("looks through 20 MB of nothing but the word stream quickly", async () => {
    const began = Date.now();
    expect(await unpacksTooLarge(Buffer.from("stream".repeat((20 * MB) / 6)))).toBe(false);
    expect(Date.now() - began).toBeLessThan(10_000);
    expect(await unpacksTooLarge(Buffer.from("stream\n".repeat(1_000)), undefined, Date.now() - 1)).toBe(true);
  }, 30_000);

  it("counts streams that call themselves pictures together", async () => {
    const one = pdf(deflateSync(Buffer.alloc(120 * MB, 32)), { dict: "/Subtype/Image/Filter/FlateDecode" });
    expect(await unpacksTooLarge(one)).toBe(false);
    expect(await unpacksTooLarge(Buffer.concat([one, one, one]))).toBe(true);
  }, 30_000);

  it("is stopped by the clock when its pages hold work but no text", async () => {
    const lines = deflateSync(Buffer.from("0 0 m 1 1 l S\n".repeat((20 * MB) / 14)));
    const began = Date.now();
    expect(await refused(pdf(lines, { pages: 200 }))).toBe("implausible_volume");
    expect(Date.now() - began).toBeLessThan(40_000);
  }, 60_000);

  it("is left part-way when its text is too much, on one page or over many", async () => {
    const before = process.memoryUsage().rss;
    expect(await refused(pdf(deflateSync(Buffer.from(text(LINE).repeat((20 * MB) / 105)))))).toBe("implausible_volume");
    expect(await refused(pdf(deflateSync(Buffer.from(text(LINE).repeat(3_000))), { pages: 200 }))).toBe("implausible_volume");
    expect(process.memoryUsage().rss - before).toBeLessThan(900 * MB);
  }, 60_000);
});

describe("a PDF that gets past the size check", () => {
  it("ends only the process that reads it, also when one page lists the same data many times", async () => {
    for (const piece of ["0 0 m 1 1 l S\n", " ".repeat(14)]) {
      const packed = deflateSync(Buffer.from(piece.repeat((24 * MB) / 14)));
      const crafted = pdf(packed, { contents: `[${"4 0 R ".repeat(60)}]` });
      expect(await unpacksTooLarge(crafted)).toBe(false);
      const before = process.memoryUsage().rss;
      expect(await refused(crafted)).toBe("implausible_volume");
      expect(process.memoryUsage().rss - before).toBeLessThan(200 * MB);
    }
    const next = await extractPages(pdf(deflateSync(Buffer.from(text(LINE)))), "made-up.pdf");
    expect(next.pages[0]).toContain(LINE);
  }, 90_000);

  it("does not hold up the site with a page of a great many scattered words", async () => {
    // tiny words, each on a height of its own: the slowest page for the search for tables
    const words = Array.from({ length: 200_000 }, (_, i) => `0.0004 0 0 0.0004 40 ${(i * 0.0039).toFixed(4)} Tm (w) Tj\n`).join("");
    const file = pdf(deflateSync(Buffer.from(`BT /F1 9 Tf\n${words}ET\n`)));
    let longest = 0;
    let last = Date.now();
    const pulse = setInterval(() => {
      longest = Math.max(longest, Date.now() - last);
      last = Date.now();
    }, 20);
    expect(await refused(file)).toBe("read");
    clearInterval(pulse);
    longest = Math.max(longest, Date.now() - last);
    expect(longest).toBeLessThan(5_000);
  }, 60_000);

  it("stops looking for tables on a page of repeated headings or of far too many pieces", () => {
    const tablesAfter = (repeated: number, rows: number, longText = 0) => {
      const items: PositionedItem[] = [];
      let words = "";
      let y = 60_000;
      const line = (...cells: [x: number, str: string][]) => {
        for (const [x, str] of cells) {
          items.push({ start: words.length, end: words.length + str.length, str, x, y, width: 60, fontSize: 9 });
          words += `${str}\n`;
        }
        y -= 40;
      };
      for (let i = 0; i < repeated; i++) line([200, "Plan Pays"], [350, "Plan Pays"]); // no table starts here
      line([200, "In Network"], [350, "Out Of Network"]);
      for (let i = 0; i < rows; i++) line([40, `Visit ${i}`], [200, "$20 copay"], [350, "$30 copay"]);
      line([40, "x".repeat(longText)]);
      return detectTables(words, items, 1).length;
    };
    expect(tablesAfter(0, 10)).toBe(1);
    expect(tablesAfter(27, 10)).toBe(1); // the most header lines tried on a real page
    expect(tablesAfter(200, 10)).toBe(0);
    expect(tablesAfter(0, 260)).toBe(1); // 782 pieces; the most on a real page is 773
    expect(tablesAfter(0, 600)).toBe(0);
    expect(tablesAfter(0, 10, 10_000)).toBe(1); // the longest real page has 9,631 characters
    expect(tablesAfter(0, 10, 40_000)).toBe(0);
  });

  it("reads a few files at a time, lets some wait, and turns the rest away as busy", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const file = pdf(deflateSync(Buffer.from(text(LINE))));
    const answers = await Promise.all(Array.from({ length: 30 }, () => refused(file)));
    log.mockRestore();
    expect(answers.filter((a) => a === "read")).toHaveLength(22);
    expect(answers.filter((a) => a === "extraction_failed")).toHaveLength(8);
    expect(await refused(file)).toBe("read"); // every place was given back
  }, 60_000);

  it("is our failure, not the document's, when the reading process cannot run", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const cwd = vi.spyOn(process, "cwd").mockReturnValue("/nowhere");
    try {
      expect(await refused(pdf(deflateSync(Buffer.from(text(LINE)))))).toBe("extraction_failed");
      expect(JSON.stringify(log.mock.calls)).not.toContain("made-up");
    } finally {
      cwd.mockRestore();
      log.mockRestore();
    }
  });
});

describe("an ordinary PDF", () => {
  it("is read whole: 200 full pages, packed or not", async () => {
    const page = Array.from({ length: 60 }, (_, i) => `BT /F1 9 Tf 40 ${760 - i * 12} Td (${i} ${LINE}) Tj ET\n`).join("");
    const read = await extractPages(pdf(deflateSync(Buffer.from(page)), { pages: 200 }), "made-up.pdf");
    expect(read.pageCount).toBe(200);
    expect(read.pages[199]).toContain(`59 ${LINE}`);
    expect((await extractPages(pdf(Buffer.from(page), { dict: "" }), "made-up.pdf")).pages[0]).toBe(read.pages[0]);
  }, 30_000);

  it("may hold a large picture, and damaged data is left to the PDF reader", async () => {
    const scan = deflateSync(Buffer.alloc(100 * MB, 255));
    expect(await unpacksTooLarge(pdf(scan, { dict: "/Subtype/Image/Filter/FlateDecode" }))).toBe(false);
    expect(await unpacksTooLarge(pdf(Buffer.from([0x78, 0x9c, 1, 2, 3, 4, 5])))).toBe(false);
  });
});
