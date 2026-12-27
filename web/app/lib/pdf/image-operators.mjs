// Which drawing steps of a page paint a picture. Used by the reading process (read-child.mjs).

/**
 * True/false when the page's complete operator list shows whether it paints
 * an image; "failed" when the list could not be read or is truncated (an
 * unbalanced save/restore or beginText/endText: pdf.js "ignores" a page error
 * by truncating the list, which leaves a pair open).
 * @param {readonly number[]} fnArray
 * @param {{ paint: ReadonlySet<number>, pairs: readonly (readonly [number, number])[] }} ops
 * @returns {boolean | "failed"}
 */
export function imagesInOperatorList(fnArray, ops) {
  for (const [open, close] of ops.pairs) {
    let depth = 0;
    for (const fn of fnArray) {
      if (fn === open) depth++;
      else if (fn === close) depth--;
    }
    if (depth !== 0) return "failed";
  }
  return fnArray.some((fn) => ops.paint.has(fn));
}
