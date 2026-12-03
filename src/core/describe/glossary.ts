// Links to the glossary of docs/performance-testing-101.md (09-REQ-65, 13-REQ-36): the words of the
// result ("usually", "limit", "not confirmed (probably chance)") explained on one page. The anchors
// are part of the interface like the anchors of the codes: they do not change within a major
// version, and the docs test checks every one (13-AC-21).
import { REPOSITORY_URL } from '../types/index.ts';
import type { RunReport } from '../types/index.ts';
import { SEMVER } from './issues.ts';
import { slowerRows } from './rows.ts';

/** Anchor of each term: the GitHub slug of its `###` heading in the glossary. */
export const GLOSSARY_TERMS = {
  endpointKey: 'endpoint-key',
  usualTime: 'usual-time',
  noise: 'noise',
  limit: 'limit',
  smallestSlowdown: 'smallest-detectable-slowdown',
  environment: 'other-endpoints-environment',
  pass: 'pass',
  confirmation: 'confirmation',
  notConfirmed: 'not-confirmed-probably-chance',
  couldNotBeConfirmed: 'could-not-be-confirmed',
  decisionTrail: 'decision-trail',
  median: 'median-and-p95',
  sample: 'sample-and-cold-sample',
  failingResponses: 'failing-responses',
  preset: 'preset',
  defaultLimit: 'default-limit',
  manualLimit: 'manual-limit-and-locked-entry',
  muted: 'muted-entry',
  workload: 'workload-context',
  approximate: 'approximate-usual-time',
  runs: 'thresholds-run-and-measurement-run',
} as const satisfies Readonly<Record<string, string>>;

export type GlossaryTerm = keyof typeof GLOSSARY_TERMS;

/** Text of the link to the whole glossary (09-REQ-65). */
export const GLOSSARY_LINK_TEXT = 'What "usually", "limit" and "confirmed" mean';

/**
 * `<repository>/blob/v<version>/docs/performance-testing-101.md#<anchor>`, `#glossary` for a null
 * term; null for a version that is not semver, as docsUrl (09-REQ-61).
 */
export function glossaryUrl(term: GlossaryTerm | null, toolVersion: string): string | null {
  if (!SEMVER.test(toolVersion)) return null;
  const anchor = term === null ? 'glossary' : GLOSSARY_TERMS[term];
  return `${REPOSITORY_URL}/blob/v${toolVersion}/docs/performance-testing-101.md#${anchor}`;
}

/**
 * Whether the result has something to explain (09-D-47): a measurement run with a key that failed
 * a check or was slower than usual in the main pass, the rows of "what got slower" (19-REQ-05).
 */
export function hasGlossaryLink(report: RunReport): boolean {
  return report.mode === 'test' && slowerRows(report).length > 0;
}
