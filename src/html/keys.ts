// Key tables and key details (11, chapters 6.4–6.9, 8a): one row per key in the default order
// (11-REQ-09) and its details block, a <details> under the row that the script shows in the key
// dialog (11-REQ-37). What happened and why comes first, the numbers are in the collapsed
// "Measurements"; the sentences are those of core/describe (11-REQ-65).
import {
  DEFAULT_ERROR_STATUSES,
  docsUrl,
  glossaryUrl,
  isErrorStatus,
  limitOrigin,
} from '../core/describe/index.ts';
import type { GlossaryTerm } from '../core/describe/index.ts';
import type { TrailList } from '../core/describe/index.ts';
import { COLD_WARN_RATIO } from '../core/types/index.ts';
import type { Check, RunReport } from '../core/types/index.ts';
import { percentileBar } from './bar.ts';
import { histogramSvg, ttfbSplitSvg } from './charts.ts';
import type { Mark } from './charts.ts';
import {
  DASH,
  KIND_LABEL,
  ROW_GROUP,
  aggregatesOf,
  compareText,
  join,
  keyAnchor,
  keyLink,
  mainMedian,
  rowClass,
  withCode,
} from './context.ts';
import type { Ctx, LinkKind, RowClass } from './context.ts';
import type { HtmlAggregate } from './data.ts';
import { html } from './escape.ts';
import type { HtmlValue, SafeHtml } from './escape.ts';
import { formatDate, formatMs, formatPercent, formatRatio, plural } from './format.ts';
import { icon } from './icons.ts';
import { endpointSource, keyView, stepDepth } from './keyview.ts';

export { KEY_COLUMN_MAX } from './context.ts';

type TimeCheck = Extract<Check, { rule: 'median' | 'maxMedian' }>;
const isTime = (c: Check): c is TimeCheck => c.rule === 'median' || c.rule === 'maxMedian';
/** Rules on shares: the gate compares a confidence bound with the limit (09-REQ-09). */
const isShare = (c: Check): boolean => c.rule === 'errors' || c.rule === 'nonSuccess';

// ---------------------------------------------------------------------------------------------
// Status icons and tokens (11-REQ-41, 11-REQ-51, 11-REQ-54)

/** The status icon of a key, null for a passed or not checked one; the result is text next to it. */
export function statusIcon(cls: RowClass): SafeHtml | null {
  switch (cls) {
    case 'blocking':
      return icon('bad', 'bad');
    case 'violation':
      return icon('warn', 'warn');
    case 'muted':
      return icon('mute', 'dim');
    case 'info':
    case 'unconfirmed':
      return icon('info', 'dim');
    default:
      return null;
  }
}

/** A small monospace token: kind, source of a limit, "1.x rule" (11-REQ-51). */
export function token(text: HtmlValue): SafeHtml {
  return html`<span class="tok">${text}</span>`;
}

/** The token of a key compared with an approximate usual time (11-REQ-64). */
function approximateToken(agg: HtmlAggregate): SafeHtml | null {
  return agg.evaluation.baseline?.approximate === true
    ? token('approximate baseline (from 1.x)')
    : null;
}

/** "What is this?" next to the token of an approximate usual time (11-REQ-71). */
function approximateLink(report: RunReport, agg: HtmlAggregate): SafeHtml | null {
  const link =
    agg.evaluation.baseline?.approximate === true ? whatIsThis(report, 'approximate') : null;
  return link === null ? null : html`<span class="sub">${link}</span>`;
}

/** Link to the section of a code in docs/troubleshooting.md (09-REQ-61), on every entry. */
export function docsLink(code: string, report: RunReport): SafeHtml | null {
  const url = docsUrl(code, report.tool.version);
  return url === null ? null : html`<a href="${url}" rel="noopener noreferrer">Docs</a>`;
}

/**
 * Link to the glossary of docs/performance-testing-101.md (11-REQ-71); without a release version
 * the text stays without a link. A new tab keeps the state of a report opened from a file.
 */
export function glossaryLink(
  report: RunReport,
  term: GlossaryTerm | null,
  text: HtmlValue,
): SafeHtml | null {
  const url = glossaryUrl(term, report.tool.version);
  return url === null
    ? null
    : html`<a href="${url}" rel="noopener noreferrer" target="_blank">${text}</a>`;
}

/** "What is this?" after a heading or a token (11-REQ-71). */
function whatIsThis(report: RunReport, term: GlossaryTerm): SafeHtml | null {
  return glossaryLink(report, term, 'What is this?');
}

