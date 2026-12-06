// ln/exp of the core and the baseline with the per-key tolerance (08, chapters 8a and 10).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { roundMs } from '../../../src/core/format/index.ts';
import {
  approximateTolerance,
  environmentFactor,
  exp,
  keyBaseline,
  kindBaselines,
  ln,
  logMs,
  passExceedance,
  percentile,
  shrunkSpread,
  tolerance,
  typicalSpread,
} from '../../../src/core/stats/index.ts';
import type { KeyPasses, MethodSettings, PassData } from '../../../src/core/stats/index.ts';

interface GoldenBaseline {
  passMedians: number[];
  center: number;
  seenInPasses: number;
  samples: number;
  class: 'frequent' | 'rare';
  spread: number | null;
  shrunkSpread: number;
  threshold: number;
  minDetectableChange: number;
  usualRangePct: number;
}

interface GoldenTest {
  run: number;
  medians: Record<string, number | null>;
  environment: {
    keys: number;
    medianLogRatio?: number;
    logFactor: number;
    factor: number;
    applied: boolean;
  };
  limits: Record<string, number>;
  exceeded: string[];
}

const GOLDEN = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../golden/stats/baseline.json'), 'utf8'),
) as {
  method: MethodSettings;
  thresholdsRun: Record<string, (number[] | null)[]>;
  typicalSpread: Record<'frequent' | 'rare', { value: number; keys: number }>;
  baselines: Record<string, GoldenBaseline>;
  tests: GoldenTest[];
};
const METHOD = GOLDEN.method;

/** Per-pass data and pooled samples of a key from the golden durations (08-REQ-48). */
function passesOf(durations: readonly (number[] | null)[]): KeyPasses {
  const perPass: PassData[] = [];
  durations.forEach((samples, i) => {
    if (samples === null || samples.length === 0) return;
    const sorted = [...samples].sort((a, b) => a - b);
    perPass.push({ pass: i + 1, n: sorted.length, median: roundMs(percentile(sorted, 50) ?? 0) });
  });
  const pooled = durations.flatMap((s) => s ?? []).sort((a, b) => a - b);
  return { perPass, pooled };
}

const RUN: Record<string, KeyPasses> = Object.fromEntries(
  Object.entries(GOLDEN.thresholdsRun).map(([key, d]) => [key, passesOf(d)]),
);

describe('ln and exp (08-REQ-49)', () => {
  test('08-AC-31 exact results of the algorithm', () => {
    expect(ln(2)).toBe(0.6931471805599453);
    expect(ln(1.1)).toBe(0.09531017980432493);
    expect(exp(1)).toBe(2.7182818284590455);
    expect(exp(0.5)).toBe(1.6487212707001282);
    expect(ln(10)).toBe(2.3025850929940455);
    expect(ln(1)).toBe(0);
    expect(exp(0)).toBe(1);
  });

  test('08-AC-31 relative error at most 1e-14 against Math.log and Math.exp', () => {
    let worst = 0;
    // 1e5 values of x in (0; 74 000] and 4e4 values in [−20; 20].
    for (let i = 1; i <= 100_000; i++) {
      const x = (i * 74_000) / 100_000 - 0.0003 * (i % 7);
      if (x <= 0) continue;
      const ref = Math.log(x);
      if (ref !== 0) worst = Math.max(worst, Math.abs((ln(x) - ref) / ref));
    }
    for (let i = 0; i <= 40_000; i++) {
      const x = -20 + (i * 40) / 40_000;
      const ref = Math.exp(x);
      worst = Math.max(worst, Math.abs((exp(x) - ref) / ref));
    }
    expect(worst).toBeLessThanOrEqual(1e-14);
  });

  test('08-AC-31 the core calls neither Math.log, Math.exp nor Math.pow (08-REQ-27)', () => {
    const coreDir = join(import.meta.dirname, '../../../src/core');
    const files = readdirSync(coreDir, { withFileTypes: true, recursive: true })
      .filter((e) => e.isFile() && e.name.endsWith('.ts'))
      .map((e) => join(e.parentPath, e.name));
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const code = readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('//') && !line.trimStart().startsWith('*'))
        .join('\n');
      expect(code, file).not.toMatch(/Math\.(log|log2|log10|log1p|exp|expm1|pow)\b/u);
    }
  });

  test('logMs floors durations below LOG_FLOOR_MS at 1 ms', () => {
    expect(logMs(0)).toBe(0);
    expect(logMs(0.4)).toBe(0);
    expect(logMs(2)).toBe(ln(2));
  });

  test('ln and exp reject arguments outside their domain', () => {
    expect(() => ln(0)).toThrow(RangeError);
    expect(() => ln(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => exp(701)).toThrow(RangeError);
  });
});

