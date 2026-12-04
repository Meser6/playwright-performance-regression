// Numbers of a failed check: the relative exceedance (order of the console table, 09-REQ-20) and
// milliseconds. The texts are in core/describe.
import type { Check } from '../types/index.ts';

/**
 * Relative exceedance r of a failed check (09-REQ-19, 09-REQ-20): actual / limit for rules
 * failing on `>`, limit / actual for apdex; Infinity when the divisor is 0.
 */
export function exceedance(check: Pick<Check, 'rule' | 'actual' | 'limit'>): number {
  if (check.rule === 'apdex') return check.actual === 0 ? Infinity : check.limit / check.actual;
  return check.limit === 0 ? Infinity : check.actual / check.limit;
}

/** A duration in whole milliseconds: "412 ms". */
export function formatMs(ms: number): string {
  return `${Math.round(ms)} ms`;
}
