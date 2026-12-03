// Console summary at the end of a perf-mode run (09, chapter 8; F-12). A function of the run
// report only (01-REQ-22). Pure: the caller passes the terminal width, the color decision and
// TERM=dumb, and prints the text. The texts come from core/describe (09-REQ-56); frames, tables,
// emoji and colors follow 09-REQ-27, without colors the text is the same apart from the ANSI
// sequences.
import { passCounts, describeKey, describeRun } from '../core/describe/index.ts';
import type { KeyDescription, Verdict } from '../core/describe/index.ts';
import { exceedance, formatMs } from '../core/format/violation.ts';
import { KINDS, THRESHOLDS_COMMAND } from '../core/types/index.ts';
import type { Check, Kind, RunReport } from '../core/types/index.ts';
import { boxLines, marks, table, wrapLine } from './box.ts';
import type { BoxLine, Marks, TableRow } from './box.ts';
import { painter } from './color.ts';
import type { ColorStyle, Painter } from './color.ts';
import { errorSection, warningSections } from './issues.ts';
import { compareText, plural, textWidth, truncateMiddle } from './text.ts';

export interface SummaryOptions {
  /** Terminal columns; 120 without a terminal (09-REQ-22). */
  width: number;
  /** ANSI colors: see colorEnabled (09-REQ-22, 04-REQ-44). */
  color: boolean;
  /** TERM=dumb: ASCII frames and text marks instead of emoji (09-REQ-27); default false. */
  ascii?: boolean;
  /** Whether report.html was written; default: report.html of the config snapshot. */
  html?: boolean;
  /** Absolute folder of the report files; default: report.dir of the snapshot below configDir. */
  reportDir?: string;
  /** Thresholds command of the project (09-REQ-32); default: the generic command. */
  thresholdsCommand?: string;
}

/** At most this many rows of keys over their limit (09-REQ-20). */
export const MAX_VIOLATION_ROWS = 20;
/** Slowest-sample lines for at most this many blocking keys (09-REQ-21). */
export const MAX_SLOWEST_LINES = 5;
/** At most this many rows in the table of keys on the default limit (09-REQ-37). */
export const MAX_DEFAULT_ROWS = 10;
/** Minimum width of the key column (09-REQ-22). */
export const MIN_KEY_WIDTH = 30;

type Paint = Painter;
type Aggregate = RunReport['endpoints'][string];

/** Aggregates of one kind in the report. */
function aggregatesOf(report: RunReport, kind: Kind): RunReport['endpoints'] {
  return kind === 'api' ? report.endpoints : report.steps;
}

/** A key of the report with its description (09-REQ-57). */
interface KeyRow {
  kind: Kind;
  key: string;
  aggregate: Aggregate;
  failed: Check[];
  text: KeyDescription;
  /** 2: a blocking check, 1: a failed check that does not block, 0: passed. */
  rank: number;
}

function keyRow(report: RunReport, kind: Kind, key: string, aggregate: Aggregate): KeyRow {
  const failed = aggregate.evaluation.checks.filter((c) => !c.passed);
  const rank = failed.some((c) => c.blocking) ? 2 : failed.length > 0 ? 1 : 0;
  return { kind, key, aggregate, failed, text: describeKey(kind, aggregate, report), rank };
}

function byKindAndKey(a: KeyRow, b: KeyRow): number {
  return KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || compareText(a.key, b.key);
}

/** Keys with a failed check: blocking first, then by the largest exceedance (09-REQ-20). */
function failedKeys(report: RunReport): KeyRow[] {
  const over = (row: KeyRow): number => Math.max(...row.failed.map(exceedance));
  return KINDS.flatMap((kind) =>
    Object.entries(aggregatesOf(report, kind))
      .filter(([, a]) => a.evaluation.checks.some((c) => !c.passed))
      .map(([key, a]) => keyRow(report, kind, key, a)),
  ).sort((a, b) => {
    const [x, y] = [over(a), over(b)];
    return b.rank - a.rank || (x === y ? 0 : y > x ? 1 : -1) || byKindAndKey(a, b);
  });
}

const ROW_STYLE: readonly (ColorStyle | undefined)[] = [undefined, 'yellow', 'red'];

/** Status mark and style of a row (09-REQ-27): the whole row in the color of its status. */
function styled(row: KeyRow, m: Marks, cells: string[]): TableRow {
  const style = ROW_STYLE[row.rank];
  const mark = [m.ok, m.warn, m.error][row.rank] ?? '';
  return { cells: [mark, ...cells], ...(style === undefined ? {} : { style }) };
}

