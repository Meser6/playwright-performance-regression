// Verdict card and the Overview tab (11, chapters 6.2 and 6.3, D-66): the verdict with its reason
// and next step, what got slower, new endpoints and what requires action; rankings are collapsed.
import {
  describeRun,
  entryHead,
  firstScreen,
  GLOSSARY_LINK_TEXT,
  generalNextStep,
  groupedWarnings,
  groupIssues,
  hasGlossaryLink,
  keyHeader,
  mutedKeys,
  newKeyRows,
  newKeysHeading,
  passCounts,
} from '../core/describe/index.ts';
import type { GlossaryTerm, KeyRow, Verdict } from '../core/describe/index.ts';
import { COLD_WARN_RATIO } from '../core/types/index.ts';
import type { RunReport } from '../core/types/index.ts';
import {
  KIND_NAME,
  KIND_ORDER,
  KIND_TAB,
  LINK_KINDS,
  aggregatesOf,
  compareText,
  join,
  keyLink,
  rowClass,
  sr,
  withCode,
} from './context.ts';
import type { Ctx, LinkKind } from './context.ts';
import type { HtmlAggregate } from './data.ts';
import { html } from './escape.ts';
import type { HtmlValue, SafeHtml } from './escape.ts';
import { formatMs, formatPercent, formatRunDuration, plural, truncateMiddle } from './format.ts';
import { icon } from './icons.ts';
import type { IconName, Tone } from './icons.ts';
import {
  DEFAULT_ERROR_STATUSES,
  LIST_KEY_MAX,
  docsLink,
  emptyState,
  glossaryLink,
  isErrorStatus,
  statusIcon,
} from './keys.ts';
import { issueEntry } from './run.ts';

/** Entries of each ranking (11-REQ-31). */
const RANKING_SIZE = 10;
const EXPENSIVE_TESTS = 5;
/** Rows of "What got slower" and of the new keys, as in summary.md (11-REQ-66, 11-REQ-67). */
const SLOWER_MAX = 20;
const NEW_KEYS_MAX = 10;
const MUTED_MAX = 10;
const ACTION_MAX = 10;
const INFO_MAX = 5;

// ---------------------------------------------------------------------------------------------
// Verdict card (11-REQ-27)

const VERDICT_ICON: Record<Verdict, readonly [IconName, Tone | undefined]> = {
  // ERROR is an error of the tool, not a failed test: no colour.
  ERROR: ['warn', undefined],
  FAILED: ['bad', 'bad'],
  'PASSED WITH WARNINGS': ['warn', 'warn'],
  PASSED: ['ok', 'ok'],
};

/** Commands and keys marked by core/describe as <code>. */
const mark = (code: string): string => `\`${code}\``;

/** `Passes` of the meta line: "main pass + 2 confirmation passes", "1 pass", "5 passes". */
function passesText(report: RunReport): string {
  const { planned, confirmation } = passCounts(report.passes);
  if (confirmation > 0) {
    return `${planned === 1 ? 'main pass' : plural(planned, 'pass', 'passes')} + ${plural(confirmation, 'confirmation pass', 'confirmation passes')}`;
  }
  const all = plural(report.passes.planned, 'pass', 'passes');
  return planned === report.passes.planned ? all : `${String(planned)} of ${all}`;
}

