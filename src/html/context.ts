// What every part of the page needs: the report, the embedded data, the informational percentile,
// the texts of every key (core/describe), the default order of the keys and their positions
// (11-REQ-09, 11-REQ-37).
import { describeKey, isInformational, slowerRows } from '../core/describe/index.ts';
import type { KeyDescription, KeyRow } from '../core/describe/index.ts';
import type { RunReport } from '../core/types/index.ts';
import { toHtmlReportData } from './data.ts';
import type { HtmlAggregate, HtmlReportData } from './data.ts';
import { html } from './escape.ts';
import type { HtmlValue, SafeHtml } from './escape.ts';
import { keyView } from './keyview.ts';

/** Informational percentile when the config snapshot omits it: the schema default (03). */
const DEFAULT_PERCENTILE = 'p95';

/** Kind of a key in links and deep links (11-REQ-38). */
export type LinkKind = 'api' | 'step';
export const LINK_KINDS: readonly LinkKind[] = ['api', 'step'];
/** Order of the kinds in rankings and ties (11-REQ-31); 1 is reserved for `request`. */
export const KIND_ORDER: Record<LinkKind, number> = { api: 0, step: 2 };
export const KIND_LABEL: Record<LinkKind, string> = { api: 'endpoint', step: 'step' };
/** Tab of each kind (11-REQ-26, 11-REQ-47). */
export const KIND_TAB: Record<LinkKind, string> = { api: 'endpoints', step: 'steps' };
/** Name of each kind in filter chips, links and table columns. */
export const KIND_NAME: Record<LinkKind, string> = { api: 'Endpoints', step: 'Steps' };

export const DASH = '—';

/** Concatenates template parts; lets long markup be written one piece per line. */
export function join(...parts: HtmlValue[]): SafeHtml {
  return html`${parts}`;
}

/** Code unit order, never localeCompare (02-REQ-04). */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Status class of a key (11-REQ-54). */
export type RowClass =
  'blocking' | 'violation' | 'muted' | 'info' | 'unconfirmed' | 'pass' | 'not-evaluated';

/** Filter group of a class (11-REQ-13), also the order of the Result column. */
export const ROW_GROUP: Record<RowClass, 0 | 1 | 2 | 3 | 4> = {
  blocking: 0,
  violation: 1,
  muted: 1,
  info: 2,
  unconfirmed: 2,
  pass: 3,
  'not-evaluated': 4,
};

/** The class of a key from its checks (11-REQ-54). */
export function rowClass({ evaluation }: Pick<HtmlAggregate, 'evaluation'>): RowClass {
  const { checks, muted, result } = evaluation;
  if (checks.some((c) => c.blocking)) return 'blocking';
  const failed = checks.filter((c) => !c.passed);
  if (failed.length > 0) {
    if (muted !== null && !muted.expired) return 'muted';
    // Only informational checks (09-REQ-70, 11-REQ-73): the info icon, no warning color.
    return failed.every((c) => isInformational(c, evaluation.baseline)) ? 'info' : 'violation';
  }
  const open = checks.some(
    (c) =>
      (c.rule === 'median' || c.rule === 'maxMedian') &&
      (c.confirmation.status === 'not-confirmed' || c.confirmation.status === 'unresolved'),
  );
  if (open) return 'unconfirmed';
  return result === 'not-evaluated' ? 'not-evaluated' : 'pass';
}

/** Median of the main pass (11, chapter 6.4); p50 in a migrated report without pass data. */
export function mainMedian(agg: Pick<HtmlAggregate, 'perPass' | 'stats'>): number | null {
  return agg.perPass.find((p) => p.pass === 1)?.median ?? agg.stats?.percentiles['p50'] ?? null;
}

