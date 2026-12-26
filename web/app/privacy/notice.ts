/** What only the owner can settle about the privacy page (T025). While a value here is missing, the
 *  page says it is a draft and names what is open: it never states something nobody confirmed. */
export interface OwnerAnswers {
  /** The public contact address. */
  contactEmail: string | null;
  /** The owner has opted out of AI training in the Vercel account settings. */
  vercelTrainingOptOut: boolean;
  /** The day the owner approved the text (YYYY-MM-DD). */
  approvedOn: string | null;
}

export const OWNER_ANSWERS: OwnerAnswers = {
  contactEmail: null,
  vercelTrainingOptOut: false,
  approvedOn: null,
};

export function openPoints(a: OwnerAnswers): string[] {
  return [
    ...(a.contactEmail ? [] : ["The contact address."]),
    ...(a.vercelTrainingOptOut ? [] : ["Opting out of AI training in our Vercel account."]),
    ...(a.approvedOn ? [] : ["The site owner's approval of this text."]),
  ];
}
