// Description of one key in plain language (describeKey, 09-REQ-57, D-64): the phrase of every
// failed check, the effect on the run, the usual time and why a key was not checked. One source
// for the console, the HTML report, junit.xml and summary.md (09-REQ-56).
import { DEFAULT_CONFIG } from '../config/index.ts';
import { compileStatusMatcher } from '../stats/classification.ts';
import type { Aggregate, Check, Kind, RunReport } from '../types/index.ts';
import { envTimes, ms, noun, pct, plural, times } from './text.ts';

/** The fields of a key aggregate the description reads (endpoints and steps). */
export type KeyData = Pick<Aggregate, 'count' | 'successCount' | 'errorCount' | 'statuses'> & {
  evaluation: Aggregate['evaluation'];
  nonSuccessCount?: number | null;
};

/** The fields of the report the description reads. */
export type DescribeContext = Pick<RunReport, 'mode' | 'config' | 'thresholdFiles'> & {
  evaluation: Pick<RunReport['evaluation'], 'gateEnabled' | 'confirmation'>;
};

export interface KeyDescription {
  /** Phrases of the failed checks, then of time checks not confirmed or unresolved. */
  phrases: string[];
  /** Phrases of the failed checks joined with "; " and the notes; "" without them. */
  description: string;
  /** Effect on the run of a key with a failed check: short (console), long (HTML, JUnit). */
  effect: { short: string; long: string } | null;
  /** The usual time of a key with a baseline (HTML, JUnit). */
  usual: string | null;
  /** Why the key was not checked. */
  notEvaluated: string | null;
  /** Short result of every key (09-REQ-64). */
  summary: string;
  /** Result in the table of new keys (09-REQ-37): what is wrong and the effect on the run. */
  result: string;
}

type TimeCheck = Extract<Check, { rule: 'median' | 'maxMedian' }>;
const RULE_ORDER: readonly Check['rule'][] = [
  'median',
  'maxMedian',
  'errors',
  'nonSuccess',
  // Rules of 1.x, only in migrated reports.
  'percentile',
  'p99',
  'apdex',
  'wilson',
];
/** Status labels that are not HTTP codes, as words. */
const LABELS: Readonly<Record<string, string>> = {
  FAILED: 'network error',
  ABORTED: 'aborted request',
  PENDING: 'no response',
};

function isTime(check: Check): check is TimeCheck {
  return check.rule === 'median' || check.rule === 'maxMedian';
}

/** A check of failing responses; every other rule, also those of 1.x, is about time. */
export function isRate(check: Check): boolean {
  return check.rule === 'errors' || check.rule === 'nonSuccess';
}

/** Checks of a key in the order of the rules (09 chapter 5.2). */
export function orderedChecks(checks: readonly Check[]): Check[] {
  return [...checks].sort((a, b) => RULE_ORDER.indexOf(a.rule) - RULE_ORDER.indexOf(b.rule));
}

/** "3 of 3 passes", "1 of 2 passes, not confirmed" … (09-REQ-57). */
export function passesText(check: TimeCheck, ctx: DescribeContext): string {
  const c = check.confirmation;
  const seen = c.passes.filter((p) => p.actual !== null).length;
  switch (c.status) {
    case 'confirmed':
      return `${String(c.required)} of ${plural(c.required, 'pass', 'passes')}`;
    case 'not-confirmed':
      return `${String(c.exceeded)} of ${plural(c.passes.length, 'pass', 'passes')}, not confirmed`;
    case 'unresolved':
      return `${String(c.exceeded)} of ${plural(seen, 'pass', 'passes')}, could not be confirmed`;
    default:
      return ctx.evaluation.confirmation.mode === 'off'
        ? '1 pass, confirmation off'
        : 'main pass only';
  }
}

/** Where a limit of the maxMedian rule comes from (09-REQ-57). */
function limitSource(kind: Kind, key: KeyData, ctx: DescribeContext): string {
  if (key.evaluation.thresholdSource === 'default') return `default for new ${noun(kind, 2)}`;
  const legacy = ctx.thresholdFiles.some((f) => f.kind === kind && f.legacy !== null);
  return legacy ? '1.x limit' : 'manual';
}

/** "500" for one HTTP code, else "errors (6 × 500, 2 × network error; " … (09-REQ-57). */
function statusesText(key: KeyData, matches: (label: string) => boolean, many: string): string {
  const list = Object.entries(key.statuses)
    .filter(([label, n]) => n > 0 && matches(label))
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const first = list[0];
  if (list.length === 1 && first !== undefined && /^\d{3}$/u.test(first[0])) return `${first[0]} (`;
  const named = list.slice(0, 3).map(([label, n]) => `${String(n)} × ${LABELS[label] ?? label}`);
  return named.length === 0 ? `${many} (` : `${many} (${named.join(', ')}; `;
}

