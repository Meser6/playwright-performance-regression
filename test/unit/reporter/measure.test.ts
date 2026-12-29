// The measure-only run through the reporter session (20): files, exit codes, banner, warnings.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { PerfConfigInput } from '../../../src/core/config/index.ts';
import type { Outcome, RunReport } from '../../../src/core/types/index.ts';
import type { RegisteredState } from '../../../src/registry/index.ts';
import { createAjv, validator } from '../../contract/schemas.ts';
import {
  batch,
  fakeConfig,
  fakeHost,
  fakeTest,
  registered,
  request,
  result,
  session,
  tempDir,
} from './harness.ts';

const ajv = createAjv();
const validReport = validator(ajv, 'run-report.schema.json');
const validOutcome = validator(ajv, 'outcome.schema.json');

let dir: string;
beforeEach(() => {
  dir = tempDir();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface Options {
  input?: PerfConfigInput;
  mode?: 'measure' | 'test' | 'thresholds';
  /** Tests, and how many of them fail. */
  tests?: number;
  failed?: number;
  ms?: number;
  status?: number;
  workers?: number;
  info?: Partial<NonNullable<RegisteredState['workers']>>;
  /** Tests with request calls only. */
  apiOnly?: boolean;
  /** Tests that record nothing. */
  nothing?: boolean;
}

async function run(
  o: Options = {},
): Promise<{ report: RunReport; outcome: Outcome; out: string; passes: number }> {
  const captured = fakeHost(dir);
  const state: RegisteredState = {
    ...registered(o.input ?? {}, { mode: o.mode ?? 'measure' }),
    workers: {
      baseline: null,
      cores: 10,
      workers: 1,
      legacy: false,
      forced: 1,
      apiOnly: false,
      configured: 8,
      flag: null,
      ...o.info,
    },
  };
  const s = session(captured, state);
  const count = o.tests ?? 20;
  const tests = Array.from({ length: count }, (_, i) =>
    fakeTest(dir, {
      title: `test ${String(i)}`,
      outcome: i < (o.failed ?? 0) ? 'unexpected' : 'expected',
    }),
  );
  s.begin(fakeConfig(dir, { workers: o.workers ?? 1 }), { allTests: () => tests });
  for (const t of tests) {
    s.testBegin();
    const call = request('/api/cart', o.ms ?? 100, { status: o.status ?? 200 });
    const api = {
      method: 'GET',
      url: 'http://app.test/api/a',
      status: 200 as const,
      startTime: 1_763_460_000_000,
      duration: 120,
      source: 'request' as const,
    };
    s.testEnd(
      t,
      result([
        o.apiOnly === true
          ? batch([], {
              collector: { browserName: null, name: 'playwright-js', version: '0.0.0' },
              apiRequests: [api],
            })
          : batch(o.nothing === true ? [] : [call]),
      ]),
    );
  }
  await s.end({ status: (o.failed ?? 0) > 0 ? 'failed' : 'passed' });
  const read = (name: string): unknown =>
    JSON.parse(readFileSync(join(dir, 'reports/pw-perf', name), 'utf8'));
  const report = read('report.json');
  const outcome = read('outcome.json');
  expect(validReport(report), JSON.stringify(validReport.errors)).toBe(true);
  expect(validOutcome(outcome), JSON.stringify(validOutcome.errors)).toBe(true);
  return {
    report: report as RunReport,
    outcome: outcome as Outcome,
    out: captured.stdout.join(''),
    passes: captured.passes.length,
  };
}

const codes = (issues: readonly { code: string }[]): string[] => issues.map((i) => i.code);

describe('20-AC-04 the outcome of a measure-only run (20-REQ-07, 20-REQ-12)', () => {
  test('20-AC-04 slow and failing responses end with code 0 and status none', async () => {
    for (const o of [{ ms: 30_000 }, { status: 500 }]) {
      const { outcome, report } = await run(o);
      expect(outcome).toMatchObject({
        schemaVersion: 2,
        mode: 'measure',
        exitCode: 0,
        evaluation: { status: 'none', gateEnabled: false },
        toolErrors: [],
      });
      expect(outcome.paths.thresholds).toEqual([]);
      expect(report.passes).toEqual({ planned: 1, completed: 1, failed: [] });
    }
  });

  test('20-AC-04 too many failed tests end with code 3; the status stays none', async () => {
    const { outcome } = await run({ failed: 10 });
    expect(outcome.exitCode).toBe(3);
    expect(codes(outcome.toolErrors)).toEqual(['TESTS_FAILED_TOO_MANY']);
    expect(outcome.evaluation).toEqual({ status: 'none', gateEnabled: false });
  });

  test('20-AC-04 one pass, no thresholds files, no junit.xml, no pass files; a broken thresholds file is not read', async () => {
    writeFileSync(join(dir, 'pw-perf-thresholds.json'), '{ broken');
    const { outcome, report, out, passes } = await run({
      input: { report: { junit: true } },
      ms: 30_000,
    });
    expect(outcome.exitCode).toBe(0);
    expect(passes).toBe(0);
    expect(readFileSync(join(dir, 'pw-perf-thresholds.json'), 'utf8')).toBe('{ broken');
    const files = readdirSync(join(dir, 'reports/pw-perf'));
    expect(files).toEqual(expect.arrayContaining(['outcome.json', 'report.html', 'report.json']));
    expect(files.filter((f) => f === 'junit.xml' || f.startsWith('pass-'))).toEqual([]);
    expect(existsSync(join(dir, 'pw-perf-thresholds.steps.json'))).toBe(false);
    expect(codes(report.warnings)).toEqual([]);
    expect(out).toContain('measure-only run');
    expect(out).toContain('20 tests × 1 pass = 20 test runs');
    expect(out).toContain('performance measured, not compared with thresholds');
    expect(out).not.toMatch(/no thresholds yet|confirmation/iu);
  });
});

describe('20-AC-11 warnings of a measure-only run (20-REQ-08)', () => {
  test('20-AC-11 no THRESHOLDS_* or EVAL_* warnings without thresholds files', async () => {
    const { report } = await run();
    expect(codes(report.warnings).filter((c) => /^(THRESHOLDS|EVAL)_/u.test(c))).toEqual([]);
    const nothing = await run({ nothing: true });
    expect(nothing.report.warnings.find((w) => w.code === 'EVAL_NO_SAMPLES')?.message).toBe(
      'The run recorded no samples, so nothing was measured.',
    );
  });

  test('20-AC-11 the hints about run.apiOnly do not say to derive thresholds again', async () => {
    const hint = async (o: Options, code: string): Promise<string | undefined> =>
      (await run(o)).report.warnings.find((w) => w.code === code)?.hint;
    const request1 = { apiOnly: true } as const;
    const measure = await hint(request1, 'RUN_NO_BROWSER_TESTS');
    expect(measure).toMatch(/so perf runs take less time\.$/u);
    expect(await hint({ ...request1, mode: 'thresholds' }, 'RUN_NO_BROWSER_TESTS')).toBe(
      `${measure ?? ''} Then derive the thresholds again.`,
    );
    const parallel = {
      input: { run: { apiOnly: true } },
      workers: 4,
      info: { apiOnly: true, forced: 4, workers: 4, configured: 4 },
    };
    expect(await hint(parallel, 'RUN_BROWSER_TESTS_PARALLEL')).toBe(
      'Remove run.apiOnly from the perf config (these tests open a browser): browser tests are measured on 1 worker.',
    );
    expect(await hint({ ...parallel, mode: 'thresholds' }, 'RUN_BROWSER_TESTS_PARALLEL')).toContain(
      'and derive the thresholds again',
    );
  });
});
