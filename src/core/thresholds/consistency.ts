// Self-consistency of an entry with its source aggregate (10-REQ-05, 10-REQ-18, 10-D-19).
import type { ResolvedConfig } from '../config/index.ts';
import { entryLimits } from '../evaluate/index.ts';
import { runRateRules } from '../evaluate/rules.ts';
import type { AggregateStats, Kind, ThresholdsEntry } from '../types/index.ts';

/**
 * 10-REQ-18: maxErrorRate and maxNonSuccessRate of the entry pass the 09 comparison on the source
 * aggregate, regardless of the rules' enabled flag and of the minimum of samples; pure. The
 * comparison is the one of the evaluation (runRateRules): the same interval bounds and rounding.
 * A rule without samples has nothing to compare and does not count against the entry.
 */
export function entrySelfConsistent(
  entry: ThresholdsEntry,
  aggregate: AggregateStats,
  kind: Kind,
  cfg: Pick<ResolvedConfig, 'checks'>,
): boolean {
  const checks = {
    errors: { ...cfg.checks.errors, enabled: true },
    nonSuccess: { ...cfg.checks.nonSuccess, enabled: true },
  };
  const limits = entryLimits(entry, cfg.checks, kind);
  const { checks: results } = runRateRules(aggregate, limits, checks, 1);
  return results.every((check) => check.passed);
}
