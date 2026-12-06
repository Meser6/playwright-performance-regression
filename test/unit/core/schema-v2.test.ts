// File formats of 2.0.0 (02-REQ-44, 02-REQ-45, 02-REQ-46): thresholds file v4 with baselines,
// its size budget, and the run report v6 with the v5 → v6 migration.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { stringifyStable } from '../../../src/core/format/index.ts';
import { parseRunReport, parseThresholdsFile } from '../../../src/core/schema/index.ts';
import type { Check, RunReport } from '../../../src/core/types/index.ts';
import { GOLDEN_DIR, loadCases } from '../../contract/golden.ts';
import { createAjv, validator } from '../../contract/schemas.ts';
import { GOLDEN_REPORT_NAMES, goldenReportCase } from './golden-reports.ts';

type Json = Record<string, unknown>;

const raw = (...path: string[]): string => readFileSync(join(GOLDEN_DIR, ...path), 'utf8');
const ajv = createAjv();

function golden(format: 'thresholds' | 'run-report', file: string): Json {
  const found = loadCases(format).find((c) => c.dir === 'valid' && c.file === file);
  if (found === undefined) throw new Error(file);
  return structuredClone(found.input) as Json;
}

function parseFile(document: unknown): ReturnType<typeof parseThresholdsFile> {
  return parseThresholdsFile(JSON.stringify(document), 'pw-perf-thresholds.json', 'api');
}

function withEntry(file: Json, key: string, change: (entry: Json) => void): Json {
  const copy = structuredClone(file);
  const entries = copy['entries'] as Record<string, Json>;
  const entry = entries[key];
  if (entry === undefined) throw new Error(key);
  change(entry);
  return copy;
}

describe('thresholds file v4 (02-REQ-45)', () => {
  const file = golden('thresholds', 'generated-api-file.json');
  const validate = validator(ajv, 'thresholds.schema.json');
  const PING = 'GET /api/ping';

  test('02-AC-25 the golden v4 file (golden set 08-AC-29 and a manual entry) passes Ajv and the parser', () => {
    expect(validate(file), JSON.stringify(validate.errors)).toBe(true);
    const result = parseFile(file);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.migratedFrom).toBeNull();
    expect(result.value.file.entries['POST /api/payments']).toEqual({
      locked: true,
      maxMedian: 800,
      note: 'SLA from the payment provider',
    });
    expect(result.value.file.entries['POST /api/export']?.baseline).toMatchObject({
      seenInPasses: 1,
      spread: null,
      passMedians: [1500],
    });
  });

  test('02-AC-25 a v4 entry with a time limit of 1.x and a generated block with evaluatedPercentile are invalid', () => {
    for (const field of ['median', 't', 'percentile', 'p99', 'minApdex', 'maxWilson']) {
      const document = withEntry(file, PING, (entry) => {
        entry[field] = 120;
      });
      expect(validate(document), field).toBe(false);
      const result = parseFile(document);
      expect(!result.ok && result.issues[0]?.code, field).toBe('SCHEMA_VALIDATION_FAILED');
    }
    const generated = structuredClone(file);
    (generated['generated'] as Json)['evaluatedPercentile'] = 'p95';
    const result = parseFile(generated);
    expect(!result.ok && result.issues[0]?.code).toBe('SCHEMA_VALIDATION_FAILED');
  });

  test('02-AC-25 the parser checks passMedians, spread and samples against seenInPasses', () => {
    const baselineOf = (entry: Json): Json => entry['baseline'] as Json;
    const broken: [string, Json][] = [
      [
        '21 pass medians',
        withEntry(file, PING, (e) => {
          Object.assign(baselineOf(e), {
            passMedians: Array.from({ length: 21 }, () => 30),
            seenInPasses: 21,
          });
        }),
      ],
      [
        'length differs from min(K, 20)',
        withEntry(file, PING, (e) => {
          baselineOf(e)['passMedians'] = [30, 31, 29.5, 30.5];
        }),
      ],
      [
        'spread null at K 2',
        withEntry(file, PING, (e) => {
          Object.assign(baselineOf(e), { passMedians: [30, 31], seenInPasses: 2, spread: null });
        }),
      ],
      [
        'spread at K 1',
        withEntry(file, 'POST /api/export', (e) => {
          baselineOf(e)['spread'] = 0.1;
        }),
      ],
      [
        'samples below K',
        withEntry(file, PING, (e) => {
          baselineOf(e)['samples'] = 4;
        }),
      ],
    ];
    for (const [name, document] of broken) {
      const result = parseFile(document);
      expect(!result.ok && result.issues[0]?.code, name).toBe('SCHEMA_VALIDATION_FAILED');
    }
    // 25 passes: the first 20 medians, the spread of all of them.
    const many = withEntry(file, PING, (e) => {
      Object.assign(baselineOf(e), {
        passMedians: Array.from({ length: 20 }, () => 30),
        seenInPasses: 25,
        samples: 150,
      });
    });
    expect(parseFile(many).ok).toBe(true);
  });

  test('02-AC-25 typicalSpread null with entries that have a baseline is valid', () => {
    const document = { ...file, typicalSpread: null };
    expect(validate(document)).toBe(true);
    expect(parseFile(document).ok).toBe(true);
  });
});

