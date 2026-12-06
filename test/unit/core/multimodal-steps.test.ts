// Steps with several time modes (08-REQ-60, 09-REQ-68, 10-REQ-36; D-76): passModes and t_m, the
// thresholds run warning and the hint of a failed step whose endpoints did not get slower.
import { describe, expect, test } from 'vitest';
import { formatSummary } from '../../../src/console/summary.ts';
import { DEFAULT_CONFIG } from '../../../src/core/config/index.ts';
import { describeKey, issueGroup } from '../../../src/core/describe/index.ts';
import { evaluateKindTime } from '../../../src/core/evaluate/index.ts';
import type { KindTimeInput } from '../../../src/core/evaluate/index.ts';
import {
  MODE_GAP_FACTOR,
  modesThreshold,
  passExceedance,
  passModes,
  shrunkSpread,
  tolerance,
} from '../../../src/core/stats/index.ts';
import {
  deriveThresholds,
  diffThresholds,
  formatThresholdsDiffMarkdown,
} from '../../../src/core/thresholds/index.ts';
import type { RunReport, ThresholdsEntry } from '../../../src/core/types/index.ts';
import {
  STEP_ENDPOINTS,
  STEP_TEST,
  buildReport,
  stepOutsideSpec,
  twoTimesEntry,
  usual,
} from './console-reports.ts';
import { loaded } from './evaluate-helpers.ts';
import { cfg, deriveOptions, existing, passesSpec, runReport } from './thresholds-helpers.ts';

const NORMAL = DEFAULT_CONFIG.thresholds.method;

describe('08-AC-38 groups of pass medians and the tolerance t_m (08-REQ-60)', () => {
  test('08-AC-38 passModes on the pass medians of F4 step files', () => {
    expect(MODE_GAP_FACTOR).toBe(1.5);
    expect(passModes([205, 207, 206, 245, 213], 50)).toBeNull();
    // One pass far from the others is not a mode.
    expect(passModes([4996, 4554, 8492, 4488, 4504], 50)).toBeNull();
    expect(passModes([12657, 5138, 5008, 9126, 13119], 50)).toEqual({
      groups: 2,
      low: 5073,
      high: 12657,
      max: 13119,
    });
    expect(passModes([134, 256, 229, 456, 451], 50)).toEqual({
      groups: 3,
      low: 134,
      high: 453.5,
      max: 456,
    });
    // 6 / 3 ≥ 1.5, but 3 ms < 50 ms.
    expect(passModes([3, 381, 6, 868, 867], 50)).toEqual({
      groups: 3,
      low: 4.5,
      high: 867.5,
      max: 868,
    });
    expect(passModes([200, 300], 50)).toBeNull();
    expect(passModes([100, 200, 400], 50)).toEqual({ groups: 3, low: 100, high: 400, max: 400 });
  });

  test('08-AC-38 the tolerance of a hand-edited step entry: t 0.3159, t_m 0.9220, MDC ×2.51', () => {
    const shrunk = shrunkSpread(0.02, 5, 0.1, NORMAL.shrinkWeight);
    expect(shrunk).toBe(0.0721);
    const t = tolerance(shrunk, 5, NORMAL).threshold;
    expect(t).toBe(0.3159);
    expect(passExceedance(0, 210, t, 0, NORMAL.minChangeMs).limit).toBe(288.1);
    const modes = passModes([200, 205, 470, 480, 210], NORMAL.minChangeMs);
    const tm = modesThreshold(t, 210, modes, NORMAL);
    expect(tm).toBe(0.922);
    expect(passExceedance(0, 210, tm, 0, NORMAL.minChangeMs).limit).toBe(528.1);
    expect(modesThreshold(t, 210, null, NORMAL)).toBe(t);
  });
});

/** The entry of 08-AC-38 in a file of `kind` with s0 0.1, one key, main pass median `median`. */
function twoTimesInput(kind: 'api' | 'step', median: number): KindTimeInput {
  const entry = twoTimesEntry();
  return {
    kind,
    pass: 1,
    enabled: true,
    singlePass: false,
    defaultLimit: 2000,
    typicalSpread: { frequent: { value: 0.1, keys: 5 }, rare: { value: 0.1, keys: 5 } },
    method: NORMAL,
    workers: { baseline: 1, run: 1 },
    keys: {
      key: {
        entry: { baseline: entry.baseline as never, maxMedian: null },
        pass: { pass: 1, n: 1, median },
      },
    },
  };
}

