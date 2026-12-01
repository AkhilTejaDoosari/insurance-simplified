// The name a plan family is shown by, on the results screen and in chat alike (D-063,
// D-065): the name the engine proved printed in the document (with its page); "Plan in
// <file name>" when the engine found no printed name; for results saved before D-063 (no
// family at all) the file name, as before. Client-safe: no server imports.

import type { V2Document } from "@/app/lib/engine/client";

/** The file name as a family name (results saved before D-063). */
export function familyFromFilename(filename: string): string {
  const base = filename.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : filename;
}

export interface FamilyName {
  name: string;
  /** "document": printed on `page`; "file": no printed name, labelled as such; absent:
   *  results saved before D-063 (the file name, unlabelled, as before). */
  from?: "document" | "file";
  page?: number;
}

export function planFamilyName(d: Pick<V2Document, "family" | "filename">): FamilyName {
  const fam = d.family;
  if (fam?.fromDocument && fam.page != null) return { name: fam.name, from: "document", page: fam.page };
  if (fam) return { name: `Plan in ${d.filename}`, from: "file" };
  return { name: familyFromFilename(d.filename) };
}
