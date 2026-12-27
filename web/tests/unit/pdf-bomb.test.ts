// A small PDF made to fill the server's memory or time is refused before or while it is read
// (audit 2026-12-26). Every file here is made up in the test.
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { extractPages } from "@/app/lib/pdf/extract-pages";
import { classifyExtractorError } from "@/app/lib/ingestion/quality-gate";
import { unpacksTooLarge } from "@/app/lib/pdf/unpacked-size";

const MB = 1024 * 1024;

function pdf(content: Buffer, options: { pages?: number; dict?: string } = {}): Buffer {
  const pages = options.pages ?? 1;
  const kids = Array.from({ length: pages }, (_, i) => `${i + 5} 0 R`).join(" ");
  const objects: Buffer[] = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Count ${pages}/Kids[${kids}]>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ].map((s) => Buffer.from(s));
  objects.push(Buffer.concat([Buffer.from(`<<${options.dict ?? "/Filter/FlateDecode"}/Length ${content.length}>>stream\n`), content, Buffer.from("\nendstream")]));
  for (let i = 0; i < pages; i++) {
    objects.push(Buffer.from("<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents 4 0 R>>"));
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

  it("is left part-way when its text is too much, on one page or over many", async () => {
    const before = process.memoryUsage().rss;
    expect(await refused(pdf(deflateSync(Buffer.from(text(LINE).repeat((20 * MB) / 105)))))).toBe("implausible_volume");
    expect(await refused(pdf(deflateSync(Buffer.from(text(LINE).repeat(3_000))), { pages: 200 }))).toBe("implausible_volume");
    expect(process.memoryUsage().rss - before).toBeLessThan(900 * MB);
  }, 60_000);
});

describe("an ordinary PDF", () => {
  it("is read whole: 200 full pages, packed or not", async () => {
    const page = Array.from({ length: 60 }, (_, i) => `BT /F1 9 Tf 40 ${760 - i * 12} Td (${i} ${LINE}) Tj ET\n`).join("");
    const read = await extractPages(pdf(deflateSync(Buffer.from(page)), { pages: 200 }), "made-up.pdf");
    expect(read.pageCount).toBe(200);
    expect(read.pages[199]).toContain(`59 ${LINE}`);
    expect((await extractPages(pdf(Buffer.from(page), { dict: "" }), "made-up.pdf")).pages[0]).toBe(read.pages[0]);
  }, 30_000);

  it("may hold a large picture, and damaged data is left to the PDF reader", () => {
    const scan = deflateSync(Buffer.alloc(100 * MB, 255));
    expect(unpacksTooLarge(pdf(scan, { dict: "/Subtype/Image/Filter/FlateDecode" }))).toBe(false);
    expect(unpacksTooLarge(pdf(Buffer.from([0x78, 0x9c, 1, 2, 3, 4, 5])))).toBe(false);
  });
});
