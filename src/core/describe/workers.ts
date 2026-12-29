// Texts about the workers of a perf run (04-REQ-77, 04-REQ-65, 04-REQ-80, 09-REQ-67, D-75): the
// source of the number withPerf() set, shared by the start banner, the RUN_WORKERS_FLAG error and
// the check. Pure.
import type { PerfMode } from '../types/index.ts';
import { plural } from './text.ts';

/** What withPerf() found and set about the workers of the run (01-REQ-44, 04-REQ-77). */
export interface WorkersInfo {
  /** W_b: workers of the thresholds run from the thresholds file; null without (and in a thresholds run). */
  baseline: number | null;
  /** R: CPU cores available to the process. */
  cores: number;
  /** The global workers withPerf() set: min(W_b, R), else W_f. */
  workers: number;
  /** W_b comes from a 1.x thresholds file (D-62). */
  legacy: boolean;
  /** W_f: 1 with browser tests, min(W_c, R) with run.apiOnly (04-REQ-77). */
  forced: number;
  /** run.apiOnly of the package config (03-REQ-36). */
  apiOnly: boolean;
  /** W_c: workers of the Playwright config, resolved like Playwright does. */
  configured: number;
}

/**
 * The source of the number in parentheses (04-REQ-77 table, 04-REQ-65): `browser tests, forced
 * for measurement`, `API tests only, run.apiOnly; 10 CPU cores, config: 12`, `as in the thresholds
 * run`, `thresholds run: 8; 4 CPU cores here`, `thresholds from 1.x were measured on 1 worker`;
 * without a baseline in a test run or a check with `; no thresholds yet`.
 */
export function workersSource(mode: PerfMode, info: WorkersInfo): string {
  const alwaysForced = mode === 'thresholds' || mode === 'measure';
  if (alwaysForced || info.baseline === null) {
    const forced = info.apiOnly
      ? info.configured > info.cores
        ? `API tests only, run.apiOnly; ${plural(info.cores, 'CPU core')}, config: ${String(info.configured)}`
        : 'API tests only, run.apiOnly'
      : 'browser tests, forced for measurement';
    return alwaysForced ? forced : `${forced}; no thresholds yet`;
  }
  if (info.workers === info.baseline) {
    return info.legacy
      ? 'thresholds from 1.x were measured on 1 worker'
      : 'as in the thresholds run';
  }
  return `thresholds run: ${String(info.baseline)}; ${plural(info.cores, 'CPU core')} here`;
}

/** `1 worker`, `8 workers`. */
export function workersCount(n: number): string {
  return plural(n, 'worker');
}

/** The hint of RUN_WORKERS_FLAG (04-REQ-80). */
export const WORKERS_FLAG_HINT =
  'Remove --workers (-j) from the perf command or from the npm script it runs (for example, add a separate script for perf runs). The package sets the number of workers: 1 for browser tests, up to the CPU core count for API-only tests (run.apiOnly), and in measurement runs the number of the thresholds run.';

/**
 * The message of RUN_WORKERS_FLAG (04-REQ-80): in a test or thresholds run the first line of the
 * error (without the package name and "; no test was run"), in a check the warning.
 */
export function workersFlagMessage(mode: PerfMode, flag: string, info: WorkersInfo): string {
  const source = workersSource(mode, info);
  return mode === 'check'
    ? `${flag} would stop the measurement and thresholds runs: they use ${workersCount(info.workers)} (${source})`
    : `${flag} is not used in perf runs: this run measures on ${workersCount(info.workers)} (${source})`;
}
