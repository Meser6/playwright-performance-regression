// Thresholds files of 1.x in 2.0.0 (D-62, ADR-0018): conversion and reconstruction of the center
// (10-REQ-31, 10-REQ-32), evaluation with an approximate baseline and THRESHOLDS_METHOD_OUTDATED
// (09-REQ-55), the migration in a thresholds run (10-REQ-33, 10-REQ-34) and the report fields
// (02-REQ-49).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/core/config/index.ts';
import type { Evaluation, LoadedThresholdsFile } from '../../../src/core/evaluate/index.ts';
import { formatThresholdsDiff } from '../../../src/console/thresholds-diff.ts';
import { nextHint } from '../../../src/core/report/next-hint.ts';
import {
  convertLegacyThresholds,
  legacyMargins,
  legacyMedianLimit,
  parseRunReport,
  parseThresholdsFile,
  reconstructCenter,
} from '../../../src/core/schema/index.ts';
import { thresholdsFile as thresholdsFileSchema } from '../../../src/core/schema/formats.ts';
import { matches } from '../../../src/core/schema/dsl.ts';
import { approximateTolerance, passExceedance } from '../../../src/core/stats/index.ts';
import {
  deriveThresholds,
  diffThresholds,
  formatThresholdsDiffMarkdown,
} from '../../../src/core/thresholds/index.ts';
import type { ThresholdsEntry, ThresholdsFile } from '../../../src/core/types/index.ts';
import { migrationText } from '../../../src/core/types/index.ts';
import { aggregates, config, evaluate, files, loaded, options } from './evaluate-helpers.ts';
import {
  F3_1_0_1,
  F3_1_1,
  LEGACY_1_0,
  LEGACY_1_1,
  LEGACY_RUN,
  legacyReport,
  loadedLegacy,
} from './legacy-fixtures.ts';
import {
  GOLDEN_SET,
  cfg,
  deriveOptions,
  existing,
  goldenSetEndpoints,
  runReport,
} from './thresholds-helpers.ts';
import { createAjv, validator } from '../../contract/schemas.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';

type Json = Record<string, unknown>;

const read = (path: string): Json => JSON.parse(readFileSync(path, 'utf8')) as Json;
const STATUS = 'GET /api/orders?status';
const ORDER = 'GET /api/orders/:id';

function converted(path: string): ReturnType<typeof convertLegacyThresholds> {
  const doc = read(path);
  return convertLegacyThresholds(doc, doc['schemaVersion'] as number);
}

const approximate = (file: ThresholdsFile, key: string): unknown => file.entries[key]?.baseline;