export interface Ctx {
  report: RunReport;
  data: HtmlReportData;
  level: string;
  /** Report migrated from format version 1 (11-REQ-44). */
  migrated: boolean;
  /** A measure-only run: no limits, checks or results are shown (20-REQ-11). */
  measureOnly: boolean;
  /** Rows of "What got slower" (11-REQ-66), the same as in summary.md. */
  slower: KeyRow[];
  /** Texts of every key (11-REQ-65). */
  text: Record<LinkKind, Map<string, KeyDescription>>;
  /** Keys of each kind in the default order. */
  order: Record<LinkKind, string[]>;
  /** Key → position in the default order, from 1 (11-REQ-37). */
  position: Record<LinkKind, Map<string, number>>;
}

export function aggregatesOf(data: HtmlReportData, kind: LinkKind): Record<string, HtmlAggregate> {
  return kind === 'api' ? data.endpoints : data.steps;
}

/**
 * Keys in the default order (11-REQ-09): the rows of "What got slower" in their order, then the
 * passed and the not checked keys by the median of the main pass, largest first.
 */
export function defaultOrder(
  aggregates: Readonly<Record<string, HtmlAggregate>>,
  slower: readonly string[],
): string[] {
  const first = new Set(slower);
  const rest = Object.entries(aggregates)
    .filter(([key]) => !first.has(key))
    .map(([key, agg]) => ({
      key,
      group: ROW_GROUP[rowClass(agg)],
      median: mainMedian(agg) ?? -1,
    }))
    .sort((a, b) => a.group - b.group || b.median - a.median || compareText(a.key, b.key));
  return [...slower, ...rest.map((r) => r.key)];
}

export function context(report: RunReport): Ctx {
  const data = toHtmlReportData(report);
  const slower = slowerRows(report);
  const order = (kind: LinkKind): string[] =>
    defaultOrder(
      aggregatesOf(data, kind),
      slower.filter((r) => r.kind === kind).map((r) => r.key),
    );
  const texts = (kind: LinkKind) =>
    new Map(
      Object.entries(aggregatesOf(data, kind)).map(([key, agg]) => [
        key,
        describeKey(kind, agg, report, key),
      ]),
    );
  const orders = { api: order('api'), step: order('step') };
  const positions = (keys: string[]) => new Map(keys.map((key, i) => [key, i + 1]));
  return {
    report,
    data,
    level: report.config.checks?.time?.percentile?.level ?? DEFAULT_PERCENTILE,
    migrated: report.testBreakdown === null,
    measureOnly: report.mode === 'measure',
    slower,
    text: { api: texts('api'), step: texts('step') },
    order: orders,
    position: { api: positions(orders.api), step: positions(orders.step) },
  };
}

/** `id` of the details block of a key (11-REQ-37); the key itself never becomes an id. */
export function keyAnchor(ctx: Ctx, kind: LinkKind, key: string): string | null {
  const n = ctx.position[kind].get(key);
  return n === undefined ? null : `key-${kind}-${String(n)}`;
}

/** Keys longer than this are shortened in the middle in tables and lists (11, chapter 6.4). */
export const KEY_COLUMN_MAX = 80;

/**
 * Link to the details of a key with the key view of 11-REQ-53, shortened to `max` code points;
 * the view without a link when the key is not in the report. `full` puts the full key in `title`
 * even when it is not shortened (rankings, 11-REQ-53).
 */
export function keyLink(
  ctx: Ctx,
  kind: LinkKind,
  key: string,
  max = KEY_COLUMN_MAX,
  full = false,
): SafeHtml {
  const anchor = keyAnchor(ctx, kind, key);
  const view = keyView(kind, key, max, full, ctx.report.origins);
  return anchor === null
    ? html`<span class="kl">${view}</span>`
    : html`<a class="kl" href="#${anchor}">${view}</a>`;
}

/** A text with commands between backticks as <code>; everything else stays text (11-REQ-27). */
export function withCode(text: string): SafeHtml {
  return html`${text.split(/`([^`]+)`/u).map((part, i) => (i % 2 === 1 ? html`<code>${part}</code>` : part))}`;
}

/** An `<svg>` status is never alone: its text for screen readers (11-REQ-16). */
export function sr(text: string): SafeHtml {
  return html`<span class="sr">${text}</span>`;
}
