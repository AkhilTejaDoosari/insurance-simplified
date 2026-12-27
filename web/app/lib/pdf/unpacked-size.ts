// How large a PDF gets once unpacked, checked BEFORE the PDF reader opens it. A PDF keeps its pages
// compressed; a small file can hold a page that unpacks to more memory than the server has. This looks at
// every stream that starts like zlib data, whatever the file says about it, and counts what comes out,
// piece by piece, also when the data turns out to be damaged. Other packings (LZW, hex, ASCII85) are not
// unpacked here: the text and time limits in extract-pages.ts are for those.

import { constants, createInflateRaw } from "node:zlib";

const MB = 1024 * 1024;
export interface UnpackLimits {
  /** One stream that is not a picture (page content, fonts, object lists). A plan's page is under 1 MB. */
  streamBytes: number;
  /** All of those together. */
  totalBytes: number;
  /** One picture: a letter page scanned in colour at 600 dpi is about 100 MB. */
  imageBytes: number;
  /** Everything together: a stream that only calls itself a picture counts here. */
  allBytes: number;
}
export const UNPACK_LIMITS: Readonly<UnpackLimits> = Object.freeze({
  streamBytes: 25 * MB, totalBytes: 150 * MB, imageBytes: 150 * MB, allBytes: 300 * MB,
});

/** The same test as the PDF reader's, which also takes window sizes that zlib refuses. */
const looksZlib = (b: Uint8Array, at: number) => (b[at] & 0x0f) === 8 && ((b[at] << 8) | b[at + 1]) % 31 === 0;

/** Where the data after the word "stream" can start: right there, and after the rest of that line (the
 *  PDF reader skips it). */
function starts(file: Buffer, after: number): number[] {
  let end = after;
  while (end < file.length && file[end] !== 0x0d && file[end] !== 0x0a) end++;
  if (file[end] === 0x0d) end++;
  if (file[end] === 0x0a) end++;
  return end === after ? [after] : [after, end];
}

/** Unpacks one layer and tells `count` the size of every piece. The bytes are kept only when they look
 *  packed again. Throws TooLarge when `count` says stop. */
async function unpack(data: Uint8Array, count: (bytes: number) => boolean): Promise<Uint8Array> {
  const inflate = createInflateRaw({ chunkSize: 256 * 1024, finishFlush: constants.Z_SYNC_FLUSH });
  inflate.on("error", () => undefined); // damaged: what came out before still counts
  inflate.end(data.subarray(2)); // after the header
  const kept: Uint8Array[] = [];
  let again: boolean | undefined;
  try {
    for await (const piece of inflate as AsyncIterable<Uint8Array>) {
      if (!count(piece.length)) throw new TooLarge();
      again ??= piece.length > 1 && looksZlib(piece, 0);
      if (again) kept.push(piece);
    }
  } catch (err) {
    if (err instanceof TooLarge) throw err;
  } finally {
    inflate.destroy();
  }
  return Buffer.concat(kept);
}
class TooLarge extends Error {}

export async function unpacksTooLarge(
  bytes: Uint8Array,
  limits: UnpackLimits = UNPACK_LIMITS,
  deadline = Infinity,
): Promise<boolean> {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let total = 0;
  let all = 0;
  for (let at = file.indexOf("stream"); at !== -1; at = file.indexOf("stream", at + 6)) {
    if (file.toString("latin1", Math.max(0, at - 3), at) === "end") continue;
    const start = starts(file, at + 6).find((s) => looksZlib(file, s));
    if (start === undefined) continue;
    const before = file.toString("latin1", Math.max(0, at - 1000), at);
    const image = /\/Subtype\s*\/Image\b/.test(before.slice(before.lastIndexOf(" obj") + 1));
    try {
      let data: Uint8Array = file.subarray(start);
      // packed more than once: each layer is checked
      for (let layer = 0; layer < 5 && data.length > 1; layer++) {
        let size = 0;
        data = await unpack(data, (more) => {
          size += more;
          all += more;
          if (!image) total += more;
          return size <= (image ? limits.imageBytes : limits.streamBytes) && total <= limits.totalBytes
            && all <= limits.allBytes && Date.now() < deadline;
        });
      }
    } catch (err) {
      if (err instanceof TooLarge) return true;
      throw err;
    }
  }
  return false;
}