/**
 * "was 0%, ": the share of responses outside the success statuses in the thresholds run. The
 * samples of an entry without a timed result are those responses and the cold samples left out of
 * the time statistics (08-REQ-42), so with cold samples only "none" is certain.
 */
function usualFailing(
  base: NonNullable<Aggregate['evaluation']['workload']>['base'] | undefined,
  config: DescribeContext['config'],
): string {
  if (base === undefined || base.count === 0) return '';
  const cold = (config.measure?.coldSamples ?? 0) * base.passes;
  const untimed = base.count - base.successCount;
  if (untimed === 0 || untimed === cold) return 'was 0%, ';
  return cold === 0 ? `was ${pct(untimed / base.count)}, ` : '';
}

function checkPhrase(kind: Kind, check: Check, key: KeyData, ctx: DescribeContext): string {
  const config = ctx.config;
  if (check.rule === 'median') {
    const b = key.evaluation.baseline;
    const usual = b === null ? '' : `usually ${b.approximate ? '≈' : ''}${ms(b.center)}, `;
    return `median: ${usual}limit ${ms(check.limit)} → ${ms(check.actual)} (${times(check.tolerance.ratio)}; ${passesText(check, ctx)})`;
  }
  if (check.rule === 'maxMedian') {
    return `median: limit ${ms(check.limit)} (${limitSource(kind, key, ctx)}) → ${ms(check.actual)} (${passesText(check, ctx)})`;
  }
  if (check.rule === 'percentile' || check.rule === 'p99') {
    return `${check.rule}: limit ${ms(check.limit)} → ${ms(check.actual)} (1.x rule)`;
  }
  if (check.rule === 'apdex' || check.rule === 'wilson') {
    return `${check.rule}: limit ${check.limit.toFixed(3)} → ${check.actual.toFixed(3)} (1.x rule)`;
  }
  const observed = check.observed ?? 0;
  if (check.rule === 'errors') {
    const of = `${String(key.errorCount)} of ${String(key.count)}; limit ${pct(check.limit)})`;
    if (kind === 'step') return `${pct(observed)} of runs failed or did not finish (${of}`;
    const errorStatuses = compileStatusMatcher(
      config.checks?.errors?.statuses ?? DEFAULT_CONFIG.checks.errors.statuses,
    );
    return `${pct(observed)} of responses were ${statusesText(key, errorStatuses, 'errors')}${of}`;
  }
  const success = compileStatusMatcher(
    config.measure?.successStatuses ?? DEFAULT_CONFIG.measure.successStatuses,
  );
  const wasShare = usualFailing(key.evaluation.workload?.base, config);
  const failing = key.nonSuccessCount ?? key.count - key.successCount;
  return `${pct(observed)} of responses were ${statusesText(
    key,
    (label) => /^\d{3}$/u.test(label) && !success(label),
    'not successful',
  )}${String(failing)} of ${String(key.count)}; ${wasShare}limit ${pct(check.limit)})`;
}

/** Samples per pass of the thresholds run, at least 1 when there were any (09-REQ-42). */
export function samplesPerPass(samples: number, passes: number): number {
  return samples > 0 ? Math.max(1, Math.round(samples / Math.max(1, passes))) : 0;
}

/** Notes after the phrases (09-REQ-57): other endpoints, workload, expired muting. */
function notes(kind: Kind, key: KeyData, failed: readonly Check[]): string[] {
  const list: string[] = [];
  const median = failed.find((c) => c.rule === 'median');
  if (median?.rule === 'median' && median.tolerance.factor > 1) {
    list.push(`other ${noun(kind, 2)} ${envTimes(median.tolerance.factor)}`);
  }
  const workload = key.evaluation.workload;
  const first = failed.find(isTime) ?? failed[0];
  if (workload?.shifted === true && first !== undefined) {
    const n = isTime(first) ? workload.base.successCount : workload.base.count;
    list.push(
      `called ${plural(first.n, 'time')} per pass instead of ${String(samplesPerPass(n, workload.base.passes))}`,
    );
  }
  const muted = key.evaluation.muted;
  if (muted?.expired === true) list.push(`muting expired on ${muted.until}`);
  return list;
}