/** The three results (11-REQ-08), the passes and the duration as one muted line. */
function metaLine(report: RunReport): SafeHtml {
  const t = report.tests;
  const details = [
    // Playwright results: every repetition, setup and teardown is one test run (11-REQ-08).
    plural(t.expected + t.unexpected + t.flaky, 'test run'),
    t.unexpected > 0 ? `${String(t.unexpected)} failed` : null,
    t.flaky > 0 ? `${String(t.flaky)} flaky` : null,
    t.skipped > 0 ? `${String(t.skipped)} skipped` : null,
    report.toolErrors.some((i) => i.code === 'TESTS_FAILED_TOO_MANY')
      ? 'too many failed: result not trustworthy'
      : null,
  ].filter((p) => p !== null);
  const errors = report.toolErrors.length;
  return html`<p class="vmeta">${[
    `Tests: ${t.status === 'timedout' ? 'timed out' : t.status} (${details.join(', ')})`,
    `Performance: ${report.mode === 'thresholds' ? 'informational' : report.evaluation.status}`,
    `Tool errors: ${errors === 0 ? 'none' : String(errors)}`,
    passesText(report),
    formatRunDuration(report.startedAt, report.finishedAt),
  ].join(' · ')}</p>`;
}

/**
 * Block of the verdict card while thresholds of 1.x are used (11-REQ-64): the second line of the
 * verdict, the message and the hint of THRESHOLDS_METHOD_OUTDATED with its links.
 */
