import { describe, expect, test } from 'vitest';
import { allowedViolations } from '../../../src/core/evaluate/index.ts';
import { evaluate } from './evaluate-helpers.ts';
import type { Evaluation } from '../../../src/core/evaluate/index.ts';
import { stringifyStable } from '../../../src/core/format/index.ts';
import { buildRunReport, checkUsage } from '../../../src/core/report/index.ts';
import { parseRunReport } from '../../../src/core/schema/index.ts';
import type {
  Check,
  EvaluatedCheck,
  EvaluatedKey,
  Generated,
  Kind,
  RunReport,
  ThresholdsEntry,
} from '../../../src/core/types/index.ts';
import { loadCases } from '../../contract/golden.ts';
import {
  NO_TEST_BREAKDOWN,
  SOURCE,
  aggregates,
  baseline,
  files,
  config,
  invalid,
  loadEvaluateCases,
  loaded,
  missing,
  options,
  runGoldenCase,
} from './evaluate-helpers.ts';
import type { AggregateSpec } from './evaluate-helpers.ts';

/** Only endpoint keys: steps are measured by default (03-REQ-18). */
const API_ONLY = config({ measure: { steps: false } });

const KEY = 'GET /api/tickets';

function golden(prefix: string): Evaluation {
  const c = loadEvaluateCases().find((x) => x.name.startsWith(`${prefix}-`));
  if (c === undefined) throw new Error(prefix);
  return runGoldenCase(c).evaluation;
}

function failed(e: Evaluation): (EvaluatedCheck & { kind: Kind; key: string })[] {
  return (['api'] as const).flatMap((kind) =>
    Object.entries(e.perKey[kind]).flatMap(([key, k]) =>
      k.checks.filter((c) => !c.passed).map((c) => ({ ...c, kind, key })),
    ),
  );
}

/** Evaluates one api key with the given entry (or none) and config. */
function one(spec: AggregateSpec, entry?: ThresholdsEntry, cfg = config()): EvaluatedKey {
  const e = evaluate(
    aggregates({ [KEY]: spec }),
    files(loaded('api', entry === undefined ? {} : { [KEY]: entry })),
    cfg,
    options(),
  );
  const result = e.perKey.api[KEY];
  if (result === undefined) throw new Error('no key');
  return result;
}

function check(k: EvaluatedKey, rule: Check['rule']): EvaluatedCheck | undefined {
  return k.checks.find((c) => c.rule === rule);
}

const codes = (e: Evaluation): string[] => e.warnings.map((w) => w.code);

/** An entry with a baseline of K = 5 passes, spread 0.02 (L_eff 1.1 × center from 500 ms). */
function withBaseline(center: number): ThresholdsEntry {
  return { baseline: baseline(center) };
}

