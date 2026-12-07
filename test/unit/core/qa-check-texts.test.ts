// Fixes after the QA check run 16i (D-87): the environment banner and hint about steps, the
// minimum keys of THRESHOLDS_LOW_SENSITIVITY, the Environment line with one kind without a factor
// and the first thresholds run over the default limit (09-REQ-29, 09-REQ-45, 09-REQ-46,
// 09-REQ-58, 09-REQ-69). RUN_NO_BROWSER_TESTS (09-AC-86 a) is in the reporter session tests.
import { describe, expect, test } from 'vitest';
import { describeRun, ENVIRONMENT_BANNER_BODY } from '../../../src/core/describe/index.ts';
import {
  environmentSlowWarning,
  evaluateKindTime,
  lowSensitivityWarning,
} from '../../../src/core/evaluate/index.ts';
import type { KindTimeInput, TimeKeyInput } from '../../../src/core/evaluate/index.ts';
import { DEFAULT_CONFIG } from '../../../src/core/config/index.ts';
import type { MethodSettings } from '../../../src/core/stats/index.ts';
import type { Aggregate, Kind, RunReport, StepAggregate } from '../../../src/core/types/index.ts';
import { golden } from './summary-fixtures.ts';

const METHOD = DEFAULT_CONFIG.thresholds.method as MethodSettings;
type Environment = RunReport['evaluation']['environment'][number];

/** `n` frequent keys of a kind with a wide usual range: each detects only ×2 or more. */
function noisyKind(kind: Kind, n: number): KindTimeInput {
  const keys: Record<string, TimeKeyInput> = {};
  for (let i = 0; i < n; i += 1) {
    const center = 200 + 10 * i;
    keys[`key ${String(i)}`] = {
      entry: {
        baseline: {
          center,
          passMedians: [center, center, center, center, center],
          seenInPasses: 5,
          samples: 25,
          class: 'frequent',
          spread: 0.5,
        },
        maxMedian: null,
      },
      pass: { pass: 1, n: 5, median: center },
    };
  }
  return {
    kind,
    pass: 1,
    enabled: true,
    singlePass: false,
    defaultLimit: kind === 'api' ? 2000 : 10000,
    typicalSpread: { frequent: { value: 0.5, keys: n }, rare: { value: 0.5, keys: 0 } },
    method: METHOD,
    workers: { baseline: 1, run: 1 },
    keys,
  };
}

function withCounts(
  report: RunReport,
  kind: Kind,
  counts: Partial<RunReport['evaluation']['counts']['api']>,
): RunReport {
  return {
    ...report,
    evaluation: {
      ...report.evaluation,
      counts: {
        ...report.evaluation.counts,
        [kind]: { ...report.evaluation.counts[kind], ...counts },
      },
    },
  };
}

function env(kind: Kind, factor: number | null, shard: number | null = null): Environment {
  const applied = factor !== null;
  return {
    pass: 1,
    shard,
    kind,
    keys: applied ? 20 : 6,
    medianLogRatio: applied ? Math.log(factor) : 0,
    logFactor: applied ? Math.log(factor) : 0,
    factor: factor ?? 1,
    applied,
    slow: false,
    workers: { baseline: 1, run: 1 },
  };
}

const line = (r: RunReport) => describeRun(r).lines.find((l) => l.label === 'Environment')?.text;