function legacyBlock(report: RunReport): SafeHtml | null {
  const warning = report.warnings.find((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED');
  if (warning === undefined) return null;
  const second = describeRun(report).legacy;
  const hint = warning.hint ?? '';
  const at = hint.indexOf('What changed: ');
  const text = at === -1 ? hint : hint.slice(0, at).trimEnd();
  const url = at === -1 ? null : hint.slice(at + 'What changed: '.length);
  return join(
    html`<div class="act" role="note">${icon('warn', 'warn')}<div>${sr('Requires action: ')}`,
    second === null
      ? null
      : html`<p><b>${second.label}:</b> ${second.text.replace(/:$/u, '.')}</p>`,
    html`<p>${withCode(warning.message)}</p><p>${withCode(text)}`,
    url === null
      ? null
      : html` <a href="${url}" rel="noopener noreferrer">What changed (docs/upgrading.md)</a>`,
    html` ${docsLink(warning.code, report)}</p></div></div>`,
  );
}

/** The first tool error of an ERROR verdict with its docs link (11-REQ-27). */
function firstError(report: RunReport): SafeHtml | null {
  const entries = groupIssues(report.toolErrors);
  const [first] = entries;
  if (first === undefined) return null;
  return html`<p class="verr"><code>${first.code}</code> ${withCode(first.message)} ${docsLink(first.code, report)}${entries.length > 1 ? html` <a class="more" href="#tab-warnings">All ${entries.length} errors in Warnings →</a>` : null}</p>`;
}

/** Actively muted keys as links with their date and note (11-REQ-27, 09-REQ-26). */
function mutedLine(ctx: Ctx): SafeHtml | null {
  const keys = mutedKeys(ctx.report);
  if (keys.length === 0) return null;
  const more = keys.length - MUTED_MAX;
  return html`<ul class="ml">${keys.slice(0, MUTED_MAX).map((k) => html`<li>${keyLink(ctx, k.kind, k.key)} <span>${k.text}</span></li>`)}${more > 0 ? html`<li><a href="#tab-endpoints" data-table="table-api" data-show="m=">and ${more} more</a></li>` : null}</ul>`;
}

/** Every evaluated key used default thresholds (11, chapter 12). */
function defaultsOnly(report: RunReport): boolean {
  const sum = (field: 'fromDefaults' | 'fromFile'): number =>
    LINK_KINDS.reduce((n, kind) => n + report.evaluation.counts[kind][field], 0);
  return (
    sum('fromDefaults') > 0 &&
    sum('fromFile') === 0 &&
    !report.thresholdFiles.some((f) => f.status === 'loaded')
  );
}

/** The verdict card (11-REQ-27): the words of the console, then the summary lines. */
export function verdictCard(ctx: Ctx): SafeHtml {
  const { report } = ctx;
  const run = describeRun(report);
  const next = generalNextStep(report, mark);
  const muted = mutedLine(ctx);
  const [name, tone] = VERDICT_ICON[run.verdict];
  // Links to the glossary only when something was slower than usual (11-REQ-71, 09-D-47).
  const explain = hasGlossaryLink(report);
  const labelOf = (label: string): HtmlValue => {
    const term = explain ? LABEL_TERM[label] : undefined;
    return term === undefined ? label : (glossaryLink(report, term, label) ?? label);
  };
  const lines: [HtmlValue, HtmlValue][] = run.lines.map((l) => [labelOf(l.label), l.text]);
  if (run.comparison !== null) {
    lines.push(['Compared with the previous thresholds', run.comparison]);
  }
  if (muted !== null) lines.push(['Muted', muted]);
  return join(
    html`<section class="card hero${run.verdict === 'FAILED' ? ' failed' : ''}" aria-labelledby="vh">`,
    html`<h1 class="status" id="vh">${icon(name, tone)}${run.verdict}</h1><p class="reason">${run.reason}</p>`,
    ctx.migrated
      ? html`<p class="sub">Report format v1 (${report.tool.name} v${report.tool.version}): per-test data and histograms are not available.</p>`
      : null,
    run.verdict === 'PASSED' && defaultsOnly(report)
      ? html`<p class="note">${icon('info')}<span>Evaluated with default thresholds only; run your test command with <code>PW_PERF_MODE=thresholds</code> to create thresholds files.</span></p>`
      : null,
    legacyBlock(report),
    next === null ? null : html`<p class="next"><b>Next:</b> ${withCode(next)}</p>`,
    firstError(report),
    lines.length === 0
      ? null
      : html`<dl class="vl">${lines.map(([label, text]) => html`<dt>${label}:</dt><dd>${text}</dd>`)}</dl>`,
    metaLine(report),
    explain ? glossaryParagraph(report) : null,
    html`</section>`,
  );
}

/**
 * The environment card under the verdict card, above the tabs (11-REQ-72): the banner of
 * describeRun with its docs and a link to the Environment table of Run & config.
 */
export function environmentCard(report: RunReport): SafeHtml | null {
  const banner = describeRun(report).environmentBanner;
  if (banner === null) return null;
  return html`<aside class="card envb" role="note" aria-labelledby="environment-banner-title">${icon('warn', 'warn')}<div>${sr('Warning')}<h2 id="environment-banner-title">${banner.headline}</h2><p>${banner.body}${banner.docs === null ? null : html` <a href="${banner.docs}" rel="noopener noreferrer">Docs</a>`} <a href="#environment-h" data-in="run">Environment in Run &amp; config →</a></p></div></aside>`;
}

/** Summary labels explained by the glossary (11-REQ-71). */
const LABEL_TERM: Readonly<Record<string, GlossaryTerm>> = {
  Confirmation: 'confirmation',
  Environment: 'environment',
};

/** The link to the whole glossary (11-REQ-71). */
function glossaryParagraph(report: RunReport): SafeHtml | null {
  const link = glossaryLink(report, null, GLOSSARY_LINK_TEXT);
  return link === null ? null : html`<p class="tfoot">${link}</p>`;
}

// ---------------------------------------------------------------------------------------------
// What got slower and the new keys (11-REQ-66, 11-REQ-67)

/** A section heading of a panel with a "more" link (11-REQ-51). */
function heading(id: string, title: string, more: SafeHtml | null = null): SafeHtml {
  return html`<div class="ph"><h3 id="${id}">${title}</h3>${more}</div>`;
}

/** Tab with the rows of a table: Endpoints when both kinds are in it. */
function tableOf(rows: readonly KeyRow[]): LinkKind {
  return rows.some((r) => r.kind === 'api') ? 'api' : 'step';
}

function allLink(rows: readonly KeyRow[], show: string): SafeHtml {
  const kind = tableOf(rows);
  return html`<p class="tfoot"><a href="#tab-${KIND_TAB[kind]}" data-table="table-${kind}" data-show="${show}">All ${rows.length} in the ${KIND_NAME[kind]} table →</a></p>`;
}

/** Hidden text of a status icon (11-REQ-66): the words of ❌, ⚠️ and ℹ️ in summary.md. */
function statusCell(row: KeyRow): SafeHtml {
  const cls = rowClass(row.aggregate);
  // A muted key is a slowdown that does not fail the run, as in summary.md.
  const name = cls === 'muted' ? 'violation' : cls;
  const text =
    name === 'blocking'
      ? 'fails the run'
      : name === 'violation'
        ? 'does not fail'
        : name === 'unconfirmed'
          ? 'not confirmed'
          : name === 'info'
            ? 'Information'
            : 'within the limit';
  return html`<td class="st" role="cell">${statusIcon(name)}${sr(text)}</td>`;
}

/**
 * A table whose rows stack below 720 px. The roles keep it a table for assistive technology when
 * the style changes the display of its rows.
 */
function rowTable(caption: string, rows: readonly KeyRow[], columns: string[], body: SafeHtml[]) {
  const key = keyHeader(rows);
  const heads = [`${key.charAt(0).toUpperCase()}${key.slice(1)}`, ...columns];
  return html`<table class="rt" role="table"><caption>${caption}</caption><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">${sr('Status')}</th>${heads.map((h) => html`<th scope="col" role="columnheader">${h}</th>`)}</tr></thead><tbody role="rowgroup">${body}</tbody></table>`;
}

/** The whole key as a link; it wraps in its cell (11-REQ-53). */
function keyCell(ctx: Ctx, row: KeyRow): SafeHtml {
  return html`<th scope="row" role="rowheader" class="wk">${keyLink(ctx, row.kind, row.key, Number.MAX_SAFE_INTEGER)}</th>`;
}

function whatGotSlower(ctx: Ctx): SafeHtml | null {
  const rows = ctx.slower;
  if (ctx.report.mode === 'thresholds' || rows.length === 0) return null;
  const row = (r: KeyRow): SafeHtml => {
    const effect = r.text.effect;
    return join(
      html`<tr role="row" class="${rowClass(r.aggregate)}">${statusCell(r)}${keyCell(ctx, r)}`,
      html`<td role="cell">${r.text.description}</td>`,
      html`<td role="cell" class="re"${effect === null || effect.long === effect.short ? null : html` title="${effect.long}"`}>${effect?.short ?? r.text.summary}</td></tr>`,
    );
  };
  return join(
    html`<section aria-labelledby="slow-h">`,
    heading('slow-h', `What got slower (${String(rows.length)})`),
    html`<div class="card">`,
    rowTable(
      'What got slower',
      rows,
      ['What changed', 'Result'],
      rows.slice(0, SLOWER_MAX).map(row),
    ),
    rows.length > SLOWER_MAX ? allLink(rows, 'g=0,1,2') : null,
    glossaryParagraph(ctx.report),
    html`</div></section>`,
  );
}

function newKeys(ctx: Ctx): SafeHtml | null {
  const rows = newKeyRows(ctx.report);
  if (rows.length === 0) return null;
  const time = (label: string, value: number | null | undefined): SafeHtml =>
    html`<td role="cell" class="num" data-l="${label}">${value == null ? '—' : `${String(Math.round(value))} ms`}</td>`;
  const row = (r: KeyRow): SafeHtml =>
    join(
      html`<tr role="row" class="${rowClass(r.aggregate)}">${statusCell(r)}${keyCell(ctx, r)}`,
      time('Median', r.aggregate.stats?.percentiles.p50),
      time('Limit', r.aggregate.evaluation.limits.maxMedian),
      html`<td role="cell" class="re">${r.text.result}</td></tr>`,
    );
  return join(
    html`<section aria-labelledby="new-h">`,
    heading('new-h', `${newKeysHeading(rows)} (${String(rows.length)})`),
    html`<p class="sub lead">No entry in the thresholds file: checked with the default limit.</p><div class="card">`,
    rowTable(
      newKeysHeading(rows),
      rows,
      ['Median', 'Limit', 'Result'],
      rows.slice(0, NEW_KEYS_MAX).map(row),
    ),
    rows.length > NEW_KEYS_MAX ? allLink(rows, 's=default') : null,
    html`</div></section>`,
  );
}

// ---------------------------------------------------------------------------------------------
// Warnings in Overview (11-REQ-29)

function issues(ctx: Ctx): SafeHtml | null {
  const { report } = ctx;
  const errors = groupIssues(report.toolErrors);
  // Without EVAL_ENVIRONMENT_SLOW while the environment card shows it (11-REQ-72).
  const { action, info } = groupedWarnings(
    firstScreen(report, describeRun(report).environmentBanner),
  );
  if (errors.length + action.length + info.length === 0) return null;
  const more = info.length - INFO_MAX;
  return join(
    errors.length === 0
      ? null
      : html`<section aria-labelledby="oe-h">${heading('oe-h', `Errors (${String(errors.length)})`)}<ul class="wl">${errors.map((e) => issueEntry(e, 'error', report))}</ul></section>`,
    action.length === 0
      ? null
      : html`<section aria-labelledby="oa-h">${heading('oa-h', `Requires action (${String(action.length)})`)}<ul class="wl">${action.slice(0, ACTION_MAX).map((e) => issueEntry(e, 'action', report))}</ul>${action.length > ACTION_MAX ? html`<p class="lead"><a href="#tab-warnings">All ${action.length} in Warnings →</a></p>` : null}</section>`,
    info.length === 0
      ? null
      : html`<p class="infol">${icon('info', 'dim')}<span>Information (${info.length}): ${info
          .slice(0, INFO_MAX)
          .map(
            (e, i) =>
              html`${i > 0 ? ', ' : ''}<a href="#issue-${i}" title="${entryHead(e)}"><code>${e.code}</code></a>${e.count > 1 ? ` ×${String(e.count)}` : ''}`,
          )}${more > 0 ? html` and <a href="#tab-warnings">${more} more</a>` : null}</span></p>`,
  );
}

// ---------------------------------------------------------------------------------------------
// Rankings and expensive tests: "More from this run" (11-REQ-31, 11-REQ-62)

/** Width class of a share, 0–100 in steps of 5 (11-REQ-55). */
export function widthClass(share: number): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(share) ? share : 0));
  return `w-${String(Math.round(clamped * 20) * 5)}`;
}

