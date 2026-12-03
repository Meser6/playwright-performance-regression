// Warnings tab (11-REQ-45) and Run & config tab (11-REQ-46), as cards (11-REQ-56, 11-REQ-57).
import { groupIssues, groupedWarnings, passCounts } from '../core/describe/index.ts';
import type { IssueEntry, IssueGroup } from '../core/describe/index.ts';
import type { RunReport, ThresholdFileInfo } from '../core/types/index.ts';
import { DASH, join } from './context.ts';
import { stableJson } from './data.ts';
import { html } from './escape.ts';
import type { HtmlValue, SafeHtml } from './escape.ts';
import { formatDate, formatRunDuration, plural } from './format.ts';
import { icon } from './icons.ts';
import type { IconName } from './icons.ts';
import { docsLink, pill } from './keys.ts';
import { emptyState } from './overview.ts';

type Group = 'error' | IssueGroup;
const GROUPS: Record<Group, readonly [title: string, icon: IconName, tone: string]> = {
  error: ['Errors', 'bad', ' err'],
  action: ['Requires action', 'warn', ''],
  info: ['Information', 'info', ''],
};

/** One entry after grouping (09-REQ-60): the messages of a merged entry are a collapsed list. */
function issueCard(e: IssueEntry, group: Group, report: RunReport): SafeHtml {
  const [title, name, tone] = GROUPS[group];
  const docs = docsLink(e.code, report);
  return join(
    html`<article class="card wn${tone}"><span class="wi">${icon(name)}</span>`,
    html`<code>${e.code}</code><span class="n ${group === 'error' ? 'bad' : group === 'action' ? 'warn' : ''}">×${e.count}</span>`,
    html`<div><p><span class="sr">${title}: </span>${e.same ? null : 'e.g. '}${e.message}</p>`,
    e.same
      ? null
      : html`<details><summary>All ${e.messages.length} messages</summary><ul>${e.messages.map((m) => html`<li>${m}</li>`)}</ul></details>`,
    e.hint === undefined ? null : html`<p class="hint">${icon('info')}<span>${e.hint}</span></p>`,
    docs === null ? null : html`<p class="sub">${docs}</p>`,
    html`</div></article>`,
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
  const highlight = report.evaluation.status === 'error' ? ' hl-err' : '';
  const lists = { error: groupIssues(toolErrors), ...groupedWarnings(report) };
  return join(
    ...(['error', 'action', 'info'] as const).map((group) => {
      const list = lists[group];
      if (list.length === 0) return null;
      const title = `${GROUPS[group][0]} (${String(list.length)})`;
      const cards = list.map((e) => issueCard(e, group, report));
      return group === 'info'
        ? html`<details class="wl"><summary class="sh">${title}</summary>${cards}</details>`
        : html`<section class="wl${group === 'error' ? highlight : ''}" aria-labelledby="${group}-h"><h3 id="${group}-h" class="sh">${title}</h3>${cards}</section>`;
    }),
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

function card(id: string, title: string, ...content: HtmlValue[]): SafeHtml {
  return html`<section aria-labelledby="${id}"><div class="ph"><h3 id="${id}">${title}</h3></div><div class="card">${content}</div></section>`;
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
  return card('run-h', 'Run', facts(items));
}

function originsSection(report: RunReport): SafeHtml {
  return card(
    'origins-h',
    'Origins',
    report.origins.length === 0
      ? html`<p class="card-p">No request was measured.</p>`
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
  const percentile = textOf(field(file.generated, 'evaluatedPercentile'));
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
    normalization = html`file <code>${fingerprint}</code>, run <code>${run}</code> ${pill('w', 'differs: keys may not match')} (see Warnings)`;
  // A 1.x file: format version and the counters of its conversion (11-REQ-64, 02-REQ-49).
  const legacy = file.legacy;
  const status =
    file.status === 'loaded' && legacy !== null
      ? html`${pill('w', `1.x (format v${String(legacy.schemaVersion)})`)} ${legacy.approximate} approximate, ${legacy.absolute} with the 1.x median limit, ${legacy.noMedianLimit} with the default limit`
      : file.status === 'loaded'
        ? pill('p', 'loaded')
        : file.status === 'invalid'
          ? pill('fb', 'invalid')
          : pill('ne', 'missing');
  const unseen = file.unseenKeys;
  return join(
    html`<tr><td>${file.kind}</td><td class="loc">${file.path}</td>`,
    html`<td>${status}</td><td>${percentile ?? DASH}</td>`,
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
  return card(
    'thresholds-h',
    'Thresholds files',
    files.length === 0
      ? html`<p class="card-p">No thresholds files were loaded in this run.</p>`
      : join(
          html`<div class="scroll" tabindex="0" role="region" aria-label="Thresholds files table"><table><caption>Thresholds files of this run</caption><thead><tr>`,
          html`<th scope="col">Kind</th><th scope="col">Path</th><th scope="col">Status</th>`,
          html`<th scope="col">Percentile</th><th scope="col">Source</th>`,
          html`<th scope="col">Normalization fingerprint</th><th scope="col">Unseen keys</th>`,
          html`</tr></thead><tbody>${files.map((f) => thresholdsFileRow(f, report))}</tbody></table></div>`,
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
  const project = (p: RunReport['runConditions']['projects'][number]): SafeHtml =>
    join(
      html`<tr><th scope="row">${p.name === '' ? '(default)' : p.name}</th><td>${p.role}</td>`,
      html`<td>${p.requestOnly === true ? 'no browser' : (p.browserName ?? DASH)}</td><td class="num">${p.repeatEach}</td><td class="num">${p.retries}</td></tr>`,
    );
  return card(
    'conditions-h',
    'Run conditions',
    facts([
      ['Passes', passesText(report.passes)],
      ['Workers', String(rc.workers)],
      ['Overridden by withPerf()', overridden],
    ]),
    rc.projects.length === 0
      ? null
      : join(
          html`<div class="scroll" tabindex="0" role="region" aria-label="Projects table"><table><caption>Projects</caption><thead><tr>`,
          html`<th scope="col">Project</th><th scope="col">Role</th><th scope="col">Browser</th>`,
          html`<th scope="col" class="num">repeatEach</th><th scope="col" class="num">retries</th>`,
          html`</tr></thead><tbody>${rc.projects.map(project)}</tbody></table></div>`,
        ),
  );
}

function configurationSection(report: RunReport): SafeHtml {
  return join(
    html`<section aria-labelledby="config-h"><div class="ph"><h3 id="config-h">Configuration</h3></div>`,
    html`<details class="card cfg"><summary>Configuration snapshot (JSON)</summary>`,
    html`<pre><code>${stableJson(report.config, '  ')}</code></pre></details></section>`,
  );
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
  return card(
    'shards-h',
    'Shards',
    html`<p class="card-p">Merged from ${shards.list.length} of ${plural(shards.total, 'shard')} with PW_PERF_MODE=merge.</p>`,
    join(
      html`<div class="scroll" tabindex="0" role="region" aria-label="Shards table"><table><caption>Shards</caption><thead><tr>`,
      html`<th scope="col">Shard</th><th scope="col" class="num">Duration</th><th scope="col" class="num">Tests</th>`,
      html`<th scope="col" class="num">Samples</th><th scope="col">Passes</th><th scope="col">Machine</th><th scope="col">Build</th>`,
      html`</tr></thead><tbody>${rows.map((r) => r.row)}</tbody></table></div>`,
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
    thresholdsSection(report),
    configurationSection(report),
  );
}
