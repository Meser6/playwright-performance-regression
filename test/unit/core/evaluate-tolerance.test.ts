// Time rule with the per-key tolerance on in-memory baselines (09, chapter 5.6).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  environmentSlowWarning,
  evaluateKindTime,
  lowSensitivityWarning,
  maxMedianLimit,
} from '../../../src/core/evaluate/index.ts';
import { notMeasuredReason } from '../../../src/core/describe/index.ts';
import type {
  EnvironmentFactor,
  KindTimeInput,
  TimeEntry,
  TimeKeyInput,
  TypicalSpreads,
} from '../../../src/core/evaluate/index.ts';
import type { KeyBaseline, MethodSettings } from '../../../src/core/stats/index.ts';

const GOLDEN = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../golden/stats/baseline.json'), 'utf8'),
) as {
  method: MethodSettings;
  typicalSpread: TypicalSpreads;
  baselines: Record<string, KeyBaseline & Record<string, unknown>>;
  tests: { run: number; medians: Record<string, number | null> }[];
};
const METHOD = GOLDEN.method;

function entryOf(key: string, maxMedian: number | null = null): TimeEntry {
  const b = GOLDEN.baselines[key];
  if (b === undefined) throw new Error(key);
  return {
    baseline: {
      center: b.center,
      passMedians: b.passMedians,
      seenInPasses: b.seenInPasses,
      samples: b.samples,
      class: b.class,
      spread: b.spread,
    },
    maxMedian,
  };
}

/** One test run of the golden set (08-AC-30) as the input of the kind. */
function goldenRun(run: number, overrides: Partial<KindTimeInput> = {}): KindTimeInput {
  const medians = GOLDEN.tests.find((t) => t.run === run)?.medians ?? {};
  const keys: Record<string, TimeKeyInput> = {};
  for (const key of Object.keys(GOLDEN.baselines)) {
    const median = medians[key] ?? null;
    keys[key] = {
      entry: entryOf(key),
      // orders has the samples 860, 890, 910, 940 in run 1; the other keys one sample.
      pass: median === null ? null : { pass: 1, n: key === 'GET /api/orders/:id' ? 4 : 1, median },
    };
  }
  return {
    kind: 'api',
    pass: 1,
    enabled: true,
    singlePass: false,
    defaultLimit: 2000,
    typicalSpread: GOLDEN.typicalSpread,
    method: METHOD,
    workers: { baseline: 3, run: 3 },
    keys,
    ...overrides,
  };
}

