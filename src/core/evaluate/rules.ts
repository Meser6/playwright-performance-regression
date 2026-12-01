// Rules errors and nonSuccess of one key (09, chapter 5.2). The time rules median and maxMedian
// are in tolerance.ts (09, chapter 5.6); percentile, p99, apdex and wilson are informational
// from 2.0.0 (09-REQ-47).
import type { ResolvedConfig } from '../config/index.ts';
import { roundRatio } from '../format/index.ts';
import { wilsonBounds } from '../stats/index.ts';
import type { AggregateStats, Check, EvaluatedCheck } from '../types/index.ts';
import type { Limits } from './limits.ts';

export type Rule = Check['rule'];

/** Rule order in `checks` (09, table in 5.2). */
export const RULES: readonly Rule[] = ['median', 'maxMedian', 'errors', 'nonSuccess'];

export const TIME_RULES: ReadonlySet<Rule> = new Set<Rule>(['median', 'maxMedian']);

export interface RuleOutcome {
  /** Checks that ran, in RULES order; `blocking` is set later by the gate (09-REQ-13). */
  checks: EvaluatedCheck[];
  /** At least one rule was enabled and had all its limits (09-REQ-10). */
  applicable: boolean;
}

/**
 * Lower bound of the 95% Wilson interval of k / N against the limit (09-REQ-09): the rule fails
 * only when the rate is above the limit with 95% confidence.
 */
function rateCheck(
  rule: 'errors' | 'nonSuccess',
  k: number,
  bigN: number,
  limit: number,
): EvaluatedCheck {
  const actual = wilsonBounds(k, bigN)?.lower ?? 0;
  return {
    rule,
    n: bigN,
    actual,
    observed: roundRatio(k / bigN),
    limit,
    passed: !(actual > limit),
    blocking: false,
  };
}

/**
 * Rules errors and nonSuccess for one aggregate (09-REQ-07, 09-REQ-38): enabled, with a limit
 * and with at least `minSamples` samples (thresholds.method.minSamples). Values compared are those
 * written in the report: ratios to RATIO_DECIMALS places (09-REQ-08).
 */
export function runRateRules(
  stats: AggregateStats,
  limits: Limits,
  checks: Pick<ResolvedConfig['checks'], 'errors' | 'nonSuccess'>,
  minSamples: number,
): RuleOutcome {
  const bigN = stats.count;
  const enough = bigN >= Math.max(1, minSamples);
  const result: EvaluatedCheck[] = [];
  let applicable = false;
  if (checks.errors.enabled) {
    applicable = true;
    if (enough) result.push(rateCheck('errors', stats.errorCount, bigN, limits.maxErrorRate));
  }
  // Endpoint keys with a limit only: from the entry or checks.nonSuccess.limit.api (09-REQ-38).
  const nonSuccessLimit = limits.maxNonSuccessRate;
  if (checks.nonSuccess.enabled && nonSuccessLimit !== null && stats.nonSuccessCount !== null) {
    applicable = true;
    if (enough) {
      result.push(rateCheck('nonSuccess', stats.nonSuccessCount, bigN, nonSuccessLimit));
    }
  }
  return { checks: result, applicable };
}
