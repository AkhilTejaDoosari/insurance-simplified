/** Every measured number on /accuracy. The page, its unit test and its e2e spec read them from
 *  here: replace a value in this file and nowhere else. Percentages and means are computed.
 *  Counted on screen (engine/evaluation/on_screen.py), after the web's own checks. SBC: docs/decisions.md
 *  D-169 (2026-12-29). Student and travel: D-137 item 4 (2026-12-21), not measured again since. */
export interface AccuracyNumbers {
  /** Day the SBC values were last measured, YYYY-MM-DD. */
  measuredOn: string;
  /** The AI's answers of the fresh runs were saved, and the current app checked them again. */
  savedAnswersRechecked?: boolean;
  /** Day the student and travel plans were last measured, when it is another day. */
  experimentalMeasuredOn?: string;
  sbc: {
    documents: number;
    /** Values in the answer keys of those documents. */
    keyedValues: number;
    /** Keyed values a visitor sees as confirmed, and correct; one entry per fresh run. */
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
  measuredOn: "2026-12-29",
  savedAnswersRechecked: true,
  experimentalMeasuredOn: "2026-12-21",
  sbc: {
    documents: 17,
    keyedValues: 454,
    confirmedPerRun: [400, 398],
    wrongShownAsConfirmed: 0,
    hiddenConditions: 0,
    aiCostPerDocumentUsd: 0.08,
  },
  student: { documents: 2, keyedValues: 298, confirmedMean: 45.3 },
  travel: { documents: 3, keyedValues: 234, confirmedMean: 30.3 },
};

export const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

export const percent = (part: number, whole: number, digits: 0 | 1): string => `${((part / whole) * 100).toFixed(digits)}%`;