describe('09-AC-86 fixes after the QA check run 16i (D-87)', () => {
  test('09-AC-86 (b) the environment banner and the EVAL_ENVIRONMENT_SLOW hint say that steps can still be reported', () => {
    const report = golden('console', 'environment-slow.json');
    const warning = environmentSlowWarning(report.evaluation.environment);
    const banner = describeRun(report).environmentBanner;
    for (const text of [banner?.body, warning?.hint, ENVIRONMENT_BANNER_BODY]) {
      expect(text).not.toContain('not reported per endpoint or step');
      expect(text).toContain('steps that wait for many requests can still be reported as slower');
    }
    expect(warning?.hint).toBe(
      'Check the load of the test environment and run again. A slowdown of the whole application looks the same; steps that wait for many requests can still be reported as slower.',
    );
  });

  test('09-AC-86 (c) 6 noisy steps: no THRESHOLDS_LOW_SENSITIVITY, Checked as before; 20 steps warn', () => {
    const six = evaluateKindTime(noisyKind('step', 6));
    expect(six).toMatchObject({ withBaseline: 6, lowSensitivity: 6, lowSensitivityFast: 0 });
    expect(lowSensitivityWarning('step', six, 5, METHOD, 1)).toBeNull();
    const report = withCounts(golden('console', 'environment-slow.json'), 'step', {
      keys: 6,
      fromFile: 6,
      withBaseline: 6,
      lowSensitivity: 6,
      lowSensitivityFast: 0,
    });
    const checked = describeRun(report).lines.find((l) => l.label === 'Checked')?.text;
    expect(checked).toContain(
      '6 steps: 6 compared with their usual time (6 detect only a slowdown of ×2 or more)',
    );
    const twenty = evaluateKindTime(noisyKind('step', 20));
    expect(lowSensitivityWarning('step', twenty, 5, METHOD, 1)?.message).toMatch(
      /^20 of 20 steps detect only a slowdown of ×2 or more/u,
    );
  });

  test('09-AC-86 (c) 4 noisy endpoints: no warning; 5: 5 of 5 endpoints', () => {
    const four = evaluateKindTime(noisyKind('api', 4));
    expect(four.lowSensitivity).toBe(4);
    expect(lowSensitivityWarning('api', four, 5, METHOD, 1)).toBeNull();
    const five = evaluateKindTime(noisyKind('api', 5));
    expect(lowSensitivityWarning('api', five, 5, METHOD, 1)?.message).toMatch(
      /^5 of 5 endpoints detect only a slowdown of ×2 or more/u,
    );
  });

  test('09-AC-86 (d) Environment with one kind without a factor: the kind with a factor first', () => {
    const base = withCounts(
      withCounts(golden('console', 'environment-slow.json'), 'api', { withBaseline: 7 }),
      'step',
      { withBaseline: 6 },
    );
    const of = (environment: Environment[]): RunReport => ({
      ...base,
      evaluation: { ...base.evaluation, environment },
    });
    expect(line(of([env('api', 1.02), env('step', null)]))).toBe(
      'endpoints ×1.02 compared with the thresholds run; steps not measured (fewer than 20 steps with a usual time).',
    );
    expect(line(of([env('api', null), env('step', 1.05)]))).toBe(
      'steps ×1.05 compared with the thresholds run; endpoints not measured (fewer than 5 endpoints with a usual time).',
    );
    // Both kinds with a factor: as before.
    expect(line(of([env('api', 1.07), env('step', 1)]))).toBe(
      'endpoints ×1.07, steps ×1.00 compared with the thresholds run.',
    );
  });

  test('09-AC-86 (d) a shard merge with one kind without a factor in each shard', () => {
    const merged = golden('run-report', 'valid', 'merged.json');
    const base = withCounts(withCounts(merged, 'api', { withBaseline: 7 }), 'step', {
      withBaseline: 6,
    });
    const report: RunReport = {
      ...base,
      evaluation: {
        ...base.evaluation,
        environment: [
          env('api', 1.01, 1),
          env('step', null, 1),
          env('api', 1.02, 2),
          env('step', null, 2),
        ],
      },
    };
    expect(line(report)).toBe(
      'endpoints ×1.02 (slowest shard) compared with the thresholds run; steps not measured (fewer than 20 steps with a usual time in each shard).',
    );
  });

  test('09-AC-86 (e) the first thresholds run: over the default limit', () => {
    const report = golden('console', 'thresholds-mode.json');
    const slow = report.endpoints['GET /api/orders/:id'] as Aggregate;
    const ok = report.endpoints['GET /api/cart'] as Aggregate;
    const failingResponses: Aggregate = {
      ...ok,
      evaluation: {
        ...ok.evaluation,
        result: 'fail',
        checks: [
          ...ok.evaluation.checks,
          {
            ...(ok.evaluation.checks[0] as Aggregate['evaluation']['checks'][number]),
            rule: 'errors',
            actual: 0.2,
            limit: 0.05,
            passed: false,
          },
        ],
      },
    };
    const many = <T>(aggregate: T, prefix: string, n: number): Record<string, T> =>
      Object.fromEntries(
        Array.from({ length: n }, (_, i) => [`${prefix} ${String(i + 1)}`, aggregate]),
      );
    const step: StepAggregate = { ...slow, location: null, stepErrorsFromFailedTests: 0 };
    const loaded: RunReport = {
      ...report,
      endpoints: many(slow, 'GET /api/slow', 3),
      steps: many(step, 'step', 14),
    };
    const first: RunReport = {
      ...loaded,
      thresholdFiles: loaded.thresholdFiles.map((f) => ({ ...f, status: 'missing' as const })),
    };
    expect(describeRun(first).reason).toBe(
      '3 endpoints and 14 steps over the default limit (informational; no previous thresholds)',
    );
    const withFailing: RunReport = {
      ...first,
      endpoints: { ...first.endpoints, 'GET /api/failing': failingResponses },
    };
    expect(describeRun(withFailing).reason).toBe(
      '3 endpoints and 14 steps over the default limit, 1 endpoint with failing responses (informational; no previous thresholds)',
    );
    expect(describeRun(loaded).reason).toBe(
      '3 endpoints and 14 steps slower than usual compared with the previous thresholds (informational)',
    );
  });
});
