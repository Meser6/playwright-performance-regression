// Description of one key in plain language (describeKey, 09-REQ-57, D-64): the phrase of every
// failed check, the effect on the run, the usual time and why a key was not checked. One source
// for the console, the HTML report, junit.xml and summary.md (09-REQ-56).
import { DEFAULT_CONFIG } from '../config/index.ts';
import { confirmationLabel, isInformational } from '../evaluate/confirmation.ts';
import { shortPassCause, unresolvedEnding, unresolvedKind } from '../evaluate/unresolved.ts';
import type { UnresolvedKind } from '../evaluate/unresolved.ts';
import { minDetectableChange } from '../stats/baseline.ts';
import { compileStatusMatcher } from '../stats/classification.ts';
import { REQUEST_KEY_PREFIX } from '../types/index.ts';
import type { Aggregate, Check, ConfirmationPass, Hint, Kind, RunReport } from '../types/index.ts';
import { envTimes, ms, noun, pct, plural, times } from './text.ts';

export { isInformational };
/** The column "Why" of the confirmation passes in the HTML report (11-REQ-74). */
export { shortPassCause };

/** The fields of a key aggregate the description reads (endpoints and steps). */
export type KeyData = Pick<Aggregate, 'count' | 'successCount' | 'errorCount' | 'statuses'> & {
  evaluation: Aggregate['evaluation'];
  nonSuccessCount?: number | null;
  hints?: readonly Hint[];
};

/** The fields of the report the description reads. */
export type DescribeContext = Pick<RunReport, 'mode' | 'config' | 'thresholdFiles' | 'passes'> & {
  evaluation: Pick<RunReport['evaluation'], 'gateEnabled' | 'confirmation'>;
};

/** How a time check was decided, one line per pass (09-REQ-64, 11-REQ-68). */
export interface TrailList {
  rule: TimeCheck['rule'];
  /** "compared with the usual time" or "limit only". */
  caption: string;
  /** The shard of a merged run whose passes these are (17-REQ-29). */
  shard: number | null;
  /** One line per observed pass, in their order; `exceeded` is null without data. */
  passes: { text: string; exceeded: boolean | null }[];
  /** "Result: confirmed in this run (3 of 3 passes)" … */
  result: string;
}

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
  /** How the time checks were decided (09-REQ-64). */
  trail: TrailList[];
  /** What to know about the samples of the key: failed tests, one key for all operations. */
  notes: string[];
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

export function isTime(check: Check): check is TimeCheck {
  return check.rule === 'median' || check.rule === 'maxMedian';
}

/** A check of failing responses; every other rule, also those of 1.x, is about time. */
export function isRate(check: Check): boolean {
  return check.rule === 'errors' || check.rule === 'nonSuccess';
}

/**
 * Every failed check of the key is informational (09-REQ-70): the median rule on an approximate
 * usual time from 1.x in a test run. False without failed checks.
 */
