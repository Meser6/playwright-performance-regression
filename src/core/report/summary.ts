// summary.md (19): the result of a test or thresholds run in Markdown, for the GitHub Actions job
// summary, a pull request comment or a GitLab note. Pure: a function of the run report and the
// thresholds diffs. The sentences come from core/describe (09-REQ-56); this file only selects,
// orders, escapes and cuts them.
import {
  describeRun,
  firstScreen,
  diffChange,
  diffFileStatus,
  diffSentence,
  GLOSSARY_LINK_TEXT,
  docsUrl,
  entryHead,
  glossaryUrl,
  groupIssues,
  groupedWarnings,
  headerParts,
  MAX_SLOWEST_ROWS,
  slowestTables,
  keyHeader,
  mutedKeys,
  mutedSuffix,
  newKeyRows,
  newKeysHeading,
  plural,
  slowerRows,
  sortedChanges,
} from '../describe/index.ts';
import type { EnvironmentBanner, IssueEntry, KeyRow, Verdict } from '../describe/index.ts';
import { formatMs } from '../format/violation.ts';
import {
  REPOSITORY_URL,
  diffMarker,
  migrationText,
  sensitivityText,
  workersChangeText,
} from '../types/index.ts';
import type { RunReport, ThresholdsDiff } from '../types/index.ts';

/** Name of the file in report.dir (19-REQ-01). */
export const SUMMARY_FILE = 'summary.md';
/** Limit of the file in UTF-16 units: a GitHub comment has at most 65,536 (19-REQ-09). */
export const MAX_SUMMARY_CHARS = 60_000;
/** A longer address of the CI run is not linked (19-REQ-08). */
const MAX_URL_CHARS = 2000;
/** Codes named in the Information line (19-REQ-04). */
const MAX_INFO_CODES = 5;

export interface SummaryInput {
  /** The report written to report.json. */
  report: RunReport;
  /** Text of Next: (09-REQ-32) with keys and commands marked by markCode; null without a hint. */
  next: string | null;
  /** Thresholds command of the project, for the second line of the verdict (09-REQ-55). */
  thresholdsCommand: string;
  /** Thresholds mode: the diff of each thresholds file with its path. */
  files: readonly { path: string; diff: ThresholdsDiff }[];
  /** report.html was written. */
  html: boolean;
  /** thresholds-diff.md was written. */
  diffFile: boolean;
  /** The thresholds are temporary: the wizard's check (PW_PERF_THRESHOLDS_DIR, 04-REQ-58). */
  setupCheck: boolean;
}

// Around a key or a command in a sentence of core/describe. Data never contains them: plainText
// removes control characters.
const OPEN = '\u0002';
const CLOSE = '\u0003';

/** Line breaks and tabs as a space, other control characters removed (19-REQ-07). */
function plainText(text: string): string {
  return (
    text
      .replace(/[\t\n\v\f\r\u0085\u2028\u2029]+/gu, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]/gu, '')
  );
}

/** Marks a key or a command of a sentence as code (19-REQ-07); see Mark in core/describe. */
export function markCode(code: string): string {
  return `${OPEN}${plainText(code)}${CLOSE}`;
}

