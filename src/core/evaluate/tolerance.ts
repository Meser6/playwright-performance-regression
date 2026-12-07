// Time rule with a per-key tolerance (09, chapter 5.6; D-58, ADR-0015). Operates on in-memory
// baselines: a thresholds file entry with a baseline (02-REQ-45) or an approximate one from a 1.x
// file (08-REQ-59). The functions of the method are in core/stats/baseline (08, chapter 8a).
//
// The checks carry the decision of one pass. Confirmation passes (09-REQ-49) and the report v6
// fields built from these values (09-REQ-48) are added by later work packages.
import type {
  BaselineClass,
  KeyBaseline,
  MethodSettings,
  PassData,
  TypicalSpread,
} from '../stats/index.ts';
import {
  approximateTolerance,
  detectableChange,
  ENV_FACTOR_MIN_KEYS,
  environmentFactor,
  minDetectableChange,
  modesThreshold,
  passExceedance,
  passModes,
  shrunkSpread,
  tolerance,
} from '../stats/index.ts';
import type { Issue, Kind } from '../types/index.ts';
import { compareText } from './files.ts';

/** Approximate baseline reconstructed from a 1.x median limit (08-REQ-59, 10-REQ-32, D-62). */
export interface ApproximateBaseline {
  approximate: true;
  center: number;
  /** The 1.x median limit. */
  legacyMedian: number;
  /** Branch of the reconstruction; null: 1.0.x file without source. */
  smallSample: boolean | null;
}

/** Baseline of a thresholds file entry (02-REQ-45): measured or approximate. */
export type EntryBaseline = (KeyBaseline & { approximate?: false }) | ApproximateBaseline;

/** Typical spread per class of a thresholds file (08-REQ-52). */
export type TypicalSpreads = Record<BaselineClass, TypicalSpread>;

/** Baseline values of a key from its entry and the current preset (09-REQ-48). */
export interface BaselineEvaluation {
  center: number;
  seenInPasses: number | null;
  class: BaselineClass | null;
  spread: number | null;
  typicalSpread: number | null;
  fromTypicalSpread: boolean;
  shrunkSpread: number;
  usualRangePct: number | null;
  threshold: number;
  minDetectableChange: number;
  /**
   * A step entry with several groups of pass medians (08-REQ-60, D-76): `threshold` is then t_m;
   * null for one group, kind api or an approximate baseline.
   */
  modes: { groups: number; low: number; high: number } | null;
  approximate: boolean;
  legacy: { median: number; smallSample: boolean | null } | null;
}

/** Tolerance values of the median rule in one pass (09-REQ-48). */
export interface ToleranceDetail {
  exceeded: boolean;
  factor: number;
  normalized: number;
  ratio: number;
  normalizedRatio: number;
  logRatio: number;
  deltaMs: number;
}

/** A time check of one pass: rules 'median' (09-REQ-43) and 'maxMedian' (09-REQ-44). */
export interface TimeCheck {
  rule: 'median' | 'maxMedian';
  pass: number;
  /** Pass median m, raw (before F), ms. */
  actual: number;
  /** median: L_eff; maxMedian: limits.maxMedian. */
  limit: number;
  observed: null;
  n: number;
  /** Exceedance in this pass; confirmation (09-REQ-49) may later turn an exceedance into a pass. */
  passed: boolean;
  tolerance?: ToleranceDetail;
}

/** Environment factor of one kind in one evaluated pass (09-REQ-45, 09-REQ-48). */
export interface EnvironmentFactor {
  pass: number;
  shard: number | null;
  kind: Kind;
  keys: number;
  medianLogRatio: number | null;
  logFactor: number;
  factor: number;
  applied: boolean;
  slow: boolean;
  workers: { baseline: number | null; run: number };
}

/** What a thresholds file entry holds for the time rules (02-REQ-45). */
export interface TimeEntry {
  baseline: EntryBaseline | null;
  /** Manual absolute limit (SLA), ms. */
  maxMedian: number | null;
}

/** Time data of one key in one pass. */
export interface TimeKeyInput {
  /** Entry of the key in a loaded thresholds file; null: no entry. */
  entry: TimeEntry | null;
  /** Per-pass data of the key in the evaluated pass (08-REQ-48); null: no evaluated sample. */
  pass: PassData | null;
}

