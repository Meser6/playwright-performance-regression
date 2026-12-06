// The golden set of 08-AC-29/30 through evaluate(): the baseline of each key, the median check,
// the environment factor and the sensitivity counts of a v4 thresholds file (09, chapter 5.6).
import { describe, expect, test } from 'vitest';
import { evaluate } from './evaluate-helpers.ts';
import type { Evaluation } from '../../../src/core/evaluate/index.ts';
import type { Baseline, ThresholdsEntry, ThresholdsFile } from '../../../src/core/types/index.ts';
import { aggregates, config, files, loaded, options } from './evaluate-helpers.ts';
import type { AggregateSpec } from './evaluate-helpers.ts';
import { GOLDEN_SET, generated } from './thresholds-helpers.ts';

const ORDERS = 'GET /api/orders/:id';

interface GoldenRun {
  run: number;
  medians: Record<string, number | null>;
}
const RUNS = (GOLDEN_SET as unknown as { tests: GoldenRun[] }).tests;

/** The entries of the golden set: the baselines of 08-AC-29. */
function goldenEntries(keys = Object.keys(GOLDEN_SET.baselines)): Record<string, ThresholdsEntry> {
  return Object.fromEntries(
    keys.map((key) => {
      const b = GOLDEN_SET.baselines[key];
      if (b === undefined) throw new Error(key);
      const entry: ThresholdsEntry = {
        baseline: {
          center: b.center,
          passMedians: b.passMedians as Baseline['passMedians'],
          seenInPasses: b.seenInPasses,
          samples: b.samples,
          class: b.class,
          spread: b.spread,
        },
        maxErrorRate: 0.05,
        maxNonSuccessRate: 0.05,
      };
      return [key, entry];
    }),
  );
}

/**
 * Test run `run` of 08-AC-30: orders with 4 samples around its median (860, 890, 910, 940 in
 * run 1), every other key with one sample at its median.
 */
function goldenRun(
  run: number,
  typicalSpread: ThresholdsFile['typicalSpread'] = GOLDEN_SET.typicalSpread,
  keys = Object.keys(GOLDEN_SET.baselines),
): Evaluation {
  const medians = RUNS.find((r) => r.run === run)?.medians ?? {};
  const specs: Record<string, AggregateSpec> = {};
  for (const key of keys) {
    const m = medians[key];
    if (m === null || m === undefined) continue;
    specs[key] =
      key === ORDERS
        ? {
            durations: [
              [1, m - 40],
              [1, m - 10],
              [1, m + 10],
              [1, m + 40],
            ],
          }
        : { durations: [[1, m]] };
  }
  return evaluate(
    aggregates(specs),
    files(
      loaded('api', goldenEntries(keys), generated({ sourcePasses: 5, workers: 3 }), typicalSpread),
    ),
    config(),
    options(),
  );
}

const codes = (e: Evaluation): string[] => e.warnings.map((w) => w.code);