describe('baseline of the thresholds run (08-REQ-50…54)', () => {
  const derived = kindBaselines(RUN, METHOD);

  test('08-AC-29 typical spread per class', () => {
    expect(derived.typicalSpread).toEqual(GOLDEN.typicalSpread);
  });

  test.each(Object.keys(GOLDEN.baselines))('08-AC-29 golden baseline of %s', (key) => {
    const expected = GOLDEN.baselines[key] as GoldenBaseline;
    const baseline = derived.baselines[key];
    expect(baseline).toEqual({
      center: expected.center,
      passMedians: expected.passMedians,
      seenInPasses: expected.seenInPasses,
      samples: expected.samples,
      class: expected.class,
      spread: expected.spread,
    });
    if (baseline === undefined) return;
    const s0 = derived.typicalSpread[baseline.class].value;
    const shrunk = shrunkSpread(baseline.spread, baseline.seenInPasses, s0, METHOD.shrinkWeight);
    expect(shrunk).toBe(expected.shrunkSpread);
    expect(tolerance(shrunk, baseline.seenInPasses, METHOD)).toEqual({
      threshold: expected.threshold,
      minDetectableChange: expected.minDetectableChange,
      usualRangePct: expected.usualRangePct,
    });
  });

  test('08-AC-29 the lower bound ln 1.1 binds no golden key; 15 = 3 · 5 samples is frequent', () => {
    const lower = Math.round(ln(1.1) * 1e4) / 1e4;
    expect(lower).toBe(0.0953);
    for (const expected of Object.values(GOLDEN.baselines)) {
      expect(expected.threshold).toBeGreaterThan(lower);
    }
    expect(derived.baselines['GET /api/customers?search']?.class).toBe('frequent');
  });

  test('08-AC-33 keyBaseline does not depend on the order of samples in a pass', () => {
    const durations = GOLDEN.thresholdsRun['GET /api/orders/:id'] ?? [];
    const reversed = durations.map((s) => (s === null ? null : [...s].reverse()));
    const a = passesOf(durations);
    const b = passesOf(reversed);
    expect(keyBaseline(b.perPass, b.pooled, METHOD)).toEqual(
      keyBaseline(a.perPass, a.pooled, METHOD),
    );
  });

  test('08-AC-33 shrunkSpread at K = 1 and at s = s0', () => {
    expect(shrunkSpread(null, 1, 0.0813, 4)).toBe(0.0813);
    for (const s of [0.0257, 0.0813, 0.2213, 0.5]) {
      for (const k of [2, 3, 5, 10]) expect(shrunkSpread(s, k, s, 4)).toBe(s);
    }
  });

  test('08-AC-33 t is never below ln 1.1 and L_eff ≥ F · (c + minChangeMs)', () => {
    for (const shrunk of [0, 0.001, 0.01, 0.05, 0.3]) {
      for (const k of [1, 2, 5, 20]) {
        expect(tolerance(shrunk, k, METHOD).threshold).toBeGreaterThanOrEqual(0.0953);
      }
    }
    for (const c of [0.5, 1, 30, 200, 905]) {
      for (const lnF of [0, 0.0538, 0.3365]) {
        for (const t of [0.0953, 0.7304]) {
          const { limit } = passExceedance(c, c, t, lnF, METHOD.minChangeMs);
          expect(limit).toBeGreaterThanOrEqual(exp(lnF) * (c + METHOD.minChangeMs) - 1e-9);
        }
      }
    }
  });

  test('keyBaseline is null without evaluated samples and typicalSpread falls back', () => {
    expect(keyBaseline([], [], METHOD)).toBeNull();
    expect(typicalSpread([{ spread: 0.1, seenInPasses: 2 }], 0.2)).toEqual({
      value: 0.2,
      keys: 0,
    });
  });
});