describe('conversion of 1.x files (10-REQ-31, 10-REQ-32, 02-REQ-47)', () => {
  test('10-AC-31 the golden 1.1.x file converts to the values of the golden example', () => {
    const { file, legacy, rows } = converted(LEGACY_1_1);
    expect(approximate(file, ORDER)).toEqual({ approximate: true, center: 180, legacyMedian: 280 });
    expect(approximate(file, STATUS)).toEqual({
      approximate: true,
      center: 500,
      legacyMedian: 700,
    });
    expect(approximate(file, 'GET /api/invoices/:id')).toEqual({
      approximate: true,
      center: 300.7,
      legacyMedian: 421,
    });
    expect(approximate(file, 'POST /api/export')).toEqual({
      approximate: true,
      center: 1500,
      legacyMedian: 2700,
    });
    expect(file.entries['POST /api/payments']).toEqual({
      locked: true,
      maxMedian: 800,
      note: 'SLA from the payment provider',
    });
    expect(file.entries['POST /api/orders']).toEqual({
      locked: true,
      note: 'p95 agreed with the team',
    });
    expect(legacy).toEqual({
      schemaVersion: 3,
      entries: 6,
      approximate: 4,
      absolute: 1,
      noMedianLimit: 1,
    });
    expect(rows['POST /api/export']).toEqual({ row: 4, smallSample: true });
    expect(rows[STATUS]).toEqual({ row: 4, smallSample: false });
    expect(rows['POST /api/orders']?.row).toBe(2);
  });

  test('10-AC-31 the same file of 1.0.x (no source) takes the higher center: 1928.5', () => {
    const { file, legacy, rows } = converted(LEGACY_1_0);
    expect(approximate(file, 'POST /api/export')).toEqual({
      approximate: true,
      center: 1928.5,
      legacyMedian: 2700,
    });
    expect(rows['POST /api/export']).toEqual({ row: 4, smallSample: null });
    expect(legacy).toMatchObject({
      schemaVersion: 2,
      approximate: 4,
      absolute: 1,
      noMedianLimit: 1,
    });
  });

  test('10-AC-31 removed limits go away, the other fields stay byte for byte, source gets 1 worker', () => {
    const doc = read(LEGACY_1_1);
    const { file } = converted(LEGACY_1_1);
    const before = (doc['entries'] as Record<string, Json>)['GET /api/invoices/:id'] ?? {};
    const after = file.entries['GET /api/invoices/:id'] ?? {};
    for (const name of ['t', 'percentile', 'p99', 'minApdex', 'maxWilson', 'median']) {
      expect(Object.hasOwn(after, name), name).toBe(false);
    }
    for (const name of ['maxErrorRate', 'maxNonSuccessRate', 'gate', 'until', 'note'] as const) {
      expect(JSON.stringify(after[name]), name).toBe(JSON.stringify(before[name]));
    }
    expect(after.source).toEqual({ ...(before['source'] as Json), workers: 1 });
    expect(file.typicalSpread).toBeNull();
    expect(file.generated?.workers).toBe(1);
    expect(file.generated?.shards).toBe(1);
    expect(Object.hasOwn(file.generated ?? {}, 'evaluatedPercentile')).toBe(false);
  });

  test('10-AC-31 generated: null or a derivation without smallSampleN keeps the median as maxMedian (row 5)', () => {
    const manual = { ...read(LEGACY_1_1), generated: null };
    const noN = read(LEGACY_1_1);
    const generated = noN['generated'] as Json;
    const { smallSampleN: _n, ...derivation } = generated['derivation'] as Json;
    noN['generated'] = { ...generated, derivation };
    for (const doc of [manual, noN]) {
      const { file, legacy, rows } = convertLegacyThresholds(doc, 3);
      expect(file.entries[STATUS]?.maxMedian).toBe(700);
      expect(file.entries[STATUS]?.baseline).toBeUndefined();
      expect(rows[STATUS]?.row).toBe(5);
      expect(legacy).toMatchObject({ approximate: 0, absolute: 5, noMedianLimit: 1 });
    }
  });

  test('10-REQ-31 a hand-written 1.x entry with only limits 2.0 no longer checks gets locked: true', () => {
    const doc = read(`${import.meta.dirname}/../../golden/thresholds/v3/hand-written-file.json`);
    const { file } = convertLegacyThresholds(doc, 3);
    expect(file.entries['GET /api/a']).toEqual({ locked: true });
    expect(file.entries['GET /api/b']).toEqual({ locked: true });
  });

  test('02-AC-29 the 1.x golden files parse with migratedFrom, legacy and a valid version 4 content', () => {
    const validate = validator(createAjv(), 'thresholds.schema.json');
    for (const [path, version] of [
      [LEGACY_1_1, 3],
      [LEGACY_1_0, 2],
      [F3_1_0_1, 2],
      [F3_1_1, 3],
    ] as const) {
      const text = readFileSync(path, 'utf8');
      const first = parseThresholdsFile(text, 'pw-perf-thresholds.json', 'api');
      const second = parseThresholdsFile(text, 'pw-perf-thresholds.json', 'api');
      if (!first.ok) throw new Error(JSON.stringify(first.issues));
      expect(first.value.migratedFrom, path).toBe(version);
      expect(first.value.legacy?.schemaVersion, path).toBe(version);
      expect(second).toEqual(first);
      // Version 4 without generated.derivation, which stays in its 1.x form in memory.
      const { generated, ...rest } = first.value.file;
      const content = {
        ...rest,
        generated:
          generated === null
            ? null
            : {
                ...generated,
                derivation: {
                  preset: 'normal',
                  frequentMinSamplesPerPass: 3,
                  fallbackSpread: 0.2,
                  margins: { errors: { factor: 1.5, add: 0.02, min: 0.05 } },
                },
              },
      };
      expect(matches(thresholdsFileSchema, content), path).toBe(true);
      expect(validate(content), JSON.stringify(validate.errors)).toBe(true);
    }
    const f3 = loadedLegacy(F3_1_1);
    if (f3.status !== 'loaded') throw new Error('not loaded');
    expect(f3.legacy).toEqual({
      schemaVersion: 3,
      entries: 9,
      approximate: 9,
      absolute: 0,
      noMedianLimit: 0,
    });
  });

  test('02-AC-29 a 1.x file of kind custom and a v3 file with an unknown field stay invalid', () => {
    const custom = { ...read(LEGACY_1_1), kind: 'custom' };
    const unknown = read(LEGACY_1_1);
    (unknown['entries'] as Record<string, Json>)[STATUS] = {
      ...((unknown['entries'] as Record<string, Json>)[STATUS] ?? {}),
      surprise: 1,
    };
    for (const doc of [custom, unknown]) {
      const result = parseThresholdsFile(JSON.stringify(doc), 'f.json', 'api');
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues[0]?.code).toBe('SCHEMA_VALIDATION_FAILED');
    }
  });

  test('02-AC-30 the version 4 schema takes an approximate baseline and rejects mixed forms', () => {
    const entry = (baseline: unknown): Json => ({
      schemaVersion: 4,
      kind: 'api',
      generated: null,
      typicalSpread: null,
      entries: { 'GET /a': { baseline } },
    });
    const ok = { approximate: true, center: 1928.5, legacyMedian: 2700 };
    const measured = {
      center: 200,
      passMedians: [200],
      seenInPasses: 1,
      samples: 1,
      class: 'rare',
      spread: null,
    };
    expect(matches(thresholdsFileSchema, entry(ok))).toBe(true);
    for (const bad of [
      { ...ok, passMedians: [1] },
      { approximate: true, center: 1928.5 },
      { ...ok, approximate: false },
      { ...measured, approximate: false },
    ]) {
      expect(matches(thresholdsFileSchema, entry(bad)), JSON.stringify(bad)).toBe(false);
    }
    expect(matches(thresholdsFileSchema, entry(measured))).toBe(true);
  });

  test('10-AC-32 the reconstruction inverts the 1.x margin both ways (F3 files, 10 000 random pairs)', () => {
    for (const path of [F3_1_0_1, F3_1_1, LEGACY_1_1, LEGACY_1_0]) {
      const doc = read(path);
      const margins = legacyMargins(doc['generated']);
      if (margins === null) throw new Error(path);
      for (const [key, entry] of Object.entries(doc['entries'] as Record<string, Json>)) {
        if (entry['locked'] === true || typeof entry['median'] !== 'number') continue;
        const limit = entry['median'];
        const source = entry['source'] as { successCount: number } | undefined;
        const center = reconstructCenter(limit, margins, source?.successCount ?? null);
        if (center === null) throw new Error(key);
        const branches =
          center.smallSample === null
            ? [margins.relative, margins.smallSampleRelative]
            : [center.smallSample ? margins.smallSampleRelative : margins.relative];
        expect(
          branches.some((r) => legacyMedianLimit(center.center, r, margins.minMs) === limit),
          `${path} ${key}`,
        ).toBe(true);
      }
    }
    const presets = [
      { relative: 0.25, minMs: 50, smallSampleRelative: 0.5, smallSampleN: 20 },
      { relative: 0.4, minMs: 100, smallSampleRelative: 0.8, smallSampleN: 20 },
      { relative: 0.6, minMs: 200, smallSampleRelative: 1.2, smallSampleN: 20 },
    ];
    let seed = 20261201;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 10_000; i += 1) {
      const margins = presets[i % 3];
      if (margins === undefined) throw new Error('preset');
      const p50 = Math.round(random() * 50_000) / 10;
      const n = 1 + Math.floor(random() * 200);
      const r = n < margins.smallSampleN ? margins.smallSampleRelative : margins.relative;
      const limit = legacyMedianLimit(p50, r, margins.minMs);
      const center = reconstructCenter(limit, margins, n);
      if (center === null) throw new Error(`${String(p50)} ${String(n)}`);
      expect(
        legacyMedianLimit(center.center, r, margins.minMs),
        `${String(p50)} n ${String(n)}`,
      ).toBe(limit);
      expect(Math.abs(center.center - p50), `${String(p50)} n ${String(n)}`).toBeLessThan(1);
    }
  });
});

