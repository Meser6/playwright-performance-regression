// check.usage (11-REQ-30) and the hints (11-REQ-34) of buildRunReport. Golden cases:
// test/golden/report/hints/cases.json (key facts → expected hints and notes of describeKey).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { describeKey } from '../../../src/core/describe/index.ts';
import type { KeyData } from '../../../src/core/describe/index.ts';
import { checkUsage, keyHints, withUsage } from '../../../src/core/report/index.ts';
import type { EvaluatedCheck, Hint } from '../../../src/core/types/index.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import { buildReport, usual } from './console-reports.ts';

interface HintCase {
  name: string;
  input: Omit<KeyData, 'evaluation' | 'successCount'> & {
    fromFailedTests: number;
    evaluation: { checks: EvaluatedCheck[] };
  };
  expected: Hint[];
  notes: string[];
}

const CASES = JSON.parse(
  readFileSync(join(GOLDEN_DIR, 'report', 'hints', 'cases.json'), 'utf8'),
) as HintCase[];

describe('check.usage (11-REQ-30)', () => {
  test('11-AC-18 usage is actual / limit, (1 − actual) / (1 − limit) for apdex, 4 decimal places', () => {
    expect(checkUsage({ rule: 'percentile', actual: 870, limit: 1000 })).toBe(0.87);
    expect(checkUsage({ rule: 'median', actual: 1350, limit: 1000 })).toBe(1.35);
    expect(checkUsage({ rule: 'apdex', actual: 0.9, limit: 0.85 })).toBe(0.6667);
    expect(checkUsage({ rule: 'errors', actual: 0, limit: 0 })).toBe(0);
    expect(checkUsage({ rule: 'errors', actual: 0.01, limit: 0 })).toBeNull();
    expect(checkUsage({ rule: 'apdex', actual: 1, limit: 1 })).toBe(0);
    expect(checkUsage({ rule: 'apdex', actual: 0.99, limit: 1 })).toBeNull();
    expect(checkUsage({ rule: 'wilson', actual: 0.0500005, limit: 0.05 })).toBe(1);
    expect(checkUsage({ rule: 'p99', actual: 1000.01, limit: 1000 })).toBe(1);
  });

  test('a passed check has usage at most 1, a failed one above 1 or null, across the golden cases', () => {
    for (const c of CASES) {
      for (const check of withUsage(c.input.evaluation.checks)) {
        if (check.passed) expect(check.usage ?? 2, c.name).toBeLessThanOrEqual(1);
        else if (check.usage !== null) expect(check.usage, c.name).toBeGreaterThan(1);
      }
    }
  });
});

describe('hints (11-REQ-34)', () => {
  const report = buildReport({ keys: { 'GET /a': { durations: [[20, 100]], entry: usual(100) } } });
  const base = report.endpoints['GET /a'];

  test.each(CASES.map((c) => [c.name, c] as const))('11-AC-22 %s', (_, c) => {
    expect(keyHints(c.input)).toEqual(c.expected);
    if (base === undefined) throw new Error('fixture');
    const key = { ...base, count: c.input.count, hints: c.expected };
    expect(describeKey('api', key, report, 'GET /a').notes).toEqual(c.notes);
  });

  test('11-AC-22 half of the samples from failed tests give the hint, one fewer does not', () => {
    expect(keyHints({ count: 50, fromFailedTests: 25 })).toEqual([
      { code: 'HINT_FAILED_TESTS', params: { share: 0.5 } },
    ]);
    expect(keyHints({ count: 50, fromFailedTests: 24 })).toEqual([]);
    expect(keyHints({ count: 0, fromFailedTests: 0 })).toEqual([]);
  });
});