export interface KindTimeInput {
  kind: Kind;
  /** Evaluated pass: 1 is the main pass. */
  pass: number;
  /** checks.time.median.enabled. */
  enabled: boolean;
  /** Confirmation off (run.confirm: false, 09-REQ-52): absolute limits need minSamples. */
  singlePass: boolean;
  /** checks.time.median.limit.<kind>: limit of keys without a baseline (09-REQ-44). */
  defaultLimit: number;
  /** typicalSpread of the kind's thresholds file; null: none (fallback spread). */
  typicalSpread: TypicalSpreads | null;
  method: MethodSettings;
  workers: { baseline: number | null; run: number };
  keys: Readonly<Record<string, TimeKeyInput>>;
}

export interface KeyTimeEvaluation {
  /** limits.maxMedian (09-REQ-44). */
  maxMedian: number | null;
  baseline: BaselineEvaluation | null;
  /** Checks in rule order: median, maxMedian. */
  checks: TimeCheck[];
  /** A time rule was enabled with its data (09-REQ-10): baseline or maxMedian. */
  applicable: boolean;
}

export interface KindTimeEvaluation {
  perKey: Record<string, KeyTimeEvaluation>;
  /** null: no key of the kind with a baseline has samples in the pass (09-REQ-45). */
  environment: EnvironmentFactor | null;
  /** Keys evaluated with the median rule (09-REQ-46). */
  withBaseline: number;
  /** Of these, keys with an MDC ≥ lowSensitivityFactor (09-REQ-46). */
  lowSensitivity: number;
  /** Of lowSensitivity, keys whose relative MDC exp(t) is below the factor (09-REQ-46, D-85). */
  lowSensitivityFast: number;
  /** Of withBaseline, keys with an approximate baseline from a 1.x file (09-REQ-17, D-62). */
  approximate: number;
}

/**
 * Baseline values of a key from its entry and the current preset (08-REQ-53, 08-REQ-54,
 * 08-REQ-59): shrunk spread with the typical spread of the entry's class, tolerance threshold,
 * minimum detectable change and usual range. A measured step entry with several groups of pass
 * medians gets the threshold t_m (08-REQ-60, D-76).
 */
export function baselineEvaluation(
  baseline: EntryBaseline,
  typical: TypicalSpreads | null,
  method: MethodSettings,
  kind: Kind,
): BaselineEvaluation {
  if (baseline.approximate === true) {
    const t = approximateTolerance(method);
    return {
      center: baseline.center,
      seenInPasses: null,
      class: null,
      spread: null,
      typicalSpread: null,
      fromTypicalSpread: false,
      shrunkSpread: method.approximateSpread,
      usualRangePct: null,
      threshold: t.threshold,
      minDetectableChange: detectableChange(t.threshold, baseline.center, method.minChangeMs),
      modes: null,
      approximate: true,
      legacy: { median: baseline.legacyMedian, smallSample: baseline.smallSample },
    };
  }
  const s0 = typical?.[baseline.class].value ?? method.fallbackSpread;
  const shrunk = shrunkSpread(baseline.spread, baseline.seenInPasses, s0, method.shrinkWeight);
  const t = tolerance(shrunk, baseline.seenInPasses, method);
  const modes = kind === 'step' ? passModes(baseline.passMedians, method.minChangeMs) : null;
  const threshold = modesThreshold(t.threshold, baseline.center, modes, method);
  return {
    center: baseline.center,
    seenInPasses: baseline.seenInPasses,
    class: baseline.class,
    spread: baseline.spread,
    typicalSpread: s0,
    fromTypicalSpread: baseline.spread === null,
    shrunkSpread: shrunk,
    usualRangePct: t.usualRangePct,
    threshold,
    minDetectableChange: detectableChange(threshold, baseline.center, method.minChangeMs),
    modes: modes === null ? null : { groups: modes.groups, low: modes.low, high: modes.high },
    approximate: false,
    legacy: null,
  };
}

/**
 * limits.maxMedian of a key (09-REQ-44): the entry's manual limit; else, for a key without an
 * entry or with an entry without a baseline, the default limit of the kind; else null.
 */
export function maxMedianLimit(entry: TimeEntry | null, defaultLimit: number): number | null {
  if (entry?.maxMedian !== undefined && entry.maxMedian !== null) return entry.maxMedian;
  return entry === null || entry.baseline === null ? defaultLimit : null;
}

/**
 * Time rules of all keys of one kind in one pass (09-REQ-43…46): the environment factor from the
 * keys with a baseline, the median rule against L_eff and the absolute limit on the raw median.
 */
