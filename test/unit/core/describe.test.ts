// core/describe: the one source of the texts of the console, the HTML report and junit.xml
// (09-REQ-56…65): phrases of the checks, warning groups, the code catalog and the vocabulary.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  ISSUE_CATALOG,
  describeKey,
  describeRun,
  docsUrl,
  issueGroup,
  groupedWarnings,
} from '../../../src/core/describe/index.ts';
import type { GroupContext } from '../../../src/core/describe/index.ts';
import type { Issue, RunReport } from '../../../src/core/types/index.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import { buildReport, usual } from './console-reports.ts';
import { legacyReport } from './legacy-fixtures.ts';

const ROOT = join(import.meta.dirname, '../../..');

function golden(name: string): RunReport {
  const text = readFileSync(join(GOLDEN_DIR, 'console', `${name}.json`), 'utf8');
  return (JSON.parse(text) as { input: RunReport }).input;
}

describe('the code catalog and the warning groups (09-REQ-59, 09-REQ-63)', () => {
  test('09-AC-65 the catalog equals the copy of the specification table in spec-ids.json', () => {
    const copy = (
      JSON.parse(readFileSync(join(ROOT, 'spec-ids.json'), 'utf8')) as {
        issues: { code: string; group: string | null }[];
      }
    ).issues;
    expect([...ISSUE_CATALOG].sort(([a], [b]) => (a < b ? -1 : 1))).toEqual(
      copy.map((i) => [i.code, i.group]),
    );
  });

  const context = (codes: string[], legacy = false, slow = true): GroupContext => ({
    warnings: codes.map((code): Issue => ({ code, message: code })),
    thresholdFiles: [{ kind: 'api', legacy: legacy ? {} : null }] as never,
    evaluation: { environment: [{ kind: 'api', slow }] as never },
  });

  test('09-AC-65 the conditional groups depend on the other warnings and on a 1.x file', () => {
    const slow = { code: 'EVAL_ENVIRONMENT_SLOW' };
    const workers = { code: 'EVAL_WORKERS_DIFFER' };
    expect(issueGroup(slow, context([slow.code]))).toBe('action');
    expect(issueGroup(slow, context([slow.code, workers.code]))).toBe('info');
    expect(issueGroup(slow, context([slow.code], true))).toBe('info');
    expect(issueGroup(workers, context([workers.code]))).toBe('action');
    expect(issueGroup(workers, context([workers.code], true))).toBe('info');
    expect(issueGroup({ code: 'SOMETHING_NEW' }, context([]))).toBe('action');
  });

  test('09-AC-59 with a 1.x file the workers and the environment are information, the outdated method is first', () => {
    const report = legacyReport();
    report.warnings = [
      { code: 'EVAL_WORKERS_DIFFER', message: 'w' },
      { code: 'EVAL_ENVIRONMENT_SLOW', message: 'e' },
      { code: 'TESTS_NOT_INSTRUMENTED', message: 't' },
      ...report.warnings.filter((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED'),
    ];
    report.evaluation.environment = report.evaluation.environment.map((e) => ({
      ...e,
      slow: true,
    }));
    const groups = groupedWarnings(report);
    expect(groups.action.map((e) => e.code)).toEqual([
      'THRESHOLDS_METHOD_OUTDATED',
      'TESTS_NOT_INSTRUMENTED',
    ]);
    expect(groups.info.map((e) => e.code)).toEqual([
      'EVAL_WORKERS_DIFFER',
      'EVAL_ENVIRONMENT_SLOW',
    ]);
  });

  test('09-AC-67 docsUrl: only catalog codes and semver versions', () => {
    expect(docsUrl('EVAL_NOT_CONFIRMED', '2.0.0-rc.1')).toBe(
      'https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0-rc.1/docs/troubleshooting.md#eval_not_confirmed',
    );
    expect(docsUrl('SOMETHING_NEW', '2.0.0')).toBeNull();
    expect(docsUrl('EVAL_NOT_CONFIRMED', '2.0.0/../../evil')).toBeNull();
  });
});

describe('phrases of the checks (09-REQ-57)', () => {
  const describeOf = (report: RunReport, key: string) => {
    const aggregate = report.endpoints[key];
    if (aggregate === undefined) throw new Error(`no ${key}`);
    return describeKey('api', aggregate, report);
  };

  test('09-AC-60 an approximate usual time and a limit of 1.x', () => {
    const report = legacyReport();
    expect(describeOf(report, 'GET /api/orders?status').description).toMatch(
      /^median: usually ≈500 ms, limit 746 ms → /u,
    );
    const payments = report.endpoints['POST /api/payments'];
    if (payments === undefined) throw new Error('fixture');
    payments.evaluation.result = 'fail';
    payments.evaluation.checks = payments.evaluation.checks.map((c) =>
      c.rule === 'maxMedian'
        ? {
            ...c,
            passed: false,
            blocking: true,
            actual: 900,
            confirmation: { ...c.confirmation, status: 'confirmed', required: 3, exceeded: 3 },
          }
        : c,
    );
    expect(describeOf(report, 'POST /api/payments').description).toBe(
      'median: limit 800 ms (1.x limit) → 900 ms (3 of 3 passes)',
    );
  });

  test('09-REQ-57 the share of the thresholds run counts only responses, not cold samples', () => {
    const report = buildReport({
      keys: { 'POST /a': { other: 16, otherStatus: '401', entry: usual(240) } },
    });
    const key = report.endpoints['POST /a'];
    const workload = key?.evaluation.workload;
    if (key === undefined || workload === null || workload === undefined)
      throw new Error('fixture');
    const cold = (report.config.measure?.coldSamples ?? 0) * workload.base.passes;
    expect(cold).toBeGreaterThan(0);
    const text = (untimed: number): string => {
      workload.base = { ...workload.base, count: 100, successCount: 100 - untimed };
      return describeOf(report, 'POST /a').description;
    };
    expect(text(0)).toContain('was 0%, limit');
    // Exactly the cold samples are missing: every response of the thresholds run was successful.
    expect(text(cold)).toContain('was 0%, limit');
    expect(text(cold + 10)).not.toContain('was ');
    report.config = { ...report.config, measure: { ...report.config.measure, coldSamples: 0 } };
    expect(text(10)).toContain('was 10%, limit');
  });
});

describe('one source of the texts (09-REQ-56)', () => {
  const files = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
      .filter((e) => e.isFile() && e.name.endsWith('.ts'))
      .map((e) => join(e.parentPath, e.name));

  test('09-AC-68 the phrases are written only in core/describe', () => {
    const channels = [
      ...files('src/console'),
      ...files('src/html'),
      join(ROOT, 'src/core/report/junit.ts'),
    ];
    const phrases = [
      'slower than usual',
      'compared with their usual time',
      'probably chance',
      'of responses were',
      'too slow',
      'with failing responses',
    ];
    for (const file of channels) {
      const code = readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/u.test(line))
        .join('\n');
      for (const phrase of phrases) expect(code.includes(phrase), `${file}: ${phrase}`).toBe(false);
    }
  });

  test('09-AC-69 no text of the golden reports has the words of the statistics', () => {
    const names = ['failed-run', 'unconfirmed-only', 'confirmation-off', 'legacy-1x'];
    for (const name of [...names, 'fast-failure', 'thresholds-mode', 'passed']) {
      const report = golden(name);
      const run = describeRun(report);
      const keys = Object.values(report.endpoints).map((a) => describeKey('api', a, report));
      expect(JSON.stringify([run, keys]), name).not.toMatch(/\b(?:factor|baseline|spread)\b/u);
    }
  });
});