interface Entry {
  kind: LinkKind;
  key: string;
  agg: HtmlAggregate;
}

interface Ranking {
  id: string;
  title: string;
  /** What the value is, next to the title. */
  note: string;
  empty: string;
  entries: Entry[];
  /** Number the bar length is proportional to. */
  size: (e: Entry) => number;
  value: (e: Entry) => SafeHtml;
}

function rankings(ctx: Ctx): Ranking[] {
  const all: Entry[] = LINK_KINDS.flatMap((kind) =>
    Object.entries(aggregatesOf(ctx.data, kind)).map(([key, agg]) => ({ kind, key, agg })),
  );
  const order = (score: (e: Entry) => number[]) => (a: Entry, b: Entry) => {
    const x = score(a);
    const y = score(b);
    for (let i = 0; i < x.length; i++) {
      const d = (y[i] ?? 0) - (x[i] ?? 0);
      if (d !== 0) return d;
    }
    return KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || compareText(a.key, b.key);
  };
  // Unsuccessful samples: statuses outside successStatuses (nonSuccessCount) and errors without an
  // HTTP status (FAILED, PENDING, …), at least errorCount (11-REQ-31, F3 decision 9).
  const errorStatuses = ctx.report.config.checks?.errors?.statuses ?? DEFAULT_ERROR_STATUSES;
  const failed = (e: Entry): number => {
    if (e.agg.nonSuccessCount === null) return e.agg.errorCount;
    let withoutStatus = 0;
    for (const [label, n] of Object.entries(e.agg.statuses)) {
      if (!/^\d{3}$/u.test(label) && isErrorStatus(label, errorStatuses)) withoutStatus += n;
    }
    return Math.max(e.agg.errorCount, e.agg.nonSuccessCount + withoutStatus);
  };
  const failedShare = (e: Entry): number => failed(e) / e.agg.count;
  const p50 = (e: Entry): number => e.agg.stats?.percentiles['p50'] ?? 0;
  const list: Ranking[] = [
    {
      id: 'slowest',
      title: 'Slowest',
      note: 'median',
      empty: 'No timed samples in this run',
      entries: all.filter((e) => e.agg.stats !== null).sort(order((e) => [p50(e)])),
      size: p50,
      value: (e) => html`<b>${formatMs(p50(e))}</b> · ${plural(e.agg.count, 'sample')}`,
    },
    {
      id: 'called',
      title: 'Most called',
      note: 'samples',
      empty: 'Nothing was called in this run',
      entries: [...all].sort(order((e) => [e.agg.count])),
      size: (e) => e.agg.count,
      value: (e) => html`<b>${e.agg.count}</b> · ${plural(e.agg.testCount, 'test')}`,
    },
    {
      id: 'errors',
      title: 'Highest failure rate',
      note: 'failing responses',
      empty: 'No failing responses in this run',
      entries: all.filter((e) => failed(e) > 0).sort(order((e) => [failedShare(e), failed(e)])),
      size: failedShare,
      value: (e) => html`<b>${formatPercent(failedShare(e))}</b> · ${failed(e)} of ${e.agg.count}`,
    },
  ];
  // Slowest first calls (11-REQ-62): only when a key is much slower on its first call.
  const coldRatio = (e: Entry): number => e.agg.cold?.ratio ?? 0;
  const cold = all.filter((e) => coldRatio(e) >= COLD_WARN_RATIO);
  if (cold.length > 0) {
    list.push({
      id: 'cold',
      title: 'Slowest first calls',
      note: 'first call vs median',
      empty: 'No slow first calls in this run',
      entries: cold.sort(order((e) => [coldRatio(e)])),
      size: coldRatio,
      value: (e) =>
        html`<b>×${coldRatio(e).toFixed(1)}</b> · ${formatMs(e.agg.cold?.max ?? 0)} vs ${formatMs(e.agg.cold?.warmP50 ?? 0)}`,
    });
  }
  return list;
}

