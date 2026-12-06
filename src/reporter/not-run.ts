// Measured tests that did not run (09-REQ-71, D-80): Playwright skips the tests of a project whose
// `dependencies` failed without calling onTestBegin/onTestEnd, so they have no result. Pure.
import type { NotRun } from '../core/describe/index.ts';
import type { Issue } from '../core/types/index.ts';
import type { PassEntry } from './pass-file.ts';

/** A test of the pass: project, number of results and outcome (TestCase.outcome()). */
export interface PassTest {
  project: string;
  results: number;
  outcome: string;
}

/**
 * testsNotRun (09-REQ-71 point 3): measured tests without a result, the measured tests of the
 * pass, and the projects of the `dependencies` closure of the projects with such tests that have
 * a test with outcome `unexpected` (config order).
 */
export function testsNotRun(
  tests: readonly PassTest[],
  projects: readonly { name: string; dependencies: readonly string[] }[],
  measured: ReadonlySet<string>,
): NotRun {
  const own = tests.filter((t) => measured.has(t.project));
  const missing = new Set(own.filter((t) => t.results === 0).map((t) => t.project));
  const closure = new Set<string>();
  const add = (name: string): void => {
    for (const dep of projects.find((p) => p.name === name)?.dependencies ?? []) {
      if (closure.has(dep)) continue;
      closure.add(dep);
      add(dep);
    }
  };
  for (const name of missing) add(name);
  const failed = new Set(tests.filter((t) => t.outcome === 'unexpected').map((t) => t.project));
  return {
    notRun: own.filter((t) => t.results === 0).length,
    measured: own.length,
    failedDependencies: projects
      .map((p) => p.name)
      .filter((name) => closure.has(name) && failed.has(name)),
  };
}

/** Samples of measured projects in pass-file entries (04-REQ-81). */
export function measuredSamples(
  entries: readonly PassEntry[],
  measured: ReadonlySet<string>,
): number {
  return entries.filter(
    (e) =>
      (e[0] === 'r' && measured.has(e[2].test.project)) ||
      (e[0] === 's' && measured.has(e[1].test.project)),
  ).length;
}

/**
 * Whether a pass with `n` and `samples` is measured (04-REQ-81). A confirmation pass after a main
 * pass with the TESTS_NOT_RUN warning (`main`) is measured when only the same tests did not run:
 * a known cause in both, its failed dependencies a subset of the main pass's (D-82).
 */
export function isMeasured(n: NotRun | undefined, samples: number, main: NotRun | null): boolean {
  if (samples === 0) return false;
  if (n === undefined || n.notRun === 0) return true;
  const known = main?.failedDependencies ?? [];
  return (
    n.failedDependencies.length > 0 &&
    known.length > 0 &&
    n.failedDependencies.every((d) => known.includes(d))
  );
}

/**
 * Evaluation warnings with TESTS_NOT_RUN (09-REQ-71, 09-REQ-05): no EVAL_NO_SAMPLES beside it (nor
 * in a thresholds run without a measured pass, 10-REQ-13), the
 * EVAL_NO_SAMPLES hint about failed tests without it, and THRESHOLDS_UNSEEN_ENTRIES that says not
 * to remove the entries when only some measured tests did not run (D-82).
 */
export function notRunWarnings(
  issues: readonly Issue[],
  warnings: readonly Issue[],
  toolErrors: readonly Issue[],
  failedTests: number,
  noPassMeasured = false,
): Issue[] {
  const has = (list: readonly Issue[]): boolean => list.some((i) => i.code === 'TESTS_NOT_RUN');
  const partly = has(warnings);
  return issues.flatMap((issue): Issue[] => {
    if (issue.code === 'EVAL_NO_SAMPLES') {
      // A thresholds run without a measured pass: RUN_PASS_NOT_MEASURED gives the cause (D-85).
      if (partly || noPassMeasured || has(toolErrors)) return [];
      if (failedTests === 0) return [issue];
      const hint =
        'Some tests failed (see the Playwright output above): fix them, then run the measurement again. If nothing is measured after that, check the integration.';
      return [{ ...issue, hint }];
    }
    if (issue.code !== 'THRESHOLDS_UNSEEN_ENTRIES' || !partly) return [issue];
    return [
      {
        ...issue,
        message: `${issue.message} Some measured tests did not run in this run (TESTS_NOT_RUN), which is the likely reason.`,
        hint: 'Fix the failing setup test first and run the measurement again. Do not remove these entries now: they probably belong to the tests that did not run.',
      },
    ];
  });
}
