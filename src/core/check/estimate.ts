// Time estimates: of a check (04-REQ-51, T = R × (S + N × m / W)) and of the start banner
// (04-REQ-66, N × P × m, m scaled by the workers of the last run, D-61).
import type { RunReport } from '../types/index.ts';

/** `< 1 min`, `N min`, `H h M min` with minutes rounded up (04-REQ-51). */
export function formatDuration(ms: number): string {
  if (ms < 60_000) return '< 1 min';
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${String(minutes)} min`;
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min`;
}

export interface EstimateInput {
  /** Measured tests selected by the arguments. */
  tests: number;
  /** Workers of a measurement run: the number the package sets (04-REQ-77, 04-REQ-80). */
  workers: number;
  /**
   * Workers of a thresholds run when they differ from `workers` (W_f, 04-REQ-51, D-75); absent:
   * the same.
   */
  thresholdsWorkers?: number;
  /** thresholds.method.confirmationPasses with run.confirm; null: confirmation off. */
  confirmationPasses: number | null;
  passesThresholds: number;
  /** Mean duration of the measured tests that ran, in ms; null when none ran. */
  meanMs: number | null;
  /** Total duration of the dependency projects in this run, in ms; repeated in every pass. */
  setupMs: number;
}

/** The text after `Estimate: ` of a check (04-REQ-50 point 8, 04-REQ-51). */
export function estimateText(input: EstimateInput): string {
  const mean = input.meanMs;
  if (mean === null) return 'not available (no measured test ran)';
  const workers = Math.max(1, input.workers);
  const thresholdsWorkers = Math.max(1, input.thresholdsWorkers ?? workers);
  const run = (passes: number, w = workers): number =>
    passes * (input.setupMs + (input.tests * mean) / w);
  const seconds = (Math.round(mean / 100) / 10).toFixed(1);
  const upTo =
    input.confirmationPasses === null
      ? ''
      : `, up to ≈ ${formatDuration(run(1 + input.confirmationPasses))} with confirmation`;
  const own = (w: number): string => `${String(w)} ${w === 1 ? 'worker' : 'workers'}`;
  const thresholdsOn = thresholdsWorkers === workers ? '' : ` on ${own(thresholdsWorkers)}`;
  return `measurement run ≈ ${formatDuration(run(1))}${upTo} (${String(input.tests)} tests × ${seconds} s / ${own(workers)}), thresholds run ≈ ${formatDuration(run(input.passesThresholds, thresholdsWorkers))} (× ${String(input.passesThresholds)} passes${thresholdsOn})`;
}

/**
 * Time per test execution from an earlier run report (04-REQ-66): its wall time over the executed
 * tests (expected, unexpected and flaky); null when the report has none.
 */
export function msPerTest(
  report: Pick<RunReport, 'startedAt' | 'finishedAt' | 'tests'> & {
    runConditions?: { workers: number };
    evaluation?: {
      confirmation?: {
        passes: readonly {
          tests: RunReport['tests'] | null | Omit<RunReport['tests'], 'status'>;
        }[];
      };
    };
  },
): number | null {
  // The wall time covers the confirmation passes too, so their executions count (04-REQ-66).
  const counts = [
    report.tests,
    ...(report.evaluation?.confirmation?.passes ?? []).flatMap((p) =>
      p.tests === null ? [] : [p.tests],
    ),
  ];
  const executions = counts.reduce((sum, t) => sum + t.expected + t.unexpected + t.flaky, 0);
  const wall = Date.parse(report.finishedAt) - Date.parse(report.startedAt);
  if (executions <= 0 || !Number.isFinite(wall) || wall < 0) return null;
  return wall / executions;
}

/**
 * Time per test execution of the last run for a run with `workers` workers (04-REQ-66, D-61):
 * scaled by W_p / W when the last run had W_p workers, as a pass takes roughly inversely as long
 * as the number of workers.
 */
export function scaledMsPerTest(
  report: Parameters<typeof msPerTest>[0],
  workers: number,
): number | null {
  const m = msPerTest(report);
  if (m === null) return null;
  const last = report.runConditions?.workers;
  return last === undefined || last === workers || workers < 1 ? m : (m * last) / workers;
}

/**
 * The Estimate value of the start banner (04-REQ-66, 04-D-51): from the last run, or "unknown"
 * without one. A time under a minute is "< 1 min" without "≈".
 */
export function startEstimate(input: {
  tests: number;
  passes: number;
  msPerTest: number | null;
  /** Test run with confirmation: thresholds.method.confirmationPasses (04-REQ-66, D-59). */
  confirmationPasses?: number;
  /**
   * The time of the last run was scaled from its workers to the workers of this run (04-REQ-66,
   * D-75): the source names both numbers.
   */
  adjusted?: { from: number; to: number };
}): string {
  if (input.msPerTest === null) return 'unknown (run PW_PERF_MODE=check for an estimate)';
  const approx = (ms: number): string => {
    const time = formatDuration(ms);
    return `${time.startsWith('<') ? '' : '≈ '}${time}`;
  };
  const one = input.tests * input.passes * input.msPerTest;
  const upTo =
    input.confirmationPasses === undefined
      ? ''
      : `, up to ${approx(one * (1 + input.confirmationPasses))} with confirmation`;
  const adjusted = input.adjusted;
  const source =
    adjusted === undefined || adjusted.from === adjusted.to
      ? 'from the last run'
      : `from the last run on ${String(adjusted.from)} ${adjusted.from === 1 ? 'worker' : 'workers'}, adjusted to ${String(adjusted.to)}`;
  return `${approx(one)}${upTo} (${source})`;
}
