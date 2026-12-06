// Texts of measured tests that did not run (09-REQ-71, 04-REQ-81, D-80, D-82): TESTS_NOT_RUN,
// RUN_PASS_NOT_MEASURED and the parts of the verdict and the summary that come from them.
import type { Issue, RunReport } from '../types/index.ts';
import { listPhrase, plural } from './text.ts';

/** testsNotRun of one pass (09-REQ-71 point 3; the `notRun` field of a pass file, 02-REQ-36). */
export interface NotRun {
  /** Measured tests without a result. */
  notRun: number;
  /** Measured tests of the pass. */
  measured: number;
  /** Failed projects of the `dependencies` closure, in config order; empty: cause unknown. */
  failedDependencies: string[];
}

/** `the setup project "A" failed`, `the setup projects "A" and "B" failed`. */
export function setupFailed(projects: readonly string[]): string {
  const names = projects.map((p) => `"${p}"`);
  return `the setup ${names.length === 1 ? 'project' : 'projects'} ${listPhrase(names, names.length)} failed`;
}

const UNCHECKED =
  'Endpoints and steps called only by these tests were not checked, so their thresholds entries show up as not seen in this run.';
const UNTIL = ': until then a slowdown in the tests that did not run is not detected.';
const FIX_SETUP =
  'Fix the failing setup test (see the Playwright output above), then run the measurement again';
const LOOK =
  'Look for an error before the tests in the Playwright output above (for example a worker that crashed';

/**
 * TESTS_NOT_RUN of the main pass of a test run, a check or a shard (09-REQ-71): an error when
 * nothing was measured (`nothing`), else a warning that requires action (D-82).
 */
export function testsNotRunIssue(
  n: NotRun,
  nothing: boolean,
  shard: { current: number; total: number } | null = null,
): { error: boolean; issue: Issue } {
  const known = n.failedDependencies.length > 0;
  const setup = setupFailed(n.failedDependencies);
  const of = shard === null ? '' : ` of shard ${String(shard.current)}`;
  if (nothing) {
    const head =
      shard === null
        ? 'Nothing was measured'
        : `Shard ${String(shard.current)} of ${String(shard.total)} measured nothing`;
    const tests = plural(n.notRun, 'test');
    const ofThis = shard === null ? '' : ' of this shard';
    return {
      error: true,
      issue: {
        code: 'TESTS_NOT_RUN',
        message: known
          ? `${head}: ${setup}, so the ${tests}${ofThis} that ${n.notRun === 1 ? 'depends' : 'depend'} on ${n.failedDependencies.length === 1 ? 'it' : 'them'} did not run.`
          : `${head}: ${String(n.notRun)} measured ${n.notRun === 1 ? 'test' : 'tests'}${ofThis} did not run.`,
        hint: known
          ? `${FIX_SETUP}.`
          : `${LOOK} or a failing global setup), fix it, then run the measurement again.`,
      },
    };
  }
  return {
    error: false,
    issue: {
      code: 'TESTS_NOT_RUN',
      message: `${String(n.notRun)} of ${String(n.measured)} measured tests${of} did not run${known ? `: ${setup}` : ''}. ${UNCHECKED}`,
      hint: known
        ? `${FIX_SETUP}${UNTIL}`
        : `${LOOK}), fix it, then run the measurement again${UNTIL}`,
    },
  };
}

/** Why a pass was not measured, short (04-REQ-81 point 4): `the setup project "A" failed`. */
export function notMeasuredCause(n: NotRun | null): string {
  if (n === null || n.notRun === 0) return 'no samples';
  return n.failedDependencies.length > 0
    ? setupFailed(n.failedDependencies)
    : `${String(n.notRun)} of ${String(n.measured)} measured tests did not run`;
}

/**
 * The cause in EVAL_CONFIRMATION_INCOMPLETE of a confirmation pass that was not measured
 * (09-REQ-71): `did not run the tests that depend on the setup project "A", which failed`.
 */
export function notMeasuredConfirmationCause(n: NotRun | null): string {
  if (n === null || n.notRun === 0) return 'had no samples';
  if (n.failedDependencies.length === 0) {
    return `did not run ${String(n.notRun)} of ${String(n.measured)} measured tests`;
  }
  const names = n.failedDependencies.map((p) => `"${p}"`);
  return `did not run the tests that depend on the setup ${names.length === 1 ? 'project' : 'projects'} ${listPhrase(names, names.length)}, which failed`;
}