describe('gate policy (09, chapter 6)', () => {
  test('09-AC-01 G1: one violation over tolerance 0 blocks; failed', () => {
    const e = golden('G1');
    expect(failed(e).map((c) => [c.key, c.rule, c.actual, c.limit, c.blocking])).toEqual([
      [KEY, 'median', 1500, 1100, true],
    ]);
    expect(e.status).toBe('failed');
  });

  test('09-AC-01 G2: two violations within tolerance 2 do not block; warned', () => {
    const e = golden('G2');
    expect(failed(e)).toHaveLength(2);
    expect(failed(e).every((c) => !c.blocking && c.rule === 'median')).toBe(true);
    expect(e.status).toBe('warned');
  });

  test('09-AC-01 G4: tolerance 5% of 40 allows 2; 3 keys block; failed', () => {
    const e = golden('G4');
    expect(allowedViolations('5%', 40)).toBe(2);
    expect(failed(e)).toHaveLength(3);
    expect(failed(e).every((c) => c.blocking)).toBe(true);
    expect(e.status).toBe('failed');
  });

  test('09-AC-01 G5: defaultThresholds warn does not block a key over maxMedian', () => {
    const e = golden('G5');
    expect(failed(e).map((c) => [c.rule, c.actual, c.limit, c.blocking])).toEqual([
      ['maxMedian', 2400, 2000, false],
    ]);
    expect(e.perKey.api['GET /api/reports']?.thresholdSource).toBe('default');
    expect(e.status).toBe('warned');
  });

  test('09-AC-01 G7: an invalid api file gives error without violations', () => {
    const e = golden('G7');
    expect(failed(e)).toEqual([]);
    expect(e.status).toBe('error');
    expect(e.toolErrors.map((i) => i.code)).toEqual(['SCHEMA_INVALID_JSON']);
  });

  test('tolerance in percent is computed on integers and rounded down', () => {
    expect(allowedViolations(3, 0)).toBe(3);
    expect(allowedViolations('100%', 7)).toBe(7);
    expect(allowedViolations('2.5%', 40)).toBe(1);
    expect(allowedViolations('7%', 100)).toBe(7);
    expect(allowedViolations('5%', 0)).toBe(0);
    expect(() => allowedViolations('5', 10)).toThrow();
  });

  test('09-AC-48 tolerance 100% lets nothing block: no hard limit (09-REQ-14)', () => {
    const cfg = config({ gate: { tolerance: '100%' } });
    const e = evaluate(
      aggregates({ 'GET /a': { durations: [[20, 1500]] }, 'GET /b': { durations: [[20, 9000]] } }),
      files(loaded('api', { 'GET /a': withBaseline(1000), 'GET /b': withBaseline(1000) })),
      cfg,
      options(),
    );
    expect(failed(e).map((c) => [c.key, c.rule, c.blocking])).toEqual([
      ['GET /a', 'median', false],
      ['GET /b', 'median', false],
    ]);
    expect(failed(e).every((c) => !('hardLimitExceeded' in c))).toBe(true);
    expect(e.status).toBe('warned');
  });

  test('09-AC-07 thresholds mode gives the same checks with gateEnabled false', () => {
    const c = loadEvaluateCases().find((x) => x.name.startsWith('G1-'));
    if (c === undefined) throw new Error('G1');
    const inTest = runGoldenCase(c).evaluation;
    const inThresholds = runGoldenCase({
      ...c,
      input: { ...c.input, options: { ...c.input.options, mode: 'thresholds' } },
    }).evaluation;
    expect(inTest.gateEnabled).toBe(true);
    expect(inThresholds.gateEnabled).toBe(false);
    expect(inThresholds.perKey).toEqual(inTest.perKey);
    expect(inThresholds.status).toBe(inTest.status);
  });

  test('fatalToolError gives status error', () => {
    const e = evaluate(
      aggregates({ [KEY]: { durations: [[20, 100]] } }),
      files(),
      config(),
      options({ fatalToolError: true }),
    );
    expect(e.status).toBe('error');
  });
});