describe('09-AC-77 several modes in the evaluation (09-REQ-43, 09-REQ-48)', () => {
  test('09-AC-77 a step entry with two groups: modes, t_m, limit 528.1; the same entry of api: 288.1', () => {
    const step = evaluateKindTime(twoTimesInput('step', 520)).perKey['key'];
    expect(step?.baseline?.modes).toEqual({ groups: 2, low: 205, high: 475 });
    expect(step?.baseline?.threshold).toBe(0.922);
    expect(step?.baseline?.minDetectableChange).toBe(2.51);
    expect(step?.checks[0]).toMatchObject({ rule: 'median', limit: 528.1, passed: true });
    const api = evaluateKindTime(twoTimesInput('api', 520)).perKey['key'];
    expect(api?.baseline?.modes).toBeNull();
    expect(api?.baseline?.threshold).toBe(0.3159);
    expect(api?.checks[0]).toMatchObject({ rule: 'median', limit: 288.1, passed: false });
  });

  test('09-AC-77 describeKey().usual names the two times instead of the usual range', () => {
    const report = buildReport(stepOutsideSpec({ extraSteps: { two: twoTime() } }));
    const key = report.steps['two'];
    if (key === undefined) throw new Error('no step');
    expect(key.evaluation.baseline?.modes).toEqual({ groups: 2, low: 205, high: 475 });
    const usualText = describeKey('step', key, report, 'two').usual ?? '';
    expect(usualText).toContain(
      'usually 210 ms; in the thresholds run some passes took about 205 ms and others about 475 ms, so the limit covers the slower time; detects a slowdown of ×',
    );
    expect(usualText).not.toContain('between passes');
  });
});

function twoTime() {
  return {
    durations: [[1, 520]] as [number, number][],
    entry: twoTimesEntry(),
    tests: [STEP_TEST],
  };
}

const MESSAGE =
  'Step "Add offer" got slower (usually 4920 ms → 12900 ms), but none of the 12 endpoints called by its tests got slower: the extra time is outside requests (waiting in the test, a different path for the test data, or the page itself).';

function outside(report: RunReport): string[] {
  return report.warnings
    .filter((w) => w.code === 'EVAL_STEP_OUTSIDE_REQUESTS')
    .map((w) => w.message);
}