/**
 * RUN_PASS_NOT_MEASURED (04-REQ-81 point 3). `label` is `Pass 1 of 8` or `Confirmation pass 1 of 2`,
 * `samples` whether the pass has samples of measured projects, `end` the closing sentence.
 */
export function passNotMeasuredWarning(
  label: string,
  n: NotRun | null,
  samples: boolean,
  failedTests: number,
  end: string,
): Issue {
  const known = n !== null && n.notRun > 0 && n.failedDependencies.length > 0;
  let message: string;
  if (n === null || n.notRun === 0) {
    const failed = failedTests > 0 ? `; ${plural(failedTests, 'test')} failed` : '';
    message = `${label} measured nothing (no request or step samples${failed}).`;
  } else if (!samples) {
    message = testsNotRunIssue(n, true).issue.message.replace(
      'Nothing was measured',
      `${label} measured nothing`,
    );
  } else {
    message = `${label} is not used: ${String(n.notRun)} of ${String(n.measured)} measured tests did not run${known ? ` because ${setupFailed(n.failedDependencies)}` : ''}.`;
  }
  return {
    code: 'RUN_PASS_NOT_MEASURED',
    message: `${message}${end}`,
    hint: known
      ? 'Fix the failing setup test (see the Playwright output of this pass). If it fails only sometimes (for example a login that times out), make it more reliable or give it retries in the Playwright config: a pass without its setup measures nothing.'
      : 'Look at the Playwright output of this pass: failed tests or an error before the tests.',
  };
}

/** `; some measured tests did not run` of the verdict with the TESTS_NOT_RUN warning (09-REQ-29). */
export function notRunSuffix(report: Pick<RunReport, 'warnings'>): string {
  return report.warnings.some((w) => w.code === 'TESTS_NOT_RUN')
    ? '; some measured tests did not run'
    : '';
}

/**
 * Cause of the ERROR verdict of a TESTS_NOT_RUN error (09-REQ-29): `nothing was measured (the
 * setup project "A" failed)`, in a merge `shard 1 measured nothing (…)`.
 */
export function notRunErrorCause(message: string): string {
  const shard = /^Shard (\d+) of/u.exec(message);
  const head = shard === null ? 'nothing was measured' : `shard ${shard[1] ?? ''} measured nothing`;
  const setup = /: (the setup projects? .+?) failed, so/u.exec(message);
  return setup === null ? head : `${head} (${setup[1] ?? ''} failed)`;
}

/**
 * `7 of 8 passes measured (pass 1: the setup project "A" failed)` of a thresholds run with passes
 * that were not measured (04-REQ-81 point 5); null without them. The causes come from the
 * RUN_PASS_NOT_MEASURED warnings.
 */
export function measuredPassesText(
  report: Pick<RunReport, 'mode' | 'passes' | 'warnings'>,
): string | null {
  if (report.mode !== 'thresholds') return null;
  const causes = new Map<number, string>();
  for (const w of report.warnings) {
    const pass = /^Pass (\d+) of \d+ /u.exec(w.message);
    if (w.code !== 'RUN_PASS_NOT_MEASURED' || pass === null) continue;
    const setup = /(the setup projects? .+?) failed[,.]/u.exec(w.message);
    const tests = /(\d+ of \d+ measured tests did not run)/u.exec(w.message);
    causes.set(
      Number(pass[1]),
      setup !== null ? `${setup[1] ?? ''} failed` : (tests?.[1] ?? 'no samples'),
    );
  }
  if (causes.size === 0) return null;
  const passes = [...causes.keys()].sort((a, b) => a - b);
  const which = `${passes.length === 1 ? 'pass' : 'passes'} ${listPhrase(passes.map(String), passes.length)}`;
  const kinds = new Set(causes.values());
  const [cause] = kinds;
  const detail =
    kinds.size === 1 ? `${which}: ${cause ?? ''}` : `${which} not measured, see the warnings`;
  const { planned, completed } = report.passes;
  return `${String(completed)} of ${plural(planned, 'pass', 'passes')} measured (${detail})`;
}
