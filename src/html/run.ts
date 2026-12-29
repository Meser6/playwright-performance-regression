// Warnings tab (11-REQ-45, 11-REQ-65) and Run & config tab (11-REQ-46): lists and tables.
import {
  groupIssues,
  groupedWarnings,
  notMeasuredReason,
  passCounts,
  shortPassCause,
} from '../core/describe/index.ts';
import type { IssueEntry, IssueGroup } from '../core/describe/index.ts';
import type { Kind, RunReport, ThresholdFileInfo } from '../core/types/index.ts';
import { DASH, KIND_LABEL, KIND_NAME, LINK_KINDS, join, sr, withCode } from './context.ts';
import { stableJson } from './data.ts';
import { html } from './escape.ts';
import type { HtmlValue, SafeHtml } from './escape.ts';
import { formatDate, formatRunDuration, plural } from './format.ts';
import { icon } from './icons.ts';
import { docsLink, emptyState } from './keys.ts';

type Group = 'error' | IssueGroup;
/** An error of the tool is not a failed test: its icon has no colour (11-REQ-45, 11-REQ-70). */
const GROUP_ICON = {
  error: () => html`${icon('x')}${sr('Error: ')}`,
  action: () => html`${icon('warn', 'warn')}${sr('Requires action: ')}`,
  info: () => html`${icon('info', 'dim')}${sr('Information: ')}`,
};

/** One entry after grouping (09-REQ-60): the messages of a merged entry are a collapsed list. */
export function issueEntry(e: IssueEntry, group: Group, report: RunReport, id?: string): SafeHtml {
  const docs = docsLink(e.code, report);
  return join(
    html`<li${id === undefined ? null : html` id="${id}" tabindex="-1"`}>${GROUP_ICON[group]()}<div><p><code>${e.code}</code>${e.count > 1 ? ` ×${String(e.count)}` : ''}</p>`,
    html`<p>${e.same ? null : 'e.g. '}${withCode(e.message)}</p>`,
    e.same
      ? null
      : html`<details><summary>All ${e.messages.length} messages</summary><ul class="plain">${e.messages.map((m) => html`<li>${withCode(m)}</li>`)}</ul></details>`,
    e.hint === undefined && docs === null
      ? null
      : html`<p class="hint">${e.hint === undefined ? null : html`<b>Hint:</b> ${withCode(e.hint)} `}${docs}</p>`,
    html`</div></li>`,
  );
}

/** Number on the Warnings tab (11-REQ-65): errors and entries that require action. */
export function issueCount(report: RunReport): number {
  return groupIssues(report.toolErrors).length + groupedWarnings(report).action.length;
}

/** Errors, "Requires action" and the collapsed "Information" (11-REQ-45, 11-REQ-65). */
export function warningsTab(report: RunReport): SafeHtml {
  const { warnings, toolErrors } = report;
  if (warnings.length === 0 && toolErrors.length === 0) {
    return emptyState('No warnings', 'No warnings or tool errors.', null);
  }
  const errors = groupIssues(toolErrors);
  const { action, info } = groupedWarnings(report);
  const section = (group: 'error' | 'action', title: string, list: IssueEntry[]) =>
    list.length === 0
      ? null
      : html`<section aria-labelledby="${group}-h"><div class="ph"><h3 id="${group}-h">${title} (${list.length})</h3></div><ul class="wl">${list.map((e) => issueEntry(e, group, report))}</ul></section>`;
  return join(
    section('error', 'Errors', errors),
    section('action', 'Requires action', action),
    info.length === 0
      ? null
      : // Overview links to these entries (11-REQ-29).
        html`<details class="more"><summary>Information (${info.length})</summary><ul class="wl">${info.map((e, i) => issueEntry(e, 'info', report, `issue-${String(i)}`))}</ul></details>`,
  );
}

/** ci.buildUrl is a link only for http(s) URLs; any other value is text (11-REQ-22a). */
export function buildLink(url: string | null): HtmlValue {
  if (url === null) return DASH;
  return /^https?:\/\//iu.test(url.trimStart())
    ? html`<a href="${url}" rel="noopener noreferrer">${url}</a>`
    : html`<code>${url}</code>`;
}

