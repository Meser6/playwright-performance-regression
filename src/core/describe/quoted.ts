// Texts of the quoted-values variant of STEPS_HIGH_CARDINALITY (06-REQ-40 point 4, D-83) and
// its note in the THRESHOLDS_KEYS_ON_DEFAULTS hint (09-REQ-36).
import type { Issue } from '../types/index.ts';
import { THRESHOLDS_COMMAND } from '../types/index.ts';

/** Shapes without the quoted text named in the message (06-REQ-40 point 4). */
export const QUOTED_SHAPES_IN_MESSAGE = 3;

export type QuotedValuesWarning =
  /** Test run: new step keys that match unseen entries of the step thresholds file. */
  | { run: 'test'; keys: number; shapes: readonly string[]; path: string; env: string | null }
  /** Thresholds run: keys with samples in only one pass that match each other. */
  | { run: 'thresholds'; keys: number; shapes: readonly string[]; env: string | null };

/**
 * STEPS_HIGH_CARDINALITY in its quoted-values variant: the number of varying keys and up to three
 * sorted shapes, never the quoted text (06-REQ-40 point 4, 06-D-30).
 */
export function quotedValuesIssue(w: QuotedValuesWarning): Issue {
  const examples = `for example: ${w.shapes.slice(0, QUOTED_SHAPES_IN_MESSAGE).join(', ')}`;
  const message =
    w.run === 'test'
      ? `${String(w.keys)} new steps differ from entries in ${w.path} only by the text in quotes, ${examples}. The quoted text is probably test data, so every run adds new steps.`
      : `${String(w.keys)} steps were measured in only one pass and differ from each other only by the text in quotes, ${examples}. The quoted text is probably test data, so these steps get a new key in every run.`;
  const env = w.env === null ? '' : ` (environment "${w.env}")`;
  return {
    code: 'STEPS_HIGH_CARDINALITY',
    message,
    hint: `Set measure.steps: { redactQuotedValues: true } in the package config: text in quotes becomes ":value" and each of these steps keeps one key. Then derive thresholds again with \`${THRESHOLDS_COMMAND}\`${env}. Leave the option off if the quotes hold fixed labels, such as Click "Save".`,
  };
}

/** Sentence after the THRESHOLDS_KEYS_ON_DEFAULTS hint of the step file (09-REQ-36, D-83). */
export const QUOTED_KEYS_ON_DEFAULTS_NOTE =
  'Some of these steps differ from older entries only by the text in quotes (STEPS_HIGH_CARDINALITY): set measure.steps.redactQuotedValues first, or the next run adds new steps again.';