describe('size budget of the thresholds file (02-REQ-46)', () => {
  /** A generated entry with K passes and a key of 120 characters. */
  function entry(passes: number): Json {
    return {
      baseline: {
        center: 1234.5,
        passMedians: Array.from({ length: Math.min(passes, 20) }, (_, i) => 1200.5 + i * 3.1),
        seenInPasses: passes,
        samples: 100_000,
        class: 'frequent',
        spread: 0.1234,
      },
      maxErrorRate: 0.123,
      maxNonSuccessRate: 0.456,
      source: { count: 100_000, successCount: 99_999, passes, share: 0.1234, workers: 16 },
    };
  }
  const key = (i: number): string => `GET /api/${String(i).padStart(4, '0')}/${'x'.repeat(106)}`;

  test('02-AC-26 an entry with a key of 120 characters and 20 pass medians fits in 1 KiB', () => {
    expect(key(1)).toHaveLength(120);
    const file = (passes: number) => ({
      schemaVersion: 4,
      kind: 'api',
      generated: null,
      typicalSpread: { frequent: { value: 0.0257, keys: 3 }, rare: { value: 0.0813, keys: 3 } },
      entries: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [key(i), entry(passes)])),
    });
    const big = file(20);
    expect(parseFile(big).ok).toBe(true);
    // Every entry as writeJsonStable writes it inside the file: indented by 4 spaces.
    const one = stringifyStable({ [key(1)]: entry(20) });
    expect(Buffer.byteLength(one)).toBeLessThanOrEqual(1024);
    expect(Buffer.byteLength(stringifyStable(file(5)))).toBeLessThanOrEqual(320 * 1024);
  });
});

