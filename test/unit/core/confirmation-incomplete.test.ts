// A confirmed regression beside an unresolved confirmation (09-REQ-72, D-81, D-82): the kind of
// EVAL_CONFIRMATION_INCOMPLETE by the status of the evaluation, the causes and hints by cause
// (ConfirmationPass.cause), the verdict and the summary line; G19 of 09, chapter 6.2.
import { describe, expect, test } from 'vitest';
import { describeRun } from '../../../src/core/describe/index.ts';
import { buildOutcome, evaluate } from '../../../src/core/evaluate/index.ts';
import type { ConfirmationPassInput, EvaluateOptions } from '../../../src/core/evaluate/index.ts';
import type { ConfirmationPassCause, RunReport } from '../../../src/core/types/index.ts';
import { buildReport, confirmationIncompleteSpec, smallRun } from './console-reports.ts';
import type { ReportSpec } from './console-reports.ts';
import {
  aggregates,
  config,
  confirmationPass,
  files,
  loaded,
  options,
} from './evaluate-helpers.ts';
import { generated } from './thresholds-helpers.ts';

const ORDERS = 'GET /api/orders/:id';
const EQUIPMENT = 'GET /api/equipment/:id';
const PATHS = { reportJson: null, reportHtml: null, thresholds: [], thresholdsDiff: null };
const codes = (issues: readonly { code: string }[]): string[] => issues.map((i) => i.code);
const incomplete = (report: RunReport) =>
  [...report.warnings, ...report.toolErrors].filter(
    (i) => i.code === 'EVAL_CONFIRMATION_INCOMPLETE',
  );

describe('G19: a confirmed regression and an unresolved key (09-REQ-72 points 1, 3, 5)', () => {
  test('09-AC-81 (a) the entry is a warning, the run fails with exit code 2', () => {
    const report = buildReport(confirmationIncompleteSpec());
    expect(report.evaluation.status).toBe('failed');
    expect(report.toolErrors).toEqual([]);
    const [entry] = incomplete(report);
    expect(codes(report.warnings)).toContain('EVAL_CONFIRMATION_INCOMPLETE');
    expect(entry?.message).toBe(
      `1 endpoint slower than usual in the main pass could not be confirmed: confirmation pass 2 of 2 had no samples of this endpoint, and 1 test that passed in the main pass failed in it: ${EQUIPMENT}. The run fails anyway; it may be slower too.`,
    );
    expect(entry?.hint).toMatch(/^If this test fails only sometimes/u);
    expect(buildOutcome(report, PATHS).exitCode).toBe(2);
    const run = describeRun(report);
    expect(`${run.verdict}  ${run.reason}`).toBe(
      'FAILED  1 endpoint too slow; 1 endpoint could not be confirmed',
    );
    expect(run.lines.find((l) => l.label === 'Confirmation')?.text).toBe(
      '2 endpoints were slower than usual in the main pass → 1 confirmed in this run (3 of 3 passes), 1 could not be confirmed (confirmation pass 2 of 2 had no samples of this endpoint, and 1 test that passed in the main pass failed in it).',
    );
    const orders = report.endpoints[ORDERS]?.evaluation.checks.find((c) => c.rule === 'median');
    expect(orders?.rule === 'median' ? orders.confirmation.status : null).toBe('confirmed');
    // The same report evaluated again gives the same kind of entry (P-06).
    const again = buildReport(confirmationIncompleteSpec());
    expect(codes(again.warnings)).toEqual(codes(report.warnings));
    expect(again.toolErrors).toEqual([]);
  });

  test('09-AC-81 (b) without a confirmed key the entry is a tool error, exit code 3', () => {
    const report = buildReport(confirmationIncompleteSpec(false));
    expect(report.evaluation.status).toBe('passed');
    expect(codes(report.toolErrors)).toEqual(['EVAL_CONFIRMATION_INCOMPLETE']);
    expect(report.toolErrors[0]?.message).not.toContain('The run fails anyway');
    expect(buildOutcome(report, PATHS).exitCode).toBe(3);
    const run = describeRun(report);
    expect(`${run.verdict}  ${run.reason}`).toBe(
      'ERROR  slowdowns could not be confirmed; the performance result is not trustworthy',
    );
  });

  test('09-AC-81 (c) gate.tolerance 2: warned, the entry is a tool error, exit code 3', () => {
    const spec = confirmationIncompleteSpec();
    const report = buildReport({ ...spec, config: { gate: { tolerance: 2 } } });
    expect(report.evaluation.status).toBe('warned');
    expect(codes(report.toolErrors)).toEqual(['EVAL_CONFIRMATION_INCOMPLETE']);
    expect(buildOutcome(report, PATHS).exitCode).toBe(3);
  });
});