describe('rules (09, chapter 5.2)', () => {
  test('09-AC-02 median: m = L_eff passes, L_eff + 0.1 is an exceedance in the pass', () => {
    // center 1000, s′ 0.02: t = ln 1.1, L_eff = max(1000 × 1.1, 1050) = 1100.
    const equal = one({ durations: [[20, 1100]] }, withBaseline(1000));
    const above = one({ durations: [[20, 1100.1]] }, withBaseline(1000));
    expect(check(equal, 'median')).toMatchObject({
      pass: 1,
      actual: 1100,
      limit: 1100,
      passed: true,
    });
    expect(check(above, 'median')).toMatchObject({ actual: 1100.1, limit: 1100, passed: false });
    expect(check(above, 'median')).toMatchObject({ tolerance: { exceeded: true } });
  });

  test('09-AC-02 maxMedian: equal to the limit passes, 0.1 ms more fails', () => {
    const equal = one({ durations: [[20, 1000]] }, { maxMedian: 1000 });
    const above = one({ durations: [[20, 1000.1]] }, { maxMedian: 1000 });
    expect(check(equal, 'maxMedian')).toMatchObject({
      pass: 1,
      actual: 1000,
      limit: 1000,
      passed: true,
    });
    expect(check(above, 'maxMedian')).toMatchObject({ actual: 1000.1, limit: 1000, passed: false });
  });

  test('09-AC-02 errors and nonSuccess: equal to the limit passes, 0.0001 beyond fails', () => {
    const spec: AggregateSpec = { durations: [[17, 100]], errors: 2, other: 1 };
    const probe = one(spec, { maxErrorRate: 1, maxNonSuccessRate: 1 });
    const errorsActual = check(probe, 'errors')?.actual ?? Number.NaN;
    const nonSuccessActual = check(probe, 'nonSuccess')?.actual ?? Number.NaN;
    const at = (maxErrorRate: number, maxNonSuccessRate: number) =>
      one(spec, { maxErrorRate, maxNonSuccessRate });
    expect(at(errorsActual, nonSuccessActual).checks.filter((c) => !c.passed)).toEqual([]);
    const beyond = at(
      Math.round((errorsActual - 0.0001) * 1e4) / 1e4,
      Math.round((nonSuccessActual - 0.0001) * 1e4) / 1e4,
    );
    expect(beyond.checks.filter((c) => !c.passed).map((c) => c.rule)).toEqual([
      'errors',
      'nonSuccess',
    ]);
  });

  test('09-AC-03 errors and nonSuccess run from N = thresholds.method.minSamples (5), not at 4', () => {
    const entry = { maxNonSuccessRate: 0.05 };
    const rules = (n: number) => one({ other: n }, entry).checks.map((c) => c.rule);
    expect(rules(4)).toEqual([]);
    expect(rules(5)).toEqual(['errors', 'nonSuccess']);
  });

  test('09-AC-03 median and maxMedian run from one evaluated sample in the main pass', () => {
    expect(one({ durations: [[1, 100]] }, withBaseline(100)).checks.map((c) => c.rule)).toEqual([
      'median',
    ]);
    expect(
      one({ durations: [[1, 100]] }, { ...withBaseline(100), maxMedian: 500 }).checks.map(
        (c) => c.rule,
      ),
    ).toEqual(['median', 'maxMedian']);
    expect(one({ durations: [[1, 100]] }).checks.map((c) => c.rule)).toEqual(['maxMedian']);
  });

  test('09-AC-03 the errors rule counts all samples N, also failed ones', () => {
    expect(one({ errors: 4 }, {}).checks).toEqual([]);
    expect(one({ errors: 5 }, {}).checks.map((c) => c.rule)).toEqual(['errors']);
    expect(one({ durations: [[3, 100]], errors: 1, other: 1 }).checks.map((c) => c.rule)).toEqual([
      'maxMedian',
      'errors',
    ]);
  });

  test('09-AC-10 G9: only failed samples; errors lower bound 0.5655 blocks', () => {
    const e = golden('G9');
    const k = e.perKey.api['POST /api/orders'];
    expect(k?.result).toBe('fail');
    expect(k?.checks).toEqual([
      {
        rule: 'errors',
        n: 5,
        actual: 0.5655,
        observed: 1,
        limit: 0.05,
        passed: false,
        blocking: true,
      },
    ]);
    expect(e.status).toBe('failed');
  });

  test('09-AC-10 G10: a new key on default thresholds is checked by maxMedian; passed', () => {
    const e = golden('G10');
    const k = e.perKey.api['GET /api/new'];
    expect(k?.thresholdSource).toBe('default');
    expect(k?.checks.map((c) => [c.rule, c.actual, c.limit, c.passed])).toEqual([
      ['maxMedian', 800, 2000, true],
      ['errors', 0, 0.05, true],
    ]);
    expect(e.status).toBe('passed');
  });

  test('09-AC-10 control values of the errors rule (09-REQ-09)', () => {
    const errorsRule = (n: number, errors: number) =>
      check(one({ durations: [[n - errors, 100]], errors }, {}), 'errors');
    expect(errorsRule(5, 1)).toMatchObject({ actual: 0.0362, passed: true });
    expect(errorsRule(5, 2)).toMatchObject({ actual: 0.1176, passed: false });
    expect(errorsRule(20, 2)?.passed).toBe(true);
    expect(errorsRule(20, 3)).toMatchObject({ actual: 0.0524, passed: false });
  });

  test('09-AC-45 rule order, observed values and n; no percentile, p99, apdex or wilson checks', () => {
    const k = one(
      {
        durations: [
          [18, 100],
          [2, 1000],
        ],
        errors: 1,
        other: 1,
      },
      { ...withBaseline(100), maxMedian: 500, maxNonSuccessRate: 0.5 },
    );
    expect(k.checks.map((c) => [c.rule, c.n, c.observed])).toEqual([
      ['median', 20, null],
      ['maxMedian', 20, null],
      ['errors', 22, 0.0455],
      ['nonSuccess', 22, 0.0909],
    ]);
  });
});