export function evaluateKindTime(input: KindTimeInput): KindTimeEvaluation {
  const { method } = input;
  const keys = Object.keys(input.keys).sort(compareText);
  // Every key with a baseline and samples in the pass, muted and locked ones too (08-REQ-55).
  const pairs = keys.flatMap((key) => {
    const k = input.keys[key];
    const baseline = k?.entry?.baseline ?? null;
    return k?.pass === null || k?.pass === undefined || baseline === null || k.pass.n < 1
      ? []
      : [{ median: k.pass.median, center: baseline.center }];
  });
  const env = environmentFactor(pairs, input.kind);
  const environment: EnvironmentFactor | null =
    pairs.length === 0
      ? null
      : {
          pass: input.pass,
          shard: null,
          kind: input.kind,
          ...env,
          slow: env.factor >= method.environmentWarnFactor,
          workers: input.workers,
        };

  const perKey: Record<string, KeyTimeEvaluation> = {};
  let withBaseline = 0;
  let lowSensitivity = 0;
  let lowSensitivityFast = 0;
  let approximate = 0;
  for (const key of keys) {
    const k = input.keys[key];
    if (k === undefined) continue;
    const entry = k.entry;
    const pass = k.pass !== null && k.pass.n >= 1 ? k.pass : null;
    const maxMedian = maxMedianLimit(entry, input.defaultLimit);
    const baseline =
      entry?.baseline === null || entry?.baseline === undefined
        ? null
        : baselineEvaluation(entry.baseline, input.typicalSpread, method, input.kind);
    const checks: TimeCheck[] = [];
    if (input.enabled && pass !== null && baseline !== null) {
      const result = passExceedance(
        pass.median,
        baseline.center,
        baseline.threshold,
        env.logFactor,
        method.minChangeMs,
      );
      checks.push({
        rule: 'median',
        pass: input.pass,
        actual: pass.median,
        limit: result.limit,
        observed: null,
        n: pass.n,
        passed: !result.exceeded,
        tolerance: {
          exceeded: result.exceeded,
          factor: env.factor,
          normalized: result.normalized,
          ratio: result.ratio,
          normalizedRatio: result.normalizedRatio,
          logRatio: result.logRatio,
          deltaMs: result.deltaMs,
        },
      });
      withBaseline += 1;
      if (baseline.approximate) approximate += 1;
      const low = sensitivityOf(baseline, method);
      if (low !== null) lowSensitivity += 1;
      if (low === 'fast') lowSensitivityFast += 1;
    }
    // Raw median, no environment factor (09-D-29); without confirmation minSamples is back.
    const enoughForLimit = pass !== null && (!input.singlePass || pass.n >= method.minSamples);
    if (input.enabled && maxMedian !== null && enoughForLimit) {
      checks.push({
        rule: 'maxMedian',
        pass: input.pass,
        actual: pass.median,
        limit: maxMedian,
        observed: null,
        n: pass.n,
        passed: !(pass.median > maxMedian),
      });
    }
    perKey[key] = {
      maxMedian,
      baseline,
      checks,
      applicable: input.enabled && (baseline !== null || maxMedian !== null),
    };
  }
  return { perKey, environment, withBaseline, lowSensitivity, lowSensitivityFast, approximate };
}

/**
 * Low sensitivity of a key (09-REQ-46, D-85): null when its MDC is below lowSensitivityFactor;
 * 'fast' when only the minimum in ms makes it low (relative MDC exp(t) below the factor), else
 * 'noisy'.
 */
export function sensitivityOf(
  b: { threshold: number; minDetectableChange: number },
  method: Pick<MethodSettings, 'lowSensitivityFactor'>,
): 'noisy' | 'fast' | null {
  if (b.minDetectableChange < method.lowSensitivityFactor) return null;
  return minDetectableChange(b.threshold) < method.lowSensitivityFactor ? 'fast' : 'noisy';
}

const KIND_NOUNS: Record<Kind, [string, string]> = {
  api: ['endpoint', 'endpoints'],
  step: ['step', 'steps'],
};

function noun(kind: Kind, n: number): string {
  const [one, many] = KIND_NOUNS[kind];
  return n === 1 ? one : many;
}

/** ×1.4 → "×1.40": factors of the environment with two decimals. */
function formatFactor2(factor: number): string {
  return `×${factor.toFixed(2)}`;
}

/** ×2 → "×2", ×1.5 → "×1.5": thresholds of the method without trailing zeros. */
function formatThresholdFactor(factor: number): string {
  return `×${String(Math.round(factor * 100) / 100)}`;
}