function effectOf(
  kind: Kind,
  key: KeyData,
  failed: readonly Check[],
  ctx: DescribeContext,
): KeyDescription['effect'] {
  if (failed.length === 0) return null;
  if (failed.some((c) => c.blocking)) return { short: 'fails the run', long: 'fails the run' };
  const e = key.evaluation;
  if (e.muted !== null && !e.muted.expired) {
    return { short: 'muted', long: `muted until ${e.muted.until}: "${e.muted.note}"` };
  }
  const gate = ctx.config.gate;
  if (
    e.thresholdSource === 'default' &&
    (gate?.defaultThresholds ?? DEFAULT_CONFIG.gate.defaultThresholds) === 'warn'
  ) {
    return {
      short: 'warning only',
      long: `does not fail: new ${noun(kind, 2)} only warn (gate.defaultThresholds: warn)`,
    };
  }
  if (!ctx.evaluation.gateEnabled) {
    return { short: 'informational', long: 'informational: a thresholds run does not fail' };
  }
  if (
    ctx.evaluation.confirmation.mode === 'off' &&
    failed.some((c) => isTime(c) && c.confirmation.status === 'single-pass')
  ) {
    return { short: 'warning only', long: 'does not fail: confirmation off' };
  }
  const tolerance = gate?.tolerance ?? DEFAULT_CONFIG.gate.tolerance;
  return {
    short: 'within tolerance',
    long: `does not fail: within gate.tolerance (${String(tolerance)})`,
  };
}

/** The usual time of a key with a baseline (09-REQ-57). */
function usualText(key: KeyData): string | null {
  const b = key.evaluation.baseline;
  if (b === null) return null;
  const detects = `detects a slowdown of ${times(b.minDetectableChange)} or more`;
  if (b.approximate) {
    return `usually ≈${ms(b.center)} (approximate, from the 1.x median limit ${ms(b.legacy.median)}); ${detects}`;
  }
  const once = b.fromTypicalSpread ? ' (seen in one pass only: noise of a typical endpoint)' : '';
  return `usually ${ms(b.center)} (±${String(b.usualRangePct)}% between passes); ${detects}${once}`;
}

/** Why a key was not checked (09-REQ-57). */
function notEvaluatedText(kind: Kind, key: KeyData, ctx: DescribeContext): string | null {
  const e = key.evaluation;
  if (e.result !== 'not-evaluated') return null;
  if (e.reason === 'thresholds-error') {
    const file = ctx.thresholdFiles.find((f) => f.kind === kind && f.status === 'invalid');
    return `not checked: thresholds file ${file?.path ?? ''} is invalid`.replace('  ', ' ');
  }
  if (e.reason !== 'too-few-samples') return 'not checked: no rule is enabled';
  const checks = ctx.config.checks;
  const min =
    ctx.config.thresholds?.method?.minSamples ?? DEFAULT_CONFIG.thresholds.method.minSamples;
  const timeOn = checks?.time?.median?.enabled ?? DEFAULT_CONFIG.checks.time.median.enabled;
  const n = timeOn ? key.successCount : key.count;
  const unit = kind === 'step' ? 'run' : 'response';
  return `not checked: only ${plural(n, unit)}, ${String(min)} needed`;
}

/** Plain-language description of one key (09-REQ-57, 09-REQ-64). */
export function describeKey(kind: Kind, key: KeyData, ctx: DescribeContext): KeyDescription {
  const checks = orderedChecks(key.evaluation.checks);
  const failed = checks.filter((c) => !c.passed);
  const open = checks.filter(
    (c): c is TimeCheck =>
      c.passed &&
      isTime(c) &&
      (c.confirmation.status === 'not-confirmed' || c.confirmation.status === 'unresolved'),
  );
  const failedPhrases = failed.map((c) => checkPhrase(kind, c, key, ctx));
  const openPhrases = open.map((c) => checkPhrase(kind, c, key, ctx));
  const shown = failed.length > 0 ? failed : open;
  const description = [
    ...(failed.length > 0 ? failedPhrases : openPhrases),
    ...(shown.length > 0 ? notes(kind, key, shown) : []),
  ].join('; ');
  const effect = effectOf(kind, key, failed, ctx);
  const notEvaluated = notEvaluatedText(kind, key, ctx);
  let summary: string;
  if (effect !== null) summary = effect.short;
  else if (open.some((c) => c.confirmation.status === 'unresolved')) {
    summary = 'could not be confirmed';
  } else if (open.length > 0) summary = 'not confirmed (probably chance)';
  else if (notEvaluated !== null) summary = 'not checked';
  else summary = checks.some((c) => c.rule === 'median') ? 'as usual' : 'within the limit';
  return {
    phrases: [...failedPhrases, ...openPhrases],
    description,
    effect,
    usual: usualText(key),
    notEvaluated,
    summary,
    result:
      effect === null
        ? summary
        : `${failed.some((c) => !isRate(c)) ? 'too slow' : kind === 'step' ? 'failed runs' : 'failing responses'}, ${effect.short}`,
  };
}
