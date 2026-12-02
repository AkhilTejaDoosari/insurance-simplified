/**
 * Benefit categories a question can name (lane E3, P6): the engine's category dictionary
 * (engine/app/categories/dictionary.py, keys as in `V2Document.categories`) and the chat's
 * own joined benefit words (text.ts PHRASES / SAME), each as the comparison words a question
 * uses for it. A question names a category when it holds every word of one of its forms
 * (whole words, comparison form: "out-of-pocket limit", "OOP", "most we'd pay" all hold
 * "outofpocket"; "ER" holds "emergency room"; "prescription" and "pharmacy" hold "drug").
 *
 * This list only matches wording, like the dictionary (no checklist, docs/v2/scope.md): it
 * never says what a document should state. It is used only before "not mentioned", to find
 * what the document prints for the benefit the question names when the question's other
 * words matched nothing (answer.ts, CATEGORY CHECK).
 */
import { GENERIC, words } from "./text";

export interface Benefit {
  /** Engine dictionary key (its `categorySearch` page applies), or null (chat words only). */
  key: string | null;
  /** How a reply names it ("page N prints the deductible"). */
  name: string;
  /** "plan": one amount for the whole plan (deductible, out-of-pocket limit) - whatever else
   *  a question says, it asks for that amount. "service": a kind of care - the question's
   *  other words may name a different service ("glimmer surgery"). */
  scope: "plan" | "service";
  /** Comparison-form word sets; a question naming every word of one names the benefit. */
  forms: string[][];
}

/** A form keeps its benefit words only: generic words ("care") are never among a
 *  question's benefit words (answer.ts topicOf), so "primary care" is held as "primary". */
const b = (key: string | null, name: string, ...forms: string[]): Benefit => ({
  key,
  name,
  scope: key === "ded" || key === "oop" ? "plan" : "service",
  forms: forms
    .map((f) => words(f).filter((w) => !GENERIC.has(w)))
    .filter((f) => f.length > 0)
    .sort((x, y) => y.length - x.length), // the longest form a question holds is the one it names
});

export const BENEFITS: Benefit[] = [
  b("ded", "deductible", "deductible"),
  b("oop", "out-of-pocket limit", "out-of-pocket maximum", "out-of-pocket"),
  b("er", "emergency room", "emergency room"),
  b("hosp", "hospital stay", "hospital"),
  b("pre", "pre-existing conditions", "pre-existing"),
  b("doc", "doctor visit", "doctor", "primary care"),
  b("spec", "specialist visit", "specialist"),
  b("urgent", "urgent care", "urgent care"),
  b("rx", "prescription drugs", "drug"),
  b("mh", "mental health", "mental health"),
  b("mat", "maternity", "maternity"),
  b("evac", "medical evacuation", "evacuation"),
  b("repat", "repatriation", "repatriation"),
  b("dent", "dental", "dental"),
  b("vision", "vision", "eye"),
  b("chiro", "chiropractic", "chiropractic"),
  b("pt", "physical therapy", "rehabilitation"),
  b("ambulance", "ambulance", "ambulance"),
  b("luggage", "lost luggage", "luggage"),
  b("bedside", "bedside visit", "bedside"),
  b(null, "preventive care", "preventive"),
  b(null, "x-rays", "x-ray"),
  b(null, "imaging", "imaging"),
  b(null, "laboratory tests", "laboratory"),
  b(null, "telehealth", "telehealth"),
  b(null, "skilled nursing", "skilled nursing"),
  b(null, "home health care", "home health"),
  b(null, "surgery", "surgery"),
];

/** Words that never name a benefit and that STOP does not hold: closed-class words
 *  (conjunctions, prepositions, pronouns, number words) and light verbs ("go", "end up",
 *  "use"). Only the CATEGORY CHECK drops them from a question's other words; the label-match
 *  guard and the rest of the router never use this list. */
export const NOT_BENEFIT = new Set(
  words(
    "while since already after during until till because though although whether still even ever both either neither such own same else " +
      "she he her him his hers they them their theirs myself yourself ourselves themselves someone something anything anyone everyone " +
      "via within without across around through toward towards upon onto " +
      "one two three four five six seven eight nine ten first " +
      "go goes going went gone come comes coming came end ends ending ended use uses using used take takes taking took taken " +
      "make makes making made happen happens happening happened",
  ),
);

/** The benefits a question's benefit words name (each with the form it names), in list order. */
export function namedBenefits(core: Iterable<string>): { benefit: Benefit; form: string[] }[] {
  const have = new Set(core);
  return BENEFITS.flatMap((benefit) => {
    const form = benefit.forms.find((f) => f.every((w) => have.has(w)));
    return form ? [{ benefit, form }] : [];
  });
}
