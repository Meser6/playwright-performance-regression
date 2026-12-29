// The `Next:` sentence from the report alone (nextStep, 09-REQ-32 rows 1, 2, 6, 6a, 6b, 7 and 7a): the
// console and summary.md name the project's commands, the HTML report the general ones.
import type { RunReport } from '../types/index.ts';
import { pruneCommand } from '../types/index.ts';
import { nextSentence } from './run.ts';
import { noMark } from './text.ts';
import type { Mark } from './text.ts';

/** The report fields nextStep reads. */
export type NextReport = Pick<
  RunReport,
  'mode' | 'toolErrors' | 'warnings' | 'endpoints' | 'steps' | 'evaluation'
> &
  Partial<Pick<RunReport, 'thresholdFiles' | 'tests'>>;

/** Text after `Next: `, or null without a next step known from the report. */
export function nextStep(
  report: NextReport,
  commands: Record<'thresholds' | 'check', string>,
  mark: Mark = noMark,
): string | null {
  if (report.toolErrors.length > 0) return null;
  const measured = Object.keys(report.endpoints).length > 0 || Object.keys(report.steps).length > 0;
  if (!measured) {
    return (report.tests?.unexpected ?? 0) > 0
      ? 'nothing was measured and some tests failed: fix them (see the Playwright output above) and run again'
      : `nothing was measured: check use.baseURL and the projects of the test command, then run ${mark(commands.check)}`;
  }
  // Row 6c (20-REQ-09): the step after a measure-only run.
  if (report.mode === 'measure') {
    return `to catch slowdowns, learn the usual times first: ${mark(commands.thresholds)}`;
  }
  if (report.mode !== 'test') return null;
  const has = (code: string): boolean => report.warnings.some((w) => w.code === code);
  if (has('THRESHOLDS_FILE_MISSING') || has('THRESHOLDS_FILE_EMPTY')) {
    return `derive thresholds: ${mark(commands.thresholds)}`;
  }
  // Row 6a (D-62): thresholds of 1.x, also with a FAILED verdict.
  if (has('THRESHOLDS_METHOD_OUTDATED')) {
    const legacy = (report.thresholdFiles ?? []).filter((f) => f.legacy !== null);
    const approximate = legacy.some((f) => (f.legacy?.approximate ?? 0) > 0);
    return legacy.length > 0
      ? `derive the thresholds again with the 2.0 method${approximate ? ', so that slowdowns fail the run' : ''}: ${mark(commands.thresholds)}`
      : `derive thresholds with the tests that call the approximate keys, or remove them: ${mark(pruneCommand(commands.thresholds))}`;
  }
  // Row 6b (D-82): some measured tests did not run.
  if (has('TESTS_NOT_RUN') && report.evaluation.status !== 'failed') {
    return 'some measured tests did not run, so their slowdowns were not checked: fix what stopped them (see TESTS_NOT_RUN under Requires action) and run again';
  }
  // Rows 7 and 7a: one sentence without statistics (D-64).
  return nextSentence(report, commands.thresholds, mark);
}

/** nextStep with `<your test command>`, for a page that does not know the project's command. */
export function generalNextStep(report: NextReport & Pick<RunReport, 'env'>, mark?: Mark) {
  const env = report.env === null ? '' : ` PW_PERF_ENV=${report.env}`;
  const command = (mode: string): string => `PW_PERF_MODE=${mode}${env} <your test command>`;
  return nextStep(report, { thresholds: command('thresholds'), check: command('check') }, mark);
}
