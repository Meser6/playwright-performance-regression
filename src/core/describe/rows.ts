// Rows of the tables "what got slower" and "new endpoints", the muted keys and the header line of a
// run: which keys, in which order. Shared by the console and summary.md (09-REQ-19, 09-REQ-20,
// 09-REQ-37, 19-REQ-05), so both list the same keys in the same order.
import { measuredPassesText } from './not-run.ts';
import { exceedance } from '../format/violation.ts';
import { KINDS } from '../types/index.ts';
import type { Aggregate, Check, Kind, RunReport } from '../types/index.ts';
import { describeKey, informationalOnly } from './key.ts';
import type { KeyDescription } from './key.ts';
import { noMark, plural } from './text.ts';
import type { Mark } from './text.ts';

/** Aggregates of one kind in the report. */
export function aggregatesOf(
  report: Pick<RunReport, 'endpoints' | 'steps'>,
  kind: Kind,
): RunReport['endpoints'] {
  return kind === 'api' ? report.endpoints : report.steps;
}

/** A key of the report with its description (09-REQ-57). */
export interface KeyRow {
  kind: Kind;
  key: string;
  aggregate: Aggregate;
  /** Failed checks. */
  failed: Check[];
  text: KeyDescription;
  /**
   * 2: a blocking check, 1: a failed check that does not block, 0: passed or only informational
   * failed checks (09-REQ-70), which sort last.
   */
  rank: number;
  /** Every failed check is informational (09-REQ-70): the row has the ℹ mark. */
  informational: boolean;
}

function keyRow(report: RunReport, kind: Kind, key: string, aggregate: Aggregate): KeyRow {
  const failed = aggregate.evaluation.checks.filter((c) => !c.passed);
  const informational = informationalOnly(aggregate.evaluation, report);
  const rank = failed.some((c) => c.blocking) ? 2 : failed.length > 0 && !informational ? 1 : 0;
  const text = describeKey(kind, aggregate, report, key);
  return { kind, key, aggregate, failed, text, rank, informational };
}