/** smallRun with orders exceeded only in the main pass and confirmation pass 2 as `pass`. */
function withPass2(pass: Partial<ConfirmationPassInput>, failing = false): RunReport {
  const run = smallRun({ durations: [[8, 900]] });
  const spec: ReportSpec = { ...run, confirmations: 1, passes: { 2: pass } };
  if (failing) {
    // A key with failing responses: the errors rule fails the run (09-REQ-72 point 1).
    spec.keys = { ...run.keys, 'POST /api/orders': { durations: [[8, 240]], errors: 8 } };
  }
  return buildReport(spec);
}

const cause = (partial: Partial<ConfirmationPassCause>): ConfirmationPassCause => ({
  kind: 'no-results',
  exitCode: null,
  failedDependencies: [],
  notRun: null,
  measured: null,
  ...partial,
});

describe('the causes of an unresolved confirmation (09-REQ-72 point 4)', () => {
  const CASES: {
    name: string;
    pass: Partial<ConfirmationPassInput>;
    ending: string;
    hint: RegExp;
    cause: ConfirmationPassCause | null;
  }[] = [
    {
      name: 'tests-failed',
      pass: { failedOnlyHere: 2 },
      ending:
        'had no samples of this endpoint, and 2 tests that passed in the main pass failed in it',
      hint: /^If these tests fail only sometimes, .* Then run the measurement again\.$/u,
      cause: null,
    },
    {
      name: 'not-called',
      pass: {},
      ending: 'had no samples of this endpoint (the tests did not call it in this pass)',
      hint: /^The tests called them in the main pass but not in this pass/u,
      cause: null,
    },
    {
      name: 'no-results',
      pass: { status: 'no-data', tests: null, exitCode: 1 },
      ending: 'produced no results (exit code 1)',
      hint: /^The test command ended with exit code 1 before the tests produced results/u,
      cause: cause({ kind: 'no-results', exitCode: 1 }),
    },
    {
      name: 'interrupted',
      pass: { status: 'interrupted', tests: null, exitCode: null },
      ending: 'was interrupted',
      hint: /^The pass was stopped by a signal\./u,
      cause: cause({ kind: 'interrupted' }),
    },
    {
      name: 'spawn-failed',
      pass: { status: 'spawn-failed', tests: null },
      ending: 'could not be started',
      hint: /^The test command could not be started again/u,
      cause: cause({ kind: 'spawn-failed' }),
    },
    {
      name: 'setup-failed',
      pass: {
        status: 'no-data',
        tests: null,
        cause: cause({
          kind: 'setup-failed',
          failedDependencies: ['setup'],
          notRun: 3,
          measured: 5,
        }),
      },
      ending: 'did not run the tests that depend on the setup project "setup", which failed',
      hint: /^Fix the failing setup test \(see the Playwright output of this pass\)\./u,
      cause: cause({ kind: 'setup-failed', failedDependencies: ['setup'], notRun: 3, measured: 5 }),
    },
    {
      name: 'tests-not-run',
      pass: {
        status: 'no-data',
        tests: null,
        cause: cause({ kind: 'tests-not-run', notRun: 12, measured: 60 }),
      },
      ending: 'did not run 12 of 60 measured tests',
      hint: /^Look at the Playwright output of this pass for an error before the tests/u,
      cause: cause({ kind: 'tests-not-run', notRun: 12, measured: 60 }),
    },
    {
      name: 'no-samples',
      pass: { status: 'no-data', tests: null, cause: cause({ kind: 'no-samples' }) },
      ending: 'had no samples',
      hint: /^Look at the Playwright output of this pass: failed tests or an error/u,
      cause: cause({ kind: 'no-samples' }),
    },
  ];

  for (const c of CASES) {
    test(`09-AC-81 (e) ${c.name}: the end of the message, the hint and ConfirmationPass.cause`, () => {
      const report = withPass2(c.pass);
      const [entry] = incomplete(report);
      expect(entry?.message).toBe(
        `1 endpoint slower than usual in the main pass could not be confirmed: confirmation pass 1 of 2 ${c.ending}: ${ORDERS}.`,
      );
      expect(entry?.hint).toMatch(c.hint);
      expect(report.evaluation.confirmation.passes[0]?.cause).toEqual(c.cause);
    });
  }

  test('09-AC-81 (e) interrupted beside FAILED from the errors rule: the entry is a warning', () => {
    const report = withPass2({ status: 'interrupted', tests: null }, true);
    expect(report.evaluation.status).toBe('failed');
    expect(codes(report.warnings)).toContain('EVAL_CONFIRMATION_INCOMPLETE');
    expect(report.toolErrors).toEqual([]);
  });

  test('09-AC-81 (f) a pass without samples of key A and a later one without samples of key B: two entries in pass order', () => {
    const run = smallRun({ durations: [[8, 900]] });
    const report = buildReport({
      ...run,
      confirmations: 2,
      keys: {
        ...run.keys,
        [EQUIPMENT]: { durations: [[8, 700]], later: [690], entry: run.keys[ORDERS]?.entry },
      } as ReportSpec['keys'],
      passes: { 3: { failedOnlyHere: 1 } },
    });
    const entries = incomplete(report);
    expect(entries.map((e) => e.message.split(': ')[1])).toEqual([
      'confirmation pass 1 of 2 had no samples of this endpoint (the tests did not call it in this pass)',
      'confirmation pass 2 of 2 had no samples of this endpoint, and 1 test that passed in the main pass failed in it',
    ]);
    expect(entries[0]?.message).toContain(ORDERS);
    expect(entries[1]?.message).toContain(EQUIPMENT);
    expect(entries[0]?.hint).not.toBe(entries[1]?.hint);
    expect(describeRun(report).lines.find((l) => l.label === 'Confirmation')?.text).toContain(
      '2 could not be confirmed (confirmation pass 1 of 2 had no samples of this endpoint (the tests did not call it in this pass); confirmation pass 2 of 2 had no samples of this endpoint, and 1 test that passed in the main pass failed in it)',
    );
  });
});

