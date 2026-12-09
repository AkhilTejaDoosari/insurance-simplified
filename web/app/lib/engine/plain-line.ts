/**
 * The plain-words line under a VERIFIED value (owner #38-1, D-062; D-093): one template
 * rebuilt from the verified value each time it is shown, never a stored sentence. The
 * engine builds the same line (engine/app/recovery/plain.py `template_line`, same cases in
 * engine/tests/fixtures/plain_lines.json) and its judge checks it keeps the printed words'
 * meaning; a fact carries `plainChecked` only when the line checked is this very line.
 */
import type { V2Fact } from "@/app/lib/engine/client";
import { display } from "@/app/lib/engine/shown-value";

/** The printed columns a fact sits under: network tier, plan level, person (WP6). */
export const columnsOf = (f: Pick<V2Fact, "column" | "planLevel" | "person">) =>
  [f.column, f.planLevel, f.person].filter(Boolean).join(" · ");

/** It says only what the cell's value says - the printed label and columns, the number
 *  and the basis the engine verified - with no word about who pays and no negation. A
 *  basis not stated (or unclear) is never named: the line then repeats the printed words
 *  as they stand, like the cell. "" when the value has nothing to say in words (a cover
 *  reading is never verified, D-061). */
export function templateLine(f: Pick<V2Fact, "state" | "value" | "quote" | "label" | "column" | "planLevel" | "person">): string {
  const v = f.value;
  if (f.state !== "verified" || !v || v.kind === "covered") return "";
  const named = v.basis !== "not_stated" && v.basis !== "unclear";
  const shown = named ? display(v) : f.quote ? `"${f.quote}"` : "";
  if (!shown) return "";
  const column = columnsOf(f);
  return `For ${f.label}${column ? ` (${column})` : ""}, the document states ${shown}.`;
}
