// Confirmation that could not finish (09-REQ-51, 09-REQ-72, D-81, D-82): the cause of a
// confirmation pass without values (ConfirmationPass.cause), the cause of a key in it, the end of
// the EVAL_CONFIRMATION_INCOMPLETE message and its hint by cause, and the rule that turns this
// entry and RUN_PASS_INTERRUPTED / RUN_PASS_SPAWN_FAILED of a confirmation pass into warnings when
// the run fails anyway.
import { listPhrase, noun, plural } from '../describe/text.ts';
import type { ConfirmationPass, ConfirmationPassCause, Issue, Kind } from '../types/index.ts';
import { KINDS } from '../types/index.ts';

/** Why a check stayed unresolved (09-REQ-72 point 4): the cause of its pass, or of the key in it. */
export type UnresolvedKind = ConfirmationPassCause['kind'] | 'tests-failed' | 'not-called';

/** A confirmation pass as the reporter knows it: its status and, when known, its exit code. */
export interface PassCauseInput {
  status: ConfirmationPass['status'];
  exitCode?: number | null;
  cause?: ConfirmationPassCause | null;
}

/**
 * ConfirmationPass.cause (02-REQ-48, 09-REQ-72 point 4): the cause the reporter set (a pass that
 * was not measured, 04-REQ-81), else the one its status gives; null for a completed pass.
 */
export function passCause(pass: PassCauseInput): ConfirmationPassCause | null {
  if (pass.cause !== undefined && pass.cause !== null) return pass.cause;
  const none = { exitCode: null, failedDependencies: [], notRun: null, measured: null };
  switch (pass.status) {
    case 'completed':
      return null;
    case 'no-data':
      return { ...none, kind: 'no-results', exitCode: pass.exitCode ?? null };
    default:
      return { ...none, kind: pass.status };
  }
}

/**
 * The cause of a pass that was not measured (04-REQ-81, 09-REQ-71): `setup-failed` with the failed
 * setup projects, `tests-not-run` without a known cause, `no-samples` without tests that did not run.
 */
export function notMeasuredPassCause(
  n: { notRun: number; measured: number; failedDependencies: string[] } | null,
): ConfirmationPassCause {
  if (n === null || n.notRun === 0) {
    return {
      kind: 'no-samples',
      exitCode: null,
      failedDependencies: [],
      notRun: null,
      measured: null,
    };
  }
  return {
    kind: n.failedDependencies.length > 0 ? 'setup-failed' : 'tests-not-run',
    exitCode: null,
    failedDependencies: [...n.failedDependencies],
    notRun: n.notRun,
    measured: n.measured,
  };
}

/** The cause of a key left unresolved by `pass` (09-REQ-72 point 4). */
export function unresolvedKind(
  pass: Pick<ConfirmationPass, 'cause' | 'failedOnlyHere'>,
): UnresolvedKind {
  if (pass.cause !== null) return pass.cause.kind;
  return pass.failedOnlyHere > 0 ? 'tests-failed' : 'not-called';
}

/** `this endpoint`, `these endpoints`, `these endpoints and steps`. */
function which(keys: readonly { kind: Kind }[]): string {
  if (keys.length === 1) return `this ${noun(keys[0]?.kind ?? 'api', 1)}`;
  const kinds = KINDS.filter((kind) => keys.some((k) => k.kind === kind));
  return `these ${kinds.map((kind) => noun(kind, 2)).join(' and ')}`;
}

function setupProjects(projects: readonly string[]): string {
  const names = projects.map((p) => `"${p}"`);
  return `the setup ${names.length === 1 ? 'project' : 'projects'} ${listPhrase(names, names.length)}`;
}

/**
 * The end of the EVAL_CONFIRMATION_INCOMPLETE message after `confirmation pass 1 of 2` (09-REQ-51,
 * 09-REQ-72 point 4), e.g. `produced no results (exit code 1)`. `keys` are the keys of the entry.
 */
export function unresolvedEnding(
  kind: UnresolvedKind,
  pass: Pick<ConfirmationPass, 'cause' | 'failedOnlyHere'>,
  keys: readonly { kind: Kind }[],
): string {
  const cause = pass.cause;
  switch (kind) {
    case 'tests-failed': {
      const n = pass.failedOnlyHere;
      return `had no samples of ${which(keys)}, and ${plural(n, 'test')} that passed in the main pass failed in it`;
    }
    case 'not-called':
      return `had no samples of ${which(keys)} (the tests did not call ${keys.length === 1 ? 'it' : 'them'} in this pass)`;
    case 'no-results': {
      const code = cause?.exitCode ?? null;
      return `produced no results (exit code ${code === null ? 'unknown' : String(code)})`;
    }
    case 'interrupted':
      return 'was interrupted';
    case 'spawn-failed':
      return 'could not be started';
    case 'setup-failed':
      return `did not run the tests that depend on ${setupProjects(cause?.failedDependencies ?? [])}, which failed`;
    case 'tests-not-run':
      return `did not run ${String(cause?.notRun ?? 0)} of ${String(cause?.measured ?? 0)} measured tests`;
    default:
      return 'had no samples';
  }
}

/**
 * The hint of TESTS_FAILED_IN_CONFIRMATION (09-REQ-51; from D-81 a flaky test first) for `n`
 * tests; also of THRESHOLDS_SOURCE_TESTS_FAILED for tests that failed only in later passes
 * (10-REQ-15).
 */