describe('evaluation of a pass (08-REQ-55, 08-REQ-56)', () => {
  const derived = kindBaselines(RUN, METHOD);
  const thresholdOf = (key: string): number => GOLDEN.baselines[key]?.threshold ?? 0;
  const centerOf = (key: string): number => derived.baselines[key]?.center ?? 0;

  test.each(GOLDEN.tests.map((t) => [t.run, t] as const))(
    '08-AC-30 golden test run %i',
    (_run, run) => {
      const present = Object.entries(run.medians).filter(
        (entry): entry is [string, number] => entry[1] !== null,
      );
      const env = environmentFactor(
        present.map(([key, median]) => ({ median, center: centerOf(key) })),
        'api',
      );
      expect(env).toMatchObject(run.environment);
      const exceeded: string[] = [];
      for (const [key, median] of present) {
        const result = passExceedance(
          median,
          centerOf(key),
          thresholdOf(key),
          env.logFactor,
          METHOD.minChangeMs,
        );
        const limit = run.limits[key];
        if (limit !== undefined) expect(result.limit, key).toBe(limit);
        if (result.exceeded) exceeded.push(key);
      }
      expect(exceeded.sort()).toEqual([...run.exceeded].sort());
    },
  );

  test('08-AC-30 run 1 details: orders exceeded, ping held by the minimum in ms', () => {
    const lnF = 0.0708;
    expect(passExceedance(900, 200, 0.1442, lnF, 50)).toEqual({
      limit: 268.4,
      exceeded: true,
      normalized: 838.5,
      ratio: 4.5,
      normalizedRatio: 4.19,
      logRatio: 1.4333,
      deltaMs: 638.5,
    });
    const ping = passExceedance(68, 30, 0.1038, lnF, 50);
    expect(ping).toMatchObject({ limit: 85.9, exceeded: false, ratio: 2.27, logRatio: 0.7475 });
    expect(ping.deltaMs).toBe(33.4);
    // reports: ×1.30 at an MDC of ×2.08.
    expect(passExceedance(1180, 905, 0.7304, lnF, 50).ratio).toBe(1.3);
  });

  test('08-REQ-56 a center of 0 ms gives finite ratios: the denominator is LOG_FLOOR_MS', () => {
    expect(passExceedance(0, 0, 0.1, 0, 50)).toMatchObject({ ratio: 0, normalizedRatio: 0 });
    expect(passExceedance(0.4, 0, 0.1, 0, 50)).toMatchObject({ ratio: 0.4, exceeded: false });
  });

  test('08-AC-30 run 2: export with K = 1 exceeded', () => {
    expect(passExceedance(3900, 1500, 0.4599, 0.0538, 50)).toMatchObject({
      limit: 2507.2,
      exceeded: true,
      normalized: 3695.7,
      ratio: 2.6,
      logRatio: 0.9017,
    });
  });

  test('08-AC-30 run 3: without the clamp F would be ×0.55 and customers would be exceeded', () => {
    const lnF = -0.5978;
    expect(Math.round(exp(lnF) * 100) / 100).toBe(0.55);
    const unclamped = passExceedance(470, 455, 0.1126, lnF, 50);
    expect(unclamped.normalized).toBe(854.5);
    expect(unclamped.normalizedRatio).toBeGreaterThan(1.12);
  });

  test('08-AC-30 no keys: the factor is not applied', () => {
    expect(environmentFactor([], 'api')).toEqual({
      keys: 0,
      medianLogRatio: null,
      logFactor: 0,
      factor: 1,
      applied: false,
    });
  });
});

describe('approximate baseline (08-REQ-59)', () => {
  test('08-AC-35 approximateTolerance per preset and passExceedance limits', () => {
    expect(approximateTolerance({ ...METHOD, z: 4 })).toEqual({
      threshold: 0.4,
      minDetectableChange: 1.49,
    });
    expect(approximateTolerance({ ...METHOD, z: 3.5 })).toEqual({
      threshold: 0.35,
      minDetectableChange: 1.42,
    });
    expect(approximateTolerance({ ...METHOD, z: 5 })).toEqual({
      threshold: 0.5,
      minDetectableChange: 1.65,
    });
    expect(approximateTolerance({ ...METHOD, z: 4, approximateSpread: 0.02 }).threshold).toBe(
      0.0953,
    );
    expect(passExceedance(500, 500, 0.4, 0, 50).limit).toBe(746);
    expect(passExceedance(180, 180, 0.4, 0, 50).limit).toBe(268.6);
  });
});
