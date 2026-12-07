import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/core/config/index.ts';
import type { ResolvedConfig } from '../../../src/core/config/index.ts';
import { baselineEvaluation } from '../../../src/core/evaluate/tolerance.ts';
import { evaluate } from './evaluate-helpers.ts';
import type { LoadedThresholds } from '../../../src/core/evaluate/index.ts';
import { stringifyStable } from '../../../src/core/format/index.ts';
import { parseThresholdsFile } from '../../../src/core/schema/index.ts';
import { sensitivityText } from '../../../src/core/types/index.ts';
import { exp } from '../../../src/core/stats/index.ts';
import { kindDerivation } from '../../../src/core/thresholds/derive.ts';
import { baselineShrunkSpread } from '../../../src/core/thresholds/entries.ts';
import {
  deriveEntry,
  deriveThresholds,
  diffThresholds,
  entrySelfConsistent,
} from '../../../src/core/thresholds/index.ts';
import type {
  DerivedThresholds,
  ThresholdsDiff,
  TypicalSpreads,
} from '../../../src/core/thresholds/index.ts';
import type {
  Baseline,
  Issue,
  Kind,
  RunReport,
  ThresholdsEntry,
  ThresholdsFile,
} from '../../../src/core/types/index.ts';

/** The measured baseline of an entry (an approximate one fails the test). */
function measured(baseline: ThresholdsEntry['baseline']): Baseline {
  if (baseline === undefined || 'approximate' in baseline) throw new Error('no measured baseline');
  return baseline;
}
import { GOLDEN_DIR } from '../../contract/golden.ts';
import { options } from './evaluate-helpers.ts';
import {
  GOLDEN_SET,
  cfg,
  deriveOptions,
  existing,
  file,
  goldenSetEndpoints,
  loadedFile,
  passesSpec,
  reportAggregate,
  runReport,
} from './thresholds-helpers.ts';
import type { ReportAggregateSpec, ReportSpec } from './thresholds-helpers.ts';

const KEY = 'GET /api/tickets';
const NORMAL = DEFAULT_CONFIG.thresholds.method;

/** Five passes of 40 samples around 120 ms. */
const STABLE = passesSpec([118, 121, 120, 123, 119]);

/** The golden set of 08-AC-29 as a thresholds run: api, 5 passes, 3 workers. */
const GOLDEN: ReportSpec = { endpoints: goldenSetEndpoints(), passes: 5, workers: 3 };

function derive(
  spec: ReportSpec,
  files: LoadedThresholds = existing(),
  config: ResolvedConfig = cfg(),
  prune = false,
): DerivedThresholds {
  const result = deriveThresholds(
    runReport({ passes: 5, ...spec }),
    config,
    files,
    deriveOptions({ prune }),
  );
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.value;
}

function refused(report: RunReport, files: LoadedThresholds = existing(), prune = false): Issue[] {
  const result = deriveThresholds(report, cfg(), files, deriveOptions({ prune }));
  if (result.ok) throw new Error('expected a refusal');
  return result.issues;
}

function content(d: DerivedThresholds, kind: Kind = 'api'): ThresholdsFile {
  const f = d.files.find((x) => x.kind === kind)?.content;
  if (f === null || f === undefined) throw new Error(`${kind} not written`);
  return f;
}

function entryOf(d: DerivedThresholds, key = KEY, kind: Kind = 'api'): ThresholdsEntry {
  const e = content(d, kind).entries[key];
  if (e === undefined) throw new Error(`no entry ${key}`);
  return e;
}

/** The diff of the api file of a derivation from `spec` over `files` (10, chapter 9). */
function diffOf(
  spec: ReportSpec,
  d: DerivedThresholds,
  files: LoadedThresholds = existing(),
  kind: Kind = 'api',
): ThresholdsDiff {
  const after = d.files.find((f) => f.kind === kind);
  if (after === undefined) throw new Error(`${kind} not derived`);
  return diffThresholds(files[kind], after, runReport({ passes: 5, ...spec }), cfg());
}

function codes(d: DerivedThresholds): string[] {
  return d.warnings.map((w) => w.code);
}

/** A generated entry with the given baseline values (5 passes, frequent by default). */
function generatedEntry(
  center: number,
  spread: number | null = 0.02,
  more: Partial<Baseline> = {},
): ThresholdsEntry {
  const k = more.seenInPasses ?? 5;
  return {
    baseline: {
      center,
      passMedians: Array.from({ length: Math.min(k, 20) }, () => center) as Baseline['passMedians'],
      seenInPasses: k,
      samples: 200,
      class: 'frequent',
      spread: k === 1 ? null : spread,
      ...more,
    },
    maxErrorRate: 0.05,
    maxNonSuccessRate: 0.05,
  };
}

/** The entry derived for `spec` alone (first derivation). */
function freshEntry(spec: ReportAggregateSpec, key = KEY): ThresholdsEntry {
  return entryOf(derive({ endpoints: { [key]: spec } }), key);
}

/** L_eff of a baseline at F = 1 (09-REQ-41): max(c × exp(t), c + minChangeMs), up to 0.1 ms. */
function effectiveLimit(baseline: Baseline, typical: TypicalSpreads | null): number {
  const { threshold } = baselineEvaluation(baseline, typical, NORMAL, 'api');
  const raw = Math.max(baseline.center * exp(threshold), baseline.center + NORMAL.minChangeMs);
  return Math.ceil(Math.round(raw * 1e6) / 1e5) / 10;
}