describe('median rule (09-REQ-43, 09-REQ-48)', () => {
  test('golden run 1: baseline values, check and environment factor', () => {
    const result = evaluateKindTime(goldenRun(1));
    const orders = result.perKey['GET /api/orders/:id'];
    expect(orders?.baseline).toMatchObject({
      center: 200,
      usualRangePct: 3,
      threshold: 0.1442,
      // exp(t) 1.16; 200 ms + 50 ms binds (08-AC-40, D-85).
      minDetectableChange: 1.25,
      approximate: false,
      legacy: null,
    });
    expect(orders?.maxMedian).toBeNull();
    expect(orders?.checks).toEqual([
      {
        rule: 'median',
        pass: 1,
        actual: 900,
        limit: 268.4,
        observed: null,
        n: 4,
        passed: false,
        tolerance: {
          exceeded: true,
          factor: 1.07,
          normalized: 838.5,
          ratio: 4.5,
          normalizedRatio: 4.19,
          logRatio: 1.4333,
          deltaMs: 638.5,
        },
      },
    ]);
    const exportKey = result.perKey['POST /api/export'];
    expect(exportKey?.baseline).toMatchObject({
      fromTypicalSpread: true,
      shrunkSpread: 0.0813,
      typicalSpread: 0.0813,
      seenInPasses: 1,
    });
    const ping = result.perKey['GET /api/ping']?.checks[0];
    expect(ping?.tolerance).toMatchObject({ exceeded: false, ratio: 2.27 });
    expect(ping?.passed).toBe(true);
    expect(result.environment).toEqual({
      pass: 1,
      shard: null,
      kind: 'api',
      keys: 7,
      medianLogRatio: 0.0708,
      logFactor: 0.0708,
      factor: 1.07,
      applied: true,
      slow: false,
      workers: { baseline: 3, run: 3 },
    });
    // No legacy rules: only median, and no maxMedian for entries with a baseline.
    for (const key of Object.values(result.perKey)) {
      expect(key.checks.map((c) => c.rule)).toEqual(['median']);
    }
  });

  test('golden runs 2–5: exceeded keys', () => {
    const exceeded = (run: number): string[] =>
      Object.entries(evaluateKindTime(goldenRun(run)).perKey)
        .filter(([, e]) => e.checks.some((c) => !c.passed))
        .map(([key]) => key)
        .sort();
    expect(exceeded(2)).toEqual(['GET /api/orders/:id', 'POST /api/export']);
    expect(exceeded(3)).toEqual([]);
    expect(exceeded(4)).toEqual([]);
    expect(exceeded(5)).toEqual(['GET /api/orders/:id']);
  });

  test('a key without samples in the pass has no check but stays applicable', () => {
    const result = evaluateKindTime(goldenRun(5));
    expect(result.perKey['POST /api/export']).toMatchObject({ checks: [], applicable: true });
    expect(result.environment).toMatchObject({ keys: 4, applied: false, factor: 1 });
  });

  test('checks.time.median.enabled false runs no time rule', () => {
    const result = evaluateKindTime(goldenRun(1, { enabled: false }));
    expect(Object.values(result.perKey).every((k) => k.checks.length === 0)).toBe(true);
    expect(result.withBaseline).toBe(0);
  });

  test('approximate baseline (08-REQ-59): t_a, no usual range, legacy values', () => {
    const input = goldenRun(1);
    const keys: Record<string, TimeKeyInput> = {
      ...input.keys,
      'GET /api/legacy': {
        entry: {
          baseline: { approximate: true, center: 500, legacyMedian: 650, smallSample: false },
          maxMedian: null,
        },
        pass: { pass: 1, n: 3, median: 800 },
      },
    };
    const result = evaluateKindTime({ ...input, keys });
    const legacy = result.perKey['GET /api/legacy'];
    expect(legacy?.baseline).toEqual({
      center: 500,
      seenInPasses: null,
      class: null,
      spread: null,
      typicalSpread: null,
      fromTypicalSpread: false,
      shrunkSpread: 0.1,
      usualRangePct: null,
      threshold: 0.4,
      minDetectableChange: 1.49,
      modes: null,
      approximate: true,
      legacy: { median: 650, smallSample: false },
    });
    // The approximate key belongs to the factor too (8 keys).
    expect(result.environment?.keys).toBe(8);
    expect(legacy?.checks[0]?.rule).toBe('median');
  });
});

