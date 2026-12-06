// Workers set by the package (D-61, D-75, ADR-0017, ADR-0021): the workers row of the start banner (04-REQ-65),
// EVAL_WORKERS_DIFFER (09-REQ-45), the Workers line of the thresholds diff (10-REQ-30) and the
// atomic test selection of a check with several workers (04-REQ-49).
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { checkRunsTest, checkStateDir } from '../../../src/collector/check-skip.ts';
import { workersRow } from '../../../src/console/start-banner.ts';
import type { WorkersInfo } from '../../../src/core/describe/index.ts';
import { formatThresholdsDiff } from '../../../src/console/thresholds-diff.ts';
import { workersDifferWarning } from '../../../src/core/evaluate/index.ts';
import {
  deriveThresholds,
  diffThresholds,
  formatThresholdsDiffMarkdown,
} from '../../../src/core/thresholds/index.ts';
import { aggregates, config, evaluate, files, loaded, options } from './evaluate-helpers.ts';
import {
  cfg,
  deriveOptions,
  existing,
  file,
  generated,
  loadedFile,
  passesSpec,
  runReport,
} from './thresholds-helpers.ts';

describe('the workers row of the start banner (04-REQ-65)', () => {
  const info = (over: Partial<WorkersInfo> = {}): WorkersInfo => ({
    baseline: null,
    cores: 10,
    workers: 1,
    legacy: false,
    forced: 1,
    apiOnly: false,
    configured: 4,
    ...over,
  });

  test('04-AC-74 every variant of the row', () => {
    const row = (
      mode: 'test' | 'thresholds' | 'check',
      workers: number,
      over: Partial<WorkersInfo> & { flag?: { text: string; value: number } | null } = {},
    ) => workersRow({ mode, workers, info: { ...info(), ...over } });
    // Thresholds run: the number the package forces (D-75).
    expect(row('thresholds', 1)).toEqual({
      text: '1 (browser tests, forced for measurement)',
      differs: false,
    });
    const api = { apiOnly: true, forced: 8, workers: 8, configured: 8 };
    expect(row('thresholds', 8, api).text).toBe('8 (API tests only, run.apiOnly)');
    expect(
      row('thresholds', 10, { apiOnly: true, forced: 10, workers: 10, configured: 12 }).text,
    ).toBe('10 (API tests only, run.apiOnly; 10 CPU cores, config: 12)');
    // Test run and check from the baseline.
    expect(row('test', 1, { baseline: 1 })).toEqual({
      text: '1 (as in the thresholds run)',
      differs: false,
    });
    expect(row('test', 4, { baseline: 8, workers: 4, cores: 4 })).toEqual({
      text: '4 (thresholds run: 8; 4 CPU cores here)',
      differs: false,
    });
    expect(row('test', 6, { baseline: 3, workers: 3 })).toEqual({
      text: '6 (thresholds run: 3)',
      differs: true,
    });
    expect(row('test', 1, { baseline: 1, legacy: true }).text).toBe(
      '1 (thresholds from 1.x were measured on 1 worker)',
    );
    // Without a baseline: the forced number.
    expect(row('test', 1).text).toBe(
      '1 (browser tests, forced for measurement; no thresholds yet)',
    );
    expect(row('check', 8, api).text).toBe('8 (API tests only, run.apiOnly; no thresholds yet)');
    // A check with --workers runs on the flag; perf runs use the number of the package.
    expect(row('check', 4, { flag: { text: '--workers=4', value: 4 } })).toEqual({
      text: '4 (--workers; perf runs use 1)',
      differs: true,
    });
    // Another number after withPerf() in a thresholds run.
    expect(row('thresholds', 5)).toEqual({ text: '5 (perf runs use 1)', differs: true });
    // Without withPerf().
    expect(workersRow({ mode: 'test', workers: 5 }).text).toBe('5 (Playwright config)');
  });
});