describe('the baseline of the thresholds file (10, chapter 5)', () => {
  test('10-AC-27 10-AC-01 the golden set of 08-AC-29 gives the baselines of its table, the typical spread of 5.1 and a v4 file', () => {
    const spec: ReportSpec = {
      ...GOLDEN,
      endpoints: { ...GOLDEN.endpoints, 'GET /api/notes/does-not-exist': { other: 5 } },
    };
    const d = derive(spec);
    const api = content(d);
    expect(api.schemaVersion).toBe(4);
    expect(api.typicalSpread).toEqual(GOLDEN_SET.typicalSpread);
    expect(api.typicalSpread).toEqual({
      frequent: { value: 0.0257, keys: 3 },
      rare: { value: 0.0813, keys: 3 },
    });
    expect(Object.keys(api.entries).sort()).toEqual(Object.keys(GOLDEN_SET.baselines).sort());
    for (const [key, expected] of Object.entries(GOLDEN_SET.baselines)) {
      const entry = api.entries[key];
      expect(entry?.baseline, key).toEqual({
        center: expected.center,
        passMedians: expected.passMedians,
        seenInPasses: expected.seenInPasses,
        samples: expected.samples,
        class: expected.class,
        spread: expected.spread,
      });
      expect(entry?.maxErrorRate, key).toBe(0.05);
      expect(entry?.maxNonSuccessRate, key).toBe(0.05);
      for (const removed of ['t', 'median', 'percentile', 'p99', 'minApdex', 'maxWilson']) {
        expect(entry, `${key} ${removed}`).not.toHaveProperty(removed);
      }
    }
    expect(api.entries['POST /api/export']?.baseline).toMatchObject({
      spread: null,
      passMedians: [1500],
    });
    expect(api.generated?.workers).toBe(3);
    expect(api.generated?.sourcePasses).toBe(5);
    expect(api.generated?.derivation).toEqual({
      preset: 'normal',
      frequentMinSamplesPerPass: 3,
      fallbackSpread: 0.2,
      margins: {
        errors: { factor: 1.5, add: 0.02, min: 0.05 },
        nonSuccess: { factor: 1.5, add: 0.02, min: 0.05 },
      },
    });
    expect(api.generated).not.toHaveProperty('evaluatedPercentile');
    expect(
      diffOf(spec, d)
        .keys.filter((k) => k.category === 'skipped')
        .map((k) => k.key),
    ).toEqual(['GET /api/notes/does-not-exist']);
    expect(parseThresholdsFile(stringifyStable(api), 'x', 'api').ok).toBe(true);
  });

  test('10-AC-01 a key with N = 12 and one error 500 gets maxErrorRate 0.145', () => {
    const entry = freshEntry({ durations: [[11, 2600]], errors: 1 });
    expect(entry.maxErrorRate).toBe(0.145);
    expect(entry.maxNonSuccessRate).toBe(0.145);
  });

  test('10-AC-04 every derived entry has a consistent baseline and ratios at most 1', () => {
    const endpoints: Record<string, ReportAggregateSpec> = {
      ...goldenSetEndpoints(),
      'GET /api/only-errors': { durations: [[1, 100]], errors: 300 },
      'GET /api/one-pass': { durations: [[3, 80]], perPass: [[4, 3, 80]] },
      'GET /api/long': passesSpec(
        Array.from({ length: 25 }, (_, i) => 100 + i),
        2,
      ),
    };
    const api = content(derive({ endpoints, passes: 25 }));
    for (const [key, entry] of Object.entries(api.entries)) {
      const b = entry.baseline;
      if (b === undefined || 'approximate' in b) throw new Error(key);
      expect(b.seenInPasses, key).toBeGreaterThanOrEqual(1);
      expect(b.samples, key).toBeGreaterThanOrEqual(b.seenInPasses);
      expect(b.passMedians.length, key).toBe(Math.min(b.seenInPasses, 20));
      expect(b.spread === null, key).toBe(b.seenInPasses === 1);
      expect(entry.maxErrorRate ?? 0, key).toBeLessThanOrEqual(1);
      expect(entry.maxNonSuccessRate ?? 0, key).toBeLessThanOrEqual(1);
    }
    expect(measured(api.entries['GET /api/long']?.baseline).seenInPasses).toBe(25);
    expect(api.entries['GET /api/only-errors']?.maxErrorRate).toBe(1);
  });
});

