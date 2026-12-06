// A failed step whose endpoints did not get slower (09-REQ-68, D-76): the extra time is outside
// requests. Uses only data the aggregates already have: the tests of the step (topTests), the keys
// of each test (testBreakdown) and the evaluation of the endpoints with the environment factor.
import { exceedance } from '../format/violation.ts';
import type { AggregateStats, EvaluatedCheck, Issue, KeyEvaluation } from '../types/index.ts';
import type { TestCostStats } from '../stats/index.ts';
import type { EnvironmentFactor } from './tolerance.ts';

/** Tests of a step known in full: testCount at most the length of topTests (08-REQ-33). */
const MAX_STEP_TESTS = 5;

/** The fields of the aggregates the rule reads (evaluate() and buildRunReport). */
export interface StepsOutsideAggregates {
  steps?: Readonly<Record<string, Pick<AggregateStats, 'testCount' | 'topTests'>>>;
  testBreakdown?: {
    tests: readonly Pick<TestCostStats, 'title' | 'project' | 'file' | 'keys'>[];
    omitted: number;
  } | null;
}

type KeyResult = Pick<KeyEvaluation, 'result' | 'baseline'> & {
  checks: readonly Pick<EvaluatedCheck, 'rule' | 'passed' | 'blocking' | 'actual' | 'limit'>[];
};

/** The fields of the evaluation the rule reads. */
export interface StepsOutsideEvaluation {
  perKey: { api: Readonly<Record<string, KeyResult>>; step: Readonly<Record<string, KeyResult>> };
  environment: readonly Pick<EnvironmentFactor, 'kind' | 'pass' | 'slow'>[];
}

/** A step of stepsOutsideRequests with the number N of evaluated endpoints of its tests. */
export interface StepOutsideRequests {
  key: string;
  endpoints: number;
}

/** Test identity of 08-REQ-06: project, file and title. */
function identity(test: { project: string; file: string; title: string }): string {
  return `${test.project}\u0000${test.file}\u0000${test.title}`;
}

/**
 * Failed step keys whose endpoints did not get slower (09-REQ-68), in the order of 09-REQ-20 (by
 * the largest exceedance, then by key; every key here blocks). Used by evaluate() for
 * EVAL_STEP_OUTSIDE_REQUESTS and by buildRunReport for HINT_STEP_OUTSIDE_REQUESTS. Pure.
 */
export function stepsOutsideRequests(
  aggregates: StepsOutsideAggregates,
  evaluation: StepsOutsideEvaluation,
): StepOutsideRequests[] {
  const breakdown = aggregates.testBreakdown;
  if (breakdown === null || breakdown === undefined) return [];
  // 5. The endpoints of the main pass are not slower as a whole (EVAL_ENVIRONMENT_SLOW).
  if (evaluation.environment.some((e) => e.kind === 'api' && e.pass === 1 && e.slow)) return [];
  const testKeys = new Map(breakdown.tests.map((t) => [identity(t), t.keys]));
  const found: (StepOutsideRequests & { over: number })[] = [];
  for (const [key, stats] of Object.entries(aggregates.steps ?? {})) {
    const step = evaluation.perKey.step[key];
    // 1. The median check fails the run (confirmed, not muted) on a measured baseline.
    const median = step?.checks.find((c) => c.rule === 'median');
    if (step === undefined || median === undefined || median.passed || !median.blocking) continue;
    if (step.baseline === null || step.baseline.approximate) continue;
    // 2. Every test of the step is known.
    if (stats.testCount > MAX_STEP_TESTS || stats.topTests.length < stats.testCount) continue;
    // 3. The endpoints of its tests; a test without an entry is unknown when tests were omitted.
    const endpoints = new Set<string>();
    let known = true;
    for (const test of stats.topTests) {
      const keys = testKeys.get(identity(test));
      if (keys === undefined) {
        if (breakdown.omitted > 0) known = false;
        continue;
      }
      for (const k of keys) endpoints.add(k);
    }
    if (!known) continue;
    let evaluated = 0;
    let failed = false;
    for (const k of endpoints) {
      const e = evaluation.perKey.api[k];
      if (e === undefined) continue;
      if (e.result !== 'not-evaluated') evaluated += 1;
      // 4. No failed check of any rule; a not-confirmed exceedance has passed: true.
      if (e.checks.some((c) => !c.passed)) failed = true;
    }
    if (evaluated === 0 || failed) continue;
    found.push({ key, endpoints: evaluated, over: exceedance(median) });
  }
  return found
    .sort((a, b) =>
      a.over === b.over ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) : b.over > a.over ? 1 : -1,
    )
    .map(({ key, endpoints }) => ({ key, endpoints }));
}

/** The fixed hint, so the entries of several steps group into one (09-REQ-60). */
export const STEP_OUTSIDE_REQUESTS_HINT =
  'If the step\'s time depends on test data or on waiting in the test (for example a step done only "if needed"), make it take the same path in every run, exclude it (measure.steps.exclude), or give it a fixed limit: replace its entry in the thresholds file with "maxMedian" (ms), "locked": true and a "note". Otherwise look at what the step waits for.';

/** EVAL_STEP_OUTSIDE_REQUESTS of one step (09-REQ-68); numbers in whole ms (09-REQ-56). */
export function stepOutsideRequestsWarning(
  key: string,
  endpoints: number,
  center: number,
  median: number,
): Issue {
  const none =
    endpoints === 1
      ? 'the 1 endpoint called by its tests did not get slower'
      : `none of the ${String(endpoints)} endpoints called by its tests got slower`;
  return {
    code: 'EVAL_STEP_OUTSIDE_REQUESTS',
    message: `Step "${key}" got slower (usually ${String(Math.round(center))} ms → ${String(Math.round(median))} ms), but ${none}: the extra time is outside requests (waiting in the test, a different path for the test data, or the page itself).`,
    hint: STEP_OUTSIDE_REQUESTS_HINT,
  };
}
