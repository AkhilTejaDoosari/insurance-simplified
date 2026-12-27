// Runs alone, in its own process (started by read-in-child.ts): one PDF comes in on stdin, one JSON
// answer goes out on stdout. Whatever a made-up PDF does to memory or time happens here, not in the site.
// Plain JavaScript, because it is not part of the site's bundle; next.config.mjs carries it along.
import { getDocumentProxy, getResolvedPDFJS } from "unpdf";
import { imagesInOperatorList } from "./image-operators.mjs";

// pdf.js (v5+) transfers font buffers with ArrayBuffer#transferToFixedLength,
// which Node < 21 lacks. Without it the operator list of any page that loads a
// font is silently truncated, so an image after the first text run is never
// seen. Install a copying fallback only when the method is missing.
if (typeof ArrayBuffer.prototype.transferToFixedLength !== "function") {
  Object.defineProperty(ArrayBuffer.prototype, "transferToFixedLength", {
    configurable: true,
    writable: true,
    value: function transferToFixedLength(length = this.byteLength) {
      const out = new ArrayBuffer(length);
      new Uint8Array(out).set(new Uint8Array(this, 0, Math.min(length, this.byteLength)));
      return out;
    },
  });
}

const { maxPages, maxWeight, sparseChars } = JSON.parse(process.argv[2]);

const answer = async (value) => {
  await new Promise((written) => process.stdout.write(JSON.stringify(value), written));
  process.exit(0);
};

async function imageOperators() {
  try {
    const { OPS } = await getResolvedPDFJS();
    const paint = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject,
      OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintImageMaskXObjectGroup,
      OPS.paintInlineImageXObjectGroup, OPS.paintSolidColorImageMask].filter((op) => typeof op === "number"));
    const pairs = [[OPS.save, OPS.restore], [OPS.beginText, OPS.endText]]
      .filter(([a, b]) => typeof a === "number" && typeof b === "number");
    return paint.size > 0 ? { paint, pairs } : undefined;
  } catch {
    return undefined;
  }
}

async function paintsImages(page, ops) {
  if (!ops) return "failed";
  try {
    return imagesInOperatorList((await page.getOperatorList()).fnArray, ops);
  } catch {
    return "failed";
  }
}

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);

let pdf;
try {
  pdf = await getDocumentProxy(new Uint8Array(Buffer.concat(chunks)));
} catch {
  await answer({ refused: "encrypted" });
}
if (pdf.numPages > maxPages) await answer({ refused: "over-page-limit" });

const pages = [];
const ops = await imageOperators();
let left = maxWeight;
for (let p = 1; p <= pdf.numPages; p++) {
  const page = await pdf.getPage(p);
  const items = [];
  let chars = 0;
  const reader = page.streamTextContent().getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    for (const { str, hasEOL, transform, width } of value.items) {
      left -= 20 + (str?.length ?? 0);
      if (left < 0) await answer({ refused: "over-size-limit" });
      if (str == null) continue; // not text: a mark in the page's structure
      chars += str.replace(/\s+/g, "").length;
      items.push([str, hasEOL ? 1 : 0, transform, width]);
    }
  }
  // Only sparse pages need the (costlier) operator list: a text-rich page is
  // "read" whether or not it also paints images. A check that cannot complete
  // is recorded as failed, never as "read".
  pages.push(chars < sparseChars ? { items, images: await paintsImages(page, ops) } : { items });
}
await answer({ pages });