/** Header of the key column: "endpoint", "step" or "endpoint / step" (09-REQ-19). */
function keyHeader(rows: readonly KeyRow[]): string {
  const kinds = new Set(rows.map((r) => r.kind));
  return kinds.size > 1 ? 'endpoint / step' : kinds.has('step') ? 'step' : 'endpoint';
}

function header(report: RunReport, paint: Paint): string {
  const t = report.tests;
  const executions = t.expected + t.unexpected + t.flaky;
  const details = [`${t.expected} passed`, `${t.unexpected} failed`];
  if (t.flaky > 0) details.push(`${t.flaky} flaky`);
  if (t.skipped > 0) details.push(`${t.skipped} skipped`);
  const parts = [report.tool.name, `mode: ${report.mode}`];
  // 17-REQ-19: a merged report names its shards.
  const shards = report.shards;
  if (shards !== null) {
    parts.push(
      shards.missing.length === 0
        ? `merged from ${plural(shards.total, 'shard')}`
        : `merged from ${String(shards.list.length)} of ${plural(shards.total, 'shard')}`,
    );
  }
  if (report.env !== null) parts.push(`env: ${report.env}`);
  parts.push(`${plural(executions, 'test')} (${details.join(', ')})`);
  const ci = report.ci;
  if (ci !== null && (ci.branch !== null || ci.commit !== null)) {
    const commit = ci.commit === null ? '' : `@${ci.commit.slice(0, 7)}`;
    parts.push(`${ci.branch ?? ''}${commit}`);
  }
  return paint(parts.join(' · '), 'bold');
}

/** Layout shared by the summary and the check output. */
export interface FrameOptions {
  width: number;
  color: boolean;
  ascii: boolean;
}

/** A labelled line of text, wrapped with the continuation indented by 2 (09, chapter 8.1). */
function labelled(label: string, text: string, opts: FrameOptions): string[] {
  return wrapLine(
    { spans: [{ text: `${label}:`, style: 'bold' }, { text: ` ${text}` }], indent: 2 },
    opts,
  );
}

function mutedLines(report: RunReport, opts: FrameOptions): string[] {
  const items = KINDS.flatMap((kind) =>
    Object.entries(aggregatesOf(report, kind))
      .sort((a, b) => compareText(a[0], b[0]))
      .flatMap(([key, a]) => {
        const muted = a.evaluation.muted;
        if (muted === null || muted.expired) return [];
        return [`${key} until ${muted.until} — "${muted.note}"`];
      }),
  );
  const pad = ' '.repeat('Muted: '.length);
  return items.flatMap((text, i) =>
    i === 0
      ? labelled('Muted', text, opts)
      : wrapLine({ text: `${pad}${text}`, indent: pad.length }, opts),
  );
}

/**
 * Keys checked with the default limit although the file of their kind has entries, as for
 * THRESHOLDS_KEYS_ON_DEFAULTS (09-REQ-36), taken from the report alone (09-REQ-37): test mode,
 * a loaded file with entries (a key from the file or unseen entries), keys with successful
 * samples only. Sorted for the table.
 */
