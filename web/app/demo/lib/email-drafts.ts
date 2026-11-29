/**
 * "Contact the insurer" email drafts (scope.md "Contact the insurer card ... email
 * drafts"). Pure: builds the text and a mailto: link that opens the user's own mail app.
 * Nothing is ever sent by the app and no address is collected; when the document gives
 * no email address, the draft opens with an empty "To" for the user to fill in.
 */

export type Market = "US" | "generic";

export interface DraftInput {
  /** Plan family as shown on screen. */
  family: string;
  /** The selected levels of that family, in column order. */
  levels: string[];
  /** One line per open row: couldn't confirm, not mentioned, conflicting. */
  questions: string[];
  /** The insurer's email address from the document, if it states one. */
  email: string | null;
  market?: Market;
}

export interface Draft {
  subject: string;
  body: string;
  href: string;
}

export interface Drafts {
  ask: Draft;
  request: Draft;
}

/** Most mail apps open links up to about 2,000 characters; longer ones may be cut. */
export const MAILTO_SAFE_LENGTH = 2000;

const mailto = (email: string | null, subject: string, body: string) =>
  `mailto:${email ? encodeURIComponent(email).replace(/%40/g, "@") : ""}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

export function buildDrafts(i: DraftInput): Drafts {
  const plan = i.levels.length ? `${i.family} (${i.levels.join(", ")})` : i.family;
  const questions = i.questions.length
    ? i.questions.join("\n")
    : "- ____ (write your question here)";
  const askSubject = `Question about ${i.family}`;
  const askBody = `Hello,\n\nI have questions about ${plan}. My member number: ____\n\n${questions}\n\nPlease answer in writing and say which page of the plan document each answer comes from.\n\nThank you.`;
  // US: the Summary of Benefits and Coverage; elsewhere: the full written terms before buying.
  const requestBody =
    (i.market ?? "US") === "US"
      ? `Hello,\n\nPlease send me the Summary of Benefits and Coverage (SBC) for ${plan}, and the full plan document with its written terms.\n\nThank you.`
      : `Hello,\n\nBefore I buy, please send me the full written terms of ${plan}: the policy wording and any summary of its benefits and exclusions.\n\nThank you.`;
  const requestSubject = "Request for plan documents";
  return {
    ask: { subject: askSubject, body: askBody, href: mailto(i.email, askSubject, askBody) },
    request: { subject: requestSubject, body: requestBody, href: mailto(i.email, requestSubject, requestBody) },
  };
}