/** "muted until 2026-12-31" or "mute expired" (11, chapter 6.4). */
function muteText(agg: HtmlAggregate): string | null {
  const muted = agg.evaluation.muted;
  if (muted === null) return null;
  return muted.expired ? 'mute expired' : `muted until ${muted.until.slice(0, 10)}`;
}

// ---------------------------------------------------------------------------------------------
// Key details (11, chapter 6.5, 11-REQ-60)

/** A section of the details block: a small heading with a muted note on the right. */
function part(title: string, note: HtmlValue, ...content: HtmlValue[]): SafeHtml {
  return html`<div class="ds"><h3>${title}${note === null ? null : html` <span class="sub">${note}</span>`}</h3>${content}</div>`;
}

/** A small table of the details block; numbers are right-aligned by the style. */
function smallTable(title: string, columns: readonly string[], rows: readonly SafeHtml[]) {
  return html`<div class="ct" tabindex="0"><table class="ck"><caption>${title}</caption><thead><tr>${columns.map((c) => html`<th scope="col">${c}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** The limit a time is compared with: the lower one when both time rules ran (chapter 6.4). */
function timeLimit(agg: HtmlAggregate): TimeCheck | null {
  const checks = agg.evaluation.checks.filter(isTime);
  return checks.reduce<TimeCheck | null>(
    (a, b) => (a !== null && a.limit <= b.limit ? a : b),
    null,
  );
}

/** Name of a pass (chapter 6.5): "main", "confirmation 1", in a run of planned passes "pass 2". */
function passName(report: RunReport, pass: number): string {
  if (report.evaluation.confirmation.mode === 'run-passes' || report.passes.planned > 1) {
    return `pass ${String(pass)}`;
  }
  return pass === 1 ? 'main' : `confirmation ${String(pass - 1)}`;
}

/** Factors of the kind in a pass as text: one per shard in a merged run. */
function passFactor(report: RunReport, kind: LinkKind, pass: number): string {
  const factors = report.evaluation.environment
    .filter((e) => e.kind === kind && e.pass === pass && e.applied)
    .map((e) => `×${e.factor.toFixed(2)}`);
  return factors.length === 0 ? DASH : [...new Set(factors)].join(', ');
}

/** "Per pass" (chapter 6.5): samples, median and the other endpoints of every pass. */
function perPassPart(ctx: Ctx, kind: LinkKind, agg: HtmlAggregate): SafeHtml | null {
  if (agg.perPass.length === 0) return null;
  const rows = agg.perPass.map((p) => ({ ...p, factor: passFactor(ctx.report, kind, p.pass) }));
  const others = rows.some((r) => r.factor !== DASH && r.factor !== '×1.00');
  return part(
    'Per pass',
    null,
    smallTable(
      'Per pass',
      ['Pass', 'Samples', 'Median', ...(others ? [`Other ${KIND_LABEL[kind]}s`] : [])],
      rows.map(
        (r) =>
          html`<tr><th scope="row">${passName(ctx.report, r.pass)}</th><td>${r.n}</td><td>${formatMs(r.median)}</td>${others ? html`<td>${r.factor}</td>` : null}</tr>`,
      ),
    ),
  );
}

/** Rule in words (chapter 6.5); rules of 1.x keep their name and get a token. */
function ruleName(c: Check, level: string): HtmlValue {
  const names: Partial<Record<Check['rule'], string>> = {
    median: 'median vs usual time',
    maxMedian: 'median limit',
    errors: 'error share',
    nonSuccess: 'non-success share',
  };
  const name = names[c.rule];
  return name ?? html`${c.rule === 'percentile' ? level : c.rule} ${token('1.x rule')}`;
}

/** Limit or measured value of a check: a time, a percentage, or a ratio of a 1.x share rule. */
function checkValue(c: Check, value: number): string {
  if (isShare(c)) return formatPercent(value);
  return c.rule === 'apdex' || c.rule === 'wilson' ? formatRatio(value) : formatMs(value);
}

function measured(c: Check): string {
  if (!isShare(c) || c.observed === null) return checkValue(c, c.actual);
  return `${checkValue(c, c.observed)} (lower bound ${checkValue(c, c.actual)})`;
}

function checksPart(ctx: Ctx, agg: HtmlAggregate): SafeHtml | null {
  const checks = agg.evaluation.checks;
  if (checks.length === 0) return null;
  return part(
    'Checks',
    null,
    smallTable(
      'Checks',
      ['Rule', 'Measured', 'Limit', 'Result'],
      checks.map(
        (c) =>
          html`<tr><th scope="row">${ruleName(c, ctx.level)}</th><td>${measured(c)}</td><td>${checkValue(c, c.limit)}</td><td>${c.passed ? 'pass' : c.blocking ? 'fail · fails the run' : 'fail'}</td></tr>`,
      ),
    ),
    checks.some(isShare)
      ? html`<p class="legend">Share rules compare the lower bound of the 95% confidence interval with the limit, so chance alone does not fail them.</p>`
      : null,
  );
}

/** Value with a smaller unit: `640<small> ms</small>` (11-REQ-60). */
export function msValue(value: number): SafeHtml {
  const [number, unit] = formatMs(value).split(' ');
  return html`${number}<small> ${unit}</small>`;
}

/**
 * Statuses of a key without timed samples that the Errors column does not count, e.g. "5 × 404
 * (not timed)" (11, chapter 6.4, F2 decision 6): at most 3 labels by count descending, then by
 * label; null with timed samples or when every sample is an error.
 */
export function notTimedNote(ctx: Ctx, kind: LinkKind, agg: HtmlAggregate): string | null {
  if (agg.successCount > 0 || agg.count === 0) return null;
  const errors = ctx.report.config.checks?.errors?.statuses ?? DEFAULT_ERROR_STATUSES;
  // A step sample is an error by its outcome (08-REQ-30), a request sample by its status.
  const counted = (label: string): boolean =>
    kind === 'step' ? label !== 'ok' : isErrorStatus(label, errors);
  const labels = Object.entries(agg.statuses)
    .filter(([label]) => !counted(label))
    .sort(([a, n], [b, m]) => m - n || compareText(a, b));
  const shown = labels.slice(0, NOT_TIMED_LABELS).map(([label, n]) => `${String(n)} × ${label}`);
  const more = labels.length - shown.length;
  if (shown.length === 0) return null;
  return `${shown.join(', ')}${more > 0 ? ` +${String(more)} more` : ''} (not timed)`;
}

const NOT_TIMED_LABELS = 3;

/** Median of the main pass with its limit, the informational percentiles and max (11-REQ-60). */
function statsGrid(ctx: Ctx, kind: LinkKind, agg: HtmlAggregate): SafeHtml {
  const stats = agg.stats;
  if (stats === null) {
    const note = notTimedNote(ctx, kind, agg);
    return html`<div class="ds"><p>No successful timed samples${note === null ? '' : `: ${note}`}.</p></div>`;
  }
  const limit = timeLimit(agg);
  const informational = ctx.measureOnly ? '' : ' · for information';
  const cell = (label: string, value: number | null | undefined): SafeHtml =>
    html`<div><dt>${label}</dt><dd>${value == null ? DASH : msValue(value)}</dd></div>`;
  return html`<div class="ds"><dl class="stats">${[
    cell(limit === null ? 'median' : `median · limit ${formatMs(limit.limit)}`, mainMedian(agg)),
    cell(`${ctx.level}${informational}`, stats.percentiles[ctx.level]),
    ctx.level === 'p99' ? null : cell(`p99${informational}`, stats.percentiles['p99']),
    cell('max', stats.max),
  ]}</dl></div>`;
}

/** Histogram (11-REQ-32), the percentile bar of a migrated report (11-REQ-11), or nothing. */
function distribution(ctx: Ctx, agg: HtmlAggregate): SafeHtml | null {
  const stats = agg.stats;
  if (stats === null) return null;
  if (agg.histogram === null) {
    const bar = percentileBar(stats, agg.evaluation.limits, ctx.level, agg.evaluation.checks);
    return bar === null ? null : part('Percentiles', null, bar);
  }
  const markers: Mark[] = [];
  for (const label of new Set(['p50', ctx.level])) {
    const value = stats.percentiles[label];
    if (value !== undefined) markers.push({ label, value });
  }
  const usual = agg.evaluation.baseline?.center;
  const limit = timeLimit(agg);
  const n = agg.samples.retained;
  return part(
    'Distribution',
    `all passes · ${agg.samples.sampled ? `${String(n)} retained samples (uniform sample)` : plural(n, 'retained sample')}`,
    histogramSvg({
      edges: agg.histogram.edges,
      counts: agg.histogram.counts,
      markers,
      lines: [
        ...(usual === undefined ? [] : [{ label: 'usual', value: usual, line: 'usual' as const }]),
        ...(limit === null ? [] : [{ label: 'limit', value: limit.limit, line: 'limit' as const }]),
      ],
      retained: n,
      sampled: agg.samples.sampled,
    }),
    usual === undefined && limit === null
      ? null
      : html`<p class="legend">${usual === undefined ? null : html`<span><i class="lg-us"></i>usual time</span>`}${limit === null ? null : html`<span><i class="lg-lim"></i>limit of the median (main pass)</span>`}</p>`,
  );
}

/** `file:line` of a step key, a dash without one (11-REQ-47). */
function locationText(agg: HtmlAggregate): string {
  const loc = agg.location;
  // Playwright gives no location for box: true steps (11-REQ-47, F2 decision 36).
  return loc == null ? 'boxed step (no location)' : `${loc.file}:${String(loc.line)}`;
}

/** TTFB split of an endpoint (11-REQ-33). */
function ttfbSplit(agg: HtmlAggregate): SafeHtml | null {
  const ttfb = agg.ttfb;
  if (ttfb === null || ttfb.otherP50 === null || agg.stats === null) return null;
  const svg = ttfbSplitSvg(ttfb.p50, ttfb.otherP50);
  if (svg === null) return null;
  const sum = formatMs(Math.round((ttfb.p50 + ttfb.otherP50) * 10) / 10);
  const p50 = formatMs(agg.stats.percentiles['p50'] ?? 0);
  return part(
    'Server wait vs rest',
    'p50 of each part',
    svg,
    html`<p class="legend"><span><i class="s-bar"></i>Server wait (TTFB p50) ${formatMs(ttfb.p50)}</span><span><i class="s-trk"></i>Rest (p50 of duration − TTFB) ${formatMs(ttfb.otherP50)}</span></p>`,
    // Only when the numbers differ (11-REQ-33).
    sum === p50
      ? null
      : html`<p class="legend">Medians of each part: their sum (${sum}) can differ from p50 of the duration (${p50}).</p>`,
  );
}

function testRef(t: { project: string; file: string; line: number }): SafeHtml {
  const project = t.project === '' ? 'default project' : t.project;
  return html`<code>${t.file}:${t.line}</code> · ${project}`;
}

/** Statuses as tokens, then the facts of the key (11, chapter 6.5). */
function statusesPart(ctx: Ctx, kind: LinkKind, key: string, agg: HtmlAggregate): SafeHtml {
  const request = kind === 'api' && endpointSource(key) === 'request';
  const errors = ctx.report.config.checks?.errors?.statuses ?? DEFAULT_ERROR_STATUSES;
  // A step sample is an error by its outcome (08-REQ-30), a request sample by its status.
  const isError = (label: string): boolean =>
    kind === 'step' ? label !== 'ok' : isErrorStatus(label, errors);
  const labels = Object.keys(agg.statuses).sort();
  const facts: HtmlValue[] = [
    html`<span>From failed tests: ${agg.fromFailedTests}</span>`,
    agg.timeSources.node > 0 && !request
      ? html`<span>Time sources: browser ${agg.timeSources.browser}, node ${agg.timeSources.node}</span>`
      : null,
    kind === 'step' && (agg.stepErrorsFromFailedTests ?? 0) > 0
      ? html`<span>Step errors in failed tests (not counted): ${agg.stepErrorsFromFailedTests ?? 0}</span>`
      : null,
    request ? html`<span>Source: request (worker clock)</span>` : null,
    kind === 'api' && !request
      ? html`<span>TTFB: ${agg.ttfb === null ? DASH : `p50 ${formatMs(agg.ttfb.p50)}, p95 ${formatMs(agg.ttfb.p95)}`}</span>`
      : null,
  ];
  return part(
    'Statuses',
    null,
    labels.length === 0
      ? null
      : html`<p class="stc">${labels.map((s) => token(html`${s} × ${agg.statuses[s] ?? 0}${isError(s) ? ' (error)' : ''}`))}</p>`,
    html`<p class="facts">${facts}</p>`,
  );
}

/**
 * "First call 1,840 ms" or "First 5 calls 1,840 ms, 1,620 ms, … · max 1,840 ms": at most 5
 * durations, "…" when there are more cold samples (11-REQ-61).
 */
function coldCalls(cold: NonNullable<HtmlAggregate['cold']>): string {
  if (cold.count === 1) return `First call ${cold.durations.map(formatMs).join(', ')}`;
  const more = cold.count > cold.durations.length ? ', …' : '';
  return `First ${String(cold.count)} calls ${cold.durations.map(formatMs).join(', ')}${more} · max ${formatMs(cold.max)}`;
}

/** Cold vs warm (11-REQ-61): the cold samples next to the warm median. */
function coldPart(ctx: Ctx, agg: HtmlAggregate): SafeHtml | null {
  const cold = agg.cold;
  if (cold === null) return null;
  const ratio = cold.ratio === null ? null : `×${cold.ratio.toFixed(1)}`;
  return part(
    'Cold vs warm',
    'first calls in each pass',
    html`<p>${coldCalls(cold)}`,
    cold.warmP50 === null
      ? null
      : // Only cold samples (a key called once per pass): their p50 (08-REQ-43).
        html` · ${!cold.excluded && cold.count === agg.successCount ? 'p50 of all samples' : 'warm p50'} ${formatMs(cold.warmP50)}`,
    ratio === null
      ? null
      : html` · ${(cold.ratio ?? 0) >= COLD_WARN_RATIO ? html`<b>${ratio}</b>` : ratio}`,
    html`</p><p class="facts"><span>First cold sample: ${testRef(cold.test)}</span><span>${
      cold.excluded
        ? ctx.measureOnly
          ? 'Cold samples are not part of the statistics.'
          : 'Cold samples are not evaluated.'
        : 'Too few warm samples to set the first calls apart: they are included in the statistics.'
    }</span></p>`,
  );
}

/** Unsuccessful responses (11-REQ-61): durations per status outside successStatuses. */
function unsuccessfulPart(ctx: Ctx, agg: HtmlAggregate): SafeHtml | null {
  if (agg.failedTimings.length === 0) return null;
  const errors = ctx.report.config.checks?.errors?.statuses ?? DEFAULT_ERROR_STATUSES;
  return part(
    'Unsuccessful responses',
    agg.nonSuccessCount === null ? null : plural(agg.nonSuccessCount, 'response'),
    smallTable(
      'Unsuccessful responses',
      ['Status', 'Samples', 'p50', 'p95'],
      agg.failedTimings.map(
        (f) =>
          html`<tr><th scope="row">${f.status}${isErrorStatus(String(f.status), errors) ? ' (error)' : ''}</th><td>${f.count}</td><td>${formatMs(f.p50)}</td><td>${formatMs(f.p95)}</td></tr>`,
      ),
    ),
    html`<p class="legend">Not part of the time statistics${ctx.measureOnly ? '' : '; the nonSuccess and errors rules count them'}.</p>`,
  );
}

/** Compared with the thresholds run (11-REQ-61): samples, per pass, share, passes and workers. */
function workloadPart(kind: LinkKind, agg: HtmlAggregate): SafeHtml | null {
  const w = agg.evaluation.workload;
  if (w === null) return null;
  const perPass = (side: typeof w.base): string => (side.count / side.passes).toFixed(1);
  const row = (label: string, base: HtmlValue, now: HtmlValue, mark: HtmlValue = null): SafeHtml =>
    html`<tr><th scope="row">${mark}${label}</th><td>${base}</td><td>${now}</td></tr>`;
  return part(
    'Compared with the thresholds run',
    w.perPassRatio === null ? null : `×${w.perPassRatio.toFixed(2)} samples per pass`,
    smallTable(
      'Compared with the thresholds run',
      ['', 'Thresholds run', 'This run'],
      [
        row('Samples', w.base.count, w.now.count),
        row('Per pass', perPass(w.base), perPass(w.now), w.shifted ? icon('warn', 'warn') : null),
        row(
          `Share of ${KIND_LABEL[kind]} traffic`,
          formatPercent(w.base.share),
          formatPercent(w.now.share),
        ),
        row(
          'Passes · workers',
          `${String(w.base.passes)} · ${String(w.base.workers)}`,
          `${String(w.now.passes)} · ${String(w.now.workers)}`,
        ),
      ],
    ),
    w.shifted
      ? html`<p class="legend">A different workload changes the times without a change of the application.</p>`
      : null,
  );
}

function slowestPart(agg: HtmlAggregate): SafeHtml | null {
  if (agg.slowest.length === 0) return null;
  return part(
    'Slowest samples',
    null,
    html`<ol class="samples">${agg.slowest.map((s) =>
      join(
        html`<li><b>${formatMs(s.duration)}</b><span class="tt"><span>${s.test.title}</span>`,
        html`<span class="sub">${testRef(s.test)} · rep ${s.test.repeatEachIndex} · ${formatDate(s.startedAt)}</span>`,
        s.url === undefined ? null : html`<span class="url">${s.url}</span>`,
        html`</span></li>`,
      ),
    )}</ol>`,
  );
}

function topTestsPart(agg: HtmlAggregate): SafeHtml | null {
  if (agg.topTests.length === 0) return null;
  return part(
    'Top tests',
    'by samples',
    html`<ul class="tl two">${agg.topTests.map(
      (t) =>
        html`<li><span class="tt"><span>${t.title}</span><span class="sub">${t.file}:${t.line}</span></span><span class="num">${plural(t.sampleCount, 'sample')}</span></li>`,
    )}</ul>`,
  );
}

/** "Measurements" (11-REQ-69): the numbers and charts, collapsed; open in print for slower keys. */
function measurements(
  ctx: Ctx,
  kind: LinkKind,
  key: string,
  agg: HtmlAggregate,
  slower: boolean,
): SafeHtml {
  const retained = agg.samples.sampled
    ? `${String(agg.samples.retained)} (uniform sample of ${String(agg.successCount)}; the histogram shows them)`
    : `${String(agg.samples.retained)} (all successful)`;
  return join(
    html`<details class="more"${slower ? html` data-v=""` : null}${ctx.measureOnly ? html` open` : null}><summary>Measurements: median, per-pass values, distribution, slowest samples${kind === 'api' ? ', server wait' : ''}</summary>`,
    perPassPart(ctx, kind, agg),
    statsGrid(ctx, kind, agg),
    checksPart(ctx, agg),
    distribution(ctx, agg),
    coldPart(ctx, agg),
    unsuccessfulPart(ctx, agg),
    workloadPart(kind, agg),
    kind === 'api' ? ttfbSplit(agg) : null,
    statusesPart(ctx, kind, key, agg),
    slowestPart(agg),
    topTestsPart(agg),
    html`<p class="facts">${kind === 'step' ? html`<span>Defined at: <code>${locationText(agg)}</code></span>` : null}<span>Retained samples: ${retained}</span></p></details>`,
  );
}

/** The header of a details block: full key, tokens, result and counts (11-REQ-60). */
function keyHeader(ctx: Ctx, kind: LinkKind, key: string, agg: HtmlAggregate): SafeHtml {
  // An endpoint with its method badge and the origin label as a token (11-REQ-53).
  const full =
    kind === 'api' ? keyView(kind, key, Number.MAX_SAFE_INTEGER, false, ctx.report.origins) : key;
  const text = ctx.text[kind].get(key);
  const long = text?.effect?.long;
  return join(
    html`<div class="kh"><p class="fkl"><code class="fk">${full}</code></p>`,
    ctx.measureOnly
      ? null
      : html`<p class="res">${statusIcon(rowClass(agg))}<b>${text?.summary}</b>${long === undefined || long === text?.summary ? null : html`<span>${long}</span>`}</p>`,
    html`<p class="toks">${token(KIND_LABEL[kind])}${approximateToken(agg)}${approximateLink(ctx.report, agg)}<span class="sub">${plural(agg.count, 'sample')} · ${plural(agg.testCount, 'test')}</span></p></div>`,
  );
}

/** One list of "How this was decided" (11-REQ-68): the lines of describeKey().trail. */
function trailList(list: TrailList, blocking: boolean, captioned: boolean): SafeHtml {
  const mark = icon(blocking ? 'bad' : 'warn', blocking ? 'bad' : 'warn');
  const shard = list.shard === null ? '' : ` (shard ${String(list.shard)})`;
  return join(
    captioned || shard !== ''
      ? html`<p class="sub">${list.caption.charAt(0).toUpperCase()}${list.caption.slice(1)}${shard}</p>`
      : null,
    html`<ol class="trail">${list.passes.map((p) => html`<li>${p.exceeded === true ? mark : null}<span>${p.text}</span></li>`)}<li><b>${list.result}</b></li></ol>`,
  );
}

function sentence(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/** Content of the details block of a key (11-REQ-60). */
export function keyDetails(ctx: Ctx, kind: LinkKind, key: string, agg: HtmlAggregate): SafeHtml {
  const text = ctx.text[kind].get(key);
  if (text === undefined) return html``;
  const cls = rowClass(agg);
  const about = text.notEvaluated === null ? text.description : sentence(text.notEvaluated);
  return join(
    html`<div class="kd">`,
    keyHeader(ctx, kind, key, agg),
    about === '' ? null : html`<p class="about">${about}</p>`,
    text.notes.map(
      (n) => html`<p class="kn">${icon('info', 'dim')}<span>${withCode(n)}</span></p>`,
    ),
    text.trail.length === 0
      ? null
      : part(
          'How this was decided',
          whatIsThis(ctx.report, 'decisionTrail'),
          text.trail.map((t) => trailList(t, cls === 'blocking', text.trail.length > 1)),
        ),
    text.usual === null
      ? null
      : part(
          'Usual time',
          whatIsThis(ctx.report, 'usualTime'),
          html`<p>${sentence(text.usual)}</p>`,
        ),
    measurements(ctx, kind, key, agg, ROW_GROUP[cls] <= 2),
    html`</div>`,
  );
}

// ---------------------------------------------------------------------------------------------
// Key table (11, chapter 6.4, 11-REQ-54)

/** A time of a key table: whole ms without a unit (11-REQ-19, 11-D-25). */
function timeCell(value: number | null | undefined, prefix = ''): SafeHtml {
  return value == null
    ? html`<td class="num z">${DASH}</td>`
    : html`<td class="num">${prefix}${Math.round(value)}</td>`;
}

/** The limit of the time check with the source of an absolute one (chapter 6.4). */
function limitCell(ctx: Ctx, kind: LinkKind, agg: HtmlAggregate): SafeHtml {
  const check = timeLimit(agg);
  if (check === null) return timeCell(null);
  return html`<td class="num">${check.rule === 'maxMedian' ? html`${token(limitOrigin(kind, agg, ctx.report))} ` : null}${Math.round(check.limit)}</td>`;
}

/** Samples cell with the statuses of a key without timed samples (F2 decision 6). */
function samplesCell(ctx: Ctx, kind: LinkKind, agg: HtmlAggregate): SafeHtml {
  const note = notTimedNote(ctx, kind, agg);
  return html`<td class="num">${agg.successCount} / ${agg.count}${note === null ? null : html`<small class="why">${note}</small>`}</td>`;
}

function keyRow(
  ctx: Ctx,
  kind: LinkKind,
  key: string,
  agg: HtmlAggregate,
  columns: number,
): SafeHtml {
  const ev = agg.evaluation;
  const s = agg.stats;
  const id = keyAnchor(ctx, kind, key) ?? '';
  const cls = rowClass(agg);
  const group = ROW_GROUP[cls];
  const text = ctx.text[kind].get(key);
  const muted = ev.muted !== null && !ev.muted.expired;
  const why = [
    // 11-REQ-10: why a key was not checked.
    text?.notEvaluated?.replace(/^not checked: /u, '') ?? null,
    muteText(agg),
  ].filter((t) => t !== null);
  return join(
    html`<tbody data-g="${group}" data-s="${ev.thresholdSource}"${muted ? html` data-m=""` : null}><tr class="${cls}">`,
    html`<th scope="row" class="k"><span class="st">${statusIcon(cls)}</span>${kind === 'step' ? stepDepth(key) : null}${keyLink(ctx, kind, key)}</th>`,
    kind === 'api' ? html`<td class="es">${endpointSource(key)}</td>` : null,
    ctx.measureOnly
      ? null
      : html`<td class="r">${text?.summary}${why.map((t) => html`<small class="why">${t}</small>`)}${approximateToken(agg)}</td>`,
    timeCell(s === null ? null : mainMedian(agg)),
    ctx.measureOnly
      ? null
      : join(
          timeCell(ev.baseline?.center, ev.baseline?.approximate === true ? '≈' : ''),
          limitCell(ctx, kind, agg),
        ),
    samplesCell(ctx, kind, agg),
    html`<td class="num">${agg.errorCount === 0 ? null : agg.errorCount}</td>`,
    timeCell(s?.percentiles[ctx.level]),
    html`<td class="num">${agg.testCount}</td>`,
    kind === 'step' ? html`<td class="loc">${locationText(agg)}</td>` : null,
    html`</tr><tr class="drow"><td colspan="${columns}"><details id="${id}"${group <= 2 ? html` data-v=""` : null}>`,
    html`<summary>Details</summary>`,
    keyDetails(ctx, kind, key, agg),
    html`</details></td></tr></tbody>`,
  );
}

function chip(group: string, value: string, label: HtmlValue): SafeHtml {
  return html`<button type="button" class="flt" aria-pressed="false" data-f="${group}" data-v="${value}">${label}</button>`;
}

/** Search box of a table toolbar (11-REQ-54). */
export function searchBox(label: string, placeholder: string): SafeHtml {
  return html`<label class="search">${icon('search')}<input type="search" aria-label="${label}" placeholder="${placeholder}" autocomplete="off"></label>`;
}

/** Filter chips of the results, the thresholds and muting. */
function resultFilters(): SafeHtml {
  return join(
    html`<div class="fg" role="group" aria-label="Result"><span aria-hidden="true">Result</span>${[
      chip('g', '0', 'Fails the run'),
      chip('g', '1', 'Slower, does not fail'),
      chip('g', '2', 'Not confirmed'),
      chip('g', '3', 'Passed'),
      chip('g', '4', 'Not checked'),
    ]}</div>`,
    html`<div class="fg" role="group" aria-label="Thresholds"><span aria-hidden="true">Thresholds</span>${[chip('s', 'file', 'file'), chip('s', 'default', 'default')]}</div>`,
    html`<div class="fg" role="group" aria-label="Muted">${chip('m', '', html`${icon('mute')}muted`)}</div>`,
  );
}

/** Search, filter chips, reset and counter of a key table (11-REQ-13); shown by the script. */
function keyFilters(ctx: Ctx, kind: LinkKind, total: number): SafeHtml {
  return join(
    html`<div class="toolbar js-only" hidden>`,
    searchBox('Search keys', kind === 'step' ? 'Filter steps…' : 'Filter endpoints…'),
    // Without results there is nothing to filter by (20-REQ-11).
    ctx.measureOnly ? null : resultFilters(),
    html`<button type="button" class="btn sm" data-reset>Reset</button>`,
    html`<span class="count" role="status" data-count>showing ${total} of ${total}</span></div>`,
  );
}

/** Empty state of a table after filtering (11-REQ-58), shown by the script. */
export function noMatch(text: string): SafeHtml {
  return html`<div class="empty sm" data-none hidden>${icon('search')}<p>${text}</p><button type="button" class="btn sm" data-reset>Reset</button></div>`;
}

/** Empty state of a run or a tab (11-REQ-58). */
export function emptyState(title: string, text: HtmlValue, docsUrl: string | null): SafeHtml {
  return html`<div class="empty"><span class="ei">${icon('inbox')}</span><h3>${title}</h3><p>${text}</p>${docsUrl === null ? null : html`<a class="btn sm" href="${docsUrl}" rel="noopener noreferrer">Read the setup guide</a>`}</div>`;
}

const NUMERIC = new Set(['median', 'usual', 'limit', 'samples', 'errors', 'percentile', 'tests']);

/** The key table of one kind (11, chapter 6.4). */
export function keyTable(ctx: Ctx, kind: LinkKind, title: string): SafeHtml {
  const aggregates = aggregatesOf(ctx.data, kind);
  const keys = ctx.order[kind];
  const cols: [column: string, label: string][] = [
    ['key', 'Key'],
    // Browser traffic or APIRequestContext calls (15-REQ-15).
    ...(kind === 'api' ? [['source', 'Source'] as [string, string]] : []),
    ...(ctx.measureOnly ? [] : [['result', 'Result'] as [string, string]]),
    ['median', 'Median'],
    ...(ctx.measureOnly
      ? []
      : ([
          ['usual', 'Usual'],
          ['limit', 'Limit'],
        ] as [string, string][])),
    ['samples', 'Samples'],
    ['errors', 'Errors'],
    ['percentile', ctx.level],
    ['tests', 'Tests'],
    ...(kind === 'step' ? [['defined', 'Defined at'] as [string, string]] : []),
  ];
  const notes = [
    'All times in ms',
    ...(ctx.measureOnly ? [] : ['Median: main pass', `${ctx.level} is for information only`]),
    ...(kind === 'step' ? ['Step keys are title paths joined with ›'] : []),
  ];
  return join(
    html`<div class="card" data-for="table-${kind}">`,
    keyFilters(ctx, kind, keys.length),
    html`<div class="scroll" tabindex="0" role="region" aria-label="${title} table"><table class="keys" id="table-${kind}" data-kind="${kind}" data-level="${ctx.level}">`,
    html`<caption>${title}: ${plural(keys.length, 'key')}, ${ctx.measureOnly ? 'the slowest' : 'those that need attention'} first</caption>`,
    html`<thead><tr>${cols.map(([column, label]) =>
      // The location is text, not a number to sort by (11-REQ-47).
      column === 'defined'
        ? html`<th scope="col">${label}</th>`
        : html`<th scope="col" data-sort="${column}"${NUMERIC.has(column) ? html` class="num"` : null}><button type="button">${label}</button></th>`,
    )}</tr></thead>`,
    keys.map((key) => keyRow(ctx, kind, key, aggregates[key] as HtmlAggregate, cols.length)),
    html`</table></div>`,
    noMatch('No keys match the filters'),
    html`<p class="tfoot">${notes.join('. ')}.</p></div>`,
  );
}

/** Keys of a ranking shortened to this many code points (narrow columns). */
export const LIST_KEY_MAX = 56;
