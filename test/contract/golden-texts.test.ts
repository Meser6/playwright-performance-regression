// Golden data has only texts of the current code (12-REQ-23, 12-AC-08): hints, messages and file
// names of 1.x must not reach the documentation or the demo through golden files. Migration data
// (run-report/v<N>, thresholds/v<N>) keeps old texts on purpose, and so do the config cases that
// check the rejection of a removed option.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, test } from 'vitest';
import { notConfirmedWarning } from '../../src/core/evaluate/confirmation.ts';
import { keysOnDefaultsWarning } from '../../src/core/evaluate/files.ts';
import { mutingWarnings } from '../../src/core/evaluate/muting.ts';
import type { Issue, RunReport } from '../../src/core/types/index.ts';
import { requestsPendingWarning } from '../../src/reporter/session.ts';
import { GOLDEN_DIR } from './golden.ts';

/** Strings of 1.x (12-AC-08); `--repeat ` with the space, so `--repeat-each` is allowed. */
const STALE = [
  '--prune',
  '--repeat ',
  'run.repeat',
  'pw-perf-thresholds.api.',
  'npx pw-perf test',
  'npx pw-perf thresholds',
  'Headroom',
  'Limit used',
  '│ HARD',
];

function filesOf(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
}

/** Paths relative to test/golden with forward slashes. */
function goldenPath(file: string): string {
  return relative(GOLDEN_DIR, file).split(sep).join('/');
}

function excluded(path: string): boolean {
  return (
    /^(?:run-report|thresholds)\/v\d+\//u.test(path) ||
    /^config\/invalid\/CONFIG_UNKNOWN_OPTION-[^/]+\.json$/u.test(path)
  );
}

describe('12-AC-08 golden data has only texts of the current code', () => {
  const checked = filesOf(GOLDEN_DIR)
    .map((file) => ({ path: goldenPath(file), text: readFileSync(file, 'utf8') }))
    .filter(({ path }) => !excluded(path));

  test('12-AC-08 no golden file outside the migration data has strings of 1.x', () => {
    expect(checked.length).toBeGreaterThan(100);
    const found = checked.flatMap(({ path, text }) =>
      STALE.filter((s) => text.includes(s)).map((s) => `${path}: ${s}`),
    );
    expect(found).toEqual([]);
  });

  test('12-AC-08 no golden file outside the migration data has a HINT_ code other than HINT_FAILED_TESTS and HINT_STEP_OUTSIDE_REQUESTS', () => {
    const found = checked.flatMap(({ path, text }) =>
      [...text.matchAll(/HINT_[A-Z_]+/gu)]
        .map((m) => m[0])
        .filter((code) => code !== 'HINT_FAILED_TESTS' && code !== 'HINT_STEP_OUTSIDE_REQUESTS')
        .map((code) => `${path}: ${code}`),
    );
    expect(found).toEqual([]);
  });

  test('12-AC-08 the excluded config cases test the rejection of a removed option', () => {
    const cases = filesOf(join(GOLDEN_DIR, 'config', 'invalid'))
      .map(goldenPath)
      .filter((path) => excluded(path));
    expect(cases.length).toBeGreaterThan(0);
    for (const path of cases) {
      const c = JSON.parse(readFileSync(join(GOLDEN_DIR, path), 'utf8')) as {
        expected: { code: string };
      };
      expect(c.expected.code, path).toBe('CONFIG_UNKNOWN_OPTION');
    }
  });

  test('12-AC-08 a golden report of a test run has the shape of 2.0: one main pass and its confirmation passes', () => {
    /** Reports in a golden file: the file itself, its input or the inputs of its cases. */
    const reportsOf = (value: unknown): Record<string, unknown>[] =>
      (Array.isArray(value) ? value : [value]).flatMap((c: unknown) => {
        if (typeof c !== 'object' || c === null) return [];
        const r = 'input' in c ? (c as { input: unknown }).input : c;
        return typeof r === 'object' && r !== null && 'mode' in r && 'passes' in r
          ? [r as Record<string, unknown>]
          : [];
      });
    const reports = checked
      .filter(({ path }) => path.endsWith('.json') && !path.startsWith('run-report/invalid/'))
      .flatMap(({ path, text }) => reportsOf(JSON.parse(text)).map((report) => ({ path, report })))
      .filter(({ report }) => report['mode'] === 'test');
    expect(reports.length).toBeGreaterThan(20);
    const found = reports.flatMap(({ path, report }) => {
      const passes = report['passes'] as RunReport['passes'];
      const evaluation = report['evaluation'] as Partial<RunReport['evaluation']> | undefined;
      const max = evaluation?.confirmation?.maxPasses ?? 0;
      const keys = ['endpoints', 'steps'].flatMap((field) =>
        Object.values((report[field] ?? {}) as Record<string, { perPass?: { pass: number }[] }>),
      );
      const last = Math.max(1, ...keys.flatMap((k) => (k.perPass ?? []).map((p) => p.pass)));
      return passes.planned === 1 && passes.completed <= 1 + max && last <= 1 + max
        ? []
        : [
            `${path}: passes ${JSON.stringify(passes)}, pass ${String(last)}, ${String(max)} confirmation passes at most`,
          ];
    });
    expect(found).toEqual([]);
  });

  test('12-AC-08 the warnings of console/failed-run.json equal the output of the current code', () => {
    const report = (
      JSON.parse(readFileSync(join(GOLDEN_DIR, 'console', 'failed-run.json'), 'utf8')) as {
        input: RunReport;
      }
    ).input;
    const current = (issue: Issue | null | undefined): Issue => {
      if (issue === null || issue === undefined) throw new Error('no issue');
      return issue;
    };
    const expected: Issue[] = [
      ...Array.from({ length: 10 }, (_, i) =>
        current(requestsPendingWarning(new Map([['GET /api/events/live', i + 2]]))),
      ),
      keysOnDefaultsWarning('pw-perf-thresholds.qa.json', 'api', ['GET /api/users/:id'], 'qa'),
      current(
        notConfirmedWarning([
          { kind: 'api', key: 'GET /api/reports/:id' },
          { kind: 'api', key: 'GET /api/search?q' },
        ]),
      ),
      current(
        mutingWarnings(
          [
            {
              kind: 'api',
              key: 'POST /api/reports/export',
              muted: {
                until: '2026-12-31',
                note: 'Depends on report service, tracked in backlog',
                expired: false,
              },
            },
          ],
          report.startedAt.slice(0, 10),
        )[0],
      ),
    ];
    expect(report.warnings).toEqual(expected);
  });
});
