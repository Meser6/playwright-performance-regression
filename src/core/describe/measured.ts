// Texts and rows of a measure-only run (20-REQ-09, D-88), shared by the console, the HTML report
// and summary.md: the slowest endpoints and steps, without limits and without a judgement.
import type { Aggregate, Kind, RunReport, StepAggregate } from '../types/index.ts';
import { KINDS } from '../types/index.ts';
import { aggregatesOf } from './rows.ts';
import { noun, plural } from './text.ts';

/** Rows of each table of the slowest keys (20-REQ-09). */
export const MAX_SLOWEST_ROWS = 10;

/** Error statuses when the config snapshot omits them: the schema default (03). */
export const DEFAULT_ERROR_STATUSES: readonly string[] = ['5xx', 'FAILED', 'PENDING'];

/** Whether a status label counts as an error (`checks.errors.statuses`, 08). */
export function isErrorStatus(label: string, statuses: readonly string[]): boolean {
  return statuses.some(
    (s) => s === label || (/^\dxx$/u.test(s) && /^\d{3}$/u.test(label) && s[0] === label[0]),
  );
}

/**
 * Unsuccessful samples of a key: statuses outside successStatuses (nonSuccessCount) and errors
 * without an HTTP status (FAILED, PENDING, …), at least errorCount (11-REQ-31, F3 decision 9).
 */
export function failedSamples(
  a: Pick<Aggregate, 'errorCount' | 'nonSuccessCount' | 'statuses'>,
  errorStatuses: readonly string[],
): number {
  if (a.nonSuccessCount === null) return a.errorCount;
  let withoutStatus = 0;
  for (const [label, n] of Object.entries(a.statuses)) {
    if (!/^\d{3}$/u.test(label) && isErrorStatus(label, errorStatuses)) withoutStatus += n;
  }
  return Math.max(a.errorCount, a.nonSuccessCount + withoutStatus);
}

export interface SlowestRow {
  key: string;
  median: number;
  p95: number | null;
  calls: number;
  failed: number;
}

export interface SlowestTable {
  kind: Kind;
  /** `Slowest endpoints`, `Slowest steps`. */
  title: string;
  rows: SlowestRow[];
  /** A row has failed samples, so the column is shown. */
  showFailed: boolean;
  /** `… and 32 more in the report`; null when every key is shown. */
  more: string | null;
}

/** The slowest keys of each kind by median, at most 10 (20-REQ-09); kinds without a row are left out. */
export function slowestTables(
  report: Pick<RunReport, 'mode' | 'endpoints' | 'steps' | 'config'>,
  max = MAX_SLOWEST_ROWS,
): SlowestTable[] {
  if (report.mode !== 'measure') return [];
  const statuses = report.config.checks?.errors?.statuses ?? DEFAULT_ERROR_STATUSES;
  return KINDS.flatMap((kind) => {
    const all: SlowestRow[] = [];
    for (const [key, a] of Object.entries<Aggregate | StepAggregate>(aggregatesOf(report, kind))) {
      const median = a.stats?.percentiles['p50'];
      if (median === undefined) continue;
      all.push({
        key,
        median,
        p95: a.stats?.percentiles['p95'] ?? null,
        calls: a.count,
        failed: failedSamples(a, statuses),
      });
    }
    if (all.length === 0) return [];
    all.sort((a, b) => b.median - a.median || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const rows = all.slice(0, max);
    const rest = all.length - rows.length;
    return [
      {
        kind,
        title: `Slowest ${noun(kind, 2)}`,
        rows,
        showFailed: rows.some((row) => row.failed > 0),
        more: rest === 0 ? null : `… and ${String(rest)} more in the report`,
      },
    ];
  });
}

/** Text of the `Measured:` line: `42 endpoints (310 calls) · 14 steps (96 calls).` */
export function measuredText(report: Pick<RunReport, 'endpoints' | 'steps'>): string {
  const parts = KINDS.flatMap((kind) => {
    const aggregates = Object.values<Aggregate | StepAggregate>(aggregatesOf(report, kind));
    if (aggregates.length === 0) return [];
    const calls = aggregates.reduce((sum, a) => sum + a.count, 0);
    return [
      `${String(aggregates.length)} ${noun(kind, aggregates.length)} (${plural(calls, 'call')})`,
    ];
  });
  return parts.length === 0 ? 'nothing.' : `${parts.join(' · ')}.`;
}
