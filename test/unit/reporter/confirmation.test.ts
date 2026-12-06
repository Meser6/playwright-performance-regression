// Confirmation passes of a test run with fake passes (04-REQ-76, 09-REQ-49…53, D-39): pass k runs
// as its own reporter session in the same directory, the way the real process would.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { describeRun } from '../../../src/core/describe/index.ts';
import { failsAnyway, placeConfirmationStops } from '../../../src/core/evaluate/index.ts';
import { parseOutcome, parseRunReport } from '../../../src/core/schema/index.ts';
import type { Outcome, RunReport } from '../../../src/core/types/index.ts';
import type { RunSession } from '../../../src/reporter/session.ts';
import {
  batch,
  confirmationPasses,
  fakeConfig,
  fakeHost,
  fakeTest,
  registered,
  request,
  result,
  session,
  tempDir,
} from './harness.ts';
import type { Captured } from './harness.ts';

let dir: string;
beforeEach(() => {
  dir = tempDir();
  // An absolute limit of 150 ms for GET /api/cart (09-REQ-44).
  writeFileSync(
    join(dir, 'pw-perf-thresholds.json'),
    JSON.stringify({
      schemaVersion: 1,
      kind: 'api',
      generated: null,
      entries: { 'GET /api/cart': { median: 150, percentile: 300, p99: 600 } },
    }),
  );
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const ROOT = { allTests: () => [] };
const PATHS = ['/api/items/1', '/api/cart'];

function readReport(): RunReport {
  const path = join(dir, 'reports/pw-perf', 'report.json');
  const parsed = parseRunReport(readFileSync(path, 'utf8'), path);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  return parsed.value;
}

function readOutcome(): Outcome {
  const path = join(dir, 'reports/pw-perf', 'outcome.json');
  const parsed = parseOutcome(readFileSync(path, 'utf8'), path);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  return parsed.value;
}

interface PassSpec {
  /** Duration of GET /api/cart in this pass. */
  cart: number;
  /** GET /api/items/1 answers 500 in this pass: the errors rule fails the run (09-REQ-72). */
  itemsFail?: boolean;
  /** Tests (by index) that fail in this pass. */
  failed?: number[];
}

/** 10 tests with stable ids, each calling both paths; the cart takes `spec.cart` ms. */
function play(s: RunSession, spec: PassSpec): void {
  for (let i = 0; i < 10; i++) {
    const failed = spec.failed?.includes(i) === true;
    const test = fakeTest(dir, {
      id: `t-${String(i)}`,
      title: `test ${String(i)}`,
      file: i < 5 ? 'cart.spec.ts' : 'items.spec.ts',
      outcome: failed ? 'unexpected' : 'expected',
    });
    s.testBegin();
    s.testEnd(
      test,
      result(
        [
          batch(
            PATHS.map((p) =>
              request(
                p,
                p === '/api/cart' ? spec.cart + (i % 3) : 50,
                p !== '/api/cart' && spec.itemsFail === true ? { status: 500 } : {},
              ),
            ),
          ),
        ],
        {
          status: failed ? 'failed' : 'passed',
        },
      ),
    );
  }
}

interface Run {
  captured: Captured;
  lines: string[];
  returned: { status?: string } | undefined;
}

/** A test run with one planned pass; `passes[k - 1]` is pass k (1: the main pass). */
async function runWith(
  passes: PassSpec[],
  options: {
    confirm?: boolean;
    broken?: number[];
    interrupted?: number[];
    notStarted?: number[];
  } = {},
): Promise<Run> {
  const lines: string[] = [];
  const input = { run: { confirm: options.confirm ?? true } };
  const captured = fakeHost(dir, {
    runPass: confirmationPasses(
      dir,
      (s, pass) => {
        const spec = passes[pass - 1];
        if (spec === undefined) throw new Error(`pass ${String(pass)} was not expected`);
        play(s, spec);
      },
      {
        input,
        lines,
        ...(options.broken === undefined ? {} : { broken: options.broken }),
        ...(options.interrupted === undefined ? {} : { interrupted: options.interrupted }),
        ...(options.notStarted === undefined ? {} : { notStarted: options.notStarted }),
      },
    ),
  });
  const s = session(captured, registered(input, { mode: 'test' }));
  s.begin(fakeConfig(dir), ROOT);
  play(s, passes[0] ?? { cart: 100 });
  const returned = await s.end({ status: 'passed' });
  return { captured, lines, returned };
}

const out = (r: Run): string => r.captured.stdout.join('');
const spawned = (r: Run): (string | undefined)[] =>
  r.captured.passes.map((p) => p.env['PW_PERF_PASS']);
const codes = (issues: { code: string }[]): string[] => issues.map((i) => i.code);

describe('confirmation passes (04-REQ-76)', () => {
  test('04-AC-78 04-AC-71 a slowdown in every pass is confirmed: 3 passes, exit code 2', async () => {
    const r = await runWith([{ cart: 400 }, { cart: 420 }, { cart: 410 }]);
    expect(spawned(r)).toEqual(['2/3', '3/3']);
    expect(out(r)).toContain(
      ': 1 endpoint was slower than usual in the main pass (GET /api/cart). Running confirmation 1 of 2 to rule out chance: ',
    );
    expect(r.lines.join('')).toContain(
      ': confirmation 1 of 2 started: repeating the tests for 1 endpoint (perf mode "test")',
    );
    expect(r.lines.join('')).toContain(': confirmation 1 of 2 done: 10 tests, 20 samples.');
    expect(out(r)).toContain(
      ': confirmation 1 of 2: 1 endpoint still slower than usual (GET /api/cart). Running confirmation 2 of 2: ',
    );
    expect(out(r)).toContain(
      ': confirmation 2 of 2: GET /api/cart was slower than usual in 3 of 3 passes (confirmed in this run).',
    );
    const confirmationLines = [...out(r).split('\n'), ...r.lines.join('').split('\n')].filter(
      (line) => line.includes('confirmation'),
    );
    for (const line of confirmationLines) {
      expect(line).not.toMatch(/\bkey|factor|baseline|spread/u);
    }
    const report = readReport();
    expect(report.passes).toEqual({ planned: 1, completed: 3, failed: [] });
    expect(report.tests).toMatchObject({ expected: 10, unexpected: 0 });
    expect(report.endpoints['GET /api/cart']?.perPass.map((p) => p.pass)).toEqual([1, 2, 3]);
    // The aggregate describes the main pass (09-REQ-54).
    expect(report.endpoints['GET /api/cart']?.count).toBe(10);
    expect(report.evaluation.confirmation).toMatchObject({ mode: 'extra-passes', confirmed: 1 });
    expect(readOutcome().exitCode).toBe(2);
    expect(r.returned).toEqual({ status: 'failed' });
  });

  test('04-AC-78 back to usual in confirmation 1: no pass 3, EVAL_NOT_CONFIRMED, exit code 0', async () => {
    const r = await runWith([{ cart: 400 }, { cart: 100 }]);
    expect(spawned(r)).toEqual(['2/3']);
    expect(out(r)).toContain(
      ': confirmation 1 of 2: nothing was slower than usual again; the slowdowns of the main pass are not confirmed (probably chance).',
    );
    const report = readReport();
    expect(codes(report.warnings)).toContain('EVAL_NOT_CONFIRMED');
    expect(report.passes).toEqual({ planned: 1, completed: 2, failed: [] });
    expect(readOutcome().exitCode).toBe(0);
    expect(r.returned).toBeUndefined();
  });

  test('04-AC-71 without an exceedance no pass starts and no pass file stays', async () => {
    const r = await runWith([{ cart: 100 }]);
    expect(spawned(r)).toEqual([]);
    const report = readReport();
    expect(report.passes).toEqual({ planned: 1, completed: 1, failed: [] });
    expect(report.evaluation.confirmation).toMatchObject({ mode: 'extra-passes', passes: [] });
    expect(out(r)).toContain('1 pass (up to 3 if something is slower)');
  });

  test('04-AC-71 09-AC-53 PW_PERF_CONFIRM=0: one pass, the slowdown is a warning', async () => {
    const r = await runWith([{ cart: 400 }], { confirm: false });
    expect(spawned(r)).toEqual([]);
    expect(out(r)).toContain('1 pass (confirmation off)');
    const report = readReport();
    expect(report.evaluation.confirmation.mode).toBe('off');
    expect(codes(report.warnings)).toContain('EVAL_CONFIRMATION_OFF');
  });

  test('04-AC-72 09-AC-51 a confirmation pass without data: RUN_PASS_FAILED, EVAL_CONFIRMATION_INCOMPLETE, exit code 3', async () => {
    const r = await runWith([{ cart: 400 }], { broken: [2] });
    expect(spawned(r)).toEqual(['2/3']);
    expect(out(r)).toContain(
      ': confirmation 1 of 2 produced no results (exit code 1): 1 endpoint could not be confirmed (see the summary).',
    );
    const report = readReport();
    const failed = report.warnings.find((w) => w.code === 'RUN_PASS_FAILED');
    expect(failed?.message).toContain('confirmation 1 of 2 produced no results (exit code 1');
    expect(codes(report.toolErrors)).toContain('EVAL_CONFIRMATION_INCOMPLETE');
    expect(report.passes).toEqual({ planned: 1, completed: 1, failed: [2] });
    expect(readOutcome().exitCode).toBe(3);
  });

  test('02-AC-31 pass-1.json keeps the samples of the main pass after the second confirmation', async () => {
    const path = join(dir, 'reports/pw-perf', 'pass-1.json');
    const read = (): Record<string, unknown> =>
      JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    const seen: { first?: Record<string, unknown> } = {};
    const lines: string[] = [];
    const input = { run: { confirm: true } };
    const passes: PassSpec[] = [{ cart: 400 }, { cart: 420 }, { cart: 410 }];
    const captured = fakeHost(dir, {
      runPass: confirmationPasses(
        dir,
        (s, pass) => {
          // The file as written after the main pass, before the first confirmation pass.
          if (pass === 2) seen.first = read();
          play(s, passes[pass - 1] ?? { cart: 100 });
        },
        { input, lines },
      ),
    });
    const s = session(captured, registered(input, { mode: 'test' }));
    s.begin(fakeConfig(dir), ROOT);
    play(s, passes[0] ?? { cart: 100 });
    await s.end({ status: 'passed' });
    expect(captured.passes.map((p) => p.env['PW_PERF_PASS'])).toEqual(['2/3', '3/3']);
    const last = read();
    expect(seen.first).toBeDefined();
    expect((last['entries'] as unknown[]).length).toBeGreaterThan(0);
    expect(last['due']).toEqual({ api: 1, step: 0 });
    const { due: _firstDue, ...firstRest } = seen.first ?? {};
    const { due: _lastDue, ...lastRest } = last;
    expect(lastRest).toEqual(firstRest);
  });
});

describe('tests that fail in a confirmation pass (09-REQ-51)', () => {
  test('09-AC-52 04-AC-72 a test failed only in confirmation 1 is a warning; its samples are left out', async () => {
    await runWith([{ cart: 400 }, { cart: 400, failed: [0, 1] }, { cart: 400 }]);
    const report = readReport();
    const warning = report.warnings.find((w) => w.code === 'TESTS_FAILED_IN_CONFIRMATION');
    expect(warning?.message).toContain('2 tests passed in the main pass but failed in');
    expect(warning?.message).toContain('cart.spec.ts');
    expect(report.tests).toMatchObject({ expected: 10, unexpected: 0 });
    // Pass 2 without the samples of the two failed tests and its first, cold call (08-REQ-41).
    expect(report.endpoints['GET /api/cart']?.perPass.find((p) => p.pass === 2)?.n).toBe(7);
    expect(report.evaluation.confirmation.passes[0]).toMatchObject({ pass: 2, failedOnlyHere: 2 });
    expect(readOutcome().exitCode).toBe(2);
  });

  test('09-AC-52 without a slowdown in the end the reporter does not return failed', async () => {
    const r = await runWith([{ cart: 400 }, { cart: 100, failed: [3] }]);
    expect(codes(readReport().warnings)).toContain('TESTS_FAILED_IN_CONFIRMATION');
    expect(readOutcome().exitCode).toBe(0);
    expect(r.returned).toBeUndefined();
  });

  test('09-AC-52 when every test of the pending key fails in confirmation 1 it stays unresolved', async () => {
    const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    await runWith([{ cart: 400 }, { cart: 400, failed: all }]);
    const report = readReport();
    const check = report.endpoints['GET /api/cart']?.evaluation.checks.find(
      (c) => c.rule === 'maxMedian',
    );
    expect(check?.rule === 'maxMedian' ? check.confirmation.status : null).toBe('unresolved');
    expect(codes(report.toolErrors)).toContain('EVAL_CONFIRMATION_INCOMPLETE');
    expect(readOutcome().exitCode).toBe(3);
  });

  test('09-AC-52 a test that fails in both passes stays in the data and gives no warning', async () => {
    await runWith([
      { cart: 400, failed: [0] },
      { cart: 400, failed: [0] },
      { cart: 400, failed: [0] },
    ]);
    const report = readReport();
    expect(codes(report.warnings)).not.toContain('TESTS_FAILED_IN_CONFIRMATION');
    // Every sample but the first, cold call of the pass (08-REQ-41).
    expect(report.endpoints['GET /api/cart']?.perPass.find((p) => p.pass === 2)?.n).toBe(9);
  });
});

describe('a confirmed regression wins over an unresolved confirmation (09-REQ-72, D-81, D-82)', () => {
  const kinds = (report: RunReport) => ({
    warnings: codes(report.warnings),
    toolErrors: codes(report.toolErrors),
  });

  test('09-AC-81 (d) FAILED from the errors rule and a confirmation pass without data: a warning, exit code 2', async () => {
    await runWith([{ cart: 400, itemsFail: true }], { broken: [2] });
    const report = readReport();
    expect(report.evaluation.status).toBe('failed');
    expect(report.toolErrors).toEqual([]);
    const incomplete = report.warnings.find((w) => w.code === 'EVAL_CONFIRMATION_INCOMPLETE');
    expect(incomplete?.message).toBe(
      '1 endpoint slower than usual in the main pass could not be confirmed: confirmation pass 1 of 2 produced no results (exit code 1): GET /api/cart. The run fails anyway; it may be slower too.',
    );
    expect(incomplete?.hint).toMatch(/^The test command ended with exit code 1 before the tests/u);
    expect(report.evaluation.confirmation.passes[0]?.cause).toEqual({
      kind: 'no-results',
      exitCode: 1,
      failedDependencies: [],
      notRun: null,
      measured: null,
    });
    expect(readOutcome().exitCode).toBe(2);
    expect(describeRun(report).reason).toBe(
      '1 endpoint with failing responses; 1 endpoint could not be confirmed',
    );
  });

  test('09-AC-82 (d) 09-AC-81 (e) a confirmation pass ended by SIGTERM: warnings when the run fails anyway, else tool errors', async () => {
    await runWith([{ cart: 400, itemsFail: true }], { interrupted: [2] });
    const failed = readReport();
    expect(kinds(failed)).toEqual({
      warnings: expect.arrayContaining(['RUN_PASS_INTERRUPTED', 'EVAL_CONFIRMATION_INCOMPLETE']),
      toolErrors: [],
    });
    const interrupted = failed.warnings.find((w) => w.code === 'RUN_PASS_INTERRUPTED');
    expect(interrupted?.message).toMatch(
      /was interrupted \(SIGTERM\); .*\. The run fails anyway\.$/u,
    );
    const incomplete = failed.warnings.find((w) => w.code === 'EVAL_CONFIRMATION_INCOMPLETE');
    expect(incomplete?.message).toContain(
      'confirmation pass 1 of 2 was interrupted: GET /api/cart.',
    );
    expect(incomplete?.hint).toMatch(/^The pass was stopped by a signal\./u);
    expect(failed.evaluation.confirmation.passes[0]?.cause?.kind).toBe('interrupted');
    expect(readOutcome().exitCode).toBe(2);
    // The saved report evaluated again gives the same kinds (09-REQ-72 point 1).
    expect(placeConfirmationStops(failed.toolErrors, failed.evaluation).warnings).toEqual([]);
    expect(failsAnyway(failed.evaluation)).toBe(true);

    await runWith([{ cart: 400 }], { interrupted: [2] });
    const passed = readReport();
    expect(passed.evaluation.status).toBe('passed');
    expect(kinds(passed).toolErrors).toEqual(
      expect.arrayContaining(['RUN_PASS_INTERRUPTED', 'EVAL_CONFIRMATION_INCOMPLETE']),
    );
    expect(passed.toolErrors.find((e) => e.code === 'RUN_PASS_INTERRUPTED')?.message).not.toContain(
      'The run fails anyway',
    );
    expect(readOutcome().exitCode).toBe(3);
    expect(placeConfirmationStops(passed.toolErrors, passed.evaluation).toolErrors).toEqual(
      passed.toolErrors,
    );
  });

  test('09-AC-82 (d) 09-AC-81 (e) a confirmation pass that could not be started: the same rule', async () => {
    await runWith([{ cart: 400, itemsFail: true }], { notStarted: [2] });
    const failed = readReport();
    expect(kinds(failed).toolErrors).toEqual([]);
    expect(kinds(failed).warnings).toEqual(
      expect.arrayContaining(['RUN_PASS_SPAWN_FAILED', 'EVAL_CONFIRMATION_INCOMPLETE']),
    );
    const incomplete = failed.warnings.find((w) => w.code === 'EVAL_CONFIRMATION_INCOMPLETE');
    expect(incomplete?.message).toContain('confirmation pass 1 of 2 could not be started:');
    expect(incomplete?.hint).toMatch(/^The test command could not be started again/u);
    expect(failed.evaluation.confirmation.passes[0]?.cause?.kind).toBe('spawn-failed');
    expect(readOutcome().exitCode).toBe(2);

    await runWith([{ cart: 400 }], { notStarted: [2] });
    expect(kinds(readReport()).toolErrors).toEqual(
      expect.arrayContaining(['RUN_PASS_SPAWN_FAILED', 'EVAL_CONFIRMATION_INCOMPLETE']),
    );
    expect(readOutcome().exitCode).toBe(3);
  });

  test('09-AC-81 (g) TESTS_FAILED_IN_CONFIRMATION names a flaky test first (09-REQ-51)', async () => {
    await runWith([{ cart: 400 }, { cart: 400, failed: [0, 1] }, { cart: 400 }]);
    const warning = readReport().warnings.find((w) => w.code === 'TESTS_FAILED_IN_CONFIRMATION');
    expect(warning?.hint).toBe(
      'If these tests fail only sometimes, make them more reliable or set retries in the Playwright config. If they fail every time the test command runs again, run the measurement through the npm script that prepares the test data.',
    );
  });
});