describe('limits and results (09, chapter 5)', () => {
  test('09-AC-48 limits: entry maxMedian, the default for keys without a baseline, else null', () => {
    expect(one({ durations: [[20, 100]] }, withBaseline(100)).limits).toEqual({
      maxMedian: null,
      maxErrorRate: 0.05,
      maxNonSuccessRate: null,
    });
    expect(
      one({ durations: [[20, 100]] }, { ...withBaseline(100), maxMedian: 800 }).limits,
    ).toEqual({ maxMedian: 800, maxErrorRate: 0.05, maxNonSuccessRate: null });
    expect(one({ durations: [[20, 100]] }, { maxErrorRate: 0.1 }).limits.maxMedian).toBe(2000);
    expect(one({ durations: [[20, 100]] }).limits.maxMedian).toBe(2000);
  });

  test('09-AC-48 a baseline entry without maxMedian has no maxMedian check above the default limit', () => {
    const k = one({ durations: [[20, 2400]] }, withBaseline(2300));
    expect(k.checks.map((c) => c.rule)).toEqual(['median', 'errors']);
    expect(k.result).toBe('pass');
  });

  test('09-AC-48 maxMedian compares the raw median of the main pass', () => {
    const k = one({ durations: [[6, 850]] }, { ...withBaseline(820), maxMedian: 800 });
    expect(check(k, 'maxMedian')).toMatchObject({
      pass: 1,
      actual: 850,
      limit: 800,
      passed: false,
    });
    expect(check(one({ durations: [[1, 850]] }, { maxMedian: 800 }), 'maxMedian')?.passed).toBe(
      false,
    );
  });

  test('02-AC-14 hand-written entries are completed from the config', () => {
    const handSet = config({ checks: { errors: { limit: { api: 0.1 } } } });
    expect(one({ durations: [[20, 100]] }, { maxMedian: 900 }, handSet).limits).toEqual({
      maxMedian: 900,
      maxErrorRate: 0.1,
      maxNonSuccessRate: null,
    });
  });

  test('reasons of not-evaluated keys: too-few-samples and no-rules', () => {
    const few = one({ errors: 2 }, withBaseline(100));
    expect(few).toMatchObject({
      result: 'not-evaluated',
      reason: 'too-few-samples',
      thresholdSource: 'file',
      checks: [],
    });
    // resolveConfig rejects every rule off (03-REQ-10); evaluate() still handles it.
    const base = config({ checks: { nonSuccess: { enabled: false } } });
    const cfg = {
      ...base,
      checks: {
        ...base.checks,
        time: { ...base.checks.time, median: { ...base.checks.time.median, enabled: false } },
        errors: { ...base.checks.errors, enabled: false },
      },
    };
    const none = one({ durations: [[50, 100]] }, undefined, cfg);
    expect(none).toMatchObject({ result: 'not-evaluated', reason: 'no-rules', checks: [] });
    expect(none.limits.maxMedian).toBe(2000);
  });

  test('a key with only 404 samples is evaluated by the errors rule only and passes', () => {
    const k = one({ other: 5 });
    expect(k.result).toBe('pass');
    expect(k.checks.map((c) => [c.rule, c.actual])).toEqual([['errors', 0]]);
  });

  test('09-AC-05 invalid api file: api keys thresholds-error, status error', () => {
    const e = evaluate(
      aggregates({ [KEY]: { durations: [[20, 9000]] } }),
      files(invalid('api')),
      API_ONLY,
      options(),
    );
    expect(e.perKey.api[KEY]).toEqual({
      result: 'not-evaluated',
      reason: 'thresholds-error',
      thresholdSource: 'default',
      limits: { maxMedian: 2000, maxErrorRate: 0.05, maxNonSuccessRate: null },
      baseline: null,
      checks: [],
      muted: null,
      workload: null,
    });
    expect(e.status).toBe('error');
    expect(e.toolErrors).toEqual([
      {
        code: 'SCHEMA_INVALID_JSON',
        message: 'pw-perf-thresholds.json: not valid JSON',
        hint: expect.any(String),
      },
    ]);
    expect(e.thresholdFiles.map((f) => [f.kind, f.status, f.unseenKeys])).toEqual([
      ['api', 'invalid', []],
    ]);
  });
});

