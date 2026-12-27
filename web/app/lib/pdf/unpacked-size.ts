// How large a PDF gets once unpacked, checked BEFORE the PDF reader opens it. A PDF keeps its pages
// compressed; a small file can hold a page that unpacks to more memory than the server has. This looks at
// every stream that starts like zlib data, whatever the file says about it, and unpacks it with a hard
// limit. Other packings (LZW, hex, ASCII85) are not unpacked here: the text and time limits in
// extract-pages.ts are what stops those.

import { constants, inflateSync } from "node:zlib";

const MB = 1024 * 1024;
export interface UnpackLimits {
  /** One stream that is not a picture (page content, fonts, object lists). A plan's page is under 1 MB. */
  streamBytes: number;
  /** All of those together. */
  totalBytes: number;
  /** One picture: a letter page scanned in colour at 600 dpi is about 100 MB. */
  imageBytes: number;
}
export const UNPACK_LIMITS: Readonly<UnpackLimits> = Object.freeze({ streamBytes: 25 * MB, totalBytes: 150 * MB, imageBytes: 150 * MB });

const looksZlib = (b: Uint8Array, at: number) => (b[at] & 0x0f) === 8 && b[at] >> 4 <= 7 && ((b[at] << 8) | b[at + 1]) % 31 === 0;

/** Null: over `limit`. Damaged data counts as nothing: the PDF reader can't unpack it either. */
function unpack(data: Uint8Array, limit: number): Uint8Array | null {
  try {
    return inflateSync(data, { maxOutputLength: limit, finishFlush: constants.Z_SYNC_FLUSH });
  } catch (err) {
    return (err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? null : new Uint8Array();
  }
}

export function unpacksTooLarge(bytes: Uint8Array, limits: UnpackLimits = UNPACK_LIMITS): boolean {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let total = 0;
  for (let at = file.indexOf("stream"); at !== -1; at = file.indexOf("stream", at + 6)) {
    let start = at + 6;
    if (file[start] === 0x0d) start++;
    if (file[start] === 0x0a) start++;
    if (start === at + 6 || !looksZlib(file, start)) continue; // "endstream" never looks like data
    const before = file.toString("latin1", Math.max(0, at - 1000), at);
    const image = /\/Subtype\s*\/Image\b/.test(before.slice(before.lastIndexOf(" obj") + 1));
    let data: Uint8Array | null = file.subarray(start);
    // packed more than once: each layer is checked
    for (let layer = 0; layer < 5 && data.length > 1 && looksZlib(data, 0); layer++) {
      data = unpack(data, image ? limits.imageBytes : limits.streamBytes);
      if (data === null) return true;
      if (!image && (total += data.length) > limits.totalBytes) return true;
    }
  }
  return false;
}
