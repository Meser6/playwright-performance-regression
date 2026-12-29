// The start banner of a perf-mode run (04-REQ-65, uwaga #36): mode, projects, tests × passes,
// workers and their source (D-61, D-75), estimate, report path and a tip, as a table without a header row and with the title in its top
// edge (09-REQ-27, 09-D-24). Pure.
import type { PerfMode } from '../core/types/index.ts';
import { table } from './box.ts';
import { workersSource } from '../core/describe/workers.ts';
import type { WorkersInfo } from '../core/describe/workers.ts';
import { plural } from './text.ts';

export interface StartBannerInput {
  packageName: string;
  mode: PerfMode;
  measured: readonly string[];
  /** Dependency and teardown projects, run once per pass. */
  dependencies: readonly string[];
  /** Tests of measured projects in one pass. */
  tests: number;
  passes: number;
  /**
   * Test run with one planned pass (04-REQ-76): the passes at most with confirmation
   * (1 + thresholds.method.confirmationPasses), or 'off' with run.confirm false.
   */
  confirmation?: number | 'off';
  /** Check: PW_PERF_MAX_TESTS. */
  maxTests?: number;
  /** The Workers row (04-REQ-65, D-61): yellow when it differs from the baseline. */
  workers?: { text: string; differs: boolean };
  /** Estimate value; null leaves the row out (check). */
  estimate: string | null;
  /** Path of the report, or null when nothing is written (check). */
  report: string | null;
  /** The arguments select no subset of the tests. */
  tip: boolean;
  /** The estimate is above 2 hours: the tip also suggests --shard (17-REQ-25). */
  long?: boolean;
  /** --shard=i/n of the run (17-REQ-04), or null. */
  shard?: { current: number; total: number } | null;
}

/** What the Workers row knows (04-REQ-65): the effective workers and where they come from. */
export interface WorkersSource {
  mode: PerfMode;
  /** FullConfig.workers. */
  workers: number;
  /** What withPerf() set (01-REQ-44, 04-REQ-77); undefined without withPerf(). */
  info?: WorkersInfo & { flag?: { text: string; value: number } | null };
}

/**
 * The value of the Workers row (04-REQ-65, D-75): the number and its source, e.g. `1 (browser
 * tests, forced for measurement)`, `10 (API tests only, run.apiOnly; 10 CPU cores, config: 12)`,
 * `1 (as in the thresholds run)`, `4 (thresholds run: 8; 4 CPU cores here)`, `1 (browser tests,
 * forced for measurement; no thresholds yet)`, in a check with --workers `4 (--workers; perf runs
 * use 1)`; another number than withPerf() set (a wrapper after withPerf()) `6 (thresholds run: 3)`
 * or `6 (perf runs use 1)`. Without withPerf() `5 (Playwright config)`. `differs`: not the number
 * the package set.
 */
export function workersRow(source: WorkersSource): { text: string; differs: boolean } {
  const n = String(source.workers);
  const info = source.info;
  if (info === undefined) return { text: `${n} (Playwright config)`, differs: false };
  const set = String(info.workers);
  if (source.mode === 'check' && info.flag !== undefined && info.flag !== null) {
    return { text: `${n} (--workers; perf runs use ${set})`, differs: true };
  }
  if (source.workers === info.workers) {
    return { text: `${n} (${workersSource(source.mode, info)})`, differs: false };
  }
  if (source.mode !== 'thresholds' && source.mode !== 'measure' && info.baseline !== null) {
    return { text: `${n} (thresholds run: ${String(info.baseline)})`, differs: true };
  }
  return { text: `${n} (perf runs use ${set})`, differs: true };
}

const TITLES: Record<StartBannerInput['mode'], string> = {
  measure: 'measure-only run',
  test: 'measurement run',
  thresholds: 'thresholds run',
  check: 'check (dry run)',
};

function names(list: readonly string[]): string {
  return list.map((n) => (n === '' ? '(default)' : n)).join(', ');
}

/** The banner; every line ends with a newline. */
export function formatStartBanner(
  input: StartBannerInput,
  opts: { width: number; color: boolean; ascii: boolean },
): string {
  const rows: [string, string][] = [];
  const deps = input.dependencies.length > 0 ? ` (setup: ${names(input.dependencies)})` : '';
  rows.push(['Projects', `${names(input.measured)}${deps}`]);
  if (input.mode === 'check') {
    rows.push([
      'Tests',
      `${plural(input.tests, 'test')}; the first test of each file runs once, at most ${String(input.maxTests ?? input.tests)}`,
    ]);
  } else if (input.confirmation !== undefined) {
    const more =
      input.confirmation === 'off'
        ? 'confirmation off'
        : `up to ${String(input.confirmation)} if something is slower`;
    rows.push(['Tests', `${plural(input.tests, 'test')} × 1 pass (${more})`]);
  } else {
    rows.push([
      'Tests',
      `${plural(input.tests, 'test')} × ${plural(input.passes, 'pass', 'passes')} = ${plural(input.tests * input.passes, 'test run')}`,
    ]);
  }
  const workersRow = rows.length;
  if (input.workers !== undefined) rows.push(['Workers', input.workers.text]);
  if (input.estimate !== null) rows.push(['Estimate', input.estimate]);
  rows.push(['Report', input.report ?? 'no files are written']);
  const split = 'split it across machines with --shard (docs/ci.md)';
  if (input.tip) {
    rows.push([
      'Tip',
      `measure a subset, e.g. --grep @perf${input.long === true ? `, or ${split}` : ''}`,
    ]);
  } else if (input.long === true) {
    rows.push(['Tip', split]);
  }
  // ⏳ has Emoji_Presentation=Yes: two columns in every terminal, unlike ⏱️ (09-D-23).
  const icon = opts.ascii ? '' : '⏳ ';
  const lines = table(
    [
      { header: '', style: 'bold' },
      { header: '', flex: true, minWidth: 10 },
    ],
    rows.map((cells, i) =>
      i === workersRow && input.workers?.differs === true
        ? { cells, cellStyles: [undefined, 'yellow'] }
        : { cells },
    ),
    {
      ...opts,
      border: 'cyan',
      header: false,
      title: `${icon}${input.packageName} · ${TITLES[input.mode]}${
        input.shard === undefined || input.shard === null
          ? ''
          : ` · shard ${String(input.shard.current)}/${String(input.shard.total)}`
      }`,
    },
  );
  return `${lines.join('\n')}\n`;
}
