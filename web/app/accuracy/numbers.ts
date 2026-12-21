/** Every measured number on /accuracy. The page, its unit test and its e2e spec read them from
 *  here: replace a value in this file and nowhere else. Percentages and means are computed.
 *  Current values: the fresh runs of docs/decisions.md D-135 item 5 (2026-12-19). */
export interface AccuracyNumbers {
  /** Day of the last fresh runs, YYYY-MM-DD. */
  measuredOn: string;
  sbc: {
    documents: number;
    /** Values in the answer keys of those documents. */
    keyedValues: number;
    /** Keyed values shown confirmed and correct, one entry per fresh run. */
    confirmedPerRun: readonly number[];
    /** Keyed values shown as confirmed but wrong, all runs together. */
    wrongShownAsConfirmed: number;
    /** Confirmed values shown without a material condition the engine read, all runs together. */
    hiddenConditions: number;
    /** Average AI cost to read and check one document, US dollars. */
    aiCostPerDocumentUsd: number;
  };
  student: ExperimentalNumbers;
  travel: ExperimentalNumbers;
}

export interface ExperimentalNumbers {
  documents: number;
  keyedValues: number;
  /** Mean over the fresh runs. */
  confirmedMean: number;
}

export const ACCURACY: AccuracyNumbers = {
  measuredOn: "2026-12-19",
  sbc: {
    documents: 17,
    keyedValues: 454,
    confirmedPerRun: [324, 323, 322],
    wrongShownAsConfirmed: 0,
    hiddenConditions: 0,
    aiCostPerDocumentUsd: 0.079,
  },
  student: { documents: 2, keyedValues: 298, confirmedMean: 50.0 },
  travel: { documents: 3, keyedValues: 234, confirmedMean: 40.0 },
};

export const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

export const percent = (part: number, whole: number, digits: 0 | 1): string => `${((part / whole) * 100).toFixed(digits)}%`;