/** Label and value list in two columns (11-REQ-46). */
function facts(items: readonly [string, HtmlValue][]): SafeHtml {
  return html`<dl class="kvl">${items.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>`;
}

function section(id: string, title: string, ...content: HtmlValue[]): SafeHtml {
  return html`<section aria-labelledby="${id}"><div class="ph"><h3 id="${id}">${title}</h3></div>${content}</section>`;
}

/** A table in its own scrolling card; `#` in front of a column: numbers. */
function table(title: string, columns: readonly string[], rows: readonly SafeHtml[]): SafeHtml {
  return html`<div class="card scroll" tabindex="0" role="region" aria-label="${title} table"><table><caption>${title}</caption><thead><tr>${columns.map((c) => (c.startsWith('#') ? html`<th scope="col" class="num">${c.slice(1)}</th>` : html`<th scope="col">${c}</th>`))}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function runSection(report: RunReport): SafeHtml {
  const { ci, host } = report;
  const items: [string, HtmlValue][] = [
    ...(report.suite === undefined
      ? []
      : [
          [
            'Suite',
            html`<code>${report.suite.name}</code> (${report.suite.source === 'package' ? 'package name' : 'config path'})`,
          ] as [string, HtmlValue],
        ]),
    ['Package', html`<code>${report.tool.name} v${report.tool.version}</code>`],
    ['Run ID', html`<code>${report.runId}</code>`],
    ['Started', formatDate(report.startedAt)],
    ['Finished', formatDate(report.finishedAt)],
    ['Duration', formatRunDuration(report.startedAt, report.finishedAt)],
    ['Mode', `${report.mode} (gate ${report.evaluation.gateEnabled ? 'on' : 'off'})`],
    ['Environment', report.env ?? DASH],
    ['Playwright', report.playwright.version],
    ['Node.js', host.nodeVersion],
    ['System', `${host.platform} ${host.arch}`],
    [
      'CPU',
      `${host.cpuModel === '' ? 'unknown' : host.cpuModel} (${plural(host.cpuCount, 'core')})`,
    ],
  ];
  if (ci !== null) {
    items.push(
      ['CI', ci.provider],
      ['Commit', ci.commit === null ? DASH : html`<code>${ci.commit}</code>`],
      ['Branch', ci.branch ?? DASH],
      ['Build', buildLink(ci.buildUrl)],
    );
  }
  return section('run-h', 'Run', facts(items));
}

function originsSection(report: RunReport): SafeHtml {
  return section(
    'origins-h',
    'Origins',
    report.origins.length === 0
      ? html`<p>No request was measured.</p>`
      : facts(
          report.origins.map((o) => [
            o.label === '' ? 'base' : o.label,
            html`<code>${o.origin}</code> · ${plural(o.requestCount, 'request')}`,
          ]),
        ),
  );
}

function field(object: unknown, name: string): unknown {
  return typeof object === 'object' && object !== null
    ? (object as Record<string, unknown>)[name]
    : undefined;
}

function textOf(value: unknown): string | null {
  if (typeof value === 'string') return value;
  return typeof value === 'number' ? String(value) : null;
}

function generatedSource(file: ThresholdFileInfo): string {
  const generated = file.generated;
  if (generated === null) return file.status === 'loaded' ? 'hand-written' : DASH;
  const tool = field(generated, 'tool');
  const run = textOf(field(generated, 'sourceRunId'));
  const at = textOf(field(generated, 'sourceRunStartedAt'));
  const count = field(generated, 'sourceSampleCount');
  return [
    `generated by ${textOf(field(tool, 'name')) ?? 'unknown'} v${textOf(field(tool, 'version')) ?? '?'}`,
    run === null ? '' : ` from run ${run}`,
    at === null ? '' : ` (${formatDate(at)})`,
    typeof count === 'number' ? `, ${plural(count, 'sample')}` : '',
  ].join('');
}

/**
 * Source of a thresholds file shortened to the version and the date, the full text in `title`
 * (11-REQ-46, F2 decision 9): the full one overflowed the card at 1280 px.
 */
function sourceCell(file: ThresholdFileInfo): SafeHtml {
  const full = generatedSource(file);
  const generated = file.generated;
  if (generated === null) return html`<td>${full}</td>`;
  const version = textOf(field(field(generated, 'tool'), 'version'));
  const at = textOf(field(generated, 'sourceRunStartedAt'));
  const short = [
    version === null ? 'generated' : `generated v${version}`,
    ...(at === null ? [] : [formatDate(at).slice(0, 10)]),
  ].join(' · ');
  return html`<td title="${full}">${short}</td>`;
}

function thresholdsFileRow(file: ThresholdFileInfo, report: RunReport): SafeHtml {
  const fingerprint = textOf(field(file.generated, 'normalization'));
  // A step file carries the step fingerprint (06-REQ-25), an endpoint file the URL one (07-REQ-21).
  const run = file.kind === 'step' ? report.stepNormalization : report.normalization;
  let normalization: SafeHtml;
  if (run === null)
    normalization = fingerprint === null ? html`${DASH}` : html`file <code>${fingerprint}</code>`;
  else if (fingerprint === null) normalization = html`run <code>${run}</code>`;
  else if (fingerprint === run) normalization = html`<code>${fingerprint}</code> matches this run`;
  else
    // The reporter reports the difference as THRESHOLDS_SOURCE_MISMATCH (09-REQ-04).
    normalization = html`file <code>${fingerprint}</code>, run <code>${run}</code>: <b>differs</b>, see Warnings`;
  // A 1.x file: format version and the counters of its conversion (11-REQ-64, 02-REQ-49).
  const legacy = file.legacy;
  const status =
    file.status === 'loaded' && legacy !== null
      ? `1.x (format v${String(legacy.schemaVersion)}): ${String(legacy.approximate)} approximate, ${String(legacy.absolute)} with the 1.x median limit, ${String(legacy.noMedianLimit)} with the default limit`
      : file.status;
  const unseen = file.unseenKeys;
  return join(
    html`<tr><td>${file.kind}</td><td class="loc">${file.path}</td>`,
    html`<td>${status}</td>`,
    sourceCell(file),
    html`<td>${normalization}</td><td>`,
    unseen.length === 0
      ? '0'
      : html`<details><summary>${plural(unseen.length, 'key')}</summary><ul class="plain">${unseen.map((k) => html`<li><code>${k}</code></li>`)}</ul></details>`,
    html`</td></tr>`,
  );
}

function thresholdsSection(report: RunReport): SafeHtml {
  const files = report.thresholdFiles;
  return section(
    'thresholds-h',
    'Thresholds files',
    files.length === 0
      ? html`<p>No thresholds files were loaded in this run.</p>`
      : table(
          'Thresholds files',
          ['Kind', 'Path', 'Status', 'Source', 'Normalization fingerprint', 'Unseen keys'],
          files.map((f) => thresholdsFileRow(f, report)),
        ),
  );
}

/** Passes of the run (02-REQ-37): "4 of 5 passes (no data: pass 3)", "1 pass + 2 confirmation". */
function passesText(passes: RunReport['passes']): string {
  const { planned, confirmation } = passCounts(passes);
  const done =
    planned === passes.planned
      ? plural(passes.planned, 'pass', 'passes')
      : `${String(planned)} of ${plural(passes.planned, 'pass', 'passes')}`;
  const failed =
    passes.failed.length === 0
      ? ''
      : ` (no data: ${passes.failed.length === 1 ? 'pass' : 'passes'} ${passes.failed.join(', ')})`;
  const extra = confirmation === 0 ? '' : ` + ${String(confirmation)} confirmation`;
  return `${done}${extra}${failed}`;
}

function conditionsSection(report: RunReport): SafeHtml {
  const rc = report.runConditions;
  const overridden =
    rc.overriddenSettings.length === 0
      ? 'none'
      : rc.overriddenSettings.map((s, i) => html`${i > 0 ? ', ' : ''}<code>${s}</code>`);
  // The package sets the workers: forced or from the baseline (04-REQ-77, 11-REQ-46, D-75).
  const workers = `${String(rc.workers)} (${rc.overriddenSettings.includes('workers') ? 'set by the package for measurement' : 'Playwright configuration'})`;
  const project = (p: RunReport['runConditions']['projects'][number]): SafeHtml =>
    join(
      html`<tr><th scope="row">${p.name === '' ? '(default)' : p.name}</th><td>${p.role}</td>`,
      html`<td>${p.requestOnly === true ? 'no browser' : (p.browserName ?? DASH)}</td><td class="num">${p.repeatEach}</td><td class="num">${p.retries}</td></tr>`,
    );
  return section(
    'conditions-h',
    'Run conditions',
    facts([
      ['Passes', passesText(report.passes)],
      ['Workers', workers],
      ['Overridden by withPerf()', overridden],
    ]),
    rc.projects.length === 0
      ? null
      : table(
          'Projects',
          ['Project', 'Role', 'Browser', '#repeatEach', '#retries'],
          rc.projects.map(project),
        ),
  );
}

const PASS_STATUS: Record<
  RunReport['evaluation']['confirmation']['passes'][number]['status'],
  string
> = {
  completed: 'completed',
  'no-data': 'no results',
  interrupted: 'interrupted',
  'spawn-failed': 'could not be started',
};

/** Passes that confirmed the slowdowns of the main pass and the result per key (09-REQ-50). */
function confirmationSection(report: RunReport): SafeHtml {
  const c = report.evaluation.confirmation;
  const modes = {
    'extra-passes': `up to ${plural(c.maxPasses, 'confirmation pass', 'confirmation passes')} after the main pass`,
    'run-passes': 'the next passes of this run',
    off: 'off (run.confirm: false)',
  };
  return section(
    'confirmation-h',
    'Confirmation',
    facts([
      ['Mode', modes[c.mode]],
      ['Over a limit in the main pass', plural(c.exceededInMainPass, 'key')],
      ['Confirmed', c.confirmed],
      ['Not confirmed', c.notConfirmed],
      ['Could not be confirmed', c.unresolved],
      ['Checked in one pass only', c.singlePass],
    ]),
    c.passes.length === 0
      ? null
      : table(
          'Confirmation passes',
          [
            'Pass',
            ...(report.shards === null ? [] : ['#Shard']),
            'Status',
            'Why',
            '#Keys checked again',
            '#Still over the limit',
            '#Tests failed only here',
            '#Duration',
          ],
          c.passes.map((p) =>
            join(
              html`<tr><td>${p.pass}</td>${report.shards === null ? null : html`<td class="num">${p.shard ?? DASH}</td>`}`,
              html`<td>${PASS_STATUS[p.status]}</td><td>${shortPassCause(p.cause)}</td><td class="num">${p.keys}</td><td class="num">${p.exceeded}</td><td class="num">${p.failedOnlyHere}</td>`,
              html`<td class="num">${p.startedAt === null || p.finishedAt === null ? DASH : formatRunDuration(p.startedAt, p.finishedAt)}</td></tr>`,
            ),
          ),
        ),
  );
}

/** How fast the other keys were in every pass (09-REQ-45); null without usual times. */
function environmentSection(report: RunReport): SafeHtml | null {
  const list = report.evaluation.environment;
  if (list.length === 0) return null;
  const shards = list.some((e) => e.shard !== null);
  return section(
    'environment-h',
    'Environment',
    html`<p class="sub lead">How fast the other endpoints and steps were compared with the thresholds run; limits are multiplied by the applied value.</p>`,
    table(
      'Environment',
      [
        'Pass',
        ...(shards ? ['#Shard'] : []),
        'Kind',
        '#Compared with usual',
        '#Keys',
        'Applied',
        '#Workers (thresholds run)',
        '#Workers (this run)',
      ],
      list.map((e) =>
        join(
          html`<tr><td>${e.pass}</td>${shards ? html`<td class="num">${e.shard ?? DASH}</td>` : null}`,
          html`<td>${KIND_LABEL[e.kind]}</td><td class="num">×${e.factor.toFixed(2)}</td><td class="num">${e.keys}</td>`,
          html`<td>${e.applied ? 'yes' : `no: ${notMeasuredReason(e.kind)}`}</td>`,
          html`<td class="num">${e.workers.baseline ?? DASH}</td><td class="num">${e.workers.run}</td></tr>`,
        ),
      ),
    ),
  );
}

const COUNTERS: [keyof RunReport['evaluation']['counts']['api'], string][] = [
  ['keys', 'Keys'],
  ['fromFile', 'Evaluated with thresholds from the file'],
  ['withBaseline', 'Compared with their usual time'],
  ['lowSensitivity', 'Detect only large slowdowns'],
  ['approximate', 'Approximate usual time (from 1.x)'],
  ['fromDefaults', 'Evaluated with default thresholds'],
  ['notEvaluated', 'Not evaluated'],
  ['tooFewSamples', 'Not evaluated: too few samples'],
  ['fileEntriesNotEvaluated', 'File entries not evaluated (small n)'],
  ['unseenThresholdEntries', 'File entries not seen in this run'],
  ['violations', 'Keys with a failed check'],
  ['blockingViolations', 'Keys that fail the run'],
  ['muted', 'Muted (active)'],
];

/** Evaluation counts per kind (09-REQ-17), collapsed. */
function countsSection(report: RunReport): SafeHtml {
  const counts = report.evaluation.counts;
  // The step column only for a report with step keys or step file entries (11-REQ-47).
  const kinds: Kind[] = LINK_KINDS.filter(
    (k) => k === 'api' || counts[k].keys > 0 || counts[k].unseenThresholdEntries > 0,
  );
  return join(
    html`<details class="more"><summary>Evaluation counts</summary>`,
    table(
      'Evaluation counts',
      ['Counter', ...kinds.map((k) => `#${KIND_NAME[k]}`)],
      COUNTERS.map(
        ([f, label]) =>
          html`<tr><th scope="row">${label}</th>${kinds.map((k) => html`<td class="num">${counts[k][f]}</td>`)}</tr>`,
      ),
    ),
    html`</details>`,
  );
}

