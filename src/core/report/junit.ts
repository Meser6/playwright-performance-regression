// junit.xml of a test-mode run (16): the evaluation of the run report as JUnit XML for the test
// views of CI systems. Pure: a function of the run report only (16-REQ-04, 16-D-08).
import {
  passCounts,
  describeKey,
  describeRun,
  firstScreen,
  docsUrl,
  entryHead,
  groupIssues,
  groupedWarnings,
  orderedChecks,
  plural,
  samplesPerPass,
} from '../describe/index.ts';
import type { EnvironmentBanner, IssueEntry, KeyDescription } from '../describe/index.ts';
import { buildOutcome } from '../evaluate/outcome.ts';
import { formatMs } from '../format/violation.ts';
import type { Aggregate, KeyEvaluation, Kind, RunReport } from '../types/index.ts';

/** File name in report.dir (16-REQ-01, 16-D-02). */
export const JUNIT_FILE = 'junit.xml';
/** Longest `message` attribute, in characters (16-REQ-10). */
export const JUNIT_MESSAGE_MAX = 500;
/** Longest text of one failure, error, skipped or system-out element (16-REQ-10). */
export const JUNIT_TEXT_MAX = 4_000;
/** Warnings listed in the system-out of the run test case (16-REQ-08). */
export const JUNIT_MAX_WARNINGS = 50;

const SUITES: readonly { kind: Kind; name: string; classname: string }[] = [
  { kind: 'api', name: 'pw-perf endpoints', classname: 'pw-perf.endpoints' },
  { kind: 'step', name: 'pw-perf steps', classname: 'pw-perf.steps' },
];

// Characters not allowed in XML 1.0, and lone surrogates (16-REQ-12).
const INVALID_CHARS =
  // eslint-disable-next-line no-control-regex -- the control characters are what is replaced
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Replaces characters not allowed in XML 1.0 with U+FFFD (16-REQ-12). */
function xmlChars(text: string): string {
  return text.replace(INVALID_CHARS, '\uFFFD');
}