/** Text from the data as plain Markdown text (19-REQ-07). */
export function escapeMarkdown(text: string): string {
  return plainText(text).replace(/[\\`*_[\]<>|#~&]/gu, '\\$&');
}

/**
 * A code span (19-REQ-07): the delimiter is longer than every run of backticks in the text. In a
 * table cell `|` is `\|`, which GFM unescapes also inside a code span; an odd run of backslashes
 * before it gets one more, so no parser reads `\\` and the end of the cell.
 */
export function codeSpan(text: string, inTable = false): string {
  let code = plainText(text);
  if (code.trim() === '') return '';
  if (inTable) {
    code = code.replace(
      /(\\*)\|/gu,
      (_, slashes: string) => `${slashes}${slashes.length % 2 === 1 ? '\\' : ''}\\|`,
    );
  }
  const longest = Math.max(0, ...(code.match(/`+/gu) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = code.startsWith('`') || code.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${code}${pad}${fence}`;
}

/** The first line of the file (19-REQ-04): CI recipes find the comment to update by it. */
export function summaryMarker(mode: RunReport['mode'], env: string | null): string {
  return `<!-- pw-perf-summary:${mode}:${env ?? '-'} -->`;
}

/** `text` with "…" in the middle, at most `max` UTF-16 units, no surrogate pair split. */
function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, Math.ceil((max - 1) / 2)).replace(/[\ud800-\udbff]$/u, '');
  const tail = text.slice(text.length - Math.floor((max - 1) / 2)).replace(/^[\udc00-\udfff]/u, '');
  return `${head}…${tail}`;
}

interface Token {
  text: string;
  /** Address of a page of the package's documentation. */
  url?: string;
  code?: boolean;
}

/** Limits of one variant of the file (19-REQ-09). */
interface Limits {
  slower: number;
  newKeys: number;
  issues: number;
  errors: number;
  changes: number;
  muted: number;
  /** UTF-16 units of a key, of a message or phrase. */
  key: number;
  text: number;
}

const FULL: Limits = {
  slower: 20,
  newKeys: 10,
  issues: 10,
  errors: Infinity,
  changes: 10,
  muted: 10,
  key: 200,
  text: Infinity,
};
const SHORT: Limits = {
  slower: 5,
  newKeys: 5,
  issues: 5,
  errors: 5,
  changes: 5,
  muted: 5,
  key: 80,
  text: 300,
};

interface Ctx {
  input: SummaryInput;
  report: RunReport;
  limits: Limits;
  /** Every key of the report. */
  keys: ReadonlySet<string>;
  /** Keys that get a code span in a message: endpoints, and steps with a space in their name. */
  named: readonly string[];
}

const DOCS_PAGE = `${REPOSITORY_URL}/blob/v`;
const escapeRegExp = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/gu, '\\$&');
const COMMAND =
  '(?:npx cross-env )?PW_PERF_[A-Z_]+=[\\w./-]*\\w(?: PW_PERF_[A-Z_]+=[\\w./-]*\\w)*(?: <your test command>)?';
const SPECIAL = `${OPEN}[^${CLOSE}]*${CLOSE}|\`[^\`]+\`|${escapeRegExp(DOCS_PAGE)}[\\w./#-]*\\w|${COMMAND}`;
/** A word that GitHub or GitLab turns into a mention, a reference or a link (19-D-04). */
const LINKED = /@|#\d|:\/\/|^\W*www\./iu;

/** Splits a text into plain text, code and links to the documentation (19-REQ-07). */
function tokenize(text: string, ctx: Ctx): Token[] {
  const keys = ctx.named.filter((key) => text.includes(key));
  const pattern =
    keys.length === 0
      ? SPECIAL
      : `${SPECIAL}|(?<![\\w/])(?:${keys.map(escapeRegExp).join('|')})(?![\\w/&-]|[:?.]\\w)`;
  const tokens: Token[] = [];
  const plain = (part: string): void => {
    for (const word of part.split(/(\s+)/u)) {
      if (word !== '') tokens.push(LINKED.test(word) ? { text: word, code: true } : { text: word });
    }
  };
  let at = 0;
  for (const match of text.matchAll(new RegExp(pattern, 'gu'))) {
    plain(text.slice(at, match.index));
    const [found] = match;
    at = match.index + found.length;
    if (found.startsWith(DOCS_PAGE)) {
      tokens.push({ text: found.replace(/^.*\/(docs\/[^#]*).*$/u, '$1'), url: found });
    } else {
      const marked = found.startsWith(OPEN) || found.startsWith('`');
      tokens.push({ text: marked ? found.slice(1, -1) : found, code: true });
    }
  }
  plain(text.slice(at));
  return tokens;
}

/** A text of core/describe or of the data as inline Markdown, at most `max` characters of it. */
function inline(text: string, ctx: Ctx, inTable = false, max = ctx.limits.text): string {
  let out = '';
  let used = 0;
  let afterCode = false;
  for (const token of tokenize(text, ctx)) {
    let shown = ctx.keys.has(token.text) ? cutMiddle(token.text, ctx.limits.key) : token.text;
    const rest = max - used;
    if (rest <= 0) return `${out}…`;
    const cut = shown.length > rest;
    if (cut) shown = shown.slice(0, rest).replace(/[\ud800-\udbff]$/u, '');
    used += shown.length;
    let piece: string;
    if (token.url !== undefined) piece = `[${escapeMarkdown(shown)}](${token.url})`;
    else if (token.code === true) piece = codeSpan(shown, inTable);
    else piece = escapeMarkdown(shown);
    // Two code spans, or an escaped backtick and a code span, must not touch.
    if (piece.startsWith('`') && (afterCode || out.endsWith('`'))) out += ' ';
    out += piece;
    afterCode = token.code === true;
    if (cut) return `${out}…`;
  }
  return out;
}

/** Text of an issue: without the stack trace and the project directory (19-REQ-06, 19-REQ-14). */
function issueText(text: string, ctx: Ctx): string {
  const dir = ctx.report.configDir.replace(/[\\/]+$/u, '');
  let shown = text.split(/\n\s+at /u, 1)[0] ?? '';
  if (dir.length > 1) {
    for (const prefix of [`${dir}/`, `${dir}\\`, `${dir.replaceAll('/', '\\')}\\`]) {
      shown = shown.replaceAll(prefix, '');
    }
  }
  return plainText(shown);
}

/** "the HTML report", or report.json without it. */
function details(ctx: Ctx): string {
  return ctx.input.html ? 'the HTML report' : 'report.json';
}

function moreLine(rest: number, ctx: Ctx): string[] {
  return rest > 0 ? ['', `… and ${String(rest)} more (see ${details(ctx)})`] : [];
}

function tableLines(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [
    `| ${header.join(' | ')} |`.replace('|  |', '| |'),
    `|${'---|'.repeat(header.length)}`,
    ...rows.map((cells) => `| ${cells.join(' | ')} |`),
  ];
}

/** An issue code as it is: underscores inside a word are no emphasis in GFM. */
function codeName(code: string): string {
  return /^[A-Z0-9]+(?:_[A-Z0-9]+)*$/u.test(code) ? code : escapeMarkdown(code);
}

function issueItem(entry: IssueEntry, ctx: Ctx): string {
  const head = entryHead({ ...entry, message: issueText(entry.message, ctx) });
  const lines = [
    `**${codeName(entry.code)}**${inline(head.slice(entry.code.length), ctx)}`,
    ...(entry.hint === undefined ? [] : [`Hint: ${inline(issueText(entry.hint, ctx), ctx)}`]),
  ];
  const url = docsUrl(entry.code, ctx.report.tool.version);
  if (url !== null) lines.push(`[Docs](${url})`);
  return `- ${lines.join('<br>\n  ')}`;
}

function issueSection(
  heading: string,
  entries: readonly IssueEntry[],
  limit: number,
  ctx: Ctx,
): string | null {
  if (entries.length === 0) return null;
  const rest = entries.length - limit;
  return [
    `### ${heading} (${String(entries.length)})`,
    '',
    ...entries.slice(0, limit).map((entry) => issueItem(entry, ctx)),
    ...(rest > 0 ? [`- … and ${String(rest)} more (see ${details(ctx)})`] : []),
  ].join('\n');
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function keyCell(key: string, ctx: Ctx): string {
  return codeSpan(cutMiddle(key, ctx.limits.key), true);
}

const ROW_MARK = ['ℹ️', '⚠️', '❌'] as const;

/** What got slower (19-REQ-05). */
function slowerSection(ctx: Ctx): string | null {
  const rows = slowerRows(ctx.report);
  if (rows.length === 0) return null;
  const cells = (row: KeyRow): string[] => [
    ROW_MARK[row.rank] ?? '',
    keyCell(row.key, ctx),
    inline(row.text.description, ctx, true),
    row.text.effect?.short ?? row.text.summary,
  ];
  return [
    `### What got slower (${String(rows.length)})`,
    '',
    ...tableLines(
      ['', capital(keyHeader(rows)), 'What changed', 'Result'],
      rows.slice(0, ctx.limits.slower).map(cells),
    ),
    ...moreLine(rows.length - ctx.limits.slower, ctx),
    ...glossaryLine(ctx),
  ].join('\n');
}

/** The link to the glossary under the table (19-REQ-16): a constant of the package, no escaping. */
function glossaryLine(ctx: Ctx): string[] {
  const url = glossaryUrl(null, ctx.report.tool.version);
  return url === null ? [] : ['', `<sub>[${GLOSSARY_LINK_TEXT}](${url})</sub>`];
}

/** New endpoints on the default limit (09-REQ-37). */
function newKeysSection(ctx: Ctx): string | null {
  const rows = newKeyRows(ctx.report);
  if (rows.length === 0) return null;
  const ms = (value: number | null | undefined): string =>
    value === undefined || value === null ? '—' : formatMs(value);
  return [
    `### ${newKeysHeading(rows)} (${String(rows.length)})`,
    '',
    'No entry in the thresholds file: checked with the default limit.',
    '',
    ...tableLines(
      ['', capital(keyHeader(rows)), 'Median', 'Limit', 'Result'],
      rows
        .slice(0, ctx.limits.newKeys)
        .map((row) => [
          row.rank === 0 ? '✅' : (ROW_MARK[row.rank] ?? ''),
          keyCell(row.key, ctx),
          ms(row.aggregate.stats?.percentiles['p50']),
          ms(row.aggregate.evaluation.limits.maxMedian),
          row.text.result,
        ]),
    ),
    ...moreLine(rows.length - ctx.limits.newKeys, ctx),
  ].join('\n');
}

/** The slowest endpoints and steps of a measure-only run (20-REQ-09, 20-REQ-11). */
function slowestSections(ctx: Ctx): string[] {
  const max = Math.min(MAX_SLOWEST_ROWS, ctx.limits.slower);
  return slowestTables(ctx.report, max).map((t) =>
    [
      `### ${t.title}`,
      '',
      ...tableLines(
        [
          t.kind === 'api' ? 'Endpoint' : 'Step',
          'Median',
          'p95',
          'Calls',
          ...(t.showFailed ? ['Failed'] : []),
        ],
        t.rows.map((row) => [
          keyCell(row.key, ctx),
          formatMs(row.median),
          row.p95 === null ? '—' : formatMs(row.p95),
          String(row.calls),
          ...(t.showFailed ? [String(row.failed)] : []),
        ]),
      ),
      ...(t.more === null ? [] : ['', t.more]),
    ].join('\n'),
  );
}

/** The changes of one thresholds file (19-REQ-11, 10-REQ-35). */
function fileSection({ path, diff }: SummaryInput['files'][number], ctx: Ctx): string {
  const lines = [
    `### Thresholds file ${codeSpan(fileName(path))} (${diffFileStatus(diff)})`,
    '',
    escapeMarkdown(diffSentence(diff, ctx.input.setupCheck)),
  ];
  for (const text of [migrationText(diff), workersChangeText(diff), sensitivityText(diff)]) {
    if (text !== null) lines.push('', inline(text, ctx));
  }
  const changes = diff.fileStatus === 'created' ? [] : sortedChanges(diff);
  if (changes.length > 0) {
    lines.push(
      '',
      '**Biggest changes:**',
      '',
      ...tableLines(
        ['', diff.kind === 'step' ? 'Step' : 'Endpoint', 'Change'],
        changes
          .slice(0, ctx.limits.changes)
          .map((k) => [
            diffMarker(k),
            keyCell(k.key, ctx),
            inline(diffChange(diff.kind, k) + mutedSuffix(k), ctx, true),
          ]),
      ),
    );
    const rest = changes.length - ctx.limits.changes;
    if (rest > 0) {
      const where = ctx.input.diffFile ? ' (see thresholds-diff.md)' : '';
      lines.push('', `… and ${plural(rest, 'more change')}${where}`);
    }
  }
  return lines.join('\n');
}

function isAbsolute(path: string): boolean {
  return /^(?:[A-Za-z]:)?[\\/]/u.test(path);
}

/** A path as shown: never absolute (19-REQ-14). */
function fileName(path: string): string {
  return isAbsolute(path) ? (path.split(/[\\/]/u).pop() ?? '') : path;
}

/** Address of the CI run, when it can stand in a Markdown link as it is (19-REQ-08). */
function buildUrl(report: RunReport): string | null {
  const url = report.ci?.buildUrl ?? null;
  return url !== null && url.length <= MAX_URL_CHARS && /^https?:\/\/[^\s<>()\\]+$/iu.test(url)
    ? url
    : null;
}

function footer(ctx: Ctx): string {
  const { report, input } = ctx;
  const file = input.html ? 'report.html' : 'report.json';
  const url = buildUrl(report);
  let where: string;
  if (url === null) {
    const dir = (report.config.report?.dir ?? '').replaceAll('\\', '/').replace(/^\.\/|\/+$/gu, '');
    where = codeSpan(dir === '' || isAbsolute(dir) ? file : cutMiddle(`${dir}/${file}`, 500));
  } else where = `${file} in the CI artifacts of [this run](${url})`;
  const diff = input.diffFile ? ' · diff: thresholds-diff.md' : '';
  return `<sub>Full report: ${where}${diff} · ${report.tool.name} ${escapeMarkdown(report.tool.version)}</sub>`;
}

const VERDICT_MARK: Record<Verdict, string> = {
  PASSED: '✅',
  'PASSED WITH WARNINGS': '⚠️',
  FAILED: '❌',
  ERROR: '❌',
  MEASURED: 'ℹ️',
  'NOTHING MEASURED': '⚠️',
};

/** Headings of a measure-only run without errors (20-REQ-11). */
const MEASURED_HEADING: Partial<Record<Verdict, string>> = {
  MEASURED: 'Performance measured',
  'NOTHING MEASURED': 'Nothing measured',
};

/** Heading with the verdict (19-REQ-04 point 2, 19-REQ-11). */
function heading(ctx: Ctx): string {
  const { report, input } = ctx;
  const run = describeRun(report);
  const measured = MEASURED_HEADING[run.verdict];
  if (measured !== undefined)
    return `## ${VERDICT_MARK[run.verdict]} ${measured} — ${escapeMarkdown(run.reason)}`;
  if (report.mode !== 'thresholds') {
    return `## ${VERDICT_MARK[run.verdict]} Performance: ${run.verdict} — ${escapeMarkdown(run.reason)}`;
  }
  if (run.verdict !== 'ERROR') {
    return `## ✅ Performance thresholds derived${input.setupCheck ? ' (temporary, setup check)' : ''}`;
  }
  const written =
    input.files.some((f) => f.diff.fileStatus !== 'not-written') &&
    !report.toolErrors.some((issue) => issue.code === 'THRESHOLDS_WRITE_FAILED');
  return `## ❌ Performance thresholds ${written ? 'derived with errors' : 'not written'} — ${escapeMarkdown(run.reason)}`;
}

/** The environment banner as a quote (19-REQ-17): constants and numbers, no escaping. */
function bannerQuote(banner: EnvironmentBanner | null): string | null {
  if (banner === null) return null;
  const docs = banner.docs === null ? '' : ` [Docs](${banner.docs})`;
  return `> ⚠️ **${banner.headline}**<br>\n> ${banner.body}${docs}`;
}

function meta(ctx: Ctx, max = Infinity): string {
  const { tool } = ctx.report;
  const parts = [`${tool.name} ${tool.version}`, ...headerParts(ctx.report, markCode)];
  return inline(parts.join(' · '), ctx, false, max);
}

function informationLine(entries: readonly IssueEntry[], ctx: Ctx): string | null {
  if (entries.length === 0) return null;
  const codes = entries.slice(0, MAX_INFO_CODES).map((entry) => {
    const url = docsUrl(entry.code, ctx.report.tool.version);
    const code = url === null ? codeName(entry.code) : `[${entry.code}](${url})`;
    return entry.count > 1 ? `${code} ×${String(entry.count)}` : code;
  });
  const rest = entries.length - MAX_INFO_CODES;
  const more = rest > 0 ? ` and ${String(rest)} more` : '';
  return `ℹ️ **Information (${String(entries.length)}):** ${codes.join(', ')}${more} — details in ${details(ctx)}.`;
}

/** Checked, Confirmation, Environment and Muted of a test run (19-REQ-04 point 9). */
function summaryLines(ctx: Ctx): (string | null)[] {
  const { limits, report } = ctx;
  const muted = mutedKeys(report);
  const rest = muted.length - limits.muted;
  return [
    ...describeRun(report).lines.map((line) => `**${line.label}:** ${inline(line.text, ctx)}`),
    muted.length === 0
      ? null
      : `**Muted:** ${[
          ...muted
            .slice(0, limits.muted)
            .map(({ key, text }) => `${codeSpan(cutMiddle(key, limits.key))} ${inline(text, ctx)}`),
          ...(rest > 0 ? [`… and ${String(rest)} more (see ${details(ctx)})`] : []),
        ].join('<br>\n')}`,
  ];
}

function document(blocks: readonly (string | null)[]): string {
  return `${blocks.filter((block) => block !== null && block !== '').join('\n\n')}\n`;
}

/** The full or the short variant (19-REQ-04, 19-REQ-11). */
function compose(ctx: Ctx): string {
  const { input, limits, report } = ctx;
  const thresholds = report.mode === 'thresholds';
  const run = describeRun(report, markCode);
  const { action, info } = groupedWarnings(firstScreen(report, run.environmentBanner));
  const errors = groupIssues(report.toolErrors);
  return document([
    summaryMarker(report.mode, report.env),
    heading(ctx),
    thresholds || run.legacy === null
      ? null
      : `> ⚠️ ${run.legacy.label}: ${escapeMarkdown(run.legacy.text)} ${codeSpan(input.thresholdsCommand)}`,
    bannerQuote(run.environmentBanner),
    meta(ctx),
    input.next === null ? null : `**Next:** ${inline(input.next, ctx)}`,
    issueSection('❌ Errors', errors, limits.errors, ctx),
    ...(thresholds
      ? [
          run.comparison === null
            ? null
            : `**Compared with the previous thresholds:** ${inline(run.comparison, ctx)}`,
          ...input.files.map((file) => fileSection(file, ctx)),
        ]
      : report.mode === 'measure'
        ? slowestSections(ctx)
        : [slowerSection(ctx), newKeysSection(ctx)]),
    issueSection('⚠️ Requires action', action, limits.issues, ctx),
    ...(thresholds ? [] : summaryLines(ctx)),
    informationLine(info, ctx),
    footer(ctx),
  ]);
}

/** Every part has a bounded length, so this variant always fits (19-REQ-09). */
function minimal(ctx: Ctx): string {
  const { input, report } = ctx;
  return document([
    summaryMarker(report.mode, report.env),
    heading(ctx),
    bannerQuote(describeRun(report).environmentBanner),
    meta(ctx, 500),
    input.next === null ? null : `**Next:** ${inline(input.next, ctx, false, 2000)}`,
    ...describeRun(report)
      .lines.filter((line) => line.label === 'Checked' || line.label === 'Measured')
      .map((line) => `**${line.label}:** ${inline(line.text, ctx)}`),
    ...input.files.map(
      ({ path, diff }) =>
        `**Thresholds file** ${codeSpan(cutMiddle(fileName(path), ctx.limits.key))} (${diffFileStatus(diff)}): ${escapeMarkdown(diffSentence(diff, input.setupCheck))}`,
    ),
    `Details were too long for this summary: see ${details(ctx)}.`,
    footer(ctx),
  ]);
}

/** Text of summary.md: the first of three variants that fits MAX_SUMMARY_CHARS (19-REQ-09). */
export function buildSummaryMarkdown(input: SummaryInput): string {
  const { report } = input;
  const endpoints = Object.keys(report.endpoints);
  const steps = Object.keys(report.steps);
  const base = {
    input,
    report,
    keys: new Set([...endpoints, ...steps]),
    named: [...endpoints, ...steps.filter((key) => key.includes(' '))].sort(
      (a, b) => b.length - a.length || (a < b ? -1 : 1),
    ),
  };
  for (const limits of [FULL, SHORT]) {
    const text = compose({ ...base, limits });
    if (text.length <= MAX_SUMMARY_CHARS) return text;
  }
  return minimal({ ...base, limits: SHORT });
}
