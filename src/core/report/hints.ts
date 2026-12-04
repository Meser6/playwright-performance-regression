// Part of the limit a check uses (check.usage, 11-REQ-30, 11-D-11) and the hints of a key
// (11-REQ-34, 11-D-12). Both are data of the run report; describeKey writes the sentences.
import { roundRatio } from '../format/index.ts';
import type { Check, EvaluatedCheck, Hint } from '../types/index.ts';

/**
 * Part of the limit a check uses (11-REQ-30), rounded to 4 decimal places: actual / limit, and
 * (1 − actual) / (1 − limit) for apdex, where a larger value is better. A limit that leaves no
 * headroom gives 0 when the value is at it, otherwise null.
 */
export function checkUsage(check: Pick<Check, 'rule' | 'actual' | 'limit'>): number | null {
  if (check.rule === 'apdex') {
    if (check.limit === 1) return check.actual === 1 ? 0 : null;
    return roundRatio((1 - check.actual) / (1 - check.limit));
  }
  if (check.limit === 0) return check.actual === 0 ? 0 : null;
  return roundRatio(check.actual / check.limit);
}

/** Adds `usage` to every check of an evaluation (11-REQ-30). */
export function withUsage(checks: readonly EvaluatedCheck[]): Check[] {
  return checks.map((check) => ({ ...check, usage: checkUsage(check) }));
}

/**
 * From report v6 only HINT_FAILED_TESTS is created: at least half of the samples come from failed
 * tests (11-REQ-34, D-66). The other codes stay in the schema for migrated reports (02-REQ-44).
 */
export function keyHints(facts: { count: number; fromFailedTests: number }): Hint[] {
  const { count, fromFailedTests } = facts;
  return count > 0 && fromFailedTests * 2 >= count
    ? [{ code: 'HINT_FAILED_TESTS', params: { share: roundRatio(fromFailedTests / count) } }]
    : [];
}
