// Limits applied to a key (09-REQ-06, 02-REQ-21).
import type { ResolvedConfig } from '../config/index.ts';
import type { KeyEvaluation, Kind, ThresholdsEntry } from '../types/index.ts';

/** Limits of an evaluated key; only a measure-only run has no error limit (20-REQ-06). */
export type Limits = Omit<KeyEvaluation['limits'], 'maxErrorRate'> & { maxErrorRate: number };

/**
 * Limit of the nonSuccess rule without an entry value: checks.nonSuccess.limit.api for endpoint
 * keys (null by default, so the rule does not run); steps have no such rule (09-REQ-38).
 */
function defaultNonSuccess(checks: ResolvedConfig['checks'], kind: Kind): number | null {
  return kind === 'api' ? checks.nonSuccess.limit.api : null;
}

/**
 * Default thresholds (09-REQ-06): the absolute limit checks.time.median.limit.<kind> (09-REQ-44),
 * the error limit and, with checks.nonSuccess.limit.api set, the nonSuccess limit (09-REQ-38).
 */
export function defaultLimits(checks: ResolvedConfig['checks'], kind: Kind): Limits {
  return {
    maxMedian: checks.time.median.limit[kind],
    maxErrorRate: checks.errors.limit[kind],
    maxNonSuccessRate: defaultNonSuccess(checks, kind),
  };
}

/**
 * Limits of a thresholds file entry (09-REQ-06, 09-REQ-44): maxMedian of the entry, else the
 * default limit for an entry without a baseline, else null (the baseline protects the key);
 * missing error limits from the config. A missing maxNonSuccessRate comes from
 * checks.nonSuccess.limit.api (endpoint keys only).
 */
export function entryLimits(
  entry: ThresholdsEntry,
  checks: ResolvedConfig['checks'],
  kind: Kind,
): Limits {
  const defaults = defaultLimits(checks, kind);
  return {
    maxMedian: entry.maxMedian ?? (entry.baseline === undefined ? defaults.maxMedian : null),
    maxErrorRate: entry.maxErrorRate ?? defaults.maxErrorRate,
    // An entry converted from a version 2 file has no maxNonSuccessRate (09-REQ-38).
    maxNonSuccessRate:
      kind === 'api' ? (entry.maxNonSuccessRate ?? defaults.maxNonSuccessRate) : null,
  };
}