/** Escaped element text (16-REQ-12). */
function escapeText(text: string): string {
  return xmlChars(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Escaped attribute value; tabs and line breaks as references so parsers keep them. */
function escapeAttr(text: string): string {
  return escapeText(text).replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;');
}

/** At most `max` characters (code points), cut at the end with "…" (16-REQ-10). */
export function truncateEnd(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

/** Whole milliseconds as seconds with 3 decimal places: 412 → "0.412" (16-REQ-07). */
function seconds(ms: number): string {
  const whole = Math.max(0, Math.round(ms));
  return `${String(Math.floor(whole / 1000))}.${String(whole % 1000).padStart(3, '0')}`;
}

interface Attrs {
  [name: string]: string | number;
}

function attrs(values: Attrs): string {
  return Object.entries(values)
    .map(([name, value]) => ` ${name}="${escapeAttr(String(value))}"`)
    .join('');
}

/** A child element of a test case: failure, error, skipped or system-out. */
interface Child {
  tag: 'failure' | 'error' | 'skipped' | 'system-out';
  attrs?: Attrs;
  text?: string;
}

function childXml(child: Child, indent: string): string {
  const a =
    child.attrs === undefined
      ? ''
      : attrs(
          Object.fromEntries(
            Object.entries(child.attrs).map(([k, v]) => [
              k,
              k === 'message' ? truncateEnd(String(v), JUNIT_MESSAGE_MAX) : v,
            ]),
          ),
        );
  if (child.text === undefined || child.text === '') return `${indent}<${child.tag}${a}/>`;
  return `${indent}<${child.tag}${a}>${escapeText(truncateEnd(child.text, JUNIT_TEXT_MAX))}</${child.tag}>`;
}

interface TestCase {
  classname: string;
  name: string;
  /** Whole milliseconds. */
  ms: number;
  /** "0" instead of "0.000" for a case without time (16-REQ-07). */
  noTime: boolean;
  children: Child[];
}

interface Suite {
  name: string;
  cases: TestCase[];
  /** Explicit suite time; the sum of the case times otherwise. */
  time?: string;
  properties?: [string, string][];
}

function count(cases: TestCase[], tag: Child['tag']): number {
  return cases.filter((c) => c.children.some((child) => child.tag === tag)).length;
}

function totals(cases: TestCase[]): { tests: number; failures: number; errors: number } {
  return {
    tests: cases.length,
    failures: count(cases, 'failure'),
    errors: count(cases, 'error'),
  };
}

function isMuteActive(evaluation: KeyEvaluation): boolean {
  return evaluation.muted !== null && !evaluation.muted.expired;
}

/**
 * Body of a failure (and of the system-out of a key that does not fail the run, 16-REQ-09): a line
 * per failed check, the usual time, the slowest sample and where the details are.
 */
function violationBody(
  key: string,
  aggregate: Aggregate,
  text: KeyDescription,
  report: RunReport,
): string[] {
  const failed = orderedChecks(aggregate.evaluation.checks).filter((c) => !c.passed);
  const effect = text.effect?.short ?? '';
  const lines = failed.map(
    (c, i) => `${text.phrases[i] ?? ''} (${c.blocking ? 'fails the run' : effect})`,
  );
  if (text.usual !== null) lines.push(`Usual: ${text.usual}`);
  const slowest = aggregate.slowest[0];
  if (slowest !== undefined && failed.some((c) => c.rule === 'median' || c.rule === 'maxMedian')) {
    const t = slowest.test;
    lines.push(
      `Slowest: ${formatMs(slowest.duration)} in "${t.title}" (${t.file}:${String(t.line)})`,
    );
  }
  const file = report.config.report?.html === false ? 'report.json' : 'report.html';
  return [...lines, `Details: ${file} (key "${key}")`];
}

/**
 * system-out lines of 1.1.0 (16-REQ-21): `workload: called 2 times per pass instead of 8` for a
 * key with evaluation.workload and `cold start: first call 1840 ms, warm p50 120 ms` for a key
 * whose cold samples were left out of the statistics.
 */
function contextLines(aggregate: Aggregate): string[] {
  const lines: string[] = [];
  const workload = aggregate.evaluation.workload;
  if (workload !== null) {
    const [now, base] = [workload.now, workload.base].map((side) =>
      samplesPerPass(side.count, side.passes),
    );
    if (now !== base) {
      lines.push(
        `workload: called ${plural(now ?? 0, 'time')} per pass instead of ${String(base)}`,
      );
    }
  }
  const cold = aggregate.cold;
  if (cold?.excluded === true && cold.warmP50 !== null) {
    // Cold samples of several passes (08-REQ-41): the slowest of them (16-REQ-21).
    const calls = cold.count === 1 ? 'first call' : `slowest of ${String(cold.count)} first calls`;
    lines.push(`cold start: ${calls} ${formatMs(cold.max)}, warm p50 ${formatMs(cold.warmP50)}`);
  }
  return lines;
}

/** Test case of one key (16-REQ-05, 16-REQ-06, 16-REQ-07). */
function keyCase(
  kind: Kind,
  classname: string,
  key: string,
  aggregate: Aggregate,
  report: RunReport,
): TestCase {
  const evaluation = aggregate.evaluation;
  const median = aggregate.stats?.percentiles['p50'];
  const children: Child[] = [];
  const muted = evaluation.muted;
  const text = describeKey(kind, aggregate, report);
  const usual = evaluation.baseline?.approximate === true ? [`Usual: ${text.usual ?? ''}`] : [];
  if (text.notEvaluated !== null) {
    children.push({ tag: 'skipped', attrs: { message: text.notEvaluated } });
  } else if (text.effect !== null) {
    usual.length = 0;
    const body = violationBody(key, aggregate, text, report);
    const blocking = orderedChecks(evaluation.checks).find((c) => c.blocking);
    if (blocking !== undefined) {
      children.push({
        tag: 'failure',
        attrs: { type: blocking.rule, message: text.description },
        text: body.join('\n'),
      });
    } else if (isMuteActive(evaluation)) {
      children.push({
        tag: 'skipped',
        attrs: { message: `${text.effect.long}; ${text.description}` },
        text: body.join('\n'),
      });
    } else {
      children.push({ tag: 'system-out', text: [...body, text.effect.long].join('\n') });
    }
  } else if (muted !== null && isMuteActive(evaluation)) {
    children.push({ tag: 'system-out', text: `muted until ${muted.until}: ${muted.note}` });
  }
  // An approximate usual time (16-REQ-22), workload and cold start (16-REQ-21).
  const context = [...usual, ...contextLines(aggregate)];
  if (context.length > 0) {
    const out = children.find((c) => c.tag === 'system-out');
    if (out === undefined) children.push({ tag: 'system-out', text: context.join('\n') });
    else out.text = [out.text ?? '', ...context].join('\n');
  }
  return {
    classname,
    name: key,
    ms: median === undefined ? 0 : median,
    noTime: median === undefined,
    children,
  };
}

/** An entry after grouping with its hint and the link to the documentation (16-REQ-08). */
function issueLines(entries: readonly IssueEntry[], report: RunReport): string[] {
  return entries.flatMap((entry) => {
    const url = docsUrl(entry.code, report.tool.version);
    return [
      entryHead(entry),
      ...(entry.hint === undefined ? [] : [`hint: ${entry.hint}`]),
      ...(url === null ? [] : [`docs: ${url}`]),
    ];
  });
}

/**
 * Warnings in the blocks "Requires action" and "Information", at most JUNIT_MAX_WARNINGS entries;
 * THRESHOLDS_METHOD_OUTDATED is the first and does not count (16-REQ-08, 16-REQ-22).
 */
function warningLines(report: RunReport, banner: EnvironmentBanner | null): string[] {
  const { action, info } = groupedWarnings(firstScreen(report, banner));
  if (action.length + info.length === 0) return banner === null ? ['Warnings: none'] : [];
  const free = action.filter((e) => e.code === 'THRESHOLDS_METHOD_OUTDATED').length;
  const shownAction = action.slice(0, free + JUNIT_MAX_WARNINGS);
  const shownInfo = info.slice(0, free + JUNIT_MAX_WARNINGS - shownAction.length);
  const lines: string[] = [];
  if (action.length > 0) lines.push('Requires action:', ...issueLines(shownAction, report));
  if (shownInfo.length > 0) lines.push('Information:', ...issueLines(shownInfo, report));
  const more = action.length + info.length - shownAction.length - shownInfo.length;
  if (more > 0) lines.push(`… and ${plural(more, 'more warning')} (see report.json)`);
  return lines;
}

/** The `measurement run` test case (16-REQ-08). */
function runCase(report: RunReport, exitCode: number): TestCase {
  const children: Child[] = [];
  const first = report.toolErrors[0];
  if (first !== undefined) {
    children.push({
      tag: 'error',
      attrs: { type: first.code, message: first.message },
      text: issueLines(groupIssues(report.toolErrors), report).join('\n'),
    });
  }
  const t = report.tests;
  const run = describeRun(report);
  const banner = run.environmentBanner;
  const passes = passCounts(report.passes);
  const lines = [
    `Mode: ${report.mode}${report.env === null ? '' : ` (env ${report.env})`}`,
    `Tests: ${String(t.expected)} passed, ${String(t.unexpected)} failed, ${String(t.flaky)} flaky, ${String(t.skipped)} skipped; passes ${String(passes.planned)}/${String(report.passes.planned)}${passes.confirmation === 0 ? '' : `, confirmation passes ${String(passes.confirmation)}`}`,
    `${run.verdict} ${run.reason}`,
    // The environment banner under the verdict, without a failure (16-REQ-23).
    ...(banner === null
      ? []
      : [
          `Warning: ${banner.headline}`,
          `  ${banner.body}`,
          ...(banner.docs === null ? [] : [`  docs: ${banner.docs}`]),
        ]),
    ...run.lines.map((line) => `${line.label}: ${line.text}`),
    `Exit code: ${String(exitCode)}`,
    ...warningLines(report, banner),
  ];
  children.push({ tag: 'system-out', text: lines.join('\n') });
  return { classname: 'pw-perf.run', name: 'measurement run', ms: 0, noTime: true, children };
}

function caseTime(c: TestCase): string {
  return c.noTime ? '0' : seconds(c.ms);
}

function suiteXml(suite: Suite, timestamp: string): string[] {
  const t = totals(suite.cases);
  const ms = suite.cases.reduce(
    (sum, c) => sum + (c.noTime ? 0 : Math.max(0, Math.round(c.ms))),
    0,
  );
  const lines = [
    `  <testsuite${attrs({
      name: suite.name,
      tests: t.tests,
      failures: t.failures,
      errors: t.errors,
      skipped: count(suite.cases, 'skipped'),
      time: suite.time ?? seconds(ms),
      timestamp,
    })}>`,
  ];
  if (suite.properties !== undefined) {
    lines.push('    <properties>');
    for (const [name, value] of suite.properties) {
      lines.push(`      <property${attrs({ name, value })}/>`);
    }
    lines.push('    </properties>');
  }
  for (const c of suite.cases) {
    const head = `    <testcase${attrs({ classname: c.classname, name: c.name, time: caseTime(c) })}`;
    if (c.children.length === 0) {
      lines.push(`${head}/>`);
      continue;
    }
    lines.push(`${head}>`);
    for (const child of c.children) lines.push(childXml(child, '      '));
    lines.push('    </testcase>');
  }
  lines.push('  </testsuite>');
  return lines;
}

/**
 * junit.xml of a run report (16-REQ-04): a `pw-perf run` suite with the tool errors and run
 * properties, then one suite per key kind with keys (16-REQ-05). UTF-8, 2-space indent, a final
 * line break, no CDATA (16-REQ-12).
 */
export function buildJunitXml(report: RunReport): string {
  const exitCode = buildOutcome(report, {
    reportJson: null,
    reportHtml: null,
    thresholds: [],
    thresholdsDiff: null,
  }).exitCode;
  const passes = passCounts(report.passes);
  const ci = report.ci;
  const suites: Suite[] = [
    {
      name: 'pw-perf run',
      time: '0',
      cases: [runCase(report, exitCode)],
      properties: [
        ['pw-perf.runId', report.runId],
        ['pw-perf.mode', report.mode],
        ['pw-perf.env', report.env ?? ''],
        ['pw-perf.toolVersion', report.tool.version],
        ['pw-perf.evaluation', report.evaluation.status],
        ['pw-perf.exitCode', String(exitCode)],
        ['pw-perf.passes', `${String(passes.planned)}/${String(report.passes.planned)}`],
        ['pw-perf.confirmationPasses', String(passes.confirmation)],
        // Number of merged shards (16-REQ-13, 17-REQ-17); 0 without a merge.
        ['pw-perf.shards', String(report.shards?.list.length ?? 0)],
        ['pw-perf.commit', ci?.commit ?? ''],
        ['pw-perf.branch', ci?.branch ?? ''],
        ['pw-perf.buildUrl', ci?.buildUrl ?? ''],
      ],
    },
  ];
  const byKind: Record<Kind, Record<string, Aggregate>> = {
    api: report.endpoints,
    step: report.steps,
  };
  for (const { kind, name, classname } of SUITES) {
    const keys = Object.keys(byKind[kind]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    // A kind without keys has no suite: some CI systems show empty suites as broken (16-REQ-05).
    if (keys.length === 0) continue;
    suites.push({
      name,
      cases: keys.map((key) =>
        keyCase(kind, classname, key, byKind[kind][key] as Aggregate, report),
      ),
    });
  }
  const all = suites.flatMap((s) => s.cases);
  const t = totals(all);
  const duration = Date.parse(report.finishedAt) - Date.parse(report.startedAt);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites${attrs({
      name: 'pw-perf',
      tests: t.tests,
      failures: t.failures,
      errors: t.errors,
      time: seconds(Number.isFinite(duration) ? duration : 0),
    })}>`,
    ...suites.flatMap((s) => suiteXml(s, report.startedAt)),
    '</testsuites>',
  ];
  return `${lines.join('\n')}\n`;
}