describe('the merge of a sharded test run (17-REQ-29)', () => {
  const FILE = files(
    loaded(
      'api',
      {
        'POST /api/a': {
          baseline: {
            center: 100,
            passMedians: [100, 100, 100, 100, 100],
            seenInPasses: 5,
            samples: 50,
            class: 'frequent',
            spread: 0.02,
          },
          maxErrorRate: 0.05,
        },
      },
      generated({ sourcePasses: 5, workers: 1 }),
    ),
  );

  test('09-AC-80 (h) 17-AC-19 the cause of a confirmation pass of a shard comes from its file', () => {
    const shardPass = confirmationPass(2, {
      shard: 1,
      status: 'no-data',
      tests: null,
      cause: cause({ kind: 'setup-failed', failedDependencies: ['setup'], notRun: 3, measured: 5 }),
    });
    const spec = {
      durations: [[6, 400]] as [number, number][],
      perPass: [[1, 6, 400]] as [number, number, number][],
    };
    const shard = evaluate(aggregates({ 'POST /api/a': spec }), FILE, config(), {
      ...options(),
      confirmation: { enabled: true, passes: [shardPass] },
    } as EvaluateOptions);
    const checks = Object.fromEntries(
      Object.entries(shard.perKey.api).map(([key, e]) => [
        key,
        e.checks.flatMap((c) => {
          if (c.rule !== 'median' && c.rule !== 'maxMedian') return [];
          const { blocking: _b, confirmation, ...rest } = c;
          return [{ ...rest, observed: null, confirmation: { ...confirmation, shard: 1 } }];
        }),
      ]),
    );
    // The shard file keeps ConfirmationPass.cause (02-REQ-48).
    const passes = shard.confirmation.passes.map((p) => ({ ...p, shard: 1 }));
    expect(passes[0]?.cause?.kind).toBe('setup-failed');
    const merged = evaluate(aggregates({ 'POST /api/a': spec }), FILE, config(), {
      ...options(),
      confirmation: { enabled: true, passes },
      shardTimeChecks: [
        { shard: 1, timeChecks: { api: checks, step: {} }, environment: [], confirmation: passes },
      ] as NonNullable<EvaluateOptions['shardTimeChecks']>,
    } as EvaluateOptions);
    const [entry] = merged.toolErrors.filter((e) => e.code === 'EVAL_CONFIRMATION_INCOMPLETE');
    expect(entry?.message).toContain(
      'confirmation pass 1 of 2 of shard 1 did not run the tests that depend on the setup project "setup", which failed: POST /api/a.',
    );
    expect(entry?.message).not.toContain('produced no results');
    expect(entry?.hint).toMatch(/^Fix the failing setup test/u);
  });
});
