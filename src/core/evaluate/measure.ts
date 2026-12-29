// The evaluation block of a measure-only run (20-REQ-06, D-88): nothing is compared, so every key
// is "not-evaluated" and the status is "none". No thresholds file is involved. Pure.
import type { Aggregates } from '../stats/index.ts';
import type { AggregateStats, EvaluatedKey, Issue, Kind } from '../types/index.ts';
import { confirmationSummary } from './confirmation.ts';
import type { Evaluation } from './types.ts';

const NOT_COMPARED: EvaluatedKey = {
  result: 'not-evaluated',
  reason: 'measure-only',
  thresholdSource: 'default',
  limits: { maxMedian: null, maxErrorRate: null, maxNonSuccessRate: null },
  baseline: null,
  checks: [],
  muted: null,
  workload: null,
};

function keysOf(aggregates: Record<string, AggregateStats>): Record<string, EvaluatedKey> {
  return Object.fromEntries(
    Object.keys(aggregates).map((key) => [key, structuredClone(NOT_COMPARED)]),
  );
}

function countsOf(keys: number): Evaluation['counts'][Kind] {
  return {
    keys,
    fromFile: 0,
    fromDefaults: 0,
    notEvaluated: keys,
    tooFewSamples: 0,
    fileEntriesNotEvaluated: 0,
    withBaseline: 0,
    lowSensitivity: 0,
    lowSensitivityFast: 0,
    approximate: 0,
    unseenThresholdEntries: 0,
    violations: 0,
    blockingViolations: 0,
    muted: 0,
  };
}

/** What a measure-only run has instead of evaluate(). */
export function withoutEvaluation(aggregates: Pick<Aggregates, 'endpoints' | 'steps'>): Evaluation {
  const perKey = { api: keysOf(aggregates.endpoints), step: keysOf(aggregates.steps) };
  const keys = { api: Object.keys(perKey.api).length, step: Object.keys(perKey.step).length };
  const warnings: Issue[] =
    keys.api + keys.step > 0
      ? []
      : [
          {
            code: 'EVAL_NO_SAMPLES',
            message: 'The run recorded no samples, so nothing was measured.',
            hint: NO_SAMPLES_HINT,
          },
        ];
  return {
    status: 'none',
    gateEnabled: false,
    counts: { api: countsOf(keys.api), step: countsOf(keys.step) },
    environment: [],
    confirmation: confirmationSummary('off', 0, [], []),
    perKey,
    thresholdFiles: [],
    warnings,
    toolErrors: [],
  };
}

/** Hint of EVAL_NO_SAMPLES in every mode (09-REQ-05). */
export const NO_SAMPLES_HINT =
  'Check the integration: tests must use the fixtures from withPerfFixtures, and the measure options (include, exclude, resourceTypes) must not filter out every request.';