function keysOnDefaults(report: RunReport): KeyRow[] {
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

/** Table of the new keys on the default limit (09-REQ-37), under the summary lines. */
function defaultKeyLines(report: RunReport, opts: FrameOptions, m: Marks, paint: Paint): string[] {
  const list = keysOnDefaults(report);
  if (list.length === 0) return [];
  const ms = (value: number | null | undefined): string =>
    value === undefined || value === null ? '—' : formatMs(value);
  const shown = list.slice(0, MAX_DEFAULT_ROWS);
  const header = keyHeader(list);
  const nouns = { endpoint: 'endpoints', step: 'steps' }[header] ?? 'endpoints and steps';
  const lines = [
    paint(`New ${nouns} (no entry in the thresholds file, default limit):`, 'bold'),
    ...table(
      [
        { header: '' },
        { header, flex: true, minWidth: MIN_KEY_WIDTH },
        { header: 'median', align: 'right' },
        { header: 'limit', align: 'right' },
        { header: 'result' },
      ],
      shown.map((row) =>
        styled(row, m, [
          row.key,
          ms(row.aggregate.stats?.percentiles['p50']),
          ms(row.aggregate.evaluation.limits.maxMedian),
          row.text.result,
        ]),
      ),
      opts,
    ),
  ];
  const rest = list.length - shown.length;
  if (rest > 0) {
    const word = header === 'step' ? 'step' : 'endpoint';
    const more = plural(rest, `more new ${word}`);
    lines.push(paint(`  … and ${more} (see report)`, 'dim'));
  }
  return [...lines, ''];
}

/** One row per key over its limit (09-REQ-19): what changed and the effect on the run. */
function tableLines(list: readonly KeyRow[], opts: FrameOptions, m: Marks, paint: Paint): string[] {
  const shown = list.slice(0, MAX_VIOLATION_ROWS);
  const lines = table(
    [
      { header: '' },
      {
        header: keyHeader(list),
        maxWidth: Math.max(MIN_KEY_WIDTH, Math.floor(opts.width * 0.35)),
      },
      { header: 'what changed', flex: true, minWidth: 30, wrap: true },
      { header: 'result' },
    ],
    shown.map((row) =>
      styled(row, m, [row.key, row.text.description, row.text.effect?.short ?? '']),
    ),
    opts,
  );
  const rest = list.length - shown.length;
  if (rest > 0) {
    lines.push(
      paint(`  … and ${plural(rest, 'more key', 'more keys')} over the limit (see report)`, 'dim'),
    );
  }
  return lines;
}

/** Slowest sample of the first keys that fail the run with a time rule (09-REQ-21, S-02). */
function slowestLines(list: readonly KeyRow[]): string[] {
  return list
    .filter((row) =>
      row.failed.some((c) => c.blocking && (c.rule === 'median' || c.rule === 'maxMedian')),
    )
    .slice(0, MAX_SLOWEST_LINES)
    .flatMap((row) => {
      const slowest = row.aggregate.slowest[0];
      if (slowest === undefined) return [];
      const t = slowest.test;
      return [
        `  slowest: ${row.key} — ${formatMs(slowest.duration)} in "${t.title}" (${t.file}:${String(t.line)})`,
      ];
    });
}

const VERDICT: Record<Verdict, [mark: keyof Marks, color: ColorStyle, badge: ColorStyle]> = {
  PASSED: ['ok', 'green', 'badge-green'],
  'PASSED WITH WARNINGS': ['warn', 'yellow', 'badge-yellow'],
  FAILED: ['error', 'red', 'badge-red'],
  ERROR: ['error', 'magenta', 'badge-magenta'],
};

/** One-line verdict box: `<mark> <badge> <reason>` (09-REQ-29, 04-REQ-50). */
export function verdictBox(
  mark: string,
  word: string,
  reason: string,
  color: ColorStyle,
  badge: ColorStyle,
  opts: FrameOptions,
  more: readonly BoxLine[] = [],
): string[] {
  const indent = textWidth(mark) + word.length + 4;
  return boxLines(
    [
      {
        spans: [{ text: `${mark} ` }, { text: ` ${word} `, style: badge }, { text: ` ${reason}` }],
        indent,
      },
      ...more,
    ],
    { ...opts, border: color, wrap: true },
  );
}

// Minimal POSIX-style path handling; Windows separators are turned into "/".
function toSlash(path: string): string {
  return path.replace(/\\/gu, '/');
}

function rootOf(path: string): string {
  const drive = /^[A-Za-z]:\//u.exec(path);
  if (drive !== null) return drive[0];
  return path.startsWith('/') ? '/' : '';
}

function segments(path: string): string[] {
  const result: string[] = [];
  for (const part of path.slice(rootOf(path).length).split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..' && result.length > 0 && result[result.length - 1] !== '..') result.pop();
    else result.push(part);
  }
  return result;
}

function resolvePath(base: string, path: string): string {
  const p = toSlash(path);
  if (rootOf(p) !== '') return rootOf(p) + segments(p).join('/');
  const b = toSlash(base);
  return rootOf(b) + segments(`${b}/${p}`).join('/');
}

/**
 * One line with the absolute path of report.html, or report.json without HTML (09-REQ-30):
 * terminals show an absolute path as a link whatever the current directory.
 */
function reportLine(
  report: RunReport,
  html: boolean | undefined,
  paint: Paint,
  reportDir?: string,
): string[] {
  const options = report.config.report;
  if (options?.dir === undefined && reportDir === undefined) return [];
  const dir = toSlash(reportDir ?? resolvePath(report.configDir, options?.dir ?? '.'));
  const file = (html ?? options?.html !== false) ? 'report.html' : 'report.json';
  return [`${paint('Report:', 'bold')} ${dir}/${file}`];
}

/** Duration between two timestamps, e.g. "1h 04m", "12m 05s", "48s". */
function durationText(from: string, to: string): string {
  const s = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${String(h)}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${String(m)}m ${String(sec).padStart(2, '0')}s`;
  return `${String(sec)}s`;
}

const CPU_WIDTH = 28;

/** "5/5"; with confirmation passes "1/1 + 2 confirmation". */
function passesCell(passes: RunReport['passes']): string {
  const { planned, confirmation } = passCounts(passes);
  const extra = confirmation === 0 ? '' : ` + ${String(confirmation)} confirmation`;
  return `${String(planned)}/${String(passes.planned)}${extra}`;
}

/**
 * The table of shards before the verdict (17-REQ-19), when shards are missing or ran on different
 * machines (MERGE_SHARDS_DIFFERENT_HOSTS): number, tests, samples, time, passes and CPU.
 */
function shardLines(report: RunReport, frame: FrameOptions): string[] {
  const shards = report.shards;
  if (shards === null) return [];
  const hosts = report.warnings.some((w) => w.code === 'MERGE_SHARDS_DIFFERENT_HOSTS');
  if (!hosts && shards.missing.length === 0) return [];
  const rows = [
    ...shards.list.map((s) => ({
      index: s.index,
      cells: [
        `${String(s.index)}/${String(shards.total)}`,
        String(s.tests.expected + s.tests.unexpected + s.tests.flaky),
        s.samples.toLocaleString('en-US'),
        durationText(s.startedAt, s.finishedAt),
        passesCell(s.passes),
        truncateMiddle(s.host.cpuModel === '' ? 'unknown' : s.host.cpuModel, CPU_WIDTH),
      ],
    })),
    ...shards.missing.map((index) => ({
      index,
      cells: [`${String(index)}/${String(shards.total)}`, '—', '—', '—', '—', 'missing'],
    })),
  ].sort((a, b) => a.index - b.index);
  return [
    ...table(
      [
        { header: 'shard' },
        { header: 'tests', align: 'right' },
        { header: 'samples', align: 'right' },
        { header: 'time', align: 'right' },
        { header: 'passes', align: 'right' },
        { header: 'cpu', flex: true, minWidth: 8 },
      ],
      rows.map((r) => ({ cells: r.cells })),
      { ...frame, border: 'dim' },
    ),
    '',
  ];
}

/** Console summary of a run report (09, chapter 8). Ends with a newline. */
export function formatSummary(report: RunReport, opts: SummaryOptions): string {
  const paint: Paint = painter(opts.color);
  const frame: FrameOptions = { width: opts.width, color: opts.color, ascii: opts.ascii ?? false };
  const m = marks(frame.ascii);
  const run = describeRun(report);
  const issues = { ...frame, toolVersion: report.tool.version };
  const html = opts.html ?? report.config.report?.html !== false;
  const lines: string[] = [
    paint('─'.repeat(Math.max(1, opts.width)), 'dim'),
    header(report, paint),
    '',
    ...errorSection(report.toolErrors, issues),
    ...warningSections(
      report,
      html ? 'details in the report (Warnings)' : 'details in report.json',
      issues,
    ),
  ];
  const summary = [
    ...run.lines.flatMap((line) => labelled(line.label, line.text, frame)),
    ...(run.comparison === null
      ? []
      : labelled('Compared with the previous thresholds', run.comparison, frame)),
    ...mutedLines(report, frame),
  ];
  if (summary.length > 0) lines.push(...summary, '');
  lines.push(...defaultKeyLines(report, frame, m, paint));
  // A thresholds run has the comparison line instead of the table (09-REQ-62).
  const list = report.mode === 'test' ? failedKeys(report) : [];
  if (list.length > 0) lines.push(...tableLines(list, frame, m, paint), ...slowestLines(list), '');
  lines.push(...shardLines(report, frame));
  const [mark, color, badge] = VERDICT[run.verdict];
  const indent = textWidth(m.warn) + 1;
  const legacy: BoxLine[] =
    run.legacy === null
      ? []
      : [
          {
            spans: [
              { text: `${m.warn} ${run.legacy.label}:`, style: 'yellow' },
              { text: ` ${run.legacy.text}` },
            ],
            indent,
          },
          // The command in full on its own line (09-REQ-55).
          {
            text: `${' '.repeat(indent)}${opts.thresholdsCommand ?? THRESHOLDS_COMMAND}`,
            indent,
          },
        ];
  lines.push(
    ...verdictBox(m[mark], run.verdict, run.reason, color, badge, frame, legacy),
    ...reportLine(report, html, paint, opts.reportDir),
  );
  return `${lines.join('\n')}\n`;
}