describe('counters (09, chapter 7)', () => {
  test('09-AC-06 09-AC-49 invariants of 09-REQ-18 hold in every golden case', () => {
    for (const c of loadEvaluateCases()) {
      for (const counts of Object.values(runGoldenCase(c).evaluation.counts)) {
        expect(counts.keys, c.name).toBe(
          counts.fromFile + counts.fromDefaults + counts.notEvaluated,
        );
        expect(counts.fileEntriesNotEvaluated).toBeLessThanOrEqual(counts.tooFewSamples);
        expect(counts.tooFewSamples).toBeLessThanOrEqual(counts.notEvaluated);
        expect(counts.lowSensitivity).toBeLessThanOrEqual(counts.withBaseline);
        expect(counts.withBaseline).toBeLessThanOrEqual(counts.fromFile);
        expect(counts.blockingViolations).toBeLessThanOrEqual(counts.violations);
        expect(counts.violations).toBeLessThanOrEqual(counts.fromFile + counts.fromDefaults);
      }
    }
  });

  test('02-AC-08 counters match the per-key data', () => {
    const e = evaluate(
      aggregates({
        'GET /a': { durations: [[20, 1500]] },
        'GET /b': { durations: [[6, 100]] },
        'GET /c': { errors: 2 },
        'GET /d': { other: 3 },
        'GET /e': { durations: [[30, 3000]] },
      }),
      files(
        loaded('api', {
          'GET /a': withBaseline(1000),
          'GET /c': withBaseline(1000),
          'GET /gone': withBaseline(1000),
          'GET /locked': { ...withBaseline(1000), locked: true, note: 'kept' },
          'GET /muted': { gate: 'warn', note: 'n', until: '2026-12-31' },
        }),
      ),
      config(),
      options(),
    );
    expect(e.counts.api).toEqual({
      keys: 5,
      fromFile: 1,
      fromDefaults: 2,
      notEvaluated: 2,
      tooFewSamples: 2,
      fileEntriesNotEvaluated: 1,
      withBaseline: 1,
      lowSensitivity: 0,
      lowSensitivityFast: 0,
      approximate: 0,
      unseenThresholdEntries: 3,
      violations: 2,
      blockingViolations: 2,
      muted: 0,
    });
    expect(codes(e)).toEqual([
      'THRESHOLDS_UNSEEN_ENTRIES',
      'THRESHOLDS_KEYS_ON_DEFAULTS',
      'THRESHOLDS_ENTRIES_NOT_EVALUATED',
    ]);
  });

  test('09-AC-17 unseen entries: sorted, locked included, one warning, n = 0 is seen', () => {
    const e = evaluate(
      aggregates({ 'GET /seen': { errors: 2 } }),
      files(
        loaded('api', {
          'GET /z': { maxMedian: 1 },
          'GET /seen': { maxMedian: 1 },
          'GET /a': { maxMedian: 1, locked: true, note: 'pinned' },
          'GET /m': { maxMedian: 1 },
        }),
      ),
      config(),
      options(),
    );
    expect(e.thresholdFiles[0]?.unseenKeys).toEqual(['GET /a', 'GET /m', 'GET /z']);
    expect(e.counts.api.unseenThresholdEntries).toBe(3);
    expect(codes(e).filter((c) => c === 'THRESHOLDS_UNSEEN_ENTRIES')).toHaveLength(1);
    expect(e.warnings[0]?.message).toBe(
      '3 entries in pw-perf-thresholds.json were not seen in this run.',
    );
  });

  test('unseen entries count 0 for missing and invalid files', () => {
    const e = evaluate(aggregates({}), files(missing('api')), config(), options());
    expect(e.counts.api.unseenThresholdEntries).toBe(0);
    const broken = evaluate(aggregates({}), files(invalid('api')), config(), options());
    expect(broken.counts.api.unseenThresholdEntries).toBe(0);
  });

  test('a run without aggregates passes with EVAL_NO_SAMPLES', () => {
    const e = evaluate(aggregates({}), files(), config(), options());
    expect(e.status).toBe('passed');
    expect(codes(e)).toEqual(['EVAL_NO_SAMPLES']);
  });
});