describe('EVAL_WORKERS_DIFFER (09-REQ-45)', () => {
  const both = (api: number | null, step?: number) =>
    files(
      loaded('api', {}, api === null ? null : generated({ workers: api })),
      step === undefined ? undefined : loaded('step', {}, generated({ workers: step })),
    );
  const NO_CAUSE = { cores: null };

  test('09-AC-46 generated.workers 3 and a test run with 6 workers warn, with the hint of the cause', () => {
    const e = evaluate(aggregates({}), both(3), config(), options({ workers: 6 }));
    const warning = e.warnings.find((w) => w.code === 'EVAL_WORKERS_DIFFER');
    expect(warning).toEqual({
      code: 'EVAL_WORKERS_DIFFER',
      message:
        'This run uses 6 workers, the thresholds run used 3: the backend load differs, so timings are noisier and false alarms are more likely.',
      hint: 'Check what changes workers after withPerf() in the Playwright config or in the test command.',
    });
    expect(e.status).toBe('passed');
    // Since D-75 --workers stops the run before the tests (04-AC-80): no hint about it here.
    expect(workersDifferWarning(both(3), 6, { cores: 8 })?.hint).toBe(
      'Check what changes workers after withPerf() in the Playwright config or in the test command.',
    );
    expect(workersDifferWarning(both(8), 4, { cores: 4 })?.hint).toBe(
      'This machine has 4 CPU cores. Run the measurement on a machine like the one of the thresholds run, or derive the thresholds on this one.',
    );
    const kinds = workersDifferWarning(both(3, 4), 3, NO_CAUSE);
    expect(kinds?.message).toContain('the thresholds run used 3 (endpoints) and 4 (steps)');
    expect(kinds?.hint).toBe('Derive the thresholds of endpoints and steps in one thresholds run.');
  });

  test('09-AC-46 no warning with the same workers, generated null or in a thresholds run', () => {
    expect(workersDifferWarning(both(3), 3, NO_CAUSE)).toBeNull();
    expect(workersDifferWarning(both(null), 6, NO_CAUSE)).toBeNull();
    const thresholds = evaluate(
      aggregates({}),
      both(3),
      config(),
      options({ mode: 'thresholds', workers: 6 }),
    );
    expect(thresholds.warnings.map((w) => w.code)).not.toContain('EVAL_WORKERS_DIFFER');
  });
});

describe('EVAL_WORKERS_DIFFER with shards (17-REQ-30)', () => {
  const file3 = (shards?: number) =>
    files(
      loaded('api', {}, generated({ workers: 3, ...(shards === undefined ? {} : { shards }) })),
    );
  const NO_CAUSE = { cores: null };

  test('09-AC-61 a merged run of 4 shards against thresholds without shards warns once', () => {
    const e = evaluate(
      aggregates({}),
      file3(1),
      config(),
      options({ workers: 3, source: { ...options().source, shards: 4 } }),
    );
    const warnings = e.warnings.filter((w) => w.code === 'EVAL_WORKERS_DIFFER');
    expect(warnings).toEqual([
      {
        code: 'EVAL_WORKERS_DIFFER',
        message:
          'This run is split into 4 shards with 3 workers each (12 in parallel); the thresholds run was not split (3 workers): the backend load differs, so timings are noisier and false alarms are more likely.',
        hint: 'Derive the thresholds with the same --shard split as the measurement (docs/ci.md#sharded-runs).',
      },
    ]);
  });

  test('09-AC-61 the same split, a run without shards against 4 shards, and a manual file', () => {
    expect(workersDifferWarning(file3(1), 3, NO_CAUSE, 1)).toBeNull();
    expect(workersDifferWarning(file3(4), 3, NO_CAUSE, 4)).toBeNull();
    expect(workersDifferWarning(file3(4), 3, NO_CAUSE, 1)?.message).toBe(
      'This run is not split (3 workers); the thresholds run was split into 4 shards with 3 workers each (12 in parallel): the backend load differs, so timings are noisier and false alarms are more likely.',
    );
    // A file without generated (written by hand): nothing about shards.
    expect(workersDifferWarning(files(loaded('api', {}, null)), 3, NO_CAUSE, 4)).toBeNull();
  });

  test('09-AC-61 workers and shards differ: one warning with both causes', () => {
    const w = workersDifferWarning(file3(1), 6, { cores: 8 }, 4);
    expect(w?.message).toContain('split into 4 shards with 6 workers each (24 in parallel)');
    expect(w?.hint).toBe(
      'Check what changes workers after withPerf() in the Playwright config or in the test command. Derive the thresholds with the same --shard split as the measurement (docs/ci.md#sharded-runs).',
    );
  });
});