export function informationalOnly(
  evaluation: Pick<KeyData['evaluation'], 'checks' | 'baseline'>,
  ctx: Pick<DescribeContext, 'evaluation'>,
): boolean {
  const failed = evaluation.checks.filter((c) => !c.passed);
  return (
    ctx.evaluation.gateEnabled &&
    failed.length > 0 &&
    failed.every((c) => isInformational(c, evaluation.baseline))
  );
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

/** Where the limit of the maxMedian rule of a key comes from, as a short token (11, chapter 6.4). */
export function limitOrigin(
  kind: Kind,
  key: Pick<KeyData, 'evaluation'>,
  ctx: Pick<DescribeContext, 'thresholdFiles'>,
): 'default' | '1.x' | 'manual' {
  if (key.evaluation.thresholdSource === 'default') return 'default';
  const legacy = ctx.thresholdFiles.some((f) => f.kind === kind && f.legacy !== null);
  return legacy ? '1.x' : 'manual';
}

/** The same in words (09-REQ-57). */
function limitSource(kind: Kind, key: KeyData, ctx: DescribeContext): string {
  const origin = limitOrigin(kind, key, ctx);
  if (origin === 'default') return `default for new ${noun(kind, 2)}`;
  return origin === '1.x' ? '1.x limit' : origin;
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

/** "called 1 time per pass instead of 3" of a key with a shifted workload (09-REQ-57), else null. */
function workloadNote(
  evaluation: Pick<KeyData['evaluation'], 'workload'>,
  check: Check | undefined,
): string | null {
  const workload = evaluation.workload;
  if (workload?.shifted !== true || check === undefined) return null;
  const n = isTime(check) ? workload.base.successCount : workload.base.count;
  return `called ${plural(check.n, 'time')} per pass instead of ${String(samplesPerPass(n, workload.base.passes))}`;
}

/** Notes after the phrases (09-REQ-57): other endpoints, workload, expired muting. */
function changeNotes(kind: Kind, key: KeyData, failed: readonly Check[]): string[] {
  const list: string[] = [];
  const median = failed.find((c) => c.rule === 'median');
  if (median?.rule === 'median' && median.tolerance.factor > 1) {
    list.push(`other ${noun(kind, 2)} ${envTimes(median.tolerance.factor)}`);
  }
  const workload = workloadNote(key.evaluation, failed.find(isTime) ?? failed[0]);
  if (workload !== null) list.push(workload);
  const muted = key.evaluation.muted;
  if (muted?.expired === true) list.push(`muting expired on ${muted.until}`);
  // A failed step whose endpoints did not get slower (09-REQ-68).
  if (outsideRequests(key) !== null) list.push('endpoints of its tests as usual');
  return list;
}

/** N of HINT_STEP_OUTSIDE_REQUESTS of a step (09-REQ-68, 11-REQ-34); null without the hint. */
function outsideRequests(key: KeyData): number | null {
  const n = key.hints?.find((h) => h.code === 'HINT_STEP_OUTSIDE_REQUESTS')?.params['endpoints'];
  return typeof n === 'number' ? n : null;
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
  if (informationalOnly(e, ctx)) {
    return {
      short: 'information only',
      long: 'does not fail: compared with an approximate usual time from 1.x thresholds until they are derived again',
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
function usualText(key: KeyData, ctx: DescribeContext): string | null {
  const b = key.evaluation.baseline;
  if (b === null) return null;
  // The minimum in ms binds: the MDC is above exp(t) (08-REQ-54, D-85).
  const minChangeMs =
    ctx.config.thresholds?.method?.minChangeMs ?? DEFAULT_CONFIG.thresholds.method.minChangeMs;
  const byMs = b.minDetectableChange > minDetectableChange(b.threshold);
  const detects = `detects a slowdown of ${byMs ? `+${ms(minChangeMs)} (${times(b.minDetectableChange)})` : times(b.minDetectableChange)} or more`;
  if (b.approximate) {
    return `usually ≈${ms(b.center)} (approximate, from the 1.x median limit ${ms(b.legacy.median)}); ${detects}`;
  }
  const once = b.fromTypicalSpread ? ' (seen in one pass only: noise of a typical endpoint)' : '';
  // Two groups of pass medians: the usual range says nothing (08-REQ-60, D-76).
  if (b.modes !== null) {
    return `usually ${ms(b.center)}; in the thresholds run some passes took about ${ms(b.modes.low)} and others about ${ms(b.modes.high)}, so the limit covers the slower time; ${detects}${once}`;
  }
  return `usually ${ms(b.center)} (±${String(b.usualRangePct)}% between passes); ${detects}${once}`;
}

/** Why a key was not checked (09-REQ-57). */
function notEvaluatedText(kind: Kind, key: KeyData, ctx: DescribeContext): string | null {
  const e = key.evaluation;
  // A measure-only run compares nothing, so there is no reason to give (20-REQ-11).
  if (e.result !== 'not-evaluated' || e.reason === 'measure-only') return null;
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

/** The confirmation pass that left a time check unresolved (09-REQ-51, 09-REQ-72 point 4). */
function unresolvedPass(
  check: TimeCheck,
  ctx: Pick<DescribeContext, 'evaluation'>,
): ConfirmationPass | undefined {
  const c = check.confirmation;
  const empty = c.passes.find((o) => o.pass > 1 && o.actual === null);
  const pass = empty?.pass ?? Math.max(...c.passes.map((o) => o.pass)) + 1;
  return ctx.evaluation.confirmation.passes.find((p) => p.pass === pass && p.shard === c.shard);
}

/**
 * Why checks could not be confirmed (09-REQ-58, 09-REQ-72 point 4): `confirmation pass 2 of 2 had
 * no samples of this endpoint, …`, one part per pass and cause of the keys, joined by `; `.
 * `keys` are the unresolved time checks of the keys (one per key).
 */
export function unresolvedCause(
  ctx: Pick<DescribeContext, 'evaluation'>,
  keys: readonly { kind: Kind; check: TimeCheck }[],
): string {
  const { maxPasses } = ctx.evaluation.confirmation;
  const groups = new Map<
    string,
    { pass: ConfirmationPass; kind: UnresolvedKind; keys: { kind: Kind }[] }
  >();
  for (const { kind: keyKind, check } of keys) {
    const pass = unresolvedPass(check, ctx);
    if (pass === undefined) continue;
    const kind = unresolvedKind(pass);
    const id = `${String(pass.shard)}\u0000${String(pass.pass)}\u0000${kind}`;
    const group = groups.get(id) ?? { pass, kind, keys: [] };
    group.keys.push({ kind: keyKind });
    groups.set(id, group);
  }
  if (groups.size === 0) return 'no responses in a confirmation pass';
  return [...groups.values()]
    .sort((a, b) => (a.pass.shard ?? 0) - (b.pass.shard ?? 0) || a.pass.pass - b.pass.pass)
    .map(({ pass, kind, keys: list }) => {
      const label = confirmationLabel(pass.pass, maxPasses).replace(
        'confirmation',
        'confirmation pass',
      );
      const where = pass.shard === null ? label : `${label} of shard ${String(pass.shard)}`;
      return `${where} ${unresolvedEnding(kind, pass, list)}`;
    })
    .join('; ');
}

function trailResult(kind: Kind, check: TimeCheck, key: KeyData, ctx: DescribeContext): string {
  const c = check.confirmation;
  switch (c.status) {
    case 'confirmed':
      return `confirmed in this run (${passesText(check, ctx)})`;
    case 'not-confirmed':
      return 'not confirmed (probably chance)';
    case 'unresolved':
      return `could not be confirmed (${unresolvedCause(ctx, [{ kind, check }])})`;
    case 'single-pass':
      if (ctx.evaluation.confirmation.mode === 'off') {
        return 'checked in one pass only (confirmation off)';
      }
      return ctx.evaluation.gateEnabled && isInformational(check, key.evaluation.baseline)
        ? 'checked in the main pass only (approximate usual time from 1.x, information only)'
        : 'checked in the main pass only';
    default:
      return check.rule === 'median' ? 'not slower than usual' : 'within the limit';
  }
}

/** How one time check was decided, pass by pass (09-REQ-64). */
function trailOf(kind: Kind, check: TimeCheck, key: KeyData, ctx: DescribeContext): TrailList {
  const c = check.confirmation;
  const runPasses = ctx.evaluation.confirmation.mode === 'run-passes';
  const source = check.rule === 'maxMedian' ? ` (${limitSource(kind, key, ctx)})` : '';
  const over = check.rule === 'median' ? 'slower than usual' : 'over the limit';
  const passes = c.passes.map((p) => {
    const label = runPasses
      ? `Pass ${String(p.pass)} of ${String(ctx.passes.planned)}`
      : p.pass === 1
        ? 'Main pass'
        : `Confirmation pass ${String(p.pass - 1)} of ${String(c.required - 1)}`;
    if (p.actual === null || p.limit === null) {
      const none = kind === 'step' ? 'no runs' : 'no responses';
      return { text: `${label}: ${none} in this pass`, exceeded: null };
    }
    const factor = p.factor ?? 1;
    const others =
      envTimes(factor) !== envTimes(1) && factor > 1
        ? ` (other ${noun(kind, 2)} ${envTimes(factor)})`
        : '';
    let outcome: string;
    if (p.exceeded === true) outcome = p.pass === 1 ? over : `still ${over}`;
    else if (check.rule === 'median') outcome = p.pass === 1 ? `not ${over}` : 'back to usual';
    else outcome = p.pass === 1 ? 'within the limit' : 'back within the limit';
    return {
      text: `${label}: median ${ms(p.actual)}, limit ${ms(p.limit)}${source}${others} → ${outcome}`,
      exceeded: p.exceeded,
    };
  });
  return {
    rule: check.rule,
    caption: check.rule === 'median' ? 'compared with the usual time' : 'limit only',
    shard: c.shard,
    passes,
    result: `Result: ${trailResult(kind, check, key, ctx)}`,
  };
}

/** Samples from which a key with one GraphQL or tRPC address gets a note (18-REQ-13). */
export const OPERATIONS_NOTE_MIN_SAMPLES = 20;

/**
 * The keys.operations note (18-REQ-13): a POST key whose path ends with /graphql or has a trpc
 * segment, with enough samples, while keys.operations is empty. Null otherwise.
 */
function operationsNote(
  kind: Kind,
  name: string,
  count: number,
  config: DescribeContext['config'],
): string | null {
  if (kind !== 'api' || count < OPERATIONS_NOTE_MIN_SAMPLES) return null;
  if ((config.keys?.operations ?? []).length > 0) return null;
  const plain = name.startsWith(REQUEST_KEY_PREFIX) ? name.slice(REQUEST_KEY_PREFIX.length) : name;
  const slash = plain.indexOf('/');
  if (!plain.startsWith('POST ') || slash < 0) return null;
  const path = plain.slice(slash).split(/[?#]/u, 1)[0] ?? '';
  const api = path.endsWith('/graphql')
    ? 'GraphQL'
    : path.split('/').includes('trpc')
      ? 'tRPC'
      : null;
  if (api === null) return null;
  return `This looks like ${api}: one key mixes all operations. Set keys.operations to get a key per operation (docs/configuration.md#operations).`;
}

/** Text of HINT_STEP_OUTSIDE_REQUESTS (11-REQ-34). */
function outsideRequestsNote(endpoints: number): string {
  const none =
    endpoints === 1
      ? 'The 1 endpoint called by the tests of this step did not get slower'
      : `None of the ${String(endpoints)} endpoints called by the tests of this step got slower`;
  return `${none}: the extra time is outside requests (waiting in the test, a different path for the test data, or the page itself). If the step's time depends on test data, exclude it (measure.steps.exclude) or give it a fixed limit (maxMedian with locked: true).`;
}

/** Notes of a key (09-REQ-64); hints of 1.x in migrated reports have no text. */
function keyNotes(kind: Kind, name: string, key: KeyData, ctx: DescribeContext): string[] {
  const list: string[] = [];
  const share = key.hints?.find((h) => h.code === 'HINT_FAILED_TESTS')?.params['share'];
  if (typeof share === 'number') {
    list.push(`${pct(share)} of the samples come from failed tests: the results may be distorted.`);
  }
  const endpoints = outsideRequests(key);
  if (endpoints !== null) list.push(outsideRequestsNote(endpoints));
  const operations = operationsNote(kind, name, key.count, ctx.config);
  if (operations !== null) list.push(operations);
  return list;
}

/**
 * Plain-language description of one key (09-REQ-57, 09-REQ-64). `name` is the key itself; only
 * the notes read it.
 */
export function describeKey(
  kind: Kind,
  key: KeyData,
  ctx: DescribeContext,
  name = '',
): KeyDescription {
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
    ...(shown.length > 0 ? changeNotes(kind, key, shown) : []),
  ].join('; ');
  const effect = effectOf(kind, key, failed, ctx);
  const notEvaluated = notEvaluatedText(kind, key, ctx);
  let summary: string;
  if (effect !== null) summary = effect.short;
  else if (open.some((c) => c.confirmation.status === 'unresolved')) {
    summary = 'could not be confirmed';
  } else if (open.length > 0) summary = 'not confirmed (probably chance)';
  else if (notEvaluated !== null) summary = 'not checked';
  else if (key.evaluation.reason === 'measure-only') summary = 'measured';
  else summary = checks.some((c) => c.rule === 'median') ? 'as usual' : 'within the limit';
  return {
    phrases: [...failedPhrases, ...openPhrases],
    description,
    effect,
    usual: usualText(key, ctx),
    notEvaluated,
    summary,
    result:
      effect === null
        ? summary
        : `${failed.some((c) => !isRate(c)) ? 'too slow' : kind === 'step' ? 'failed runs' : 'failing responses'}, ${effect.short}`,
    trail: checks.filter(isTime).map((c) => trailOf(kind, c, key, ctx)),
    notes: keyNotes(kind, name, key, ctx),
  };
}