describe('thresholds files (09, chapter 4)', () => {
  test('09-AC-16 env qa with only the file without label: missing, defaults, hint names it', () => {
    const e = evaluate(
      aggregates({ [KEY]: { durations: [[20, 100]] } }),
      files(missing('api', true, 'qa')),
      API_ONLY,
      options({ env: 'qa' }),
    );
    expect(e.perKey.api[KEY]?.thresholdSource).toBe('default');
    expect(e.perKey.api[KEY]?.result).toBe('pass');
    expect(codes(e)).toEqual(['THRESHOLDS_FILE_MISSING']);
    expect(e.warnings[0]?.message).toContain('pw-perf-thresholds.qa.json');
    expect(e.warnings[0]?.hint).toContain('PW_PERF_MODE=thresholds <your test command>');
    expect(e.warnings[0]?.hint).toContain('pw-perf-thresholds.json exists');
    expect(e.thresholdFiles.map((f) => [f.status, f.generated])).toEqual([['missing', null]]);
  });

  test('09-AC-23 THRESHOLDS_FILE_MISSING only for kinds with keys in the run', () => {
    const apiOnly = evaluate(
      aggregates({ [KEY]: { durations: [[20, 100]] } }),
      files(missing('api')),
      config(),
      options(),
    );
    expect(codes(apiOnly)).toEqual(['THRESHOLDS_FILE_MISSING']);
    expect(apiOnly.warnings[0]?.message).toContain('pw-perf-thresholds.json');
    expect(apiOnly.warnings[0]?.hint).not.toContain('exists');
    // No keys at all: EVAL_NO_SAMPLES says it all.
    const none = evaluate(aggregates({}), files(missing('api')), config(), options());
    expect(codes(none)).toEqual(['EVAL_NO_SAMPLES']);
  });

  const generated: Generated = {
    tool: { name: 'playwright-performance-regression', version: '0.1.0' },
    env: 'qa',
    sourceRunId: 'r1',
    sourceRunStartedAt: '2026-11-17T10:00:00.000Z',
    sourceSampleCount: 100,
    derivation: {
      preset: 'normal',
      frequentMinSamplesPerPass: 3,
      fallbackSpread: 0.2,
      margins: { errors: { factor: 1.5, add: 0.02, min: 0.05 } },
    },
    browsers: ['chromium'],
    playwrightVersion: '1.57.0',
    host: { ...SOURCE.host },
    normalization: SOURCE.normalization,
    workers: 1,
    shards: 1,
  };

  function withGenerated(g: Generated | null, env: string | null = 'qa'): Evaluation {
    return evaluate(
      aggregates({ [KEY]: { durations: [[20, 1500]] } }),
      files(loaded('api', { [KEY]: withBaseline(1000) }, g)),
      config(),
      options({ env }),
    );
  }

  test('a matching generated block gives no warnings and is copied to thresholdFiles', () => {
    const e = withGenerated(generated);
    expect(codes(e)).toEqual([]);
    expect(e.thresholdFiles[0]?.generated).toEqual(generated);
  });

  test('09-AC-18 an env mismatch warns and the evaluation goes on; no percentile mismatch', () => {
    const e = withGenerated({ ...generated, env: 'staging' });
    expect(codes(e)).toEqual(['THRESHOLDS_ENV_MISMATCH']);
    expect(e.status).toBe('failed');
    expect(e.perKey.api[KEY]?.checks.find((c) => c.rule === 'median')?.limit).toBe(1100);
    expect(codes(withGenerated(null))).toEqual([]);
  });

  test('09-AC-13 browsers, host or normalization differences give one source mismatch warning', () => {
    const e = withGenerated({
      ...generated,
      browsers: ['firefox'],
      host: { ...generated.host, cpuCount: 8 },
      normalization: 'ffffffffffffff',
    });
    expect(codes(e)).toEqual(['THRESHOLDS_SOURCE_MISMATCH']);
    const message = e.warnings[0]?.message ?? '';
    expect(message).toContain('browsers firefox / chromium');
    expect(message).toContain('host.cpuCount 8 / 4');
    expect(message).toContain('normalization ffffffffffffff / 0a3f9c21d47b6e');
    expect(e.warnings[0]?.hint).toContain('same infrastructure');
    expect(e.warnings[0]?.hint).toContain('derive thresholds again');
    expect(e.status).toBe('failed');
  });

  test('09-AC-44 another normalization gives a hint with PW_PERF_PRUNE=1', () => {
    const e = withGenerated({ ...generated, normalization: 'ffffffffffffff' });
    expect(e.warnings[0]?.hint).toContain(
      '`PW_PERF_MODE=thresholds PW_PERF_PRUNE=1 <your test command>` to drop the entries of the old keys',
    );
  });

  test('09-AC-13 a Playwright patch version difference gives no warning, minor does', () => {
    expect(codes(withGenerated({ ...generated, playwrightVersion: '1.57.2' }))).toEqual([]);
    const minor = withGenerated({ ...generated, playwrightVersion: '1.58.0' });
    expect(codes(minor)).toEqual(['THRESHOLDS_SOURCE_MISMATCH']);
    expect(minor.warnings[0]?.message).toContain('playwrightVersion 1.58.0 / 1.57.0');
  });

  test('a migrated file warns THRESHOLDS_FILE_OUTDATED', () => {
    const file = loaded('api');
    const e = evaluate(
      aggregates({}),
      files({ ...file, migratedFrom: 0 } as typeof file),
      config(),
      options(),
    );
    expect(codes(e)).toContain('THRESHOLDS_FILE_OUTDATED');
  });
});