describe('environment guard (09-REQ-45)', () => {
  const env = (factor: number, overrides: Partial<EnvironmentFactor> = {}): EnvironmentFactor => ({
    pass: 1,
    shard: null,
    kind: 'api',
    keys: 7,
    medianLogRatio: 0,
    logFactor: 0,
    factor,
    applied: true,
    slow: factor >= METHOD.environmentWarnFactor,
    workers: { baseline: 3, run: 3 },
    ...overrides,
  });

  test('golden run 4 (×1.40) warns, run 1 (×1.07) and run 5 (4 keys) do not', () => {
    const run4 = evaluateKindTime(goldenRun(4));
    expect(run4.environment).toMatchObject({ factor: 1.4, slow: true });
    expect(Object.values(run4.perKey).every((k) => k.checks.every((c) => c.passed))).toBe(true);
    const warning = environmentSlowWarning(run4.environment === null ? [] : [run4.environment]);
    expect(warning).toEqual({
      code: 'EVAL_ENVIRONMENT_SLOW',
      message:
        'The other endpoints are ×1.40 slower than in the thresholds run (median of 7 endpoints): the whole environment or the whole application slowed down.',
      hint: 'Check the load of the test environment and run again. A slowdown of the whole application looks the same; steps that wait for many requests can still be reported as slower.',
    });
    const run1 = evaluateKindTime(goldenRun(1)).environment;
    expect(environmentSlowWarning(run1 === null ? [] : [run1])).toBeNull();
    const run5 = evaluateKindTime(goldenRun(5)).environment;
    expect(run5).toMatchObject({ applied: false, slow: false, medianLogRatio: 0.5418 });
    expect(environmentSlowWarning(run5 === null ? [] : [run5])).toBeNull();
  });

  test('09-AC-46 ×1.25 warns, ×1.24 does not (D-77); both kinds in one sentence', () => {
    expect(METHOD.environmentWarnFactor).toBe(1.25);
    expect(environmentSlowWarning([env(1.25)])?.code).toBe('EVAL_ENVIRONMENT_SLOW');
    expect(environmentSlowWarning([env(1.24)])).toBeNull();
    expect(environmentSlowWarning([env(1.35, { kind: 'step', keys: 5 }), env(1.4)])?.message).toBe(
      'The other endpoints are ×1.40 slower than in the thresholds run (median of 7 endpoints) and the other steps ×1.35 (median of 5 steps): the whole environment or the whole application slowed down.',
    );
    // Confirmation passes do not warn.
    expect(environmentSlowWarning([env(1.5, { pass: 2 })])).toBeNull();
  });

  test('08-AC-39 steps need 20 keys for the factor and the guard, endpoints 5 (D-84)', () => {
    const base = entryOf('GET /api/orders/:id');
    /** n keys of the kind, each with the pass median 150 ms at the center 100 ms (×1.5). */
    const slower = (kind: 'api' | 'step', n: number) => {
      const keys: Record<string, TimeKeyInput> = {};
      for (let i = 0; i < n; i += 1) {
        keys[`key ${String(i)}`] = {
          entry: { ...base, baseline: { ...base.baseline, center: 100 } } as TimeEntry,
          pass: { pass: 1, n: 1, median: 150 },
        };
      }
      return evaluateKindTime(goldenRun(1, { kind, keys })).environment;
    };
    const off = { logFactor: 0, factor: 1, applied: false, slow: false, medianLogRatio: 0.4055 };
    const on = { logFactor: 0.4055, factor: 1.5, applied: true, slow: true };
    expect(slower('step', 19)).toMatchObject({ keys: 19, ...off });
    expect(slower('step', 20)).toMatchObject({ keys: 20, ...on });
    expect(slower('api', 4)).toMatchObject({ keys: 4, ...off });
    expect(slower('api', 5)).toMatchObject({ keys: 5, ...on });
    const steps19 = slower('step', 19);
    expect(environmentSlowWarning(steps19 === null ? [] : [steps19])).toBeNull();
    expect(notMeasuredReason('step')).toBe('fewer than 20 steps with a usual time');
    expect(notMeasuredReason('api')).toBe('fewer than 5 endpoints with a usual time');
  });
});