/** Code unit order, never localeCompare (02-REQ-04). */
function byKindAndKey(a: KeyRow, b: KeyRow): number {
  return (
    KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
}

type Status = 'unresolved' | 'not-confirmed';

/** Keys with a check that `select` picks, by group, then by the largest exceedance (09-REQ-20). */
function sortedRows(
  report: RunReport,
  select: (check: Check) => boolean,
  group: (row: KeyRow) => number,
): KeyRow[] {
  return KINDS.flatMap((kind) =>
    Object.entries(aggregatesOf(report, kind)).flatMap(([key, a]) => {
      const checks = a.evaluation.checks.filter(select);
      if (checks.length === 0) return [];
      const row = keyRow(report, kind, key, a);
      return [{ row, group: group(row), over: Math.max(...checks.map(exceedance)) }];
    }),
  )
    .sort(
      (a, b) =>
        b.group - a.group ||
        (a.over === b.over ? 0 : b.over > a.over ? 1 : -1) ||
        byKindAndKey(a.row, b.row),
    )
    .map(({ row }) => row);
}

/** Keys with a failed check: blocking first, then by the largest exceedance (09-REQ-20). */
export function failedRows(report: RunReport): KeyRow[] {
  return sortedRows(
    report,
    (c) => !c.passed,
    (row) => row.rank,
  );
}

function hasStatus(check: Check, status: Status): boolean {
  return (
    (check.rule === 'median' || check.rule === 'maxMedian') && check.confirmation.status === status
  );
}

/**
 * Rows of "what got slower" in summary.md (19-REQ-05): the failed keys of the console, then keys
 * whose slowdown could not be confirmed, then those not confirmed.
 */
export function slowerRows(report: RunReport): KeyRow[] {
  const failed = failedRows(report);
  const seen = new Set(failed.map((row) => row.aggregate));
  const unresolved = (row: KeyRow): boolean =>
    row.aggregate.evaluation.checks.some((c) => hasStatus(c, 'unresolved'));
  const open = sortedRows(
    report,
    (c) => hasStatus(c, 'unresolved') || hasStatus(c, 'not-confirmed'),
    (row) => (unresolved(row) ? 1 : 0),
  );
  return [...failed, ...open.filter((row) => !seen.has(row.aggregate))];
}

/**
 * Keys checked with the default limit although the file of their kind has entries, as for
 * THRESHOLDS_KEYS_ON_DEFAULTS (09-REQ-36), taken from the report alone (09-REQ-37): test mode,
 * a loaded file with entries (a key from the file or unseen entries), keys with successful
 * samples only. Sorted for the table.
 */
export function newKeyRows(report: RunReport): KeyRow[] {
  if (report.mode !== 'test') return [];
  const list: KeyRow[] = [];
  for (const kind of KINDS) {
    const file = report.thresholdFiles.find((f) => f.kind === kind);
    if (file?.status !== 'loaded') continue;
    const aggregates = Object.entries(aggregatesOf(report, kind));
    const hasEntries =
      file.unseenKeys.length > 0 ||
      aggregates.some(([, a]) => a.evaluation.thresholdSource === 'file');
    if (!hasEntries) continue;
    for (const [key, aggregate] of aggregates) {
      const e = aggregate.evaluation;
      if (e.thresholdSource !== 'default' || e.result === 'not-evaluated') continue;
      // Without successful samples a thresholds run gives no entry (09-REQ-36, 10-REQ-02).
      if (aggregate.successCount === 0) continue;
      list.push(keyRow(report, kind, key, aggregate));
    }
  }
  return list.sort((a, b) => b.rank - a.rank || byKindAndKey(a, b));
}

/** Header of the key column: "endpoint", "step" or "endpoint / step" (09-REQ-19). */
export function keyHeader(
  rows: readonly Pick<KeyRow, 'kind'>[],
): 'endpoint' | 'step' | 'endpoint / step' {
  const kinds = new Set(rows.map((r) => r.kind));
  return kinds.size > 1 ? 'endpoint / step' : kinds.has('step') ? 'step' : 'endpoint';
}

/** Heading of the table of new keys: "New endpoints", "New steps" or "New endpoints and steps". */
export function newKeysHeading(rows: readonly Pick<KeyRow, 'kind'>[]): string {
  const nouns = { endpoint: 'endpoints', step: 'steps', 'endpoint / step': 'endpoints and steps' };
  return `New ${nouns[keyHeader(rows)]}`;
}

/** Actively muted keys with the text after the key: `until 2026-12-31 — "note"` (09-REQ-26). */
export function mutedKeys(
  report: Pick<RunReport, 'endpoints' | 'steps'>,
): { kind: Kind; key: string; text: string }[] {
  return KINDS.flatMap((kind) =>
    Object.entries(aggregatesOf(report, kind))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .flatMap(([key, a]) => {
        const muted = a.evaluation.muted;
        if (muted === null || muted.expired) return [];
        return [{ kind, key, text: `until ${muted.until} — "${muted.note}"` }];
      }),
  );
}

/**
 * Parts of the header line (09, chapter 8.1): mode, shards of a merge (17-REQ-19), environment,
 * tests, branch and commit in CI. `mark` marks values of the user's data as code.
 */
export function headerParts(report: RunReport, mark: Mark = noMark): string[] {
  const t = report.tests;
  const details = [`${String(t.expected)} passed`, `${String(t.unexpected)} failed`];
  if (t.flaky > 0) details.push(`${String(t.flaky)} flaky`);
  if (t.skipped > 0) details.push(`${String(t.skipped)} skipped`);
  const parts = [`mode: ${report.mode}`];
  const shards = report.shards;
  if (shards !== null) {
    parts.push(
      shards.missing.length === 0
        ? `merged from ${plural(shards.total, 'shard')}`
        : `merged from ${String(shards.list.length)} of ${plural(shards.total, 'shard')}`,
    );
  }
  if (report.env !== null) parts.push(`env: ${mark(report.env)}`);
  parts.push(`${plural(t.expected + t.unexpected + t.flaky, 'test')} (${details.join(', ')})`);
  const measured = measuredPassesText(report);
  if (measured !== null) parts.push(measured);
  const ci = report.ci;
  if (ci !== null && (ci.branch !== null || ci.commit !== null)) {
    const commit = ci.commit === null ? '' : `@${ci.commit.slice(0, 7)}`;
    parts.push(mark(`${ci.branch ?? ''}${commit}`));
  }
  return parts;
}
