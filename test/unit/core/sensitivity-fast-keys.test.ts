// Fixes after the playground regression 16e (D-85): the minimum detectable change with the
// minimum in ms, fast keys apart from the noisy ones, and the texts of the run summary.
import { describe, expect, test } from 'vitest';
import {
  describeKey,
  describeRun,
  ENVIRONMENT_BANNER_BODY,
} from '../../../src/core/describe/index.ts';
import {
  evaluateKindTime,
  failedInConfirmationWarning,
  lowSensitivityWarning,
} from '../../../src/core/evaluate/index.ts';
import type { KindTimeInput, TimeKeyInput } from '../../../src/core/evaluate/index.ts';
import { DEFAULT_CONFIG } from '../../../src/core/config/index.ts';
import { detectableChange, ln } from '../../../src/core/stats/index.ts';
import type { MethodSettings } from '../../../src/core/stats/index.ts';
import type { RunReport } from '../../../src/core/types/index.ts';
import { golden } from './summary-fixtures.ts';

const METHOD = DEFAULT_CONFIG.thresholds.method as MethodSettings;

describe('minimum detectable change with minChangeMs (08-REQ-54)', () => {
  test('08-AC-40 max(exp(t), 1 + minChangeMs / max(c, 1)), 2 decimals', () => {
    expect(detectableChange(ln(1.27), 8, 50)).toBe(7.25);
    expect(detectableChange(ln(1.3), 200, 50)).toBe(1.3);
    expect(detectableChange(ln(1.3), 100, 50)).toBe(1.5);
    expect(detectableChange(ln(1.3), 0, 50)).toBe(51);
    expect(detectableChange(ln(1.27), 8, 0)).toBe(1.27);
    // A step with several modes (08-AC-38): t_m 0.9220, center 210.
    expect(detectableChange(0.922, 210, 50)).toBe(2.51);
  });
});

/** 7 frequent keys: the centers given, steady pass medians, each at its center in the pass. */
function kindOf(centers: number[], spread: number): KindTimeInput {
  const keys: Record<string, TimeKeyInput> = {};
  centers.forEach((center, i) => {
    keys[`GET /api/k${String(i)}`] = {
      entry: {
        baseline: {
          center,
          passMedians: [center, center, center, center, center],
          seenInPasses: 5,
          samples: 25,
          class: 'frequent',
          spread,
        },
        maxMedian: null,
      },
      pass: { pass: 1, n: 5, median: center },
    };
  });
  return {
    kind: 'api',
    pass: 1,
    enabled: true,
    singlePass: false,
    defaultLimit: 2000,
    typicalSpread: { frequent: { value: spread, keys: 7 }, rare: { value: spread, keys: 0 } },
    method: METHOD,
    workers: { baseline: 1, run: 1 },
    keys,
  };
}

function withCounts(report: RunReport, counts: Partial<RunReport['evaluation']['counts']['api']>) {
  return {
    ...report,
    evaluation: {
      ...report.evaluation,
      counts: { ...report.evaluation.counts, api: { ...report.evaluation.counts.api, ...counts } },
    },
  };
}

describe('fast keys apart from the noisy ones (09-REQ-46)', () => {
  test('09-AC-83 4 fast keys of 7: counted, named in Checked, no THRESHOLDS_LOW_SENSITIVITY', () => {
    const fast = evaluateKindTime(kindOf([10, 20, 30, 40, 200, 300, 400], 0.01));
    expect(fast).toMatchObject({ withBaseline: 7, lowSensitivity: 4, lowSensitivityFast: 4 });
    expect(lowSensitivityWarning('api', fast, 5, METHOD, 1)).toBeNull();
    expect(fast.perKey['GET /api/k2']?.baseline?.minDetectableChange).toBe(2.67);

    const report = withCounts(golden('console', 'environment-slow.json'), {
      withBaseline: 7,
      lowSensitivity: 4,
      lowSensitivityFast: 4,
    });
    expect(describeRun(report).lines.find((l) => l.label === 'Checked')?.text).toBe(
      '7 endpoints: 7 compared with their usual time (4 detect only a slowdown of ×2 or more, 4 of them because they take 50 ms or less).',
    );
    // The usual time of a fast key names the minimum in ms; of a slower key only the factor.
    const ping = report.endpoints['GET /api/ping'];
    const reports = report.endpoints['GET /api/reports/:id'];
    if (ping === undefined || reports === undefined) throw new Error('golden set');
    expect(describeKey('api', ping, report).usual).toMatch(
      /; detects a slowdown of \+50 ms \(×2\.7\) or more$/u,
    );
    expect(describeKey('api', reports, report).usual).toMatch(
      /; detects a slowdown of ×2\.1 or more$/u,
    );

    // 4 noisy keys of 7 warn as in 09-AC-47; 2 noisy and 4 fast do not (2 ≤ 3.5).
    const noisy = { withBaseline: 7, lowSensitivity: 4, lowSensitivityFast: 0 };
    expect(lowSensitivityWarning('api', noisy, 5, METHOD)?.message).toMatch(/^4 of 7 endpoints/u);
    const mixed = { withBaseline: 7, lowSensitivity: 6, lowSensitivityFast: 4 };
    expect(lowSensitivityWarning('api', mixed, 5, METHOD)).toBeNull();
  });
});

