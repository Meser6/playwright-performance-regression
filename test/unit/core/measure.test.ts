// The measure-only run in core (20): the block without an evaluation, the formats, the texts.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { describeRun, slowestTables, testsNotRunIssue } from '../../../src/core/describe/index.ts';
import { assessRun } from '../../../src/core/evaluate/index.ts';
import { nextHint } from '../../../src/core/report/index.ts';
import {
  parseOutcome,
  parseRunReport,
  parseThresholdsFile,
} from '../../../src/core/schema/index.ts';
import type { RunReport } from '../../../src/core/types/index.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import { createAjv, validator } from '../../contract/schemas.ts';
import { buildReport, measureSpec } from './console-reports.ts';

const ajv = createAjv();
const commands = {
  measure: 'PW_PERF_MODE=measure npm run e2e',
  test: 'PW_PERF_MODE=test npm run e2e',
  thresholds: 'PW_PERF_MODE=thresholds npm run e2e',
  check: 'PW_PERF_MODE=check npm run e2e',
};
const next = (report: RunReport): string | null => nextHint({ report, commands, written: [] });

describe('20-AC-03 formats of a measure-only run (20-REQ-06, 20-REQ-07)', () => {
  test('20-AC-03 the report is valid and compares nothing', () => {
    const report = buildReport(measureSpec());
    const validate = validator(ajv, 'run-report.schema.json');
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    expect(parseRunReport(JSON.stringify(report), 'r').ok).toBe(true);
    expect(report).toMatchObject({ schemaVersion: 7, mode: 'measure', thresholdFiles: [] });
    expect(report.evaluation).toMatchObject({
      status: 'none',
      gateEnabled: false,
      environment: [],
      confirmation: { mode: 'off', maxPasses: 0, passes: [], exceededInMainPass: 0 },
      counts: {
        api: { keys: 12, notEvaluated: 12, fromFile: 0, fromDefaults: 0, violations: 0 },
        step: { keys: 2, notEvaluated: 2 },
      },
    });
    for (const a of [...Object.values(report.endpoints), ...Object.values(report.steps)]) {
      expect(a.evaluation).toMatchObject({
        result: 'not-evaluated',
        reason: 'measure-only',
        checks: [],
        baseline: null,
        limits: { maxMedian: null, maxErrorRate: null, maxNonSuccessRate: null },
      });
    }
  });

  test('20-AC-03 v6 reports and v1 outcome files migrate with only another schemaVersion', () => {
    for (const [dir, version, parse] of [
      ['run-report/v6', 7, parseRunReport],
      ['outcome/v1', 2, parseOutcome],
    ] as const) {
      const files = readdirSync(join(GOLDEN_DIR, dir));
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const text = readFileSync(join(GOLDEN_DIR, dir, file), 'utf8');
        expect(parse(text, file), file).toEqual({
          ok: true,
          value: { ...(JSON.parse(text) as object), schemaVersion: version },
        });
      }
    }
  });

  test('20-AC-03 a thresholds file of mode measure is rejected', () => {
    const golden = JSON.parse(
      readFileSync(join(GOLDEN_DIR, 'thresholds/valid', firstGenerated()), 'utf8'),
    ) as { input: { generated: Record<string, unknown> } };
    const file = golden.input;
    expect(parseThresholdsFile(JSON.stringify(file), 't', 'api').ok).toBe(true);
    file.generated['mode'] = 'measure';
    expect(parseThresholdsFile(JSON.stringify(file), 't', 'api').ok).toBe(false);
  });
});

function firstGenerated(): string {
  const dir = join(GOLDEN_DIR, 'thresholds/valid');
  const found = readdirSync(dir).find((f) => {
    const c = JSON.parse(readFileSync(join(dir, f), 'utf8')) as {
      input: { schemaVersion?: number; kind?: string; generated?: unknown };
    };
    return (
      c.input.schemaVersion === 4 && c.input.kind === 'api' && (c.input.generated ?? null) !== null
    );
  });
  if (found === undefined) throw new Error('no golden thresholds file with generated');
  return found;
}