function configurationSection(report: RunReport): SafeHtml {
  return html`<details class="more"><summary>Configuration snapshot (JSON)</summary><pre tabindex="0"><code>${stableJson(report.config, '  ')}</code></pre></details>`;
}

/** The merged shards (17-REQ-21): one row per shard, missing shards included; null without shards. */
function shardsSection(report: RunReport): SafeHtml | null {
  const shards = report.shards;
  if (shards === null) return null;
  const rows = [
    ...shards.list.map((s) => ({
      index: s.index,
      row: join(
        html`<tr><th scope="row">${s.index}/${shards.total}</th><td class="num">${formatRunDuration(s.startedAt, s.finishedAt)}</td>`,
        html`<td class="num">${s.tests.expected + s.tests.unexpected + s.tests.flaky}</td><td class="num">${s.samples}</td>`,
        html`<td>${passesText(s.passes)}</td><td>${s.host.cpuModel === '' ? 'unknown' : s.host.cpuModel} (${s.host.platform} ${s.host.arch})</td>`,
        html`<td>${buildLink(s.buildUrl)}</td></tr>`,
      ),
    })),
    ...shards.missing.map((index) => ({
      index,
      row: html`<tr><th scope="row">${index}/${shards.total}</th><td colspan="6">missing: no shard file</td></tr>`,
    })),
  ].sort((a, b) => a.index - b.index);
  return section(
    'shards-h',
    'Shards',
    html`<p>Merged from ${shards.list.length} of ${plural(shards.total, 'shard')} with PW_PERF_MODE=merge.</p>`,
    table(
      'Shards',
      ['Shard', '#Duration', '#Tests', '#Samples', 'Passes', 'Machine', 'Build'],
      rows.map((r) => r.row),
    ),
  );
}

/** Content of the Run & config tab (11-REQ-46). */
export function runTab(report: RunReport): SafeHtml {
  return join(
    html`<div class="grid2"><div>`,
    runSection(report),
    html`</div><div>`,
    originsSection(report),
    conditionsSection(report),
    html`</div></div>`,
    shardsSection(report),
    // Sections of the evaluation: a measure-only run has none (20-REQ-11).
    report.mode === 'measure'
      ? null
      : join(
          thresholdsSection(report),
          confirmationSection(report),
          environmentSection(report),
          countsSection(report),
        ),
    configurationSection(report),
  );
}
