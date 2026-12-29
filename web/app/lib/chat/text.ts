/**
 * Words for the V2 chat router (WP10): one comparison form for a question and for a printed
 * label, so "ER copay" meets "Emergency room care" and "out-ofpocket limit" meets
 * "out-of-pocket maximum". The word lists here only match wording; they never decide what
 * a document "should" state (no checklist, docs/v2/scope.md).
 */

/** Phrases written as one comparison word before splitting (both sides). */
const PHRASES: [RegExp, string][] = [
  [/\bmost (?:that )?(?:i|you|we) (?:would |will |could |can |might |ever )?(?:have to )?(?:pay|spend)\b/g, " outofpocket maximum "],
  [/\bout\s*-?\s*of\s*-?\s*pocket\b/g, " outofpocket "],
  [/\bo\.?o\.?p\.?\b/g, " outofpocket "],
  [/\bpre\s*-?\s*existing\b/g, " preexisting "],
  [/\bco\s*-?\s*pay(?:ment)?s?\b/g, " copay "],
  [/\bco\s*-?\s*insurance\b/g, " coinsurance "],
  [/\be\.r\.(?=\s|$)/g, " emergency room "],
  [/\ber\b/g, " emergency room "],
  [/\bemergency department\b/g, " emergency room "],
  [/\bx\s*-?\s*rays?\b/g, " xray "],
  [/\bin\s*-?\s*network\b/g, " innetwork "],
  [/\bout\s*-?\s*(?:of\s*-?\s*)?network\b/g, " outnetwork "],
  [/\bnon\s*-?\s*network\b/g, " outnetwork "],
  [/\bnon\s*-?\s*(?:participating|preferred|contracted|ppo)\b/g, " outnetwork "],
  [/\bprimary care (?:physician|doctor|provider)\b/g, " primary care "],
  [/\bpcp\b/g, " primary care "],
  [/\bmental health\b/g, " mentalhealth "],
  [/\bbehaviou?ral health\b/g, " mentalhealth "],
  [/\burgent care\b/g, " urgentcare "],
  [/\bphysical therapy\b/g, " rehabilitation "],
  [/\bphysiotherapy\b/g, " rehabilitation "],
  [/\bskilled nursing\b/g, " skillednursing "],
  [/\bhome health\b/g, " homehealth "],
  [/\bsum insured\b/g, " maximum "],
  [/\btele\s*-?\s*(?:health|medicine)\b/g, " telehealth "],
  [/\bvirtual visits?\b/g, " telehealth "],
  [/\bcheck\s*-?\s*ups?\b/g, " preventive "],
  // "in excess of" means "over" (an amount above a limit), never a deductible ("excess"
  // alone is one, SAME below): "Charges in excess of Usual and Customary" is an exclusion
  [/\bin excess of\b/g, " over "],
];

/** Everyday questions written as the insurance term they ask for. Applied to a question only, never
 *  to a printed label. A benefit named between "pay" and "before" is left alone. */
const EVERYDAY: [RegExp, string][] = [
  [
    /\b(?:how much|what)\b(?: money)? (?:do|does|would|will|must|should|did) (?:i|we|you)(?: have to| need to)? (?:pay|spend)(?: out of (?:my |our |your )?(?:own )?pocket| myself| ourselves| first)? (?:before|until) (?:my |our |the |your |this )?(?:health )?(?:insurance|plan|coverage|insurer|benefits?)(?: company)? (?:starts?|begins?|kicks? in|pays?|covers?|helps?|contributes?|chips? in|steps? in)(?: to (?:pay|cover|help)| paying| covering| helping)?(?: me| us)?(?: anything| something| its share| out)?/gi,
    "what is the deductible",
  ],
  [/\b(?:the )?worst case (?:that )?(i|we|you)\b/gi, "the most $1"],
  [/\bdeduct[ai]?bles?\b/gi, "deductible"],
];

/** A question with everyday wording replaced by the term it asks for. */
export function everyday(question: string): string {
  return EVERYDAY.reduce((s, [rx, to]) => s.replace(rx, to), question);
}

/** One word for words that mean the same thing in a benefit name. */
const SAME: Record<string, string> = {
  max: "maximum",
  limit: "maximum",
  cap: "maximum",
  excess: "deductible",
  prescription: "drug",
  rx: "drug",
  med: "drug",
  meds: "drug",
  medication: "drug",
  medicine: "drug",
  pharmacy: "drug",
  inpatient: "hospital",
  hospitalization: "hospital",
  hospitalisation: "hospital",
  hospitalized: "hospital",
  pregnancy: "maternity",
  pregnant: "maternity",
  childbirth: "maternity",
  prenatal: "maternity",
  postnatal: "maternity",
  delivery: "maternity",
  kid: "child",
  kids: "child",
  children: "child",
  childrens: "child",
  dentist: "dental",
  teeth: "dental",
  tooth: "dental",
  vision: "eye",
  optical: "eye",
  rehab: "rehabilitation",
  chiropractor: "chiropractic",
  preventative: "preventive",
  screening: "preventive",
  wellness: "preventive",
  surgical: "surgery",
  operation: "surgery",
  physician: "doctor",
  medevac: "evacuation",
  evacuate: "evacuation",
  ambulances: "ambulance",
  lab: "laboratory",
  labs: "laboratory",
  mri: "imaging",
  annually: "annual",
  yearly: "annual",
};

