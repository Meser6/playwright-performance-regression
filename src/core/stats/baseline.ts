// Baseline and per-key tolerance (08, chapter 8a; D-58, D-60): the thresholds run learns per key
// the center and the spread of pass medians; a test run compares the median of each pass with
// that center within a tolerance derived from the spread. Pure functions; ln and exp come from
// ./log.ts (08-REQ-27).
import { ceilTo, roundMs, roundRatio } from '../format/index.ts';
import { LOG_FLOOR_MS, exp, ln, logMs } from './log.ts';
import { percentile } from './percentile.ts';

/**
 * Fewest keys of a kind with a baseline in a pass for the environment factor to apply (P-13,
 * 08-REQ-55): steps need more, a suite with a few long steps moves them together (D-84).
 */
export const ENV_FACTOR_MIN_KEYS: Readonly<Record<'api' | 'step', number>> = { api: 5, step: 20 };
/** Pass medians kept in a thresholds file entry (P-13, 02-REQ-45). */
export const MAX_PASS_MEDIANS = 20;
/** Gap between neighbouring pass medians that starts a new group (P-13, 08-REQ-57, 08-REQ-60). */
export const MODE_GAP_FACTOR = 1.5;
/** Fewest passes of a key for its spread to count in the typical spread (08-REQ-52). */
const TYPICAL_MIN_PASSES = 3;

/**
 * thresholds.method after thresholds.preset (10-REQ-23): internal options (03-REQ-33, D-63).
 * Working values from F4-pre, calibrated in F4.
 */
export interface MethodSettings {
  /** strict 3.5, normal 4, loose 5 (08-REQ-54). */
  z: number;
  /** Lower bound of the relative change, 1.1 (08-REQ-54). */
  minChangeFactor: number;
  /** Lower bound of the change in ms, 50 (08-REQ-56). */
  minChangeMs: number;
  /** ν of the shrunk spread, 4 (08-REQ-53). */
  shrinkWeight: number;
  /** Class boundary frequent / rare in samples per pass, 3 (08-REQ-50). */
  frequentMinSamplesPerPass: number;
  /** Typical spread without keys to learn it from, 0.2 (08-REQ-52). */
  fallbackSpread: number;
  /** Spread of an approximate baseline from a 1.x file, 0.1 (08-REQ-59, D-62). */
  approximateSpread: number;
  /** Environment guard and banner, 1.25 (09-REQ-45, 09-REQ-69). */
  environmentWarnFactor: number;
  /** Low sensitivity: MDC at or above this factor, 2 (09-REQ-46). */
  lowSensitivityFactor: number;
  /** Low sensitivity warning above this share of keys, 0.5 (09-REQ-46). */
  lowSensitivityShare: number;
  /** Confirmation passes of a test run, 2 (09-REQ-49). */
  confirmationPasses: number;
  /** Cold-sample guard, absolute limits without confirmation, errors and nonSuccess, 5. */
  minSamples: number;
}

/** Element of the per-pass data of a key (08-REQ-48): evaluated samples and their median. */
export interface PassData {
  pass: number;
  n: number;
  median: number;
}

/** Baseline of one key (08-REQ-50, 08-REQ-51); passMedians holds all K values. */
export interface KeyBaseline {
  center: number;
  passMedians: number[];
  seenInPasses: number;
  samples: number;
  class: 'frequent' | 'rare';
  spread: number | null;
}

/** Typical spread s0 of one class with the number of keys it comes from (08-REQ-52). */
export interface TypicalSpread {
  value: number;
  keys: number;
}

export type BaselineClass = KeyBaseline['class'];

/** Two decimal places: MDC, ratios and the environment factor in the report. */
function round2(x: number): number {
  return Math.round(x * 100) / 100 + 0;
}

/**
 * Baseline of a key from its per-pass data (08-REQ-50, 08-REQ-51). `pooledSorted` are the
 * evaluated samples of all passes (retained ones, 08-REQ-12), ascending. Null without any
 * evaluated sample. The spread sums in pass order, over all K medians.
 */
export function keyBaseline(
  perPass: readonly PassData[],
  pooledSorted: readonly number[],
  method: Pick<MethodSettings, 'frequentMinSamplesPerPass'>,
): KeyBaseline | null {
  const passes = perPass.filter((p) => p.n >= 1);
  const center = percentile(pooledSorted, 50);
  if (passes.length === 0 || center === null) return null;
  const k = passes.length;
  let samples = 0;
  for (const p of passes) samples += p.n;
  let spread: number | null = null;
  if (k >= 2) {
    const logs = passes.map((p) => logMs(p.median));
    let sum = 0;
    for (const v of logs) sum = sum + v;
    const mean = sum / k;
    let squares = 0;
    for (const v of logs) squares = squares + (v - mean) * (v - mean);
    spread = roundRatio(Math.sqrt(squares / (k - 1)));
  }
  return {
    center: roundMs(center),
    passMedians: passes.map((p) => p.median),
    seenInPasses: k,
    samples,
    class: samples >= method.frequentMinSamplesPerPass * k ? 'frequent' : 'rare',
    spread,
  };
}