describe('muting (09, chapter 6.5)', () => {
  const muted = (until: string) => ({
    ...withBaseline(1000),
    gate: 'warn' as const,
    note: 'Tracked in backlog',
    until,
  });
  function run(until: string, startedAt = '2026-11-18T23:59:59.000Z'): Evaluation {
    return evaluate(
      aggregates({ [KEY]: { durations: [[20, 3000]] }, 'GET /other': { durations: [[20, 100]] } }),
      files(loaded('api', { [KEY]: muted(until), 'GET /other': {} })),
      config(),
      options({ startedAt }),
    );
  }

  test('09-AC-14 muted until the run date: violation above 2x does not block; warned', () => {
    const e = run('2026-11-18');
    const k = e.perKey.api[KEY];
    expect(k?.muted).toEqual({ until: '2026-11-18', note: 'Tracked in backlog', expired: false });
    expect(k?.checks.filter((c) => !c.passed).map((c) => [c.rule, c.blocking])).toEqual([
      ['median', false],
    ]);
    expect(e.status).toBe('warned');
    expect(codes(e)).toEqual(['THRESHOLDS_MUTED', 'THRESHOLDS_MUTE_EXPIRING']);
  });

  test('09-AC-14 until one day before the run: expired, blocks, THRESHOLDS_MUTE_EXPIRED', () => {
    const e = run('2026-11-17', '2026-11-18T00:00:00.000Z');
    const k = e.perKey.api[KEY];
    expect(k?.muted?.expired).toBe(true);
    expect(k?.checks.filter((c) => !c.passed).every((c) => c.blocking)).toBe(true);
    expect(e.status).toBe('failed');
    expect(e.counts.api.muted).toBe(0);
    expect(codes(e)).toEqual(['THRESHOLDS_MUTE_EXPIRED']);
    expect(e.warnings[0]?.message).toContain(`api ${KEY} (until 2026-11-17)`);
  });

  test('09-AC-15 until 7 days after the run warns expiring, 8 days does not', () => {
    const seven = run('2026-11-25');
    expect(codes(seven)).toEqual(['THRESHOLDS_MUTED', 'THRESHOLDS_MUTE_EXPIRING']);
    expect(codes(run('2026-11-26'))).toEqual(['THRESHOLDS_MUTED']);
  });

  test('09-AC-15 counter muted and THRESHOLDS_MUTED match the active mutings', () => {
    const e = evaluate(
      aggregates({
        'GET /a': { durations: [[20, 100]] },
        'GET /b': { errors: 2 },
        'GET /c': { durations: [[20, 100]] },
      }),
      files(
        loaded('api', {
          'GET /a': muted('2027-01-31'),
          'GET /b': muted('2027-01-31'),
          'GET /c': muted('2026-01-01'),
        }),
      ),
      config(),
      options(),
    );
    expect(e.counts.api.muted).toBe(2);
    expect(e.warnings.find((w) => w.code === 'THRESHOLDS_MUTED')?.message).toBe(
      '2 keys are muted; their slowdowns do not fail the run.',
    );
  });

  test('09-AC-48 an entry with muting only uses config limits with source file', () => {
    const e = evaluate(
      aggregates({ [KEY]: { durations: [[20, 100]] } }),
      files(loaded('api', { [KEY]: { gate: 'warn', note: 'n', until: '2026-12-31' } })),
      config(),
      options(),
    );
    expect(e.perKey.api[KEY]).toMatchObject({
      thresholdSource: 'file',
      limits: { maxMedian: 2000 },
      muted: { expired: false },
    });
  });

  test('the reference date is startedAt, so evaluating again gives the same result', () => {
    expect(run('2026-11-18', '2026-11-18T23:59:59.999Z')).toEqual(
      run('2026-11-18', '2026-11-18T23:59:59.999Z'),
    );
    expect(run('2026-11-18', '2026-11-19T00:00:00.000Z').perKey.api[KEY]?.muted?.expired).toBe(
      true,
    );
  });
});