/** Small words that never name a benefit. */
export const STOP = new Set(
  (
    "a an the and or of to for in on at by with from into about as is are was were be been being am " +
    "do does did doing done have has had having will would could should can may might must shall " +
    "i me my mine we us our you your yours it its this that these those there here what whats which who " +
    "whom whose when where why how much many any some all each every per if then than so not no yes " +
    "please tell show give know want need get got let say says said find look see check also only just " +
    "under over up down out off more most less least lot very really much"
  ).split(" "),
);

/** STOP in comparison form: words() stems every word, and a few stop words stem to a form
 *  STOP does not hold ("does" -> "doe"), so a stemmed word is a stop word when it is in
 *  either set. */
export const isStop = (w: string) => STOP.has(w) || STOP_STEMS.has(w);

/** Words that say which part of the cost is asked about, not which benefit. */
export const COST_WORDS = new Set(["copay", "coinsurance", "cost", "charge", "fee", "price", "pay", "amount", "share"]);

/** Words a printed label adds without naming a different benefit. */
export const GENERIC = new Set([
  ...STOP,
  ..."medical health overall annual calendar policy plan total combined amount benefit coverage covered cover insured member person individual family network innetwork outnetwork provider providers participating preferred nonpreferred cost costs pay paying paid charge charges service services care visit visits stay year period treatment treat illness injury sickness accident condition option level tier".split(
    " ",
  ),
]);

/** Contractions written out ("we'd" -> "we would", "don't" -> "do not"), so their halves are
 *  the stop words they are instead of new words ("wed", "dont", "im") a label must hold. */
const CONTRACTIONS: [RegExp, string][] = [
  [/\bcan't\b/g, "can not"],
  [/\bwon't\b/g, "will not"],
  [/\bshan't\b/g, "shall not"],
  [/\b([a-z]+)n't\b/g, "$1 not"],
  [/\b(i|you|we|they|he|she|it|who|that|there)'d\b/g, "$1 would"],
  [/\b(i|you|we|they|he|she|it|who|that|there)'ll\b/g, "$1 will"],
  [/\b(you|we|they|who)'re\b/g, "$1 are"],
  [/\b(i|you|we|they|who)'ve\b/g, "$1 have"],
  [/\bi'm\b/g, "i am"],
];

/** Lower case, one apostrophe style, contractions written out, phrases joined: the
 *  comparison form of any text. */
export function normalize(text: string): string {
  let s = ` ${text.toLowerCase().replace(/[‘’ʼ`]/g, "'").replace(/&/g, " and ")} `;
  for (const [rx, to] of CONTRACTIONS) s = s.replace(rx, to);
  for (const [rx, to] of PHRASES) s = s.replace(rx, to);
  return s.replace(/\s+/g, " ").trim();
}

/** One word in its comparison form: no possessive, no plural, the shared synonym. */
export function stem(word: string): string {
  let w = word.replace(/'s$/, "").replace(/'/g, "");
  if (SAME[w]) return SAME[w];
  if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 4 && /(?:ss|x|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  return SAME[w] ?? w;
}

const STOP_STEMS = new Set([...STOP].map(stem));

/** A stemmed word without a simple ending, for matching a question against a printed item:
 *  "zumbling" / "zumble", "lenses" / "lens", "programs" / "program" meet. Whole words only:
 *  it only ever cuts an ending, never looks for one word inside another, and keeps at least
 *  three letters ("need", "bed" stay as they are). */
export function root(word: string): string {
  let w = word;
  for (const end of ["ing", "ed", "e", "s"]) if (w.length - end.length >= 3 && w.endsWith(end)) w = w.slice(0, -end.length);
  return w;
}

/** The comparison words of a text, in order. */
export function words(text: string): string[] {
  return (normalize(text).match(/[a-z0-9$%.,']+/g) ?? [])
    .map((w) => w.replace(/^[.,']+|[.,']+$/g, ""))
    .filter(Boolean)
    .map(stem);
}

/** Whole-phrase test in comparison form ("gold" in "the gold plan", never in "golden"). */
export function hasPhrase(text: string, phrase: string): boolean {
  const t = ` ${words(text).join(" ")} `;
  const p = words(phrase).join(" ");
  return p.length > 0 && t.includes(` ${p} `);
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  once: 1,
  two: 2,
  twice: 2,
  second: 2,
  three: 3,
  third: 3,
  thrice: 3,
  four: 4,
  fourth: 4,
  five: 5,
  fifth: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

/** Dollar amounts the question states ("$2,000", "2000 dollars"), in order. */
export function dollarAmounts(question: string): number[] {
  const out: number[] = [];
  for (const m of question.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s?(?:dollars|usd)\b/gi)) {
    const n = Number((m[1] ?? m[2]).replace(/,/g, ""));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/** How many times an event happens, when the question says so ("3 visits", "a second
 *  illness", "twice", "again"): null when it doesn't. */
export function eventCount(question: string): number | null {
  const s = question.toLowerCase();
  const digits = s.match(/\b(\d{1,2})\s*(?:[a-z-]+\s+){0,3}?(?:x\b|times\b|visits?\b|days?\b|nights?\b|stays?\b|illness(?:es)?\b|injur(?:y|ies)\b|trips?\b|admissions?\b|prescriptions?\b|refills?\b|sessions?\b|appointments?\b)/);
  if (digits) return Number(digits[1]);
  for (const [w, n] of Object.entries(NUMBER_WORDS)) if (new RegExp(`\\b${w}\\b`).test(s) && n > 1) return n;
  if (/\bagain\b|\banother\b/.test(s)) return 2;
  return null;
}