describe('self-consistency (10-REQ-05)', () => {
  test('10-AC-03 every pass median of the golden set is within L_eff of its own baseline at F = 1', () => {
    const api = content(derive(GOLDEN));
    let checked = 0;
    for (const [key, passes] of Object.entries(GOLDEN_SET.thresholdsRun)) {
      const baseline = api.entries[key]?.baseline;
      if (baseline === undefined || 'approximate' in baseline) throw new Error(key);
      const limit = effectiveLimit(baseline, api.typicalSpread ?? null);
      for (const median of GOLDEN_SET.baselines[key]?.passMedians ?? []) {
        expect(median, `${key} (${String(passes.length)} passes)`).toBeLessThanOrEqual(limit);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  test('10-AC-03 evaluating every golden report with its derived thresholds violates no errors or nonSuccess rule', () => {
    const allOn = cfg({
      thresholds: { method: { minSamples: 1 } },
    });
    let evaluated = 0;
    for (const { name, report } of goldenReports()) {
      const derivation = kindDerivation(report, 'api', NORMAL);
      for (const config of [cfg(), allOn]) {
        const entries: Record<string, ThresholdsEntry> = {};
        for (const [key, baseline] of Object.entries(derivation.baselines)) {
          const stats = report.endpoints[key];
          if (stats === undefined) continue;
          const entry = deriveEntry(baseline, stats, 'api', config);
          entries[key] = entry;
          expect(entrySelfConsistent(entry, stats, 'api', config), `${name} ${key}`).toBe(true);
        }
        const evaluation = evaluate(
          { endpoints: report.endpoints },
          existing(file('api', entries, undefined, derivation.typicalSpread)),
          config,
          options(),
        );
        for (const [key, e] of Object.entries(evaluation.perKey.api)) {
          if (entries[key] === undefined) continue;
          const failed = e.checks.filter(
            (c) => !c.passed && (c.rule === 'errors' || c.rule === 'nonSuccess'),
          );
          expect(failed, `${name} ${key}`).toEqual([]);
          evaluated += e.checks.length;
        }
      }
    }
    expect(evaluated).toBeGreaterThan(0);
  });

  test('entrySelfConsistent checks the errors limit even below minSamples', () => {
    const stats = reportAggregate({ durations: [[3, 300]], errors: 2 });
    expect(entrySelfConsistent({ maxErrorRate: 0.05 }, stats, 'api', cfg())).toBe(false);
    expect(entrySelfConsistent({ maxErrorRate: 0.9 }, stats, 'api', cfg())).toBe(true);
  });
});

/** Golden run reports, derive inputs and random reports (10-AC-03). */
function goldenReports(): { name: string; report: RunReport }[] {
  const dir = join(GOLDEN_DIR, 'run-report', 'valid');
  const reports = readdirSync(dir)
    .sort()
    .map((f) => ({
      name: f,
      report: (JSON.parse(readFileSync(join(dir, f), 'utf8')) as { input: RunReport }).input,
    }));
  const deriveDir = join(GOLDEN_DIR, 'derive');
  const derived = readdirSync(deriveDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({
      name: f,
      report: runReport(
        (JSON.parse(readFileSync(join(deriveDir, f), 'utf8')) as { input: { report: ReportSpec } })
          .input.report,
      ),
    }));
  const random = Array.from({ length: 30 }, (_, i) => ({
    name: `random-${String(i + 1)}`,
    report: runReport({
      endpoints: { a: randomSpec(i + 1), b: randomSpec(i + 101), c: randomSpec(i + 201) },
    }),
  }));
  return [...reports, ...derived, ...random];
}

/** Deterministic pseudo-random aggregates (LCG) with errors and other non-successes. */
function randomSpec(seed: number): ReportAggregateSpec {
  let x = seed;
  const next = (): number => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
  const n = 5 + Math.floor(next() * 300);
  const base = 1 + next() * 3000;
  const durations: [number, number][] = Array.from({ length: n }, () => [
    1,
    Math.round(base * (1 + next() * next()) * 10) / 10,
  ]);
  return {
    durations,
    errors: Math.floor(next() * n * 0.3),
    other: Math.floor(next() * n * 0.2),
  };
}

describe('deriveThresholds (10, chapters 6–8)', () => {
  const SPEC: ReportSpec = { endpoints: { [KEY]: STABLE } };

  test('first derivation adds every key with an evaluated sample and writes the generated block', () => {
    const d = derive({
      endpoints: { [KEY]: STABLE, 'GET /api/once': { durations: [[1, 100]] } },
      workers: 2,
      projects: [
        { name: 'webkit', role: 'measured', browserName: 'webkit', repeatEach: 10, retries: 0 },
        { name: 'chromium', role: 'measured', browserName: 'chromium', repeatEach: 10, retries: 0 },
        { name: 'setup', role: 'dependency', browserName: 'firefox', repeatEach: 1, retries: 0 },
      ],
    });
    expect(d.files.map((f) => [f.kind, f.changed])).toEqual([['api', true]]);
    const api = content(d);
    expect(Object.keys(api.entries)).toEqual(['GET /api/once', KEY]);
    expect(api.entries['GET /api/once']?.baseline).toEqual({
      center: 100,
      passMedians: [100],
      seenInPasses: 1,
      samples: 1,
      class: 'rare',
      spread: null,
    });
    expect(api.generated?.browsers).toEqual(['chromium', 'webkit']);
    expect(api.generated?.workers).toBe(2);
    expect(api.generated?.shards).toBe(1);
    expect(parseThresholdsFile(stringifyStable(api), 'x', 'api').ok).toBe(true);
  });

  test('10-AC-02 deriving twice from the same report gives identical bytes and changes no file', () => {
    const first = derive(SPEC);
    const files = existing(loadedFile(content(first)));
    const second = derive(SPEC, files);
    const again = derive(SPEC, files);
    expect(stringifyStable(second)).toBe(stringifyStable(again));
    expect(second.files.find((f) => f.kind === 'api')?.changed).toBe(false);
    expect(stringifyStable(content(second))).toBe(stringifyStable(content(first)));
  });

  test('10-AC-05 locked and manual entries are byte-identical before and after, also with --prune', () => {
    const entries: Record<string, ThresholdsEntry> = {
      [KEY]: { ...generatedEntry(50), locked: true, note: 'hand-tuned' },
      'GET /api/manual': { maxMedian: 3000 },
      'GET /api/muted-only': { gate: 'warn', note: 'flaky backend', until: '2026-12-31' },
      'GET /api/locked-unseen': { locked: true, maxMedian: 100 },
    };
    for (const prune of [false, true]) {
      const d = derive(
        { endpoints: { [KEY]: STABLE, 'GET /api/manual': STABLE, 'GET /api/muted-only': STABLE } },
        existing(file('api', structuredClone(entries))),
        cfg(),
        prune,
      );
      for (const [key, entry] of Object.entries(entries)) {
        expect(stringifyStable(entryOf(d, key))).toBe(stringifyStable(entry));
      }
    }
  });

  test('10-AC-06 without --prune no entry disappears; with --prune only unlocked unseen entries with a baseline do', () => {
    const entries: Record<string, ThresholdsEntry> = {
      [KEY]: generatedEntry(120),
      'GET /api/unseen': generatedEntry(120),
      'GET /api/unseen-locked': { locked: true, maxMedian: 100 },
      'GET /api/unseen-manual': { maxMedian: 100 },
      'GET /api/failing': generatedEntry(120),
    };
    const spec: ReportSpec = { endpoints: { [KEY]: STABLE, 'GET /api/failing': { errors: 2 } } };
    const kept = derive(spec, existing(file('api', structuredClone(entries))));
    expect(Object.keys(content(kept).entries).sort()).toEqual(Object.keys(entries).sort());
    const pruned = derive(spec, existing(file('api', structuredClone(entries))), cfg(), true);
    expect(Object.keys(content(pruned).entries).sort()).toEqual(
      Object.keys(entries)
        .filter((k) => k !== 'GET /api/unseen')
        .sort(),
    );
  });

  test('10-AC-07 a report without aggregates gives THRESHOLDS_EMPTY_REPORT and nothing to write', () => {
    expect(refused(runReport()).map((i) => i.code)).toEqual(['THRESHOLDS_EMPTY_REPORT']);
  });

  test('a report without any key with an evaluated sample gives THRESHOLDS_NOTHING_TO_DERIVE', () => {
    const report = runReport({ endpoints: { a: { other: 4 }, b: { errors: 20 } } });
    expect(refused(report).map((i) => i.code)).toEqual(['THRESHOLDS_NOTHING_TO_DERIVE']);
  });

  test('10-AC-11 an interrupted, timed out or tool-error source gives THRESHOLDS_SOURCE_INCOMPLETE, also with --prune', () => {
    const cases: ReportSpec[] = [
      { ...SPEC, tests: { status: 'interrupted' } },
      { ...SPEC, tests: { status: 'timedout' } },
      {
        ...SPEC,
        toolErrors: [
          { code: 'RUN_INCOMPLETE', message: 'x' },
          { code: 'RUN_INCOMPLETE', message: 'y' },
        ],
      },
    ];
    for (const spec of cases) {
      for (const prune of [false, true]) {
        const issues = refused(
          runReport(spec),
          existing(file('api', { old: { maxMedian: 1 } })),
          prune,
        );
        expect(issues.map((i) => i.code)).toEqual(['THRESHOLDS_SOURCE_INCOMPLETE']);
      }
    }
    expect(refused(runReport(cases[2]))[0]?.message).toContain('tool errors: RUN_INCOMPLETE)');
    expect(refused(runReport(cases[0]))[0]?.message).toContain('tests interrupted');
  });

  test('10-AC-39 fewer than 3 measured passes give THRESHOLDS_SOURCE_INCOMPLETE, also with --prune', () => {
    const lost = (completed: number, failed: number[]): RunReport => ({
      ...runReport(SPEC),
      passes: { planned: 5, completed, failed },
    });
    for (const prune of [false, true]) {
      const issues = refused(
        lost(2, [1, 4, 5]),
        existing(file('api', { old: { maxMedian: 1 } })),
        prune,
      );
      expect(issues).toEqual([
        {
          code: 'THRESHOLDS_SOURCE_INCOMPLETE',
          message:
            'Only 2 of 5 passes were measured (passes 1, 4 and 5 were not: see the warnings); at least 3 are needed to learn how much timings vary between passes. No thresholds file was written.',
          hint: 'Fix the cause given for these passes, then run the thresholds run again.',
        },
      ]);
    }
    const none = { ...lost(0, [1, 2, 3, 4, 5]), endpoints: {} };
    expect(refused(none)[0]?.message).toMatch(/^No pass of 5 was measured \(see the warnings\); /u);
    const three = deriveThresholds(lost(3, [1, 4]), cfg(), existing(), deriveOptions({}));
    if (!three.ok) throw new Error(JSON.stringify(three.issues));
    expect(content(three.value).generated?.sourcePasses).toBe(3);
  });

  test('10-AC-40 the measured passes are checked before the tool errors of the source', () => {
    // A failed setup in every pass: TESTS_FAILED_TOO_MANY in the source (D-85).
    const none: RunReport = {
      ...runReport(SPEC),
      endpoints: {},
      passes: { planned: 5, completed: 0, failed: [1, 2, 3, 4, 5] },
      toolErrors: [{ code: 'TESTS_FAILED_TOO_MANY', message: '5 of 5 failed', hint: 'fix' }],
    };
    const issues = refused(none);
    expect(issues.map((i) => i.code)).toEqual(['THRESHOLDS_SOURCE_INCOMPLETE']);
    expect(issues[0]?.message).toMatch(/^No pass of 5 was measured \(see the warnings\); /u);
  });

  test('an invalid existing thresholds file stops the derivation of every kind with its schema code', () => {
    const files = existing({
      status: 'invalid',
      kind: 'api',
      path: 'pw-perf-thresholds.json',
      issues: [
        {
          code: 'SCHEMA_INVALID_JSON',
          source: 'pw-perf-thresholds.json',
          message: 'bad',
          problems: [],
        },
      ],
    });
    expect(refused(runReport(SPEC), files).map((i) => i.code)).toEqual(['SCHEMA_INVALID_JSON']);
  });

  describe('10-AC-08 rules of 10-REQ-07 for both update modes', () => {
    const far = generatedEntry(1000);
    const entries: Record<string, ThresholdsEntry> = {
      locked: { ...far, locked: true, note: 'n' },
      manual: { maxMedian: 1000 },
      complete: far,
      'no-sample': far,
      unseen: far,
      'unseen-locked': { ...far, locked: true },
    };
    const spec: ReportSpec = {
      endpoints: {
        locked: STABLE,
        manual: STABLE,
        complete: STABLE,
        new: STABLE,
        'no-sample': { errors: 4 },
        'new-no-sample': { other: 4 },
      },
    };
    for (const update of ['all', 'new-only'] as const) {
      test(`update: ${update}`, () => {
        const fresh = freshEntry(STABLE, 'new');
        const expected: Record<string, ThresholdsEntry | undefined> = {
          ...entries,
          ...(update === 'all' ? { complete: { ...fresh, source: expect.anything() } } : {}),
          new: { ...fresh, source: expect.anything() },
          'new-no-sample': undefined,
        };
        const d = derive(
          spec,
          existing(file('api', structuredClone(entries))),
          cfg({ thresholds: { update } }),
        );
        const result = content(d).entries;
        for (const [key, entry] of Object.entries(expected)) {
          expect(result[key], key).toEqual(entry);
        }
        const pruned = derive(
          spec,
          existing(file('api', structuredClone(entries))),
          cfg({ thresholds: { update } }),
          true,
        );
        expect(content(pruned).entries['unseen']).toBeUndefined();
        expect(content(pruned).entries['unseen-locked']).toEqual(entries['unseen-locked']);
      });
    }
  });

  test('10-AC-10 centers 5% off keep the entries and the file, also with other pass medians and samples; 15% replaces the whole entry', () => {
    const scaled = (f: number, n = 40): ReportAggregateSpec =>
      passesSpec(
        [1000, 1020, 990, 1010, 1005].map((m) => Math.round(m * f)),
        n,
      );
    const previous = derive({ endpoints: { [KEY]: scaled(1) } });
    const files = existing(loadedFile(content(previous)));
    const close = derive({ endpoints: { [KEY]: scaled(1.05, 44) }, runId: 'run-2' }, files);
    expect(close.files[0]?.changed).toBe(false);
    expect(content(close)).toEqual(content(previous));

    const replaced = derive({ endpoints: { [KEY]: scaled(1.15) }, runId: 'run-2' }, files);
    expect(replaced.files[0]?.changed).toBe(true);
    expect(entryOf(replaced)).toEqual(freshEntry(scaled(1.15)));
  });

  test('10-AC-13 a report of another run with all entries within hysteresis does not write the file', () => {
    const previous = derive(SPEC);
    const files = existing(loadedFile(content(previous)));
    const next = derive(
      {
        endpoints: { [KEY]: passesSpec([119, 122, 121, 124, 118]) },
        runId: 'run-9',
        startedAt: '2026-11-19T10:00:00.000Z',
      },
      files,
    );
    expect(next.files[0]?.changed).toBe(false);
    expect(content(next).generated?.sourceRunId).toBe('run-1');
  });

  test('10-AC-16 another host or Playwright minor writes the file with a new generated block; another patch does not', () => {
    const previous = derive(SPEC);
    const files = existing(loadedFile(content(previous)));
    const host = derive({ ...SPEC, runId: 'run-2', host: { cpuModel: 'Other CPU' } }, files);
    expect(host.files[0]?.changed).toBe(true);
    expect(content(host).generated?.host.cpuModel).toBe('Other CPU');
    expect(content(host).generated?.sourceRunId).toBe('run-2');
    expect(content(host).entries).toEqual(content(previous).entries);
    expect(codes(host)).toContain('THRESHOLDS_SOURCE_MISMATCH');

    const minor = derive({ ...SPEC, playwrightVersion: '1.58.0' }, files);
    expect(minor.files[0]?.changed).toBe(true);
    expect(content(minor).generated?.playwrightVersion).toBe('1.58.0');

    const patch = derive({ ...SPEC, runId: 'run-3', playwrightVersion: '1.57.3' }, files);
    expect(patch.files[0]?.changed).toBe(false);
    expect(content(patch).generated?.playwrightVersion).toBe('1.57.0');
    expect(codes(patch)).not.toContain('THRESHOLDS_SOURCE_MISMATCH');
  });

  test('the file is written when env, preset, browsers, normalization, workers, shards or format version changed', () => {
    const previous = content(derive(SPEC));
    const variants: [string, () => DerivedThresholds][] = [
      [
        'env',
        () => {
          const r = deriveThresholds(
            runReport({ ...SPEC, passes: 5, env: 'qa' }),
            cfg(),
            existing(loadedFile(previous)),
            deriveOptions({ env: 'qa' }),
          );
          if (!r.ok) throw new Error('refused');
          return r.value;
        },
      ],
      [
        'preset',
        () =>
          derive(SPEC, existing(loadedFile(previous)), cfg({ thresholds: { preset: 'strict' } })),
      ],
      [
        'browsers',
        () =>
          derive(
            {
              ...SPEC,
              projects: [
                { name: 'f', role: 'measured', browserName: 'firefox', repeatEach: 10, retries: 0 },
              ],
            },
            existing(loadedFile(previous)),
          ),
      ],
      [
        'normalization',
        () => derive({ ...SPEC, normalization: 'ffffffffffffff' }, existing(loadedFile(previous))),
      ],
      ['workers', () => derive({ ...SPEC, workers: 4 }, existing(loadedFile(previous)))],
      ['shards', () => derive({ ...SPEC, shards: 2 }, existing(loadedFile(previous)))],
      ['migrated', () => derive(SPEC, existing(loadedFile(previous, 3)))],
    ];
    for (const [name, run] of variants) {
      expect(run().files[0]?.changed, name).toBe(true);
    }
    expect(content(variants[4]?.[1]() as DerivedThresholds).generated?.workers).toBe(4);
    expect(content(variants[5]?.[1]() as DerivedThresholds).generated?.shards).toBe(2);
  });

  test('10-AC-18 a recomputed entry keeps gate, note, until and maxMedian byte for byte', () => {
    const old: ThresholdsEntry = {
      ...generatedEntry(500),
      maxMedian: 900,
      gate: 'warn',
      note: 'Backend team is on it — ticket #12',
      until: '2026-11-01',
    };
    const entry = entryOf(derive(SPEC, existing(file('api', { [KEY]: old }))));
    expect(entry).toEqual({
      ...freshEntry(STABLE),
      maxMedian: 900,
      gate: 'warn',
      note: old.note,
      until: '2026-11-01',
    });
  });

  test('warnings of the source: env mismatch, failed tests, test mode, manual file', () => {
    const report = runReport({
      ...SPEC,
      passes: 5,
      env: 'staging',
      mode: 'test',
      tests: { unexpected: 2 },
    });
    const r = deriveThresholds(
      report,
      cfg(),
      existing(file('api', { 'GET /api/hand-written': { maxMedian: 500 } }, null)),
      deriveOptions({ env: 'qa' }),
    );
    if (!r.ok) throw new Error('refused');
    expect(r.value.warnings.map((w) => w.code)).toEqual([
      'THRESHOLDS_ENV_MISMATCH',
      'THRESHOLDS_SOURCE_TESTS_FAILED',
      'THRESHOLDS_SOURCE_TEST_MODE',
      'THRESHOLDS_MANUAL_FILE',
    ]);
    expect(r.value.files[0]?.content?.generated?.env).toBe('qa');
    expect(r.value.files[0]?.changed).toBe(true);
  });

  test('08-AC-37 10-AC-40 THRESHOLDS_SOURCE_TESTS_FAILED names the tests that failed only in later passes', () => {
    const report = runReport({ ...SPEC, passes: 3, tests: { unexpected: 2 } });
    const r = deriveThresholds(report, cfg(), existing(), {
      ...deriveOptions(),
      failedInLaterPasses: [{ file: 'tests/orders.spec.ts', title: 'orders › lists orders' }],
    });
    if (!r.ok) throw new Error('refused');
    const warning = r.value.warnings.find((w) => w.code === 'THRESHOLDS_SOURCE_TESTS_FAILED');
    expect(warning?.message).toBe(
      'The source report has 2 failed test executions; samples of failed tests may raise the thresholds. 1 test passed in pass 1 but failed in later passes of the thresholds run; its samples from those passes are not used for the usual time: tests/orders.spec.ts › orders › lists orders.',
    );
    expect(warning?.hint).toMatch(/prepares the test data/u);
  });

  test('10-AC-17 a center 60% higher gives one THRESHOLDS_LOOSENED_MUCH with the entry count; 40% does not', () => {
    const at = (factor: number): DerivedThresholds => {
      const old = generatedEntry(Math.round(120 / factor), 0.016);
      return derive(
        { endpoints: { a: STABLE, b: STABLE } },
        existing(file('api', { a: old, b: old })),
      );
    };
    const much = at(1.6);
    expect(codes(much)).toEqual(['THRESHOLDS_LOOSENED_MUCH']);
    expect(much.warnings[0]?.message).toMatch(
      /^2 entries have a usual time that grew by more than 50%/u,
    );
    expect(codes(at(1.4))).toEqual([]);
  });
});

describe('typical spread, spread hysteresis and sensitivity (10-REQ-18, 10-REQ-28, 10-REQ-29)', () => {
  /** Three anchor keys that fix the typical spread of the frequent class. */
  const ANCHORS: Record<string, ReportAggregateSpec> = {
    'GET /api/a1': passesSpec([100, 102, 98, 101, 99]),
    'GET /api/a2': passesSpec([100, 102, 98, 101, 99]),
    'GET /api/a3': passesSpec([100, 102, 98, 101, 99]),
  };
  /** Five passes around 1000 ms with a wider spread. */
  const WIDE = passesSpec([1000, 1080, 930, 1040, 960]);

  /** The old entry whose shrunk spread is the fresh one divided by `growth`. */
  function oldWithShrunkGrowth(growth: number): ThresholdsEntry {
    const d = derive({ endpoints: { ...ANCHORS, [KEY]: WIDE } });
    const typical = content(d).typicalSpread ?? null;
    const fresh = entryOf(d);
    const b = fresh.baseline as Baseline;
    const s0 = typical?.frequent.value ?? 0;
    const target = baselineShrunkSpread(b, typical, NORMAL) / growth;
    // s′² = ((K − 1)s² + ν s0²) / (K − 1 + ν) with K = 5, ν = 4.
    const spread = Math.sqrt((8 * target * target - 4 * s0 * s0) / 4);
    return { ...fresh, baseline: { ...b, spread: Math.round(spread * 1e4) / 1e4 } };
  }

  test('10-AC-28 a shrunk spread 30% higher replaces the whole entry; 20% does not', () => {
    for (const [growth, kept] of [
      [1.3, false],
      [1.2, true],
    ] as const) {
      const old = oldWithShrunkGrowth(growth);
      const previous = derive({ endpoints: { ...ANCHORS, [KEY]: WIDE } });
      const files = content(previous);
      files.entries[KEY] = old;
      const d = derive({ endpoints: { ...ANCHORS, [KEY]: WIDE } }, existing(loadedFile(files)));
      expect(stringifyStable(entryOf(d)) === stringifyStable(old), String(growth)).toBe(kept);
    }
  });

  test('10-AC-28 a change of class (samples 15 → 14 at 5 passes) replaces the entry', () => {
    const frequent = passesSpec([500, 505, 495, 502, 498], 3);
    const previous = derive({ endpoints: { ...ANCHORS, [KEY]: frequent } });
    expect(measured(entryOf(previous).baseline).class).toBe('frequent');
    const rare: ReportAggregateSpec = {
      ...frequent,
      durations: [[14, 500]],
      perPass: [
        [1, 2, 500],
        [2, 3, 505],
        [3, 3, 495],
        [4, 3, 502],
        [5, 3, 498],
      ],
    };
    const d = derive(
      { endpoints: { ...ANCHORS, [KEY]: rare } },
      existing(loadedFile(content(previous))),
    );
    expect(measured(entryOf(d).baseline).class).toBe('rare');
    expect(measured(entryOf(d).baseline).samples).toBe(14);
  });

  test('10-AC-28 a typical spread 20% off stays old, 30% off is new; update: new-only keeps it', () => {
    const previous = content(derive({ endpoints: ANCHORS }));
    const value = previous.typicalSpread?.frequent.value ?? 0;
    const at = (factor: number, update: 'all' | 'new-only' = 'all'): ThresholdsFile => {
      const file4 = structuredClone(previous);
      if (file4.typicalSpread !== null && file4.typicalSpread !== undefined) {
        file4.typicalSpread.frequent.value = Math.round((value / factor) * 1e4) / 1e4;
      }
      return content(
        derive(
          { endpoints: ANCHORS },
          existing(loadedFile(file4)),
          cfg({ thresholds: { update } }),
        ),
      );
    };
    const old20 = Math.round((value / 1.2) * 1e4) / 1e4;
    expect(at(1.2).typicalSpread?.frequent.value).toBe(old20);
    expect(at(1.3).typicalSpread?.frequent.value).toBe(value);
    const old30 = Math.round((value / 1.3) * 1e4) / 1e4;
    expect(at(1.3, 'new-only').typicalSpread?.frequent.value).toBe(old30);
  });

  test('10-AC-28 an entry with a manual maxMedian and note keeps both after replacement', () => {
    const old: ThresholdsEntry = { ...generatedEntry(300), maxMedian: 800, note: 'SLA' };
    const entry = entryOf(
      derive({ endpoints: { [KEY]: STABLE } }, existing(file('api', { [KEY]: old }))),
    );
    expect(entry.baseline?.center).toBe(120);
    expect(entry.maxMedian).toBe(800);
    expect(entry.note).toBe('SLA');
  });

  test('10-AC-29 the golden set has 2 of 7 entries with an MDC ≥ 2 (1 fast) and no THRESHOLDS_LOW_SENSITIVITY', () => {
    const d = derive(GOLDEN);
    const diff = diffOf(GOLDEN, d);
    expect(diff.sensitivity).toEqual({
      withBaseline: 7,
      lowSensitivity: 2,
      lowSensitivityFast: 1,
      seenOnce: 1,
      factor: 2,
      minChangeMs: 50,
    });
    expect(sensitivityText(diff)).toBe(
      'Sensitivity: 2 of 7 endpoints detect only a slowdown of ×2 or more, 1 of them because it takes 50 ms or less; 1 was seen in one pass only.',
    );
    expect(codes(d)).not.toContain('THRESHOLDS_LOW_SENSITIVITY');
  });

  test('10-AC-29 4 of 7 entries with an MDC ≥ 2 give THRESHOLDS_LOW_SENSITIVITY with the pass count', () => {
    const endpoints = goldenSetEndpoints();
    // Two rare keys become noisy: the typical rare spread grows and every rare entry
    // (GET /api/reports/:id, POST /api/export and these two) has an MDC ≥ 2.
    for (const key of ['POST /api/invoices', 'GET /api/users/:id']) {
      endpoints[key] = passesSpec([100, 160, 70, 130, 210], 1);
    }
    const d = derive({ endpoints, passes: 5 });
    // 4 noisy entries and the fast GET /api/ping (D-85): the warning counts the noisy ones.
    expect(diffOf({ endpoints, passes: 5 }, d).sensitivity).toMatchObject({
      lowSensitivity: 5,
      lowSensitivityFast: 1,
    });
    const warning = d.warnings.find((w) => w.code === 'THRESHOLDS_LOW_SENSITIVITY');
    expect(warning).toBeDefined();
    expect(warning?.message).toMatch(/^4 of 7 endpoints detect only a slowdown of ×2 or more/u);
    expect(warning?.hint).toContain('run.passes.thresholds, now 5');
  });

  /** `n` noisy keys called once per pass: every one detects only ×2 or more. */
  const noisy = (n: number, prefix: string): Record<string, ReportAggregateSpec> =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [
        `${prefix} ${String(i + 1)}`,
        passesSpec(
          [100, 160, 70, 130, 210].map((m) => m * (1 + i / 10)),
          1,
        ),
      ]),
    );

  test('10-AC-42 6 noisy step entries: the Sensitivity line as before, no THRESHOLDS_LOW_SENSITIVITY; 20 warn', () => {
    const steps6 = { endpoints: { [KEY]: STABLE }, steps: noisy(6, 'step'), passes: 5 };
    const six = derive(steps6);
    expect(sensitivityText(diffOf(steps6, six, existing(), 'step'))).toBe(
      'Sensitivity: 6 of 6 steps detect only a slowdown of ×2 or more.',
    );
    expect(codes(six)).not.toContain('THRESHOLDS_LOW_SENSITIVITY');
    const steps20 = { endpoints: { [KEY]: STABLE }, steps: noisy(20, 'step'), passes: 5 };
    const twenty = derive(steps20);
    expect(diffOf(steps20, twenty, existing(), 'step').sensitivity).toMatchObject({
      withBaseline: 20,
      lowSensitivity: 20,
      lowSensitivityFast: 0,
    });
    expect(twenty.warnings.find((w) => w.code === 'THRESHOLDS_LOW_SENSITIVITY')?.message).toMatch(
      /^20 of 20 steps detect only a slowdown of ×2 or more/u,
    );
  });

  test('10-AC-42 4 noisy endpoint entries: no warning; 5: 5 of 5 endpoints', () => {
    const four = derive({ endpoints: noisy(4, 'GET /api/n'), passes: 5 });
    expect(codes(four)).not.toContain('THRESHOLDS_LOW_SENSITIVITY');
    const five = derive({ endpoints: noisy(5, 'GET /api/n'), passes: 5 });
    expect(five.warnings.find((w) => w.code === 'THRESHOLDS_LOW_SENSITIVITY')?.message).toMatch(
      /^5 of 5 endpoints detect only a slowdown of ×2 or more/u,
    );
  });
});

describe('step files (10-REQ-22)', () => {
  test('10-AC-19 golden step aggregates give pw-perf-thresholds.steps.json with step baselines and its own typical spread', () => {
    const d = derive({
      endpoints: { [KEY]: STABLE },
      steps: goldenSetEndpoints(),
      stepNormalization: 'abcdef0123456789',
    });
    const step = content(d, 'step');
    expect(step.kind).toBe('step');
    expect(step.typicalSpread).toEqual(GOLDEN_SET.typicalSpread);
    expect(content(d, 'api').typicalSpread?.frequent).toEqual({ value: 0.016, keys: 1 });
    expect(step.generated?.normalization).toBe('abcdef0123456789');
    expect(step.entries['GET /api/ping']?.baseline?.center).toBe(30);
    expect(step.entries['GET /api/ping']).not.toHaveProperty('maxNonSuccessRate');

    const stepFile = loadedFile(step);
    const none = derive({ endpoints: { [KEY]: STABLE }, steps: {} }, existing(undefined, stepFile));
    const after = none.files.find((f) => f.kind === 'step');
    expect(after === undefined || !after.changed).toBe(true);
  });

  test('10-AC-22 empty api and step files are written like a first derivation', () => {
    const emptyApi = file('api', {}, null);
    const emptyStep = loadedFile({
      schemaVersion: 4,
      kind: 'step',
      generated: null,
      typicalSpread: null,
      entries: {},
    });
    const spec: ReportSpec = { endpoints: { [KEY]: STABLE }, steps: { 'step a': STABLE } };
    const first = derive(spec);
    const d = derive(spec, existing(emptyApi, emptyStep));
    for (const kind of ['api', 'step'] as const) {
      expect(content(d, kind).entries).toEqual(content(first, kind).entries);
      expect(content(d, kind).generated).toEqual(content(first, kind).generated);
    }
    expect(codes(d)).not.toContain('THRESHOLDS_MANUAL_FILE');
    const files = existing(emptyApi, emptyStep);
    for (const kind of ['api', 'step'] as const) {
      expect(diffOf(spec, d, files, kind).fileStatus).toBe('updated');
    }
    const noSteps = derive({ endpoints: { [KEY]: STABLE } }, existing(emptyApi, emptyStep));
    const step = noSteps.files.find((f) => f.kind === 'step');
    expect(step === undefined || !step.changed).toBe(true);
  });
});