/**
 * Static content of a ranking (11-REQ-31): the first 10 entries of every kind in ranking order;
 * entries after the first 10 of all kinds are hidden until the kind switch selects a kind. Bars
 * are relative to the first entry of the same kind.
 */
function rankingCard(ctx: Ctx, ranking: Ranking): SafeHtml {
  const perKind = new Map<LinkKind, number>();
  const first = new Map<LinkKind, number>();
  const shown = ranking.entries.filter((e) => {
    const n = perKind.get(e.kind) ?? 0;
    perKind.set(e.kind, n + 1);
    if (n === 0) first.set(e.kind, ranking.size(e));
    return n < RANKING_SIZE;
  });
  const item = (e: Entry, i: number): SafeHtml => {
    const top = first.get(e.kind) ?? 0;
    return html`<li data-k="${e.kind}"${i >= RANKING_SIZE ? html` hidden` : null}>${keyLink(ctx, e.kind, e.key, LIST_KEY_MAX, true)}<span class="tb"><span class="${widthClass(top > 0 && Number.isFinite(top) ? ranking.size(e) / top : 1)}"></span></span><span class="v">${ranking.value(e)}</span></li>`;
  };
  return join(
    html`<section class="card" aria-labelledby="rank-${ranking.id}"><div class="card-h"><h4 id="rank-${ranking.id}">${ranking.title}</h4><span class="sub">${ranking.note}</span></div>`,
    shown.length === 0
      ? html`<p class="empty sm">${ranking.empty}</p>`
      : html`<ol class="rank" data-rank="${ranking.id}">${shown.map(item)}</ol>`,
    // Kinds without an entry: a message shown by the switch.
    LINK_KINDS.filter((k) => ctx.order[k].length > 0 && !perKind.has(k) && shown.length > 0).map(
      (k) => html`<p class="empty sm" data-k-empty="${k}" hidden>${ranking.empty}</p>`,
    ),
    html`</section>`,
  );
}

