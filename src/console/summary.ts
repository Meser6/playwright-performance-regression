// Console summary at the end of a perf-mode run (09, chapter 8; F-12). A function of the run
// report only (01-REQ-22). Pure: the caller passes the terminal width, the color decision and
// TERM=dumb, and prints the text. The texts come from core/describe (09-REQ-56); frames, tables,
// emoji and colors follow 09-REQ-27, without colors the text is the same apart from the ANSI
// sequences.
import {
  describeRun,
  failedRows,
  firstScreen,
  glossaryUrl,
  hasGlossaryLink,
  headerParts,
  keyHeader,
  mutedKeys,
  newKeyRows,
  newKeysHeading,
  passCounts,
  slowestTables,
} from '../core/describe/index.ts';
import type { KeyRow, Verdict } from '../core/describe/index.ts';
import { formatMs } from '../core/format/violation.ts';
import { THRESHOLDS_COMMAND } from '../core/types/index.ts';
import type { RunReport } from '../core/types/index.ts';
import { boxLines, marks, table, wrapLine } from './box.ts';
import type { BoxLine, Marks, TableRow } from './box.ts';
import { painter } from './color.ts';
import type { ColorStyle, Painter } from './color.ts';
import { errorSection, warningSections } from './issues.ts';
import { plural, textWidth, truncateMiddle } from './text.ts';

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
const ROW_STYLE: readonly (ColorStyle | undefined)[] = [undefined, 'yellow', 'red'];

/**
 * Status mark and style of a row (09-REQ-27): the whole row in the color of its status; a row of
 * informational checks only (09-REQ-70) has a dim ℹ and no color.
 */
function styled(row: KeyRow, m: Marks, cells: string[]): TableRow {
  if (row.informational) return { cells: [m.info, ...cells], cellStyles: ['dim'] };
  const style = ROW_STYLE[row.rank];
  const mark = [m.ok, m.warn, m.error][row.rank] ?? '';
  return { cells: [mark, ...cells], ...(style === undefined ? {} : { style }) };
}

function header(report: RunReport, paint: Paint): string {
  return paint([report.tool.name, ...headerParts(report)].join(' · '), 'bold');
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
  const items = mutedKeys(report).map(({ key, text }) => `${key} ${text}`);
  const pad = ' '.repeat('Muted: '.length);
  return items.flatMap((text, i) =>
    i === 0
      ? labelled('Muted', text, opts)
      : wrapLine({ text: `${pad}${text}`, indent: pad.length }, opts),
  );
}

/** Table of the new keys on the default limit (09-REQ-37), under the summary lines. */
function defaultKeyLines(report: RunReport, opts: FrameOptions, m: Marks, paint: Paint): string[] {
  const list = newKeyRows(report);
  if (list.length === 0) return [];
  const ms = (value: number | null | undefined): string =>
    value === undefined || value === null ? '—' : formatMs(value);
  const shown = list.slice(0, MAX_DEFAULT_ROWS);
  const header = keyHeader(list);
  const lines = [
    paint(`${newKeysHeading(list)} (no entry in the thresholds file, default limit):`, 'bold'),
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

/** Tables of the slowest endpoints and steps of a measure-only run (20-REQ-09, 20-REQ-10). */
function slowestKeyLines(report: RunReport, opts: FrameOptions, paint: Paint): string[] {
  return slowestTables(report).flatMap((t) => [
    paint(`${t.title}:`, 'bold'),
    ...table(
      [
        { header: t.kind === 'api' ? 'endpoint' : 'step', flex: true, minWidth: MIN_KEY_WIDTH },
        { header: 'median', align: 'right' },
        { header: 'p95', align: 'right' },
        { header: 'calls', align: 'right' },
        ...(t.showFailed ? [{ header: 'failed', align: 'right' as const }] : []),
      ],
      t.rows.map((row) => ({
        cells: [
          row.key,
          formatMs(row.median),
          row.p95 === null ? '—' : formatMs(row.p95),
          String(row.calls),
          ...(t.showFailed ? [String(row.failed)] : []),
        ],
      })),
      opts,
    ),
    ...(t.more === null ? [] : [paint(`  ${t.more}`, 'dim')]),
    '',
  ]);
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

/**
 * `Glossary: <link>` when something was slower than usual (09-REQ-65, 09-D-47). Never wrapped or
 * cut, as `Docs:`: a terminal only links an address in one piece.
 */
function glossaryLine(report: RunReport, paint: Paint): string[] {
  const url = hasGlossaryLink(report) ? glossaryUrl(null, report.tool.version) : null;
  return url === null ? [] : [`${paint('Glossary:', 'bold')} ${paint(url, 'dim')}`];
}

const VERDICT: Record<Verdict, [mark: keyof Marks, color: ColorStyle, badge: ColorStyle]> = {
  PASSED: ['ok', 'green', 'badge-green'],
  'PASSED WITH WARNINGS': ['warn', 'yellow', 'badge-yellow'],
  FAILED: ['error', 'red', 'badge-red'],
  ERROR: ['error', 'magenta', 'badge-magenta'],
  // A measure-only run has no judgement, so no status color (20-REQ-10).
  MEASURED: ['info', 'cyan', 'bold'],
  'NOTHING MEASURED': ['warn', 'yellow', 'badge-yellow'],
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
      firstScreen(report, run.environmentBanner),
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
  // Under the table of keys over their limit, else under the summary lines (09-REQ-65).
  const glossary = glossaryLine(report, paint);
  const list = report.mode === 'test' ? failedRows(report) : [];
  if (summary.length > 0) lines.push(...summary, ...(list.length > 0 ? [] : glossary), '');
  lines.push(...defaultKeyLines(report, frame, m, paint));
  // A thresholds run has the comparison line instead of the table (09-REQ-62).
  if (list.length > 0) {
    lines.push(...tableLines(list, frame, m, paint), ...slowestLines(list), ...glossary, '');
  }
  lines.push(...slowestKeyLines(report, frame, paint), ...shardLines(report, frame));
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
  // The environment banner in the verdict box, Docs: under it (09-REQ-69).
  const banner = run.environmentBanner;
  const bannerLines: BoxLine[] =
    banner === null
      ? []
      : [
          { text: '' },
          { text: `${m.warn} ${banner.headline}`, style: 'bold-yellow', indent },
          { text: banner.body },
        ];
  lines.push(
    ...verdictBox(m[mark], run.verdict, run.reason, color, badge, frame, [
      ...legacy,
      ...bannerLines,
    ]),
    ...(banner?.docs == null ? [] : [paint(`Docs: ${banner.docs}`, 'dim')]),
    ...reportLine(report, html, paint, opts.reportDir),
  );
  return `${lines.join('\n')}\n`;
}