describe('20-AC-05 texts of a measure-only run (20-REQ-09)', () => {
  test('20-AC-05 measured, nothing measured, error: verdict, reason and Next', () => {
    const measured = buildReport(measureSpec());
    const d = describeRun(measured);
    expect([d.verdict, d.reason]).toEqual([
      'MEASURED',
      '12 endpoints and 2 steps; not compared with thresholds',
    ]);
    expect(d.lines).toEqual([
      { label: 'Measured', text: '12 endpoints (94 calls) · 2 steps (16 calls).' },
    ]);
    expect(next(measured)).toBe(
      'to catch slowdowns, learn the usual times first: PW_PERF_MODE=thresholds npm run e2e',
    );

    const nothing = buildReport(measureSpec({ keys: {}, steps: {} }));
    expect(describeRun(nothing)).toMatchObject({
      verdict: 'NOTHING MEASURED',
      reason: 'no requests or steps were recorded',
      lines: [],
    });
    expect(next(nothing)).toMatch(/^nothing was measured: check use\.baseURL/u);

    const error = buildReport(
      measureSpec({ toolErrors: [{ code: 'TESTS_FAILED_TOO_MANY', message: 'm', hint: 'h' }] }),
    );
    expect(describeRun(error).verdict).toBe('ERROR');
    expect(next(error) ?? '').not.toContain('learn the usual times');
  });

  test('20-AC-05 slowest tables: order, at most 10 rows, the rest, the failed column', () => {
    const [api, step] = slowestTables(buildReport(measureSpec()));
    expect(api?.rows).toHaveLength(10);
    expect(api?.rows[0]).toMatchObject({ key: 'GET /api/orders/:id', median: 900, failed: 3 });
    expect(api?.rows[1]?.key).toBe('GET /api/list-09');
    // 11 timed keys: the one without a successful response has no median and is not counted.
    expect(api?.more).toBe('… and 1 more in the report');
    expect(api?.showFailed).toBe(true);
    expect(step).toMatchObject({ title: 'Slowest steps', showFailed: false, more: null });
    expect(step?.rows.map((r) => r.key)).toEqual(['Pay', 'Open the cart']);

    const ties = slowestTables(
      buildReport({
        measureOnly: true,
        keys: { 'GET /b': { durations: [[4, 50]] }, 'GET /a': { durations: [[4, 50]] } },
      }),
    );
    expect(ties.map((t) => t.rows.map((r) => r.key))).toEqual([['GET /a', 'GET /b']]);
    expect(slowestTables(buildReport({ keys: { 'GET /a': { durations: [[4, 50]] } } }))).toEqual(
      [],
    );
  });
});

describe('20-AC-11 warnings of a measure-only run in core (20-REQ-08)', () => {
  test('20-AC-11 TESTS_FAILED, RUN_INCOMPLETE and TESTS_NOT_RUN do not mention an evaluation', () => {
    const texts = (measureOnly: boolean): string => {
      const counts = { expected: 9, unexpected: 1, flaky: 0, skipped: 0 };
      const failed = assessRun(
        { tests: { status: 'failed', ...counts }, maxFailures: 0, measureOnly },
        { maxFailedTestShare: 0.5 },
      );
      const stopped = assessRun(
        { tests: { status: 'timedout', ...counts }, maxFailures: 0, measureOnly },
        { maxFailedTestShare: 0.5 },
      );
      const notRun = testsNotRunIssue(
        { notRun: 1, measured: 10, failedDependencies: ['setup'] },
        false,
        null,
        measureOnly,
      ).issue;
      return [...failed.warnings, ...stopped.toolErrors, notRun]
        .map((i) => `${i.message} ${i.hint}`)
        .join('\n');
    };
    const measure = texts(true);
    expect(measure).toContain('their samples are counted.');
    expect(measure).toContain('The report covers only the samples collected.');
    expect(measure).toContain(
      'Endpoints and steps called only by these tests are missing from the report.',
    );
    expect(measure).not.toMatch(/thresholds|slowdown|performance result|evaluation/u);
    const tested = texts(false);
    expect(tested).toContain('and the performance result still decides.');
    expect(tested).toContain('The evaluation covers only the samples collected.');
    expect(tested).toContain('so their thresholds entries show up as not seen in this run.');
  });
});