describe('run report v6 (02-REQ-44)', () => {
  const validate = validator(ajv, 'run-report.schema.json');

  /** The checks of a v5 report as a list [key, check]. */
  function checksOf(report: Json): [string, Json][] {
    return Object.entries(report['endpoints'] as Record<string, Json>).flatMap(([key, a]) =>
      ((a['evaluation'] as Json)['checks'] as Json[]).map((c) => [key, c] as [string, Json]),
    );
  }

  test('02-AC-27 golden v5 reports migrate to v6: perPass, baseline, maxMedian, legacy checks, counts', () => {
    for (const file of readdirSync(join(GOLDEN_DIR, 'run-report', 'v5'))) {
      const before = JSON.parse(raw('run-report', 'v5', file)) as Json;
      // A legacy percentile check with a hard limit, as 1.x wrote it.
      const endpoints = before['endpoints'] as Record<string, Json>;
      const first = Object.values(endpoints)[0];
      if (first !== undefined) {
        const checks = (first['evaluation'] as Json)['checks'] as Json[];
        checks.splice(1, 0, {
          rule: 'percentile',
          n: 20,
          actual: 1,
          observed: null,
          limit: 2,
          passed: true,
          hardLimitExceeded: false,
          blocking: false,
          usage: 0.5,
        });
      }
      const result = parseRunReport(JSON.stringify(before), file);
      if (!result.ok) throw new Error(`${file}: ${JSON.stringify(result.issues)}`);
      const after = result.value;
      expect(after.schemaVersion, file).toBe(6);
      expect(validate(after), JSON.stringify(validate.errors)).toBe(true);
      expect(after.evaluation.environment).toEqual([]);
      expect(after.evaluation.status).toBe((before['evaluation'] as Json)['status']);
      const counts = (before['evaluation'] as Json)['counts'] as Record<string, Json>;
      for (const kind of ['api', 'step'] as const) {
        const { medianOnly: _m, ...rest } = counts[kind] ?? {};
        expect(after.evaluation.counts[kind], `${file} ${kind}`).toEqual({
          ...rest,
          withBaseline: 0,
          lowSensitivity: 0,
          lowSensitivityFast: 0,
          approximate: 0,
        });
      }
      const old = checksOf(before);
      const now = Object.entries(after.endpoints).flatMap(([key, a]) =>
        a.evaluation.checks.map((c) => [key, c] as [string, Check]),
      );
      expect(now).toHaveLength(old.length);
      old.forEach(([key, c], i) => {
        const [newKey, n] = now[i] ?? [];
        expect(newKey).toBe(key);
        expect(n?.passed).toBe(c['passed']);
        expect(n?.blocking).toBe(c['blocking']);
        expect(n?.actual).toBe(c['actual']);
        expect(n?.limit).toBe(c['limit']);
        if (c['rule'] === 'median') {
          expect(n).toMatchObject({ rule: 'maxMedian', pass: 1 });
          expect(n).not.toHaveProperty('hardLimitExceeded');
        } else if (['percentile', 'p99', 'apdex', 'wilson'].includes(c['rule'] as string)) {
          expect(n).toMatchObject({
            rule: c['rule'],
            legacy: true,
            hardLimitExceeded: c['hardLimitExceeded'],
          });
        } else {
          expect(n).not.toHaveProperty('hardLimitExceeded');
        }
      });
      for (const [key, a] of Object.entries(after.endpoints)) {
        const oldEvaluation = endpoints[key]?.['evaluation'] as Json;
        const oldLimits = oldEvaluation['limits'] as Json;
        expect(a.perPass).toEqual([]);
        expect(a.evaluation.baseline).toBeNull();
        expect(a.evaluation.result).toBe(oldEvaluation['result']);
        expect(a.evaluation.limits).toEqual({
          maxMedian: oldLimits['median'],
          maxErrorRate: oldLimits['maxErrorRate'],
          maxNonSuccessRate: oldLimits['maxNonSuccessRate'],
        });
      }
    }
  });

  test('02-AC-27 reports built by buildRunReport have no legacy checks and no hints of removed rules', () => {
    const removed = new Set([
      'HINT_HARD_LIMIT',
      'HINT_TAIL',
      'HINT_SHIFT',
      'HINT_OUTLIERS',
      'HINT_APDEX',
      'HINT_SLOW_SHARE',
      'HINT_MEDIAN_ONLY',
    ]);
    for (const name of GOLDEN_REPORT_NAMES) {
      const report: RunReport = goldenReportCase(name).input;
      for (const a of [...Object.values(report.endpoints), ...Object.values(report.steps)]) {
        expect(a.evaluation.checks.some((c) => 'legacy' in c)).toBe(false);
        expect(a.hints.some((h) => removed.has(h.code))).toBe(false);
      }
    }
  });

  test('02-AC-27 the v6 schema rejects a percentile check without legacy and a median check with hardLimitExceeded', () => {
    const report = golden('run-report', 'full-run.json');
    const withCheck = (check: Json): Json => {
      const copy = structuredClone(report);
      const endpoints = copy['endpoints'] as Record<string, Json>;
      const first = Object.values(endpoints)[0] as Json;
      ((first['evaluation'] as Json)['checks'] as Json[]).push(check);
      return copy;
    };
    const base = { n: 20, actual: 1, observed: null, limit: 2, passed: true, blocking: false };
    const percentile = withCheck({ ...base, rule: 'percentile', usage: 0.5 });
    const median = withCheck({
      ...base,
      rule: 'median',
      pass: 1,
      hardLimitExceeded: false,
      usage: 0.5,
      tolerance: {
        exceeded: false,
        factor: 1,
        normalized: 1,
        ratio: 0.5,
        normalizedRatio: 0.5,
        logRatio: -0.6931,
        deltaMs: -1,
      },
    });
    for (const document of [percentile, median]) {
      expect(validate(document)).toBe(false);
      const result = parseRunReport(stringifyStable(document), 'report.json');
      expect(!result.ok && result.issues[0]?.code).toBe('SCHEMA_VALIDATION_FAILED');
    }
  });
});