describe('a test run with a 1.x file (09-REQ-55, 08-REQ-59)', () => {
  // One pass: only the informational check of orders?status is exceeded (09-REQ-70).
  const evaluation = (): Evaluation =>
    evaluate(
      aggregates(LEGACY_RUN),
      files(loadedLegacy(LEGACY_1_1)),
      config(),
      options({ confirmation: { enabled: true, passes: [] } }),
    );

  test('09-AC-57 the golden 1.1.x file is evaluated with approximate baselines and one warning', () => {
    const e = evaluation();
    expect(e.thresholdFiles[0]?.status).toBe('loaded');
    expect(e.thresholdFiles[0]?.legacy).toEqual({
      schemaVersion: 3,
      entries: 6,
      approximate: 4,
      absolute: 1,
      noMedianLimit: 1,
    });
    const status = e.perKey.api[STATUS];
    expect(status?.baseline).toMatchObject({
      approximate: true,
      center: 500,
      threshold: 0.4,
      minDetectableChange: 1.49,
      usualRangePct: null,
      seenInPasses: null,
      legacy: { median: 700, smallSample: false },
    });
    const median = status?.checks.find((c) => c.rule === 'median');
    expect(median?.limit).toBe(746);
    expect(median?.passed).toBe(false);
    // From D-78 informational: no confirmation pass, never blocks (09-AC-79 (a)).
    expect(median?.rule === 'median' ? median.confirmation.status : null).toBe('single-pass');
    expect(median?.blocking).toBe(false);
    expect(e.status).toBe('passed');
    const order = e.perKey.api[ORDER]?.checks.find((c) => c.rule === 'median');
    expect(order?.limit).toBe(268.6);
    expect(order?.passed).toBe(true);
    const payments = e.perKey.api['POST /api/payments'];
    expect(payments?.baseline).toBeNull();
    expect(payments?.checks.find((c) => c.rule === 'maxMedian')?.limit).toBe(800);
    expect(e.counts.api.approximate).toBe(4);
    const outdated = e.warnings.filter((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED');
    expect(outdated).toHaveLength(1);
    expect(outdated[0]?.message).toContain(
      'until you derive them again, 4 endpoints are compared with an approximate usual time for information only (a slowdown there does not fail the run) and 1 with its old median limit; 1 had only limits that 2.0 no longer checks and uses the default limit.',
    );
    expect(outdated[0]?.hint).toContain('docs/upgrading.md#from-1x-to-20');
    expect(e.warnings.map((w) => w.code)).not.toContain('THRESHOLDS_FILE_OUTDATED');
  });

  test('09-AC-57 the warning is first in the report and the Next line is row 6a', () => {
    const report = legacyReport();
    expect(report.warnings[0]?.code).toBe('THRESHOLDS_METHOD_OUTDATED');
    expect(report.warnings[0]?.hint).toContain(
      'https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/upgrading.md#from-1x-to-20',
    );
    expect(
      nextHint({
        report,
        commands: {
          measure: 'PW_PERF_MODE=measure npm run e2e',
          test: 'PW_PERF_MODE=test npm run e2e',
          thresholds: 'PW_PERF_MODE=thresholds npm run e2e',
          check: 'PW_PERF_MODE=check npm run e2e',
        },
        written: [],
      }),
    ).toBe(
      'derive the thresholds again with the 2.0 method, so that slowdowns fail the run: PW_PERF_MODE=thresholds npm run e2e',
    );
  });

  test('09-AC-57 the console golden case of the 1.x run equals the report built from the golden file', () => {
    const file = join(GOLDEN_DIR, 'console', 'legacy-1x.json');
    const value = {
      name: 'test run with the golden 1.1.x thresholds file (09-AC-57, 09-REQ-55)',
      input: legacyReport(),
      expected: { ok: true },
    };
    const text = `${JSON.stringify(value, null, 2)}\n`;
    if (process.env['GOLDEN_UPDATE'] === '1') writeFileSync(file, text);
    expect(existsSync(file), file).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(JSON.parse(text));
    const parsed = parseRunReport(
      text.replace(/^[\s\S]*?"input": /u, '').replace(/,\s*"expected"[\s\S]*$/u, ''),
      file,
    );
    expect(parsed.ok, JSON.stringify(parsed.ok ? null : parsed.issues)).toBe(true);
  });

  test('02-AC-30 the report with an approximate baseline passes both validators', () => {
    const report = legacyReport();
    const validate = validator(createAjv(), 'run-report.schema.json');
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    const broken = structuredClone(report);
    const baseline = broken.endpoints[ORDER]?.evaluation.baseline;
    if (baseline === null || baseline === undefined) throw new Error('baseline');
    (baseline as unknown as Json)['approximate'] = false;
    (baseline as unknown as Json)['legacy'] = null;
    expect(validate(broken)).toBe(false);
  });

  test('09-AC-58 a thresholds run, an empty 1.x file and version 4 files with and without approximate entries', () => {
    const thresholdsRun = evaluate(
      aggregates(LEGACY_RUN),
      files(loadedLegacy(LEGACY_1_1)),
      config(),
      options({ mode: 'thresholds' }),
    );
    expect(thresholdsRun.warnings.map((w) => w.code)).not.toContain('THRESHOLDS_METHOD_OUTDATED');
    expect(thresholdsRun.perKey.api[STATUS]?.baseline?.approximate).toBe(true);

    const empty = loadedLegacy(
      LEGACY_1_1,
      'api',
      JSON.stringify({ ...read(LEGACY_1_1), entries: {} }),
    );
    const emptyRun = evaluate(aggregates(LEGACY_RUN), files(empty), config(), options());
    expect(emptyRun.warnings.map((w) => w.code)).toContain('THRESHOLDS_FILE_EMPTY');
    expect(emptyRun.warnings.map((w) => w.code)).not.toContain('THRESHOLDS_METHOD_OUTDATED');

    const approx: Record<string, ThresholdsEntry> = {
      'GET /api/a': { baseline: { approximate: true, center: 100, legacyMedian: 200 } },
      'GET /api/b': { baseline: { approximate: true, center: 100, legacyMedian: 200 } },
      'GET /api/c': { baseline: { approximate: true, center: 100, legacyMedian: 200 } },
    };
    const v4 = evaluate(
      aggregates({ 'GET /api/x': { durations: [[1, 100]] } }),
      files(loaded('api', approx)),
      config(),
      options(),
    );
    const warning = v4.warnings.find((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED');
    expect(warning?.message).toBe(
      '3 endpoints still have an approximate usual time from 1.x thresholds for information only (a slowdown there does not fail the run): the last thresholds run did not call them.',
    );
    expect(warning?.hint).toContain('PW_PERF_PRUNE=1');
    const plain = evaluate(
      aggregates({ 'GET /api/x': { durations: [[1, 100]] } }),
      files(loaded('api', { 'GET /api/x': { maxMedian: 300 } })),
      config(),
      options(),
    );
    expect(plain.warnings.map((w) => w.code)).not.toContain('THRESHOLDS_METHOD_OUTDATED');
  });

  test('09-AC-59 a 1.x file has a baseline of 1 worker: 4 workers after a wrapper give EVAL_WORKERS_DIFFER', () => {
    const e = evaluate(
      aggregates(LEGACY_RUN),
      files(loadedLegacy(LEGACY_1_1)),
      config(),
      options({ workers: 4, workersCause: { cores: null } }),
    );
    expect(e.environment[0]?.workers.baseline).toBe(1);
    expect(e.warnings.map((w) => w.code)).toContain('EVAL_WORKERS_DIFFER');
  });

  test('08-AC-35 the tolerance of an approximate baseline gives the limits of the golden example', () => {
    const method = DEFAULT_CONFIG.thresholds.method;
    const t = approximateTolerance(method);
    expect(passExceedance(0, 500, t.threshold, 0, method.minChangeMs).limit).toBe(746);
    expect(passExceedance(0, 180, t.threshold, 0, method.minChangeMs).limit).toBe(268.6);
  });
});

/** A 1.1.x file with the keys of the golden set of 08-AC-29, one unseen key and one locked one. */
function goldenSetLegacy(): string {
  const doc = read(LEGACY_1_1);
  const entries: Record<string, Json> = {};
  for (const [key, baseline] of Object.entries(GOLDEN_SET.baselines)) {
    entries[key] = {
      t: 500,
      median: legacyMedianLimit(baseline.center, 0.4, 100),
      percentile: legacyMedianLimit(baseline.center, 0.4, 100) + 100,
      p99: legacyMedianLimit(baseline.center, 0.4, 100) + 300,
      minApdex: 0.95,
      maxWilson: 0.03,
      maxErrorRate: 0.05,
      maxNonSuccessRate: 0.05,
      source: { count: 40, successCount: 40, passes: 10, share: 0.1 },
      ...(key === 'GET /api/orders/:id' ? { note: 'checked weekly' } : {}),
    };
  }
  entries['GET /api/unseen'] = {
    t: 500,
    median: 700,
    percentile: 800,
    p99: 1000,
    minApdex: 0.95,
    maxWilson: 0.03,
    maxErrorRate: 0.05,
    source: { count: 40, successCount: 40, passes: 10, share: 0.1 },
  };
  entries['POST /api/payments'] = { locked: true, median: 800, note: 'SLA' };
  return JSON.stringify({ ...doc, entries });
}

function derive(
  before: LoadedThresholdsFile,
  input: Parameters<typeof cfg>[0] = {},
  prune = false,
): { content: ThresholdsFile; diff: ReturnType<typeof diffThresholds>; codes: string[] } {
  const report = runReport({ endpoints: goldenSetEndpoints(), passes: 5, workers: 3 });
  const config = cfg(input);
  const result = deriveThresholds(report, config, existing(before), deriveOptions({ prune }));
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  const file = result.value.files.find((f) => f.kind === 'api');
  if (file?.content === null || file === undefined) throw new Error('api file');
  return {
    content: file.content,
    diff: diffThresholds(before, file, report, config),
    codes: result.value.warnings.map((w) => w.code),
  };
}

describe('a thresholds run with a 1.x file (10-REQ-33, 10-REQ-34)', () => {
  test('10-AC-33 the file is written in version 4 with one migration line', () => {
    const before = loadedLegacy('', 'api', goldenSetLegacy());
    const { content, diff, codes } = derive(before);
    expect(content.schemaVersion).toBe(4);
    const order = content.entries['GET /api/orders/:id'];
    expect(order?.baseline).toMatchObject({ center: 200, seenInPasses: 5 });
    expect(order?.note).toBe('checked weekly');
    expect(content.entries['POST /api/payments']).toEqual({
      locked: true,
      maxMedian: 800,
      note: 'SLA',
    });
    expect(content.entries['GET /api/unseen']?.baseline).toEqual({
      approximate: true,
      center: 500,
      legacyMedian: 700,
    });
    expect(diff.counts.migrated).toBe(7);
    expect(diff.counts.locked).toBe(1);
    expect(diff.counts.unseen).toBe(1);
    expect(
      diff.keys.filter((k) => ['loosened', 'tightened', 'mixed'].includes(k.category)),
    ).toEqual([]);
    expect(codes).not.toContain('THRESHOLDS_LOOSENED_MUCH');
    expect(diff.migration).toEqual({
      fromSchemaVersion: 3,
      migrated: 7,
      absolute: 1,
      noMedianLimit: 0,
      keptApproximate: 1,
      keptMaxMedian: 0,
      workers: { before: 1, after: 3 },
    });
    const console = formatThresholdsDiff([diff], {
      paths: ['pw-perf-thresholds.json'],
      width: 200,
      color: false,
      prune: false,
      diffPath: null,
    });
    const line =
      'Migration from 1.x: 7 endpoints now have a measured usual time; 1 locked or hand-written entry keeps its 1.x median limit; 1 endpoint not seen in this run keeps an approximate usual time (information only until a thresholds run calls it). Measurement runs will use 3 workers (1.x: 1).';
    expect(console.replace(/\n +/gu, ' ')).toContain(line);
    expect(console).toContain('(updated): 7 endpoints migrated from 1.x, ');
    expect(console).not.toContain('Workers:');
    expect(console).not.toMatch(/baseline|maxMedian/u);
    const markdown = formatThresholdsDiffMarkdown([diff], ['pw-perf-thresholds.json']);
    expect(markdown).toContain(line);
    expect(markdown).toContain('<details>');
    expect(markdown).toContain(
      '| `GET /api/orders/:id` | 300 ms | 200 ms | usually 200 ms, limit 250 ms | ±3% |',
    );
    expect((markdown.match(/^\| `/gmu) ?? []).length).toBe(7);
  });

  test('10-AC-38 three unseen approximate entries: the migration line says information only', () => {
    const doc = JSON.parse(goldenSetLegacy()) as { entries: Record<string, unknown> };
    for (const key of ['GET /api/unseen2', 'GET /api/unseen3']) {
      doc.entries[key] = doc.entries['GET /api/unseen'];
    }
    const { content, diff } = derive(loadedLegacy('', 'api', JSON.stringify(doc)));
    const part =
      '3 endpoints not seen in this run keep an approximate usual time (information only until a thresholds run calls them)';
    const console = formatThresholdsDiff([diff], {
      paths: ['pw-perf-thresholds.json'],
      width: 400,
      color: false,
      prune: false,
      diffPath: null,
    });
    expect(console.replace(/\n +/gu, ' ')).toContain(part);
    expect(formatThresholdsDiffMarkdown([diff], ['pw-perf-thresholds.json'])).toContain(part);
    expect(content.entries['GET /api/unseen3']?.baseline).toEqual({
      approximate: true,
      center: 500,
      legacyMedian: 700,
    });
    // A test run with the written file: the approximate entry only informs (09-AC-79 (e)).
    const e = evaluate(
      aggregates({ 'GET /api/unseen': { durations: [[1, 900]] } }),
      files(loaded('api', content.entries)),
      config(),
      options({ confirmation: { enabled: true, passes: [] } }),
    );
    const median = e.perKey.api['GET /api/unseen']?.checks.find((c) => c.rule === 'median');
    expect(median).toMatchObject({ passed: false, blocking: false });
    expect(median?.rule === 'median' ? median.confirmation.status : null).toBe('single-pass');
    expect(e.status).toBe('passed');
  });

  test('10-AC-34 an approximate version 4 entry is replaced, kept when unseen and pruned', () => {
    const entries: Record<string, ThresholdsEntry> = {
      'GET /api/orders/:id': { baseline: { approximate: true, center: 194, legacyMedian: 280 } },
      'GET /api/gone': { baseline: { approximate: true, center: 300, legacyMedian: 420 } },
      'GET /api/kept': {
        locked: true,
        baseline: { approximate: true, center: 300, legacyMedian: 420 },
      },
    };
    const before = loaded('api', entries, null, null);
    const { content, diff } = derive(before);
    expect(content.entries['GET /api/orders/:id']?.baseline).toMatchObject({ center: 200 });
    expect(diff.keys.find((k) => k.key === 'GET /api/orders/:id')?.category).toBe('migrated');
    expect(content.entries['GET /api/gone']).toEqual(entries['GET /api/gone']);
    expect(content.entries['GET /api/kept']).toEqual(entries['GET /api/kept']);
    expect(content.typicalSpread).toEqual(
      derive(loaded('api', {}, null, null)).content.typicalSpread,
    );
    expect(derive(before, {}, true).content.entries['GET /api/gone']).toBeUndefined();
  });

  test('10-AC-35 update: new-only measures the entries from 1.x like new keys (D-86)', () => {
    const before = loadedLegacy('', 'api', goldenSetLegacy());
    if (before.status !== 'loaded') throw new Error('loaded');
    const all = derive(before);
    const { content, diff } = derive(before, { thresholds: { update: 'new-only' } });
    expect(content.entries).toEqual(all.content.entries);
    expect(content.entries['GET /api/orders/:id']?.note).toBe('checked weekly');
    expect(content.entries['GET /api/unseen']).toEqual(before.file.entries['GET /api/unseen']);
    expect(content.entries['POST /api/payments']).toEqual(
      before.file.entries['POST /api/payments'],
    );
    expect(diff.counts.migrated).toBe(7);
    expect(diff.migration?.migrated).toBe(7);
    // A version 4 file: the entry measured by 2.0 is kept, the approximate one is measured.
    const measured = structuredClone(all.content.entries);
    measured['GET /api/orders/:id'] = {
      baseline: { approximate: true, center: 194, legacyMedian: 280 },
    };
    const v4 = loaded('api', measured, all.content.generated, all.content.typicalSpread);
    const next = derive(v4, { thresholds: { update: 'new-only' } });
    const kept = Object.keys(measured).filter((k) => k !== 'GET /api/orders/:id');
    for (const key of kept) expect(next.content.entries[key], key).toEqual(measured[key]);
    expect(next.content.entries['GET /api/orders/:id']?.baseline).toMatchObject({ center: 200 });
    expect(next.diff.keys.find((k) => k.key === 'GET /api/orders/:id')?.category).toBe('migrated');
    const empty = loadedLegacy('', 'api', JSON.stringify({ ...read(LEGACY_1_1), entries: {} }));
    const result = derive(empty, { thresholds: { update: 'new-only' } });
    expect(Object.keys(result.content.entries).sort()).toEqual(
      Object.keys(GOLDEN_SET.baselines).sort(),
    );
    expect(migrationText(result.diff)).toBeNull();
  });

  test('10-AC-41 the migration line: workers only when they change, no line for zeros (D-86)', () => {
    const before = loadedLegacy('', 'api', goldenSetLegacy());
    const { diff } = derive(before);
    const line = (migration: Partial<NonNullable<typeof diff.migration>>): string | null =>
      migrationText({
        ...diff,
        migration: {
          fromSchemaVersion: 3,
          migrated: 0,
          absolute: 0,
          noMedianLimit: 0,
          keptApproximate: 0,
          keptMaxMedian: 0,
          workers: { before: 1, after: 1 },
          ...migration,
        },
      });
    expect(line({})).toBeNull();
    expect(line({ fromSchemaVersion: null, workers: null })).toBeNull();
    expect(line({ migrated: 11 })).toBe(
      'Migration from 1.x: 11 endpoints now have a measured usual time.',
    );
    expect(line({ migrated: 11, workers: { before: 1, after: 6 } })).toBe(
      'Migration from 1.x: 11 endpoints now have a measured usual time. Measurement runs will use 6 workers (1.x: 1).',
    );
    expect(line({ workers: { before: 1, after: 6 } })).toBe(
      'Migration from 1.x: measurement runs will use 6 workers (1.x: 1).',
    );
    expect(line({ keptApproximate: 1 })).toBe(
      'Migration from 1.x: 1 endpoint not seen in this run keeps an approximate usual time (information only until a thresholds run calls it).',
    );
    // A version 4 file whose only approximate entry, unseen, is pruned: no line anywhere.
    const v4 = loaded('api', {
      'GET /api/gone': { baseline: { approximate: true, center: 300, legacyMedian: 420 } },
    });
    const pruned = derive(v4, {}, true);
    expect(pruned.content.entries['GET /api/gone']).toBeUndefined();
    expect(migrationText(pruned.diff)).toBeNull();
    const markdown = formatThresholdsDiffMarkdown([pruned.diff], ['pw-perf-thresholds.json']);
    expect(markdown).not.toContain('Migration from 1.x');
  });
});