/**
 * Typical spread s0 of one kind and class (08-REQ-52): p50 of the spreads of keys seen in at
 * least 3 passes, or `fallback` with keys 0.
 */
export function typicalSpread(
  keys: readonly { spread: number | null; seenInPasses: number }[],
  fallback: number,
): TypicalSpread {
  const values = keys
    .filter((k) => k.seenInPasses >= TYPICAL_MIN_PASSES && k.spread !== null)
    .map((k) => k.spread ?? 0)
    .sort((a, b) => a - b);
  const value = percentile(values, 50);
  return value === null
    ? { value: fallback, keys: 0 }
    : { value: roundRatio(value), keys: values.length };
}

/**
 * Shrunk spread s′ (08-REQ-53): the key's spread pulled towards the typical spread s0 of its
 * class with weight ν; s′ = s0 at K = 1 (spread null).
 */
export function shrunkSpread(
  spread: number | null,
  seenInPasses: number,
  s0: number,
  nu: number,
): number {
  const dof = spread === null ? 0 : seenInPasses - 1;
  const s = spread ?? 0;
  return roundRatio(Math.sqrt((dof * s * s + nu * s0 * s0) / (dof + nu)));
}

/**
 * Tolerance threshold t in log scale, the minimum detectable change exp(t) (2 decimals) and the
 * usual range ±p % (08-REQ-53, 08-REQ-54).
 */
export function tolerance(
  shrunk: number,
  seenInPasses: number,
  method: Pick<MethodSettings, 'z' | 'minChangeFactor'>,
): { threshold: number; minDetectableChange: number; usualRangePct: number } {
  const threshold = roundRatio(
    Math.max(ln(method.minChangeFactor), method.z * shrunk * Math.sqrt(1 + 1 / seenInPasses)),
  );
  return {
    threshold,
    minDetectableChange: round2(exp(threshold)),
    usualRangePct: Math.round((exp(shrunk) - 1) * 100),
  };
}

/** Tolerance of an approximate baseline from a 1.x file (08-REQ-59, D-62). */
export function approximateTolerance(
  method: Pick<MethodSettings, 'z' | 'minChangeFactor' | 'approximateSpread'>,
): { threshold: number; minDetectableChange: number } {
  const threshold = roundRatio(
    Math.max(ln(method.minChangeFactor), method.z * method.approximateSpread),
  );
  return { threshold, minDetectableChange: round2(exp(threshold)) };
}

/** Groups of the pass medians of a step entry (08-REQ-60, D-76). */
export interface PassModes {
  /** Number of groups, at least 2. */
  groups: number;
  /** p50 of the lowest group, 0.1 ms. */
  low: number;
  /** p50 of the highest group, 0.1 ms. */
  high: number;
  /** The slowest pass median. */
  max: number;
}

/**
 * Groups of the pass medians of an entry (08-REQ-60): sorted ascending, a value starts a new group
 * when it is at least MODE_GAP_FACTOR times the previous one (floored at LOG_FLOOR_MS) and at least
 * `minChangeMs` above it. Several modes when there are at least 2 groups and at least 2 values lie
 * outside the largest one; null otherwise (one group, or one outlying pass). Only the first
 * MAX_PASS_MEDIANS values count, as in a thresholds file (02-REQ-45).
 */
export function passModes(passMedians: readonly number[], minChangeMs: number): PassModes | null {
  const values = passMedians.slice(0, MAX_PASS_MEDIANS).sort((a, b) => a - b);
  const groups: number[][] = [];
  let previous: number | null = null;
  for (const v of values) {
    const current = groups[groups.length - 1];
    const gap =
      previous !== null &&
      v >= MODE_GAP_FACTOR * Math.max(previous, LOG_FLOOR_MS) &&
      v - previous >= minChangeMs;
    if (current === undefined || gap) groups.push([v]);
    else current.push(v);
    previous = v;
  }
  const largest = Math.max(0, ...groups.map((g) => g.length));
  const first = groups[0];
  const last = groups[groups.length - 1];
  if (groups.length < 2 || largest > values.length - 2 || first === undefined || last === undefined)
    return null;
  return {
    groups: groups.length,
    low: roundMs(percentile(first, 50) ?? 0),
    high: roundMs(percentile(last, 50) ?? 0),
    max: last[last.length - 1] ?? 0,
  };
}

/**
 * Tolerance threshold of an entry with several modes (08-REQ-60):
 * t_m = max(t, L(max) − L(c) + ln(minChangeFactor)), 4 decimals; `threshold` when modes is null.
 */
export function modesThreshold(
  threshold: number,
  center: number,
  modes: PassModes | null,
  method: Pick<MethodSettings, 'minChangeFactor'>,
): number {
  if (modes === null) return threshold;
  return roundRatio(
    Math.max(threshold, logMs(modes.max) - logMs(center) + ln(method.minChangeFactor)),
  );
}

/** Relative minimum detectable change exp(t), 2 decimals (09-REQ-46): the noise of a key. */
export function minDetectableChange(threshold: number): number {
  return round2(exp(threshold));
}