export function failedOnlyHereHint(n: number): string {
  return n === 1
    ? 'If this test fails only sometimes, make it more reliable or set retries in the Playwright config. If it fails every time the test command runs again, run the measurement through the npm script that prepares the test data.'
    : 'If these tests fail only sometimes, make them more reliable or set retries in the Playwright config. If they fail every time the test command runs again, run the measurement through the npm script that prepares the test data.';
}

/** The hint of EVAL_CONFIRMATION_INCOMPLETE by cause (09-REQ-72 point 4). */
export function unresolvedHint(
  kind: UnresolvedKind,
  pass: Pick<ConfirmationPass, 'cause' | 'failedOnlyHere'>,
): string {
  switch (kind) {
    case 'tests-failed':
      return `${failedOnlyHereHint(pass.failedOnlyHere)} Then run the measurement again.`;
    case 'not-called':
      return 'The tests called them in the main pass but not in this pass, usually because the path depends on the test data (for example a list that is empty after the data changed). Run the measurement through the npm script that prepares the test data, so that every pass starts from the same data. Then run the measurement again.';
    case 'no-results': {
      const code = pass.cause?.exitCode ?? null;
      return `The test command ended with exit code ${code === null ? 'unknown' : String(code)} before the tests produced results, usually because a step before them failed (for example preparing the test data in the npm script): look at the output of this pass above, fix it, then run the measurement again.`;
    }
    case 'interrupted':
      return 'The pass was stopped by a signal. If nobody stopped it, a step probably hung (for example preparing the test data) or the CI job ran out of time: look at the output of this pass above, then run the measurement again.';
    case 'spawn-failed':
      return 'The test command could not be started again: see the error of this pass above, fix it, then run the measurement again.';
    case 'setup-failed':
      return 'Fix the failing setup test (see the Playwright output of this pass). If it fails only sometimes (for example a login that times out), make it more reliable or give it retries in the Playwright config. Then run the measurement again.';
    case 'tests-not-run':
      return 'Look at the Playwright output of this pass for an error before the tests (for example a worker that crashed or a failing global setup), fix it, then run the measurement again.';
    default:
      return 'Look at the Playwright output of this pass: failed tests or an error before the tests. Fix it, then run the measurement again.';
  }
}

/**
 * The short cause of a confirmation pass without values, for the column "Why" of the passes table
 * of the HTML report (11-REQ-74); empty for a completed pass.
 */
export function shortPassCause(cause: ConfirmationPassCause | null): string {
  if (cause === null) return '';
  switch (cause.kind) {
    case 'no-results':
      return `no results (exit code ${cause.exitCode === null ? 'unknown' : String(cause.exitCode)})`;
    case 'interrupted':
      return 'interrupted';
    case 'spawn-failed':
      return 'could not start';
    case 'setup-failed':
      return `${setupProjects(cause.failedDependencies).replace('the setup', 'setup')} failed`;
    case 'tests-not-run':
      return `${String(cause.notRun ?? 0)} of ${String(cause.measured ?? 0)} tests did not run`;
    default:
      return 'no samples';
  }
}

/**
 * The run fails anyway (09-REQ-72 point 1): a test run with the gate on and the status failed.
 * Then a confirmation that could not finish cannot change the verdict, so EVAL_CONFIRMATION_INCOMPLETE
 * and RUN_PASS_INTERRUPTED / RUN_PASS_SPAWN_FAILED of a confirmation pass are warnings (exit code
 * 2); otherwise they are tool errors (exit code 3).
 */
export function failsAnyway(evaluation: { status: string; gateEnabled: boolean }): boolean {
  return evaluation.gateEnabled && evaluation.status === 'failed';
}

/** Codes of a confirmation pass that stopped (04-REQ-64), placed by failsAnyway (D-82). */
export const CONFIRMATION_STOP_CODES: ReadonlySet<string> = new Set([
  'RUN_PASS_INTERRUPTED',
  'RUN_PASS_SPAWN_FAILED',
]);

/**
 * RUN_PASS_INTERRUPTED and RUN_PASS_SPAWN_FAILED of the confirmation passes of a test run
 * (09-REQ-72 point 2, D-82): when the run fails anyway they move from the tool errors to the
 * warnings with " The run fails anyway."; otherwise everything stays. In a test run every pass
 * k > 1 is a confirmation pass (04-REQ-64), also in the files of the shards (17-REQ-29).
 */
export function placeConfirmationStops(
  toolErrors: readonly Issue[],
  evaluation: { status: string; gateEnabled: boolean },
): { warnings: Issue[]; toolErrors: Issue[] } {
  if (!failsAnyway(evaluation)) return { warnings: [], toolErrors: [...toolErrors] };
  const warnings = toolErrors
    .filter((issue) => CONFIRMATION_STOP_CODES.has(issue.code))
    .map((issue) =>
      issue.message.endsWith(' The run fails anyway.')
        ? { ...issue }
        : { ...issue, message: `${issue.message} The run fails anyway.` },
    );
  return {
    warnings,
    toolErrors: toolErrors.filter((issue) => !CONFIRMATION_STOP_CODES.has(issue.code)),
  };
}