describe('sensitivity (09-REQ-46)', () => {
  test('09-AC-47 golden set: 7 keys with a baseline, 2 with MDC ≥ ×2 (1 fast), no warning', () => {
    const result = evaluateKindTime(goldenRun(1));
    expect(result.withBaseline).toBe(7);
    // reports ×2.08 (noise) and ping ×2.67 (center 30 ms, minChangeMs, D-85).
    expect(result.lowSensitivity).toBe(2);
    expect(result.lowSensitivityFast).toBe(1);
    expect(lowSensitivityWarning('api', result, 5, METHOD)).toBeNull();
  });

  test('09-AC-47 4 of 7 warns with the passes of the thresholds run; 3 of 6 does not', () => {
    expect(
      lowSensitivityWarning(
        'api',
        { withBaseline: 7, lowSensitivity: 4, lowSensitivityFast: 0 },
        5,
        METHOD,
      ),
    ).toEqual({
      code: 'THRESHOLDS_LOW_SENSITIVITY',
      message:
        '4 of 7 endpoints detect only a slowdown of ×2 or more: their usual range in the thresholds run is wide (endpoints called once per pass, or a noisy environment).',
      hint: 'The thresholds run already used 1 worker, so the test environment itself is noisy or the endpoints are called rarely. Derive the thresholds on a quieter environment (a dedicated instance or a quieter time of day), or call these endpoints more often in the tests; more passes (run.passes.thresholds, now 5) help only endpoints called once or twice per pass.',
    });
    // 09-AC-47 since D-75: the hint starts from the workers of the thresholds run.
    const one = lowSensitivityWarning(
      'api',
      { withBaseline: 7, lowSensitivity: 4, lowSensitivityFast: 0 },
      5,
      METHOD,
      1,
    );
    expect(one?.hint).toMatch(/^The thresholds run already used 1 worker/u);
    const eight = lowSensitivityWarning(
      'api',
      { withBaseline: 7, lowSensitivity: 4, lowSensitivityFast: 0 },
      5,
      METHOD,
      8,
    );
    expect(eight?.hint).toBe(
      'The thresholds run used 8 workers in parallel: fewer workers load the test environment less and narrow the usual range. Lower workers in the Playwright config and derive the thresholds again; more passes (run.passes.thresholds, now 5) help only endpoints called once or twice per pass.',
    );
    for (const hint of [one?.hint, eight?.hint]) {
      expect(hint?.indexOf('more passes')).toBeGreaterThan(hint?.indexOf('derive') ?? 0);
    }
    expect(
      lowSensitivityWarning(
        'api',
        { withBaseline: 6, lowSensitivity: 3, lowSensitivityFast: 0 },
        5,
        METHOD,
      ),
    ).toBeNull();
    expect(
      lowSensitivityWarning(
        'step',
        { withBaseline: 1, lowSensitivity: 1, lowSensitivityFast: 0 },
        null,
        METHOD,
      ),
    ).toBeNull(); // Since D-87: fewer than ENV_FACTOR_MIN_KEYS steps (09-AC-86 c).
  });
});

describe('absolute limit maxMedian (09-REQ-44)', () => {
  const single = (entry: TimeEntry | null, n: number, median: number, more = {}) =>
    evaluateKindTime({
      ...goldenRun(4),
      keys: { ...goldenRun(4).keys, K: { entry, pass: { pass: 1, n, median } } },
      ...more,
    }).perKey.K;

  test('manual limit on the raw median, also with F ×1.40', () => {
    const key = single(entryOf('GET /api/users/:id', 800), 6, 850);
    const check = key?.checks.find((c) => c.rule === 'maxMedian');
    expect(check).toEqual({
      rule: 'maxMedian',
      pass: 1,
      actual: 850,
      limit: 800,
      observed: null,
      n: 6,
      passed: false,
    });
    expect(key?.checks.map((c) => c.rule)).toEqual(['median', 'maxMedian']);
  });

  test('one sample suffices with confirmation; without it minSamples is back', () => {
    const entry = entryOf('GET /api/users/:id', 800);
    expect(single(entry, 1, 850)?.checks.some((c) => c.rule === 'maxMedian')).toBe(true);
    expect(
      single(entry, 4, 850, { singlePass: true })?.checks.some((c) => c.rule === 'maxMedian'),
    ).toBe(false);
    expect(
      single(entry, 6, 850, { singlePass: true })?.checks.find((c) => c.rule === 'maxMedian')
        ?.passed,
    ).toBe(false);
  });

  test('limits.maxMedian: manual, default for new keys and mute-only entries, else null', () => {
    expect(maxMedianLimit(entryOf('GET /api/users/:id'), 2000)).toBeNull();
    expect(maxMedianLimit(null, 2000)).toBe(2000);
    expect(maxMedianLimit({ baseline: null, maxMedian: null }, 2000)).toBe(2000);
    expect(maxMedianLimit({ baseline: null, maxMedian: 300 }, 2000)).toBe(300);
    const withBaseline = single(entryOf('GET /api/users/:id'), 8, 2400);
    expect(withBaseline?.checks.some((c) => c.rule === 'maxMedian')).toBe(false);
    const fresh = single(null, 8, 2400);
    expect(fresh?.checks).toEqual([
      {
        rule: 'maxMedian',
        pass: 1,
        actual: 2400,
        limit: 2000,
        observed: null,
        n: 8,
        passed: false,
      },
    ]);
    expect(fresh?.baseline).toBeNull();
  });
});