describe('texts after 16e (D-85)', () => {
  test('09-AC-84 (a) the environment banner is the same text at every verdict and does not say that the run does not fail', () => {
    const report = golden('console', 'environment-slow.json');
    const banner = describeRun(report).environmentBanner;
    expect(banner?.body).toBe(ENVIRONMENT_BANNER_BODY);
    expect(banner?.body).toContain('steps that wait for many requests can still be reported');
    expect(banner?.body).not.toContain('does not fail the run');
    const failed: RunReport = {
      ...report,
      evaluation: { ...report.evaluation, status: 'failed' },
    };
    expect(describeRun(failed).environmentBanner?.body).toBe(ENVIRONMENT_BANNER_BODY);
  });

  test('09-AC-84 (b) Environment of a merge without a factor in any shard', () => {
    const base = golden('run-report', 'valid', 'merged.json');
    const env = (shard: number | null, applied: boolean) => ({
      pass: 1,
      shard,
      kind: 'api' as const,
      keys: applied ? 6 : 4,
      medianLogRatio: 0.0677,
      logFactor: applied ? 0.0677 : 0,
      factor: applied ? 1.07 : 1,
      applied,
      slow: false,
      workers: { baseline: 1, run: 1 },
    });
    const report = (joined: boolean): RunReport =>
      withCounts(
        {
          ...base,
          evaluation: {
            ...base.evaluation,
            environment: [env(null, joined), env(1, false), env(2, false)],
          },
        },
        { withBaseline: 6 },
      );
    const line = (r: RunReport) => describeRun(r).lines.find((l) => l.label === 'Environment');
    expect(line(report(true))?.text).toBe(
      'other endpoints ×1.07 compared with the thresholds run (endpoints called in several shards; limits adjusted).',
    );
    expect(line(report(false))?.text).toBe(
      'not measured (fewer than 5 endpoints with a usual time in each shard).',
    );
  });

  test('09-AC-84 (c) the first thresholds run has nothing to compare with', () => {
    const report = golden('console', 'thresholds-mode.json');
    const first: RunReport = {
      ...report,
      thresholdFiles: report.thresholdFiles.map((f) => ({ ...f, status: 'missing' as const })),
    };
    expect(describeRun(report).reason).toMatch(
      /compared with the previous thresholds \(informational\)$/u,
    );
    expect(describeRun(first).reason).toMatch(/ \(informational; no previous thresholds\)$/u);
    const clean = (r: RunReport): RunReport => ({
      ...r,
      evaluation: { ...r.evaluation, status: 'passed' },
      endpoints: Object.fromEntries(
        Object.entries(r.endpoints).map(([k, a]) => [
          k,
          { ...a, evaluation: { ...a.evaluation, result: 'pass' as const, checks: [] } },
        ]),
      ),
    });
    expect(describeRun(clean(first)).reason).toBe(
      'first thresholds run, nothing to compare with (informational)',
    );
  });

  test('09-AC-84 (d) TESTS_FAILED_IN_CONFIRMATION names the tests, its or their samples', () => {
    const one = failedInConfirmationWarning(2, 2, [
      { file: 'tests/cart.spec.ts', title: 'checkout › pays' },
    ]);
    expect(one?.message).toBe(
      '1 test passed in the main pass but failed in confirmation pass 1 of 2; its samples are not used to confirm slowdowns: tests/cart.spec.ts › checkout › pays.',
    );
    const two = failedInConfirmationWarning(2, 2, [
      { file: 'tests/orders.spec.ts', title: 'lists orders' },
      { file: 'tests/cart.spec.ts', title: 'pays for the order' },
    ]);
    expect(two?.message).toBe(
      '2 tests passed in the main pass but failed in confirmation pass 1 of 2; their samples are not used to confirm slowdowns: tests/cart.spec.ts › pays for the order and tests/orders.spec.ts › lists orders.',
    );
  });
});