describe('09-AC-76 a failed step whose endpoints did not get slower (09-REQ-68)', () => {
  test('09-AC-76 one warning, the hint of the step and its note; the run still fails', () => {
    const report = buildReport(stepOutsideSpec());
    expect(outside(report)).toEqual([MESSAGE]);
    const warning = report.warnings.find((w) => w.code === 'EVAL_STEP_OUTSIDE_REQUESTS');
    if (warning === undefined) throw new Error('no warning');
    expect(issueGroup(warning, report)).toBe('action');
    // The not-confirmed endpoint does not hold it back.
    expect(report.warnings.map((w) => w.code)).toContain('EVAL_NOT_CONFIRMED');
    const step = report.steps['Add offer'];
    if (step === undefined) throw new Error('no step');
    expect(step.hints).toEqual([{ code: 'HINT_STEP_OUTSIDE_REQUESTS', params: { endpoints: 12 } }]);
    const text = describeKey('step', step, report, 'Add offer');
    expect(text.description).toMatch(/; endpoints of its tests as usual$/u);
    expect(text.notes).toContain(
      "None of the 12 endpoints called by the tests of this step got slower: the extra time is outside requests (waiting in the test, a different path for the test data, or the page itself). If the step's time depends on test data, exclude it (measure.steps.exclude) or give it a fixed limit (maxMedian with locked: true).",
    );
    expect(report.evaluation.status).toBe('failed');
    expect(step.evaluation.checks[0]?.blocking).toBe(true);
  });

  test('09-AC-76 one endpoint: "the 1 endpoint … did not get slower"', () => {
    const report = buildReport(
      stepOutsideSpec({
        breakdown: { tests: [{ ...STEP_TEST, keys: [STEP_ENDPOINTS[0] ?? ''] }] },
      }),
    );
    expect(outside(report)).toEqual([
      'Step "Add offer" got slower (usually 4920 ms → 12900 ms), but the 1 endpoint called by its tests did not get slower: the extra time is outside requests (waiting in the test, a different path for the test data, or the page itself).',
    ]);
    const note = describeKey('step', report.steps['Add offer'] as never, report).notes[0];
    expect(note).toMatch(/^The 1 endpoint called by the tests of this step did not get slower: /u);
  });

  const none: [string, Parameters<typeof stepOutsideSpec>[0], boolean?][] = [
    [
      'an endpoint of T has a confirmed median',
      { endpoint: { durations: [[20, 400]], later: [400, 400], entry: usual(100) } },
    ],
    [
      'an endpoint of T fails errors',
      { endpoint: { durations: [[20, 100]], errors: 10, entry: usual(100) } },
    ],
    [
      'the endpoints are slow as a whole (EVAL_ENVIRONMENT_SLOW)',
      { endpoints: (c) => ({ durations: [[20, c * 1.6]], entry: usual(c) }) },
    ],
    ['the step has testCount 6', { step: { testCount: 6 } }],
    [
      'T has no entry in testBreakdown and a test was omitted',
      { breakdown: { tests: [], omitted: 1 } },
    ],
    [
      'the step is muted',
      {
        step: {
          entry: { ...usual(4920), gate: 'warn', until: '2099-12-31', note: 'flaky data' },
        },
      },
    ],
    [
      'the step has an approximate baseline',
      {
        step: {
          entry: {
            baseline: { approximate: true, center: 4920, legacyMedian: 6000, smallSample: false },
          } as ThresholdsEntry,
        },
      },
    ],
    ['run.confirm is false', { config: { run: { confirm: false } } }],
  ];
  test.each(none)('09-AC-76 no warning when %s', (_name, change) => {
    const spec = stepOutsideSpec(change);
    if (change?.config !== undefined) spec.confirmations = 0;
    const report = buildReport(spec);
    expect(outside(report)).toEqual([]);
    expect(report.steps['Add offer']?.hints).toEqual([]);
  });

  test('09-AC-76 no warning in a thresholds run; a T without a breakdown entry adds nothing', () => {
    const thresholds = buildReport({ ...stepOutsideSpec(), thresholdsRun: true });
    expect(outside(thresholds)).toEqual([]);
    // A second test of the step without an entry while nothing was omitted called no endpoint.
    const report = buildReport(
      stepOutsideSpec({
        step: { tests: [STEP_TEST, { title: 'offers › other', file: 'tests/o.spec.ts', line: 3 }] },
      }),
    );
    expect(outside(report)).toEqual([MESSAGE]);
  });

  test('09-AC-76 two such steps give one console entry with one Hint and Docs', () => {
    const report = buildReport(
      stepOutsideSpec({
        extraSteps: {
          'Save offer': {
            durations: [[1, 3000]],
            later: [3100, 3050],
            entry: {
              ...usual(1000),
              source: { count: 5, successCount: 5, passes: 5, share: 0.1, workers: 3 },
            },
            tests: [STEP_TEST],
          },
        },
      }),
    );
    expect(outside(report)).toHaveLength(2);
    const text = formatSummary(report, { width: 2000, color: false });
    // In the order of 09-REQ-20: the larger exceedance first.
    expect(text).toContain(
      '⚠ EVAL_STEP_OUTSIDE_REQUESTS ×2, e.g.: Step "Save offer" got slower (usually 1000 ms → 3000 ms), but none of the 12 endpoints',
    );
    expect(text.match(/Hint: If the step's time depends/gu)).toHaveLength(1);
    expect(text.match(/troubleshooting\.md#eval_step_outside_requests/gu)).toHaveLength(1);
  });
});

/** A thresholds run of 5 passes with the steps of 10-AC-37. */
function multimodalRun(api = false): RunReport {
  const keys = {
    A: passesSpec([870, 1870, 867, 1886, 871], 1),
    B: passesSpec([205, 207, 206, 245, 213], 1),
    C: passesSpec([4996, 4554, 8492, 4488, 4504], 1),
  };
  return runReport(
    api
      ? { passes: 5, endpoints: keys }
      : { passes: 5, steps: keys, stepNormalization: '0a3f9c21d47b6e' },
  );
}

const MULTIMODAL_HINT =
  'If a step\'s time depends on test data or on waiting in the test (for example a step done only "if needed"), make it take the same path in every run, exclude it (measure.steps.exclude), or give it a fixed limit: replace its entry in the thresholds file with "maxMedian" (ms), "locked": true and a "note".';

describe('10-AC-37 THRESHOLDS_MULTIMODAL in a thresholds run (10-REQ-36)', () => {
  const config = cfg({ measure: { steps: true } });

  test('10-AC-37 one warning for step A, the file unchanged in form, the block in thresholds-diff.md', () => {
    const report = multimodalRun();
    const files = existing();
    const result = deriveThresholds(report, config, files, deriveOptions());
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const found = result.value.warnings.filter((w) => w.code === 'THRESHOLDS_MULTIMODAL');
    expect(found).toEqual([
      {
        code: 'THRESHOLDS_MULTIMODAL',
        message:
          '1 step took clearly different times in different passes of this run: "A" (about 870 ms or about 1878 ms). Its limit covers the slower time, so it detects only big slowdowns, and a measurement run that hits a time not seen here can still fail.',
        hint: MULTIMODAL_HINT,
      },
    ]);
    expect(issueGroup(found[0] as never, { ...report, warnings: found })).toBe('action');
    const stepFile = result.value.files.find((f) => f.kind === 'step');
    const entries = stepFile?.content?.entries ?? {};
    // The entry of A has the same fields as B: the check writes nothing to the file.
    expect(Object.keys(entries['A'] ?? {}).sort()).toEqual(Object.keys(entries['B'] ?? {}).sort());
    expect(JSON.stringify(stepFile?.content)).not.toContain('modes');
    if (stepFile === undefined) throw new Error('no step file');
    const diff = diffThresholds(files.step, stepFile, report, config);
    // L_eff at ×1.00 from t_m: at least ×1.1 over the slowest pass, as the usual limit of the diff.
    const limit = diff.multimodal?.[0]?.limit ?? 0;
    expect(limit).toBeGreaterThanOrEqual(1886 * 1.1);
    expect(diff.keys.find((k) => k.key === 'A')?.usual?.after?.limit).toBe(limit);
    expect(diff.multimodal).toEqual([
      { key: 'A', passMedians: [870, 1870, 867, 1886, 871], limit },
    ]);
    const md = formatThresholdsDiffMarkdown([diff], ['pw-perf-thresholds.steps.json']);
    expect(md).toContain(
      `<details>\n<summary>Steps with several usual times (1)</summary>\n\n| Step | Pass medians (ms) | Limit at ×1.00 |\n|---|---|---|\n| \`A\` | 870, 1870, 867, 1886, 871 | ${String(limit)} ms |\n\n</details>`,
    );
  });

  test('10-AC-37 no warning with A locked in the existing file or with the medians on api keys', () => {
    const locked: ThresholdsEntry = { locked: true, maxMedian: 3000, note: 'depends on data' };
    const files = existing(undefined, loaded('step', { A: locked }));
    const result = deriveThresholds(multimodalRun(), config, files, deriveOptions());
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.value.warnings.map((w) => w.code)).not.toContain('THRESHOLDS_MULTIMODAL');
    const api = deriveThresholds(multimodalRun(true), cfg(), existing(), deriveOptions());
    if (!api.ok) throw new Error(JSON.stringify(api.issues));
    expect(api.value.warnings.map((w) => w.code)).not.toContain('THRESHOLDS_MULTIMODAL');
  });

  test('10-REQ-36 more than 5 steps: 5 named, then "and N more (see thresholds-diff.md)"', () => {
    const steps = Object.fromEntries(
      Array.from({ length: 7 }, (_, i) => [
        `S${String(i)}`,
        passesSpec([100, 300, 100, 300, 100], 1),
      ]),
    );
    const report = runReport({ passes: 5, steps, stepNormalization: '0a3f9c21d47b6e' });
    const result = deriveThresholds(report, config, existing(), deriveOptions());
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const message = result.value.warnings.find((w) => w.code === 'THRESHOLDS_MULTIMODAL')?.message;
    expect(message).toBe(
      '7 steps took clearly different times in different passes of this run: "S0" (about 100 ms or about 300 ms), "S1" (about 100 ms or about 300 ms), "S2" (about 100 ms or about 300 ms), "S3" (about 100 ms or about 300 ms), "S4" (about 100 ms or about 300 ms) and 2 more (see thresholds-diff.md). Their limits cover the slower time, so they detect only big slowdowns, and a measurement run that hits a time not seen here can still fail.',
    );
  });
});
