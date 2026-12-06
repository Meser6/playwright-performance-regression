// Measured tests that did not run because a setup project failed (09-REQ-71, 04-REQ-81, D-80,
// D-82): every pass is its own reporter session in the same directory, with a test tree whose
// skipped tests have no result, as Playwright gives them.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { formatSummary } from '../../../src/console/summary.ts';
import { describeRun, nextStep } from '../../../src/core/describe/index.ts';
import { parseOutcome, parseRunReport } from '../../../src/core/schema/index.ts';
import type { Issue, Outcome, RunReport } from '../../../src/core/types/index.ts';
import { testsNotRun } from '../../../src/reporter/not-run.ts';
import type { RunSession } from '../../../src/reporter/session.ts';
import type { ReporterHost, TestLike } from '../../../src/reporter/types.ts';
import {
  batch,
  fakeConfig,
  fakeHost,
  fakeTest,
  project,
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
  writeFileSync(
    join(dir, 'pw-perf-thresholds.json'),
    JSON.stringify({
      schemaVersion: 1,
      kind: 'api',
      generated: null,
      entries: {
        'GET /api/cart': { median: 150, percentile: 300, p99: 600 },
        'GET /api/items/:id': { median: 150, percentile: 300, p99: 600 },
      },
    }),
  );
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** One pass: whether the setup test fails and the timings of the measured projects. */
interface Pass {
  setupFails?: boolean;
  /** The setup project has only its 1 test (1 of 1 executions fails with setupFails). */
  lone?: boolean;
  /** GET /api/cart of the api tests; null: the api tests call nothing. */
  cart?: number | null;
  /** GET /api/cart of the e2e tests too (they always call GET /api/items/1). */
  e2eCart?: number;
}

const PROJECTS = [project('setup'), project('e2e', { dependencies: ['setup'] }), project('api')];

/** The tests of a pass: 1 setup test, 10 e2e tests (`e2e`) and 6 api tests (`api`). */
function play(s: RunSession, spec: Pass, measured: readonly string[]): void {
  const setup = fakeTest(dir, {
    id: 'setup',
    project: 'setup',
    file: 'auth.setup.ts',
    title: 'login',
    outcome: spec.setupFails === true ? 'unexpected' : 'expected',
  });
  // 10 setup tests, 1 of them fails: within gate.maxFailedTestShare (09-REQ-24).
  const tests: { test: TestLike; calls: [string, number][] | null }[] = [
    { test: setup, calls: [] },
    ...Array.from({ length: spec.lone === true ? 0 : 9 }, (_, i) => ({
      test: fakeTest(dir, {
        id: `s${String(i)}`,
        project: 'setup',
        file: 'auth.setup.ts',
        title: `seed ${String(i)}`,
      }),
      calls: [] as [string, number][],
    })),
  ];
  if (measured.includes('e2e')) {
    for (let i = 0; i < 10; i++) {
      const calls: [string, number][] = [['/api/items/1', 60 + i]];
      if (spec.e2eCart !== undefined) calls.push(['/api/cart', spec.e2eCart + i]);
      tests.push({
        test: fakeTest(dir, {
          id: `e${String(i)}`,
          project: 'e2e',
          file: 'e2e.spec.ts',
          title: `e2e ${String(i)}`,
        }),
        calls: spec.setupFails === true ? null : calls,
      });
    }
  }
  if (measured.includes('api')) {
    for (let i = 0; i < 6; i++) {
      const cart = spec.cart === undefined ? 100 : spec.cart;
      tests.push({
        test: fakeTest(dir, {
          id: `a${String(i)}`,
          project: 'api',
          file: 'api.spec.ts',
          title: `api ${String(i)}`,
        }),
        calls: cart === null ? [] : [['/api/cart', cart + i]],
      });
    }
  }
  const tree = tests.map(({ test, calls }) => ({ ...test, results: calls === null ? [] : [{}] }));
  s.begin(fakeConfig(dir, { projects: PROJECTS }), { allTests: () => tree });
  for (const { test, calls } of tests) {
    if (calls === null) continue;
    s.testBegin();
    const failed = test.id === 'setup' && spec.setupFails === true;
    s.testEnd(
      test,
      result([batch(calls.map(([p, ms]) => request(p, ms)))], {
        status: failed ? 'failed' : 'passed',
      }),
    );
  }
}

interface Run {
  captured: Captured;
  lines: string[];
  report: RunReport;
  outcome: Outcome;
}

/** A run of `mode` whose pass k is `passes[k - 1]`. */
async function runWith(
  passes: Pass[],
  options: { measured?: string[]; mode?: 'test' | 'thresholds' } = {},
): Promise<Run> {
  const measured = options.measured ?? ['e2e', 'api'];
  const mode = options.mode ?? 'test';
  const input = mode === 'thresholds' ? { run: { passes: { thresholds: passes.length } } } : {};
  const lines: string[] = [];
  const runPass: ReporterHost['runPass'] = async (_command, env) => {
    const [index, total] = (env['PW_PERF_PASS'] ?? '').split('/').map(Number);
    if (index === undefined || total === undefined) throw new Error('no PW_PERF_PASS');
    const later = fakeHost(dir);
    const s = session(
      later,
      registered(
        input,
        { mode, runId: env['PW_PERF_RUN_ID'] ?? '', pass: { index, total } },
        measured,
      ),
    );
    play(s, passes[index - 1] ?? {}, measured);
    await s.end({ status: passes[index - 1]?.setupFails === true ? 'failed' : 'passed' });
    lines.push(...later.stdout);
    return { code: 0, signal: null };
  };
  const captured = fakeHost(dir, { runPass });
  const s = session(captured, registered(input, { mode }, measured));
  const main = passes[0] ?? {};
  play(s, main, measured);
  await s.end({ status: main.setupFails === true ? 'failed' : 'passed' });
  const read = (name: string): string => readFileSync(join(dir, 'reports/pw-perf', name), 'utf8');
  const report = parseRunReport(read('report.json'), 'report.json');
  const outcome = parseOutcome(read('outcome.json'), 'outcome.json');
  if (!report.ok || !outcome.ok) throw new Error('no report');
  return { captured, lines, report: report.value, outcome: outcome.value };
}

const codes = (issues: readonly Issue[]): string[] => issues.map((i) => i.code);
const find = (issues: readonly Issue[], code: string): Issue | undefined =>
  issues.find((i) => i.code === code);
const COMMANDS = { thresholds: 'T', check: 'C' };

describe('testsNotRun (09-REQ-71 point 3)', () => {
  test('09-AC-80 tests without a result of measured projects and the failed dependencies', () => {
    const projects = [
      { name: 'setup', dependencies: [] },
      { name: 'data', dependencies: ['setup'] },
      { name: 'e2e', dependencies: ['data'] },
      { name: 'api', dependencies: [] },
    ];
    const t = (p: string, results: number, outcome = 'expected') => ({
      project: p,
      results,
      outcome,
    });
    expect(
      testsNotRun(
        [
          t('setup', 1, 'unexpected'),
          t('data', 0, 'skipped'),
          t('e2e', 0, 'skipped'),
          t('e2e', 0, 'skipped'),
          t('api', 1),
          t('api', 1, 'skipped'),
        ],
        projects,
        new Set(['e2e', 'api']),
      ),
    ).toEqual({ notRun: 2, measured: 4, failedDependencies: ['setup'] });
    // A skipped test (test.skip()) has a result; a crashed worker: no failed dependency.
    expect(
      testsNotRun([t('e2e', 1, 'skipped'), t('e2e', 0, 'skipped')], projects, new Set(['e2e'])),
    ).toEqual({
      notRun: 1,
      measured: 2,
      failedDependencies: [],
    });
  });
});

describe('the main pass of a test run (09-REQ-71, D-82)', () => {
  test('09-AC-80 (a) nothing measured: TESTS_NOT_RUN is an error, no EVAL_NO_SAMPLES, exit code 3', async () => {
    const r = await runWith([{ setupFails: true }], { measured: ['e2e'] });
    const error = find(r.report.toolErrors, 'TESTS_NOT_RUN');
    expect(error?.message).toBe(
      'Nothing was measured: the setup project "setup" failed, so the 10 tests that depend on it did not run.',
    );
    expect(error?.hint).toBe(
      'Fix the failing setup test (see the Playwright output above), then run the measurement again.',
    );
    expect(codes(r.report.warnings)).toContain('TESTS_FAILED');
    expect(codes(r.report.warnings)).not.toContain('EVAL_NO_SAMPLES');
    expect(describeRun(r.report)).toMatchObject({
      verdict: 'ERROR',
      reason:
        'nothing was measured (the setup project "setup" failed); the performance result is not trustworthy',
    });
    expect(nextStep(r.report, COMMANDS)).toBeNull();
    expect(r.outcome.exitCode).toBe(3);
    expect(r.captured.passes).toEqual([]);
  });

  test('09-AC-80 (a) the setup test as the only execution: one error, TESTS_FAILED a warning', async () => {
    // 1 of 1 executions failed (above gate.maxFailedTestShare), D-85.
    const r = await runWith([{ setupFails: true, lone: true }], { measured: ['e2e'] });
    expect(codes(r.report.toolErrors)).toEqual(['TESTS_NOT_RUN']);
    expect(codes(r.report.warnings)).toContain('TESTS_FAILED');
    expect(describeRun(r.report).reason).toBe(
      'nothing was measured (the setup project "setup" failed); the performance result is not trustworthy',
    );
    expect(r.outcome.exitCode).toBe(3);
  });

  test('09-AC-80 (b) 09-AC-82 (a) a partial measurement is a warning; the measured keys are checked', async () => {
    const r = await runWith([{ setupFails: true }]);
    expect(r.report.toolErrors).toEqual([]);
    const warning = find(r.report.warnings, 'TESTS_NOT_RUN');
    expect(warning).toEqual({
      code: 'TESTS_NOT_RUN',
      message:
        '10 of 16 measured tests did not run: the setup project "setup" failed. Endpoints and steps called only by these tests were not checked, so their thresholds entries show up as not seen in this run.',
      hint: 'Fix the failing setup test (see the Playwright output above), then run the measurement again: until then a slowdown in the tests that did not run is not detected.',
    });
    const unseen = find(r.report.warnings, 'THRESHOLDS_UNSEEN_ENTRIES');
    expect(unseen?.message).toContain(
      ' Some measured tests did not run in this run (TESTS_NOT_RUN), which is the likely reason.',
    );
    expect(unseen?.hint).toContain('Do not remove these entries now');
    expect(describeRun(r.report).reason).toBe(
      'nothing too slow or failing (1 endpoint checked); some measured tests did not run',
    );
    // Row 6a (thresholds of 1.x) comes first; without it row 6b.
    const v2 = {
      ...r.report,
      warnings: r.report.warnings.filter((w) => w.code !== 'THRESHOLDS_METHOD_OUTDATED'),
    };
    expect(nextStep(v2, COMMANDS)).toBe(
      'some measured tests did not run, so their slowdowns were not checked: fix what stopped them (see TESTS_NOT_RUN under Requires action) and run again',
    );
    const console = formatSummary(r.report, { width: 120, color: false, ascii: false });
    expect(console).toMatch(/Requires action[^]*TESTS_NOT_RUN/u);
    expect(r.outcome.exitCode).toBe(0);
  });

  test('09-AC-82 (b) the setup fails in every pass: the confirmation passes are measured, exit code 2', async () => {
    const slow = { setupFails: true, cart: 400 };
    const r = await runWith([slow, slow, slow]);
    expect(codes(r.report.warnings)).not.toContain('RUN_PASS_NOT_MEASURED');
    expect(r.report.evaluation.confirmation.confirmed).toBe(1);
    expect(describeRun(r.report)).toMatchObject({
      verdict: 'FAILED',
      reason: '1 endpoint too slow; some measured tests did not run',
    });
    expect(r.outcome.exitCode).toBe(2);
    expect(r.lines.join('')).not.toContain('not measured');
  });

  test('09-AC-82 (c) the setup fails only in the main pass: the e2e samples stay out of the confirmation', async () => {
    const r = await runWith([
      { setupFails: true, cart: 400 },
      { cart: 400, e2eCart: 20 },
      { cart: 400, e2eCart: 20 },
    ]);
    expect(r.report.evaluation.confirmation.confirmed).toBe(1);
    expect(r.outcome.exitCode).toBe(2);
  });

  test('09-AC-80 (e) 04-AC-81 (d) a confirmation pass whose setup failed is not measured', async () => {
    const r = await runWith([{ e2eCart: 400 }, { setupFails: true }], { measured: ['e2e'] });
    expect(find(r.report.warnings, 'RUN_PASS_NOT_MEASURED')?.message).toBe(
      'Confirmation pass 1 of 2 measured nothing: the setup project "setup" failed, so the 10 tests that depend on it did not run. Slowdowns that needed this pass could not be confirmed.',
    );
    expect(r.report.evaluation.confirmation.passes[0]?.status).toBe('no-data');
    expect(r.report.passes.failed).toEqual([2]);
    expect(r.report.evaluation.confirmation.unresolved).toBe(1);
    expect(find(r.report.toolErrors, 'EVAL_CONFIRMATION_INCOMPLETE')?.message).toContain(
      'did not run the tests that depend on the setup project "setup", which failed',
    );
    expect(r.lines.join('')).toContain(
      'confirmation 1 of 2 done: 10 tests, 0 samples — not measured (the setup project "setup" failed).',
    );
  });

  test('09-AC-80 (d) EVAL_NO_SAMPLES with failed tests: fix them first', async () => {
    const r = await runWith([{ setupFails: true, cart: null }], { measured: ['api'] });
    const warning = find(r.report.warnings, 'EVAL_NO_SAMPLES');
    expect(warning?.hint).toMatch(/^Some tests failed \(see the Playwright output above\)/u);
    expect(warning?.hint).not.toContain('baseURL');
    expect(nextStep(r.report, COMMANDS)).toBe(
      'nothing was measured and some tests failed: fix them (see the Playwright output above) and run again',
    );
    expect(r.outcome.exitCode).toBe(0);
  });
});

/** A run whose first pass begins with `config` (maxFailures, shard); one pass. */
async function runOne(
  spec: Pass,
  config: { maxFailures?: number; shard?: { current: number; total: number } },
  mode: 'test' | 'check' = 'test',
): Promise<{ captured: Captured; dir: string }> {
  const captured = fakeHost(dir);
  const s = session(captured, registered({}, { mode }, ['e2e', 'api']));
  const original = s.begin.bind(s);
  s.begin = (c, suite) =>
    original({ ...c, maxFailures: config.maxFailures ?? 0, shard: config.shard ?? null }, suite);
  play(s, spec, ['e2e', 'api']);
  await s.end({ status: spec.setupFails === true ? 'failed' : 'passed' });
  return { captured, dir };
}

describe('maxFailures, a check and a shard (09-REQ-71, 17-REQ-07)', () => {
  test('09-AC-80 (f) a run stopped by maxFailures is RUN_INCOMPLETE without TESTS_NOT_RUN', async () => {
    await runOne({ setupFails: true }, { maxFailures: 1 });
    const report = JSON.parse(
      readFileSync(join(dir, 'reports/pw-perf/report.json'), 'utf8'),
    ) as RunReport;
    expect(codes(report.toolErrors)).toContain('RUN_INCOMPLETE');
    expect(codes([...report.toolErrors, ...report.warnings])).not.toContain('TESTS_NOT_RUN');
  });

  test('09-AC-80 (g) 17-AC-20 a shard: an error when it measured nothing, else a warning', async () => {
    const shard = { current: 1, total: 2 };
    await runOne({ setupFails: true, cart: null }, { shard });
    const path = join(dir, 'reports/pw-perf/shard-1-of-2.json');
    const empty = JSON.parse(readFileSync(path, 'utf8')) as {
      toolErrors: Issue[];
      warnings: Issue[];
    };
    expect(find(empty.toolErrors, 'TESTS_NOT_RUN')?.message).toBe(
      'Shard 1 of 2 measured nothing: the setup project "setup" failed, so the 10 tests of this shard that depend on it did not run.',
    );
    rmSync(join(dir, 'reports'), { recursive: true, force: true });
    await runOne({ setupFails: true }, { shard });
    const partial = JSON.parse(readFileSync(path, 'utf8')) as {
      toolErrors: Issue[];
      warnings: Issue[];
    };
    expect(partial.toolErrors).toEqual([]);
    expect(find(partial.warnings, 'TESTS_NOT_RUN')?.message).toMatch(
      /^10 of 16 measured tests of shard 1 did not run: the setup project "setup" failed\. /u,
    );
    const outcome = JSON.parse(
      readFileSync(join(dir, 'reports/pw-perf/outcome.json'), 'utf8'),
    ) as Outcome;
    expect(outcome.exitCode).toBe(0);
  });

  test('09-AC-80 (g) 17-AC-20 the merged verdict names the shard that measured nothing', () => {
    const report = {
      ...JSON.parse(JSON.stringify(emptyReportStub())),
      toolErrors: [
        {
          code: 'TESTS_NOT_RUN',
          message:
            'Shard 1 of 2 measured nothing: the setup project "setup" failed, so the 3 tests of this shard that depend on it did not run.',
        },
      ],
    } as RunReport;
    expect(describeRun(report).reason).toBe(
      'shard 1 measured nothing (the setup project "setup" failed); the performance result is not trustworthy',
    );
  });

  test('09-AC-80 04-REQ-53 a check reports TESTS_NOT_RUN like a test run', async () => {
    const { captured } = await runOne({ setupFails: true, cart: null }, {}, 'check');
    expect(captured.stdout.join('')).toContain('TESTS_NOT_RUN');
    expect(existsSync(join(dir, 'reports/pw-perf/report.json'))).toBe(false);
  });
});

describe('passes that were not measured in a thresholds run (04-REQ-81)', () => {
  test('04-AC-81 (a) pass 1 not measured: the thresholds use the other passes', async () => {
    const pass = { cart: 100 };
    const r = await runWith([{ setupFails: true }, pass, pass, pass], {
      mode: 'thresholds',
      measured: ['e2e'],
    });
    expect(r.report.warnings.filter((w) => w.code === 'RUN_PASS_NOT_MEASURED')).toEqual([
      {
        code: 'RUN_PASS_NOT_MEASURED',
        message:
          'Pass 1 of 4 measured nothing: the setup project "setup" failed, so the 10 tests that depend on it did not run. The thresholds use the 3 measured passes.',
        hint: expect.stringMatching(
          /^Fix the failing setup test \(see the Playwright output of this pass\)\./u,
        ) as unknown as string,
      },
    ]);
    expect(r.report.passes).toEqual({ planned: 4, completed: 3, failed: [1] });
    const perPass = r.report.endpoints['GET /api/items/:id']?.perPass ?? [];
    expect(perPass.map((p) => p.pass)).toEqual([2, 3, 4]);
    const file = JSON.parse(readFileSync(join(dir, 'pw-perf-thresholds.json'), 'utf8')) as {
      generated: { sourcePasses: number };
    };
    expect(file.generated.sourcePasses).toBe(3);
    expect(r.outcome.exitCode).toBe(0);
    const header = formatSummary(r.report, { width: 200, color: false, ascii: false });
    expect(header).toContain('3 of 4 passes measured (pass 1: the setup project "setup" failed)');
  });

  test('04-AC-81 (b) 10-AC-39 fewer than 3 measured passes write no thresholds file', async () => {
    const before = readFileSync(join(dir, 'pw-perf-thresholds.json'), 'utf8');
    const r = await runWith([{ setupFails: true }, {}, { setupFails: true }, {}], {
      mode: 'thresholds',
      measured: ['e2e'],
    });
    expect(codes(r.report.warnings).filter((c) => c === 'RUN_PASS_NOT_MEASURED')).toHaveLength(2);
    expect(find(r.report.toolErrors, 'THRESHOLDS_SOURCE_INCOMPLETE')?.message).toBe(
      'Only 2 of 4 passes were measured (passes 1 and 3 were not: see the warnings); at least 3 are needed to learn how much timings vary between passes. No thresholds file was written.',
    );
    expect(readFileSync(join(dir, 'pw-perf-thresholds.json'), 'utf8')).toBe(before);
    expect(r.outcome.exitCode).toBe(3);
    expect(r.lines.join('')).toContain(
      'pass 3/4 done: 10 tests, 0 samples — not measured (the setup project "setup" failed).',
    );
  });

  test('10-AC-40 no pass measured because of a failed setup: one error naming the passes', async () => {
    const before = readFileSync(join(dir, 'pw-perf-thresholds.json'), 'utf8');
    const pass: Pass = { setupFails: true, lone: true };
    const r = await runWith([pass, pass, pass, pass, pass], {
      mode: 'thresholds',
      measured: ['e2e'],
    });
    expect(codes(r.report.toolErrors)).toEqual(['THRESHOLDS_SOURCE_INCOMPLETE']);
    expect(r.report.toolErrors[0]?.message).toMatch(
      /^No pass of 5 was measured \(see the warnings\); /u,
    );
    expect(codes(r.report.warnings).filter((c) => c === 'RUN_PASS_NOT_MEASURED')).toHaveLength(5);
    expect(codes(r.report.warnings)).toContain('TESTS_FAILED');
    expect(codes(r.report.warnings)).not.toContain('EVAL_NO_SAMPLES');
    expect(readFileSync(join(dir, 'pw-perf-thresholds.json'), 'utf8')).toBe(before);
    expect(r.outcome.exitCode).toBe(3);
    // 06-AC-25: nothing was measured, so no line about test.step blocks.
    expect(r.captured.stdout.join('')).not.toContain('No test.step blocks found');
  });

  test('04-AC-81 (c) a pass without samples is not measured', async () => {
    const r = await runWith([{}, { cart: null }, {}, {}], {
      mode: 'thresholds',
      measured: ['api'],
    });
    expect(find(r.report.warnings, 'RUN_PASS_NOT_MEASURED')?.message).toBe(
      'Pass 2 of 4 measured nothing (no request or step samples). The thresholds use the 3 measured passes.',
    );
    expect(r.report.passes).toEqual({ planned: 4, completed: 3, failed: [2] });
  });
});

/** A minimal test report for describeRun. */
function emptyReportStub(): unknown {
  return JSON.parse(
    readFileSync(join(import.meta.dirname, '../../golden/console/tool-error.json'), 'utf8'),
  ).input as unknown;
}