describe('the golden set through evaluate (09-REQ-43, 09-REQ-45, 09-REQ-46)', () => {
  test('09-AC-45 run 1: baselines, the median check of orders, the environment factor, no legacy rules', () => {
    const e = goldenRun(1);
    const orders = e.perKey.api[ORDERS];
    expect(orders?.baseline).toMatchObject({
      center: 200,
      usualRangePct: 3,
      threshold: 0.1442,
      minDetectableChange: 1.25,
    });
    expect(e.perKey.api['POST /api/export']?.baseline).toMatchObject({
      fromTypicalSpread: true,
      shrunkSpread: 0.0813,
    });
    expect(orders?.checks.find((c) => c.rule === 'median')).toMatchObject({
      pass: 1,
      actual: 900,
      limit: 268.4,
      tolerance: {
        exceeded: true,
        factor: 1.07,
        normalized: 838.5,
        ratio: 4.5,
        normalizedRatio: 4.19,
        logRatio: 1.4333,
        deltaMs: 638.5,
      },
    });
    expect(e.perKey.api['GET /api/ping']?.checks.find((c) => c.rule === 'median')).toMatchObject({
      tolerance: { exceeded: false, ratio: 2.27 },
    });
    expect(e.environment.filter((f) => f.pass === 1)).toEqual([
      expect.objectContaining({
        kind: 'api',
        keys: 7,
        logFactor: 0.0708,
        factor: 1.07,
        applied: true,
        slow: false,
      }),
    ]);
    for (const key of Object.values(e.perKey.api)) {
      for (const check of key.checks) {
        expect(check).not.toHaveProperty('hardLimitExceeded');
        expect(['median', 'maxMedian', 'errors', 'nonSuccess']).toContain(check.rule);
      }
    }
  });

  test('09-AC-46 run 4 (×1.40) warns EVAL_ENVIRONMENT_SLOW and exceeds nothing; run 1 and run 5 (4 keys) do not', () => {
    const slow = goldenRun(4);
    const warnings = slow.warnings.filter((w) => w.code === 'EVAL_ENVIRONMENT_SLOW');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain('×1.40');
    expect(warnings[0]?.message).toContain('median of 7 endpoints');
    expect(slow.environment[0]).toMatchObject({ factor: 1.4, slow: true });
    expect(slow.status).toBe('passed');
    for (const key of Object.values(slow.perKey.api)) {
      expect(
        key.checks.every((c) => c.passed),
        JSON.stringify(key.checks),
      ).toBe(true);
    }
    expect(codes(goldenRun(1))).not.toContain('EVAL_ENVIRONMENT_SLOW');
    const five = goldenRun(5);
    expect(five.environment[0]).toMatchObject({ keys: 4, applied: false });
    expect(codes(five)).not.toContain('EVAL_ENVIRONMENT_SLOW');
  });

  test('09-AC-47 the golden set counts 7 keys with a baseline, 2 with low sensitivity (1 fast), without a warning', () => {
    const e = goldenRun(1);
    // GET /api/ping (30 ms) detects only +50 ms, ×2.67 (D-85).
    expect(e.counts.api).toMatchObject({
      withBaseline: 7,
      lowSensitivity: 2,
      lowSensitivityFast: 1,
    });
    expect(codes(e)).not.toContain('THRESHOLDS_LOW_SENSITIVITY');
  });

  test('09-AC-47 4 of 7 keys with an MDC ≥ 2 warn THRESHOLDS_LOW_SENSITIVITY; 3 of 6 do not', () => {
    // A wide typical spread of the rare class: every rare key detects only ×2 or more.
    const wide: ThresholdsFile['typicalSpread'] = {
      frequent: GOLDEN_SET.typicalSpread?.frequent ?? { value: 0.0257, keys: 3 },
      rare: { value: 0.3, keys: 3 },
    };
    const e = goldenRun(1, wide);
    // 4 noisy keys and the fast GET /api/ping; the warning counts only the noisy ones (D-85).
    expect(e.counts.api).toMatchObject({
      withBaseline: 7,
      lowSensitivity: 5,
      lowSensitivityFast: 1,
    });
    const warning = e.warnings.filter((w) => w.code === 'THRESHOLDS_LOW_SENSITIVITY');
    expect(warning).toHaveLength(1);
    expect(warning[0]?.message).toMatch(/^4 of 7 endpoints/u);
    expect(warning[0]?.hint).toContain('run.passes.thresholds, now 5');
    const six = Object.keys(GOLDEN_SET.baselines).filter((k) => k !== 'GET /api/users/:id');
    const half = goldenRun(1, wide, six);
    expect(half.counts.api).toMatchObject({
      withBaseline: 6,
      lowSensitivity: 4,
      lowSensitivityFast: 1,
    });
    expect(codes(half)).not.toContain('THRESHOLDS_LOW_SENSITIVITY');
  });
});