/**
 * Minimum detectable change of a key (08-REQ-54, D-85): L_eff / c at F = 1, i.e.
 * max(exp(t), 1 + minChangeMs / max(c, LOG_FLOOR_MS)), 2 decimals.
 */
export function detectableChange(threshold: number, center: number, minChangeMs: number): number {
  return round2(Math.max(exp(threshold), 1 + minChangeMs / Math.max(center, LOG_FLOOR_MS)));
}

/** Environment factor of one kind in one pass (08-REQ-55). */
export interface EnvironmentFactorValue {
  /** Keys with a baseline and an evaluated sample in the pass. */
  keys: number;
  /** p50 of L(m) − L(c) before clamping, 4 decimals; null without keys. */
  medianLogRatio: number | null;
  /** ln F, 4 decimals; the computations use exp of this value. */
  logFactor: number;
  /** F, 2 decimals (report). */
  factor: number;
  /** keys ≥ ENV_FACTOR_MIN_KEYS of the kind. */
  applied: boolean;
}

/**
 * Environment factor F (08-REQ-55): median of the log ratios pass median / center over the keys
 * of a kind with a baseline, clamped at 0 from below, applied from ENV_FACTOR_MIN_KEYS keys of
 * the kind.
 */
export function environmentFactor(
  pairs: readonly { median: number; center: number }[],
  kind: 'api' | 'step',
): EnvironmentFactorValue {
  const d = pairs.map((p) => logMs(p.median) - logMs(p.center)).sort((a, b) => a - b);
  const median = percentile(d, 50);
  const applied = pairs.length >= ENV_FACTOR_MIN_KEYS[kind];
  const logFactor = applied && median !== null ? roundRatio(Math.max(0, median)) : 0;
  return {
    keys: pairs.length,
    medianLogRatio: median === null ? null : roundRatio(median),
    logFactor,
    factor: round2(exp(logFactor)),
    applied,
  };
}

/** Result of passExceedance (08-REQ-56). */
export interface PassExceedance {
  /** L_eff, rounded up to 0.1 ms. */
  limit: number;
  /** m > L_eff. */
  exceeded: boolean;
  /** m′ = m / F, 0.1 ms. */
  normalized: number;
  /** m / c, 2 decimals. */
  ratio: number;
  /** m′ / c, 2 decimals. */
  normalizedRatio: number;
  /** d = L(m) − lnF − L(c), 4 decimals. */
  logRatio: number;
  /** m′ − c, 0.1 ms. */
  deltaMs: number;
}

/**
 * Effective limit L_eff = F · max(c · exp(t), c + minChangeMs) and the exceedance of one pass
 * median m (08-REQ-56); the decision is the strict comparison in ms (09-REQ-08).
 */
export function passExceedance(
  median: number,
  center: number,
  threshold: number,
  logFactor: number,
  minChangeMs: number,
): PassExceedance {
  const f = exp(logFactor);
  const limit = ceilTo(f * Math.max(center * exp(threshold), center + minChangeMs), 1);
  const normalized = roundMs(median / f);
  return {
    limit,
    exceeded: median > limit,
    normalized,
    // Divided by max(c, LOG_FLOOR_MS) like L(x): a center of 0 ms gives no NaN (08-REQ-56).
    ratio: round2(median / Math.max(center, LOG_FLOOR_MS)),
    normalizedRatio: round2(normalized / Math.max(center, LOG_FLOOR_MS)),
    logRatio: roundRatio(logMs(median) - logFactor - logMs(center)),
    deltaMs: roundMs(normalized - center),
  };
}

/** Per-pass data of one key as the aggregator hands it over (08-REQ-48, 08-REQ-50). */
export interface KeyPasses {
  perPass: PassData[];
  /** Evaluated samples of all passes (retained), ascending, ms. */
  pooled: number[];
}

/**
 * Baselines of all keys of one kind in a thresholds run with the typical spread per class
 * (08-REQ-50…52; 10, chapter 5.2). Keys without an evaluated sample get no baseline. Writing
 * them to the thresholds file is the generator's part (02-REQ-45).
 */
export function kindBaselines(
  keys: Readonly<Record<string, KeyPasses>>,
  method: Pick<MethodSettings, 'frequentMinSamplesPerPass' | 'fallbackSpread'>,
): { baselines: Record<string, KeyBaseline>; typicalSpread: Record<BaselineClass, TypicalSpread> } {
  const baselines: Record<string, KeyBaseline> = {};
  for (const key of Object.keys(keys).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const data = keys[key];
    const baseline = data === undefined ? null : keyBaseline(data.perPass, data.pooled, method);
    if (baseline !== null) baselines[key] = baseline;
  }
  const all = Object.values(baselines);
  const of = (cls: BaselineClass): TypicalSpread =>
    typicalSpread(
      all.filter((b) => b.class === cls),
      method.fallbackSpread,
    );
  return { baselines, typicalSpread: { frequent: of('frequent'), rare: of('rare') } };
}