describe('run report', () => {
  test('02-AC-08 the evaluation plugs into buildRunReport and gives a valid report', () => {
    const found = loadCases('run-report').find(
      (c) => c.dir === 'valid' && c.file === 'full-run.json',
    );
    const base = structuredClone(found?.input) as RunReport;
    const aggs = aggregates({ [KEY]: { durations: [[20, 1500]] }, 'GET /b': { errors: 5 } });
    const e = evaluate(
      aggs,
      files(
        loaded('api', {
          [KEY]: { ...withBaseline(1000), gate: 'warn', note: 'n', until: '2026-12-31' },
          'GET /gone': {},
        }),
      ),
      config(),
      options(),
    );
    const report = buildRunReport({
      meta: base,
      config: base.config,
      normalization: base.normalization,
      stepNormalization: null,
      runConditions: base.runConditions,
      tests: base.tests,
      aggregates: { steps: {}, ...aggs, origins: [], testBreakdown: NO_TEST_BREAKDOWN },
      evaluation: e,
      warnings: e.warnings,
      toolErrors: e.toolErrors,
    });
    const parsed = parseRunReport(stringifyStable(report), 'report.json');
    expect(parsed.ok).toBe(true);
    expect(report.evaluation).toEqual({
      status: e.status,
      gateEnabled: true,
      counts: e.counts,
      environment: e.environment,
      confirmation: e.confirmation,
    });
    // buildRunReport adds usage to the checks of the evaluation (11-REQ-30).
    expect(report.endpoints[KEY]?.evaluation).toEqual({
      ...e.perKey.api[KEY],
      checks: e.perKey.api[KEY]?.checks.map((c) => ({ ...c, usage: checkUsage(c) })),
    });
  });
});

describe('determinism', () => {
  test('evaluate is deterministic and does not modify its input', () => {
    const input = aggregates({ [KEY]: { durations: [[20, 1500]] } });
    const thresholds = files(loaded('api', { [KEY]: withBaseline(1000) }));
    const before = structuredClone({ input, thresholds });
    const a = evaluate(input, thresholds, config(), options());
    const b = evaluate(input, thresholds, config(), options());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect({ input, thresholds }).toEqual(before);
  });
});