describe('the Workers line of the thresholds diff (10-REQ-30)', () => {
  const report = (workers: number) =>
    runReport({ passes: 5, workers, endpoints: { k: passesSpec([118, 121, 120, 123, 119]) } });
  const diffAgainst = (before: ReturnType<typeof file>, workers: number) => {
    const r = report(workers);
    const derived = deriveThresholds(r, cfg(), existing(before), deriveOptions());
    if (!derived.ok) throw new Error(JSON.stringify(derived.issues));
    const after = derived.value.files.find((f) => f.kind === 'api');
    if (after === undefined) throw new Error('no api file');
    return { after, diff: diffThresholds(before, after, r, cfg()) };
  };
  const OUT = {
    width: 120,
    color: false,
    prune: false,
    diffPath: null,
    paths: ['pw-perf-thresholds.json'],
  };
  const LINE = 'Workers: 3 → 6 (measurement runs will use 6 workers)';

  test('10-AC-30 3 → 6 workers: the new file has 6 and the line is in the console and the Markdown', () => {
    const { after, diff } = diffAgainst(file('api', {}, generated({ workers: 3 })), 6);
    expect(after.content?.generated?.workers).toBe(6);
    expect(diff.workers).toEqual({ before: 3, after: 6, shards: { before: 1, after: 1 } });
    expect(formatThresholdsDiff([diff], OUT)).toContain(`  ${LINE}\n`);
    expect(formatThresholdsDiffMarkdown([diff], OUT.paths)).toContain(LINE);
  });

  test('17-AC-15 a thresholds run merged from 4 shards writes shards 4 and the Workers line', () => {
    const before = file('api', {}, generated({ workers: 3, shards: 1 }));
    const r = { ...report(3), shards: { total: 4, missing: [], list: [] } } as ReturnType<
      typeof report
    >;
    const derived = deriveThresholds(r, cfg(), existing(before), deriveOptions());
    if (!derived.ok) throw new Error(JSON.stringify(derived.issues));
    const after = derived.value.files.find((f) => f.kind === 'api');
    if (after === undefined) throw new Error('no api file');
    expect(after.content?.generated?.shards).toBe(4);
    expect(after.changed).toBe(true);
    const diff = diffThresholds(before, after, r, cfg());
    const line = 'Workers: 3 → 3 × 4 shards (measure with --shard=i/4 and 3 workers per shard)';
    expect(formatThresholdsDiff([diff], OUT)).toContain(`  ${line}\n`);
    expect(formatThresholdsDiffMarkdown([diff], OUT.paths)).toContain(line);
    // Without shards the file has 1.
    expect(
      diffAgainst(file('api', {}, generated({ workers: 3 })), 3).after.content?.generated?.shards,
    ).toBe(1);
  });

  test('10-AC-30 no line with the same workers, a file without generated.workers or a 1.x file', () => {
    const same = diffAgainst(file('api', {}, generated({ workers: 6 })), 6).diff;
    const manual = diffAgainst(file('api', {}, null), 6).diff;
    const legacy = diffAgainst(
      loadedFile(
        {
          schemaVersion: 4,
          kind: 'api',
          generated: generated({ workers: 1 }),
          typicalSpread: null,
          entries: {},
        },
        3,
      ),
      6,
    ).diff;
    for (const diff of [same, manual, legacy]) {
      expect(formatThresholdsDiff([diff], OUT)).not.toContain('Workers:');
      expect(formatThresholdsDiffMarkdown([diff], OUT.paths)).not.toContain('Workers:');
    }
  });
});

describe('the test selection of a check with several workers (04-REQ-49)', () => {
  test('04-AC-75 30 files of 3 tests and 10 tests at most: exactly 10 tests, each of another file', () => {
    const runId = `test-${String(process.pid)}-${String(Date.now())}`;
    const dir = checkStateDir(runId);
    try {
      const ran: string[] = [];
      // Four workers take turns; a restarted worker starts with an empty memory but the same
      // directory, so the decisions stay the same.
      for (let test = 0; test < 3; test += 1) {
        for (let f = 0; f < 30; f += 1) {
          const file = `tests/f${String(f)}.spec.ts`;
          if (checkRunsTest(runId, 10, 'chromium', file)) ran.push(file);
        }
      }
      expect(ran).toHaveLength(10);
      expect(new Set(ran).size).toBe(10);
      expect(checkRunsTest(runId, 10, 'chromium', 'tests/f0.spec.ts')).toBe(false);
      expect(readdirSync(dir).filter((n) => n.startsWith('slot-'))).toHaveLength(10);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(existsSync(dir)).toBe(false);
  });
});