function expensiveTests(ctx: Ctx): SafeHtml | null {
  const tests = ctx.report.testBreakdown?.tests ?? [];
  if (tests.length === 0) return null;
  // The project under the title when more than one project is measured (F2 decision 20).
  const several = ctx.report.runConditions.projects.filter((p) => p.role === 'measured').length > 1;
  return join(
    html`<section aria-labelledby="exp-h">`,
    heading(
      'exp-h',
      'Most expensive tests',
      html`<a class="more" href="#tab-tests">All ${plural(tests.length, 'test')} →</a>`,
    ),
    html`<ul class="tl">${tests
      .slice(0, EXPENSIVE_TESTS)
      .map(
        (t) =>
          html`<li><span class="tt"><span>${truncateMiddle(t.title, 120)}</span><span class="sub">${several ? `${t.project === '' ? 'default project' : t.project} · ` : ''}${t.file}:${t.line}</span></span><span class="num">${formatMs(t.totalMs)}<span class="sub">${formatMs(Math.round((t.totalMs / t.executions) * 10) / 10)} per run</span></span><span class="num">${t.requestCount}<span class="sub">requests</span></span></li>`,
      )}</ul></section>`,
  );
}

function moreFromThisRun(ctx: Ctx): SafeHtml {
  const present = LINK_KINDS.filter((k) => ctx.order[k].length > 0);
  const toggle =
    present.length < 2
      ? null
      : html`<div class="toggle js-only" role="group" aria-label="Key kind in the rankings" data-kinds="" hidden>${present.map(
          (k, i) =>
            html`<button type="button" aria-pressed="${i === 0 ? 'true' : 'false'}" data-k="${k}">${KIND_NAME[k]}</button>`,
        )}</div>`;
  return join(
    html`<details class="more" data-v=""><summary>More from this run: slowest, most called and failing ${present.length === 1 && present[0] === 'step' ? 'steps' : 'endpoints'}, most expensive tests</summary>`,
    html`<section aria-labelledby="rank-h">${heading('rank-h', 'Rankings', toggle)}`,
    html`<div class="grid4">${rankings(ctx).map((r) => rankingCard(ctx, r))}</div></section>`,
    expensiveTests(ctx),
    html`</details>`,
  );
}

// ---------------------------------------------------------------------------------------------
// Overview (11-REQ-29)

/** Content of the Overview tab. */
export function overview(ctx: Ctx, docsUrl: string): SafeHtml {
  const list = issues(ctx);
  if (LINK_KINDS.every((kind) => ctx.order[kind].length === 0)) {
    return join(
      list,
      emptyState(
        'No requests or steps were recorded',
        html`Measured projects made no requests to the measured origins and ran no <code>test.step</code>. Check the measured projects and that the tests use the package fixture.`,
        docsUrl,
      ),
    );
  }
  const slower = whatGotSlower(ctx);
  const added = newKeys(ctx);
  // A thresholds run has no table of slower keys, but it may have some (11-REQ-29).
  const nothing = ctx.slower.length === 0 && added === null && list === null;
  return join(
    slower,
    added,
    list,
    nothing
      ? html`<div class="empty"><h3>Nothing got slower</h3><p>${describeRun(ctx.report).reason}</p></div>`
      : null,
    moreFromThisRun(ctx),
  );
}
