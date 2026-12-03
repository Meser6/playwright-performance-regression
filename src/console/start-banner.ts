// The start banner of a perf-mode run (04-REQ-65, uwaga #36): mode, projects, tests × passes,
// workers and their source (D-61), estimate, report path and a tip, as a table without a header row and with the title in its top
// edge (09-REQ-27, 09-D-24). Pure.
import { table } from './box.ts';
import { plural } from './text.ts';

export interface StartBannerInput {
  packageName: string;
  mode: 'test' | 'thresholds' | 'check';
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
  mode: 'test' | 'thresholds' | 'check';
  /** FullConfig.workers. */
  workers: number;
  /** W_b from withPerf() (01-REQ-44); null without a number; undefined without withPerf(). */
  baseline?: number | null;
  /** The thresholds file is from 1.x (W_b 1, D-62). */
  legacy?: boolean;
  /** CPU cores of this machine (R), when known. */
  cores?: number;
  /** --workers or -j in the arguments of Playwright (04-REQ-61). */
  flag: boolean;
}

/**
 * The value of the Workers row (04-REQ-65): `3 (as in the thresholds run)`, `4 (thresholds run: 8;
 * 4 CPU cores here)`, `6 (--workers; thresholds run: 3)`, `6 (thresholds run: 3)`, `5 (Playwright
 * config; no thresholds yet)`, `1 (thresholds from 1.x were measured on 1 worker)`, in a thresholds
 * run `5 (Playwright config)` or `6 (--workers)`. `differs`: not the number of the baseline.
 */
export function workersRow(source: WorkersSource): { text: string; differs: boolean } {
  const n = String(source.workers);
  const own = source.flag ? '--workers' : 'Playwright config';
  if (source.mode === 'thresholds' || source.baseline === undefined) {
    return { text: `${n} (${own})`, differs: false };
  }
  const baseline = source.baseline;
  if (baseline === null) return { text: `${n} (${own}; no thresholds yet)`, differs: false };
  if (baseline === source.workers) {
    return {
      text:
        source.legacy === true
          ? `${n} (thresholds from 1.x were measured on 1 worker)`
          : `${n} (as in the thresholds run)`,
      differs: false,
    };
  }
  const b = String(baseline);
  if (source.flag) return { text: `${n} (--workers; thresholds run: ${b})`, differs: true };
  if (source.cores !== undefined && source.workers === source.cores && source.cores < baseline) {
    return {
      text: `${n} (thresholds run: ${b}; ${plural(source.cores, 'CPU core')} here)`,
      differs: true,
    };
  }
  return { text: `${n} (thresholds run: ${b})`, differs: true };
}

const TITLES: Record<StartBannerInput['mode'], string> = {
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