/**
 * EVAL_ENVIRONMENT_SLOW (09-REQ-45): one warning for the main pass when the environment factor of
 * a kind reaches thresholds.method.environmentWarnFactor. It does not block (09-D-30).
 */
export function environmentSlowWarning(environment: readonly EnvironmentFactor[]): Issue | null {
  // The main pass; in a merge the main pass of each shard, the highest factor per kind (17-REQ-29).
  const sharded = environment.some((e) => e.shard !== null);
  const highest = new Map<Kind, EnvironmentFactor>();
  for (const e of environment) {
    if (e.pass !== 1 || !e.slow || (e.shard !== null) !== sharded) continue;
    const found = highest.get(e.kind);
    if (found === undefined || e.factor > found.factor) highest.set(e.kind, e);
  }
  const slow = [...highest.values()].sort((a, b) =>
    a.kind === b.kind ? 0 : a.kind === 'api' ? -1 : 1,
  );
  const [first, ...rest] = slow;
  if (first === undefined) return null;
  const where = (e: EnvironmentFactor): string =>
    e.shard === null ? '' : ` in shard ${String(e.shard)}`;
  const head = `The other ${noun(first.kind, 2)} are ${formatFactor2(first.factor)} slower${where(first)} than in the thresholds run (median of ${String(first.keys)} ${noun(first.kind, first.keys)})`;
  const tail = rest.map(
    (e) =>
      ` and the other ${noun(e.kind, 2)} ${formatFactor2(e.factor)}${where(e)} (median of ${String(e.keys)} ${noun(e.kind, e.keys)})`,
  );
  return {
    code: 'EVAL_ENVIRONMENT_SLOW',
    message: `${head}${tail.join('')}: the whole environment or the whole application slowed down.`,
    hint: 'Check the load of the test environment and run again. A slowdown of the whole application looks the same; steps that wait for many requests can still be reported as slower.',
  };
}

/**
 * THRESHOLDS_LOW_SENSITIVITY (09-REQ-46): one warning per kind when more than
 * lowSensitivityShare of the keys with a baseline detect only a change of lowSensitivityFactor or
 * more because of their noise (not only minChangeMs, D-85), from ENV_FACTOR_MIN_KEYS keys of the
 * kind with a baseline (D-87). `sourcePasses` and `workers` are generated.sourcePasses and generated.workers of the
 * thresholds file (or of the thresholds run, 10-REQ-29). Since D-75 the hint starts from the load
 * of the environment: fewer workers with several, a quieter environment with 1; more passes only
 * for rarely called keys.
 */
export function lowSensitivityWarning(
  kind: Kind,
  counts: { withBaseline: number; lowSensitivity: number; lowSensitivityFast: number },
  sourcePasses: number | null,
  method: Pick<MethodSettings, 'lowSensitivityFactor' | 'lowSensitivityShare'>,
  workers: number | null = null,
): Issue | null {
  // Keys whose low sensitivity comes only from minChangeMs are not noisy (D-85).
  const { withBaseline } = counts;
  const lowSensitivity = counts.lowSensitivity - counts.lowSensitivityFast;
  // Below ENV_FACTOR_MIN_KEYS keys of the kind the share means little (D-87).
  if (
    withBaseline < ENV_FACTOR_MIN_KEYS[kind] ||
    !(lowSensitivity > method.lowSensitivityShare * withBaseline)
  ) {
    return null;
  }
  const many = noun(kind, 2);
  const now = sourcePasses === null ? '' : `, now ${String(sourcePasses)}`;
  const passes = `more passes (run.passes.thresholds${now}) help only ${many} called once or twice per pass.`;
  return {
    code: 'THRESHOLDS_LOW_SENSITIVITY',
    message: `${String(lowSensitivity)} of ${String(withBaseline)} ${noun(kind, withBaseline)} ${lowSensitivity === 1 ? 'detects' : 'detect'} only a slowdown of ${formatThresholdFactor(method.lowSensitivityFactor)} or more: their usual range in the thresholds run is wide (${many} called once per pass, or a noisy environment).`,
    hint:
      workers !== null && workers > 1
        ? `The thresholds run used ${String(workers)} workers in parallel: fewer workers load the test environment less and narrow the usual range. Lower workers in the Playwright config and derive the thresholds again; ${passes}`
        : `The thresholds run already used 1 worker, so the test environment itself is noisy or the ${many} are called rarely. Derive the thresholds on a quieter environment (a dedicated instance or a quieter time of day), or call these ${many} more often in the tests; ${passes}`,
  };
}
