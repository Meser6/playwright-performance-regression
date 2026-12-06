// Helpers on thresholds file entries shared by the derivation and the diff (10, chapters 6, 9).
import type { ResolvedConfig } from '../config/index.ts';
import type { MethodSettings, PassModes, TypicalSpread } from '../stats/index.ts';
import {
  minDetectableChange,
  modesThreshold,
  passExceedance,
  passModes,
  shrunkSpread,
  tolerance,
} from '../stats/index.ts';
import type { Baseline, Kind, ThresholdsEntry } from '../types/index.ts';
import type { EntryLimits, LimitName, TypicalSpreads } from './types.ts';

/** An entry with a measured baseline: written by the generator (10-REQ-08, 10-REQ-27). */
export function hasBaseline(entry: ThresholdsEntry): entry is ThresholdsEntry & {
  baseline: Baseline;
} {
  return entry.baseline !== undefined && !('approximate' in entry.baseline);
}

/** An entry with an approximate baseline from a 1.x file (02-REQ-45, 10-REQ-34). */
export function hasApproximateBaseline(entry: ThresholdsEntry): boolean {
  return entry.baseline !== undefined && 'approximate' in entry.baseline;
}

/** Typical spread s0 of a baseline's class in a file version; the fallback without one. */
function classSpread(
  baseline: Baseline,
  typical: TypicalSpreads | null,
  method: Pick<MethodSettings, 'fallbackSpread'>,
): number {
  return typical?.[baseline.class].value ?? method.fallbackSpread;
}

/** Shrunk spread s′ of a baseline with the typical spread of a file version (08-REQ-53). */
export function baselineShrunkSpread(
  baseline: Baseline,
  typical: TypicalSpreads | null,
  method: Pick<MethodSettings, 'fallbackSpread' | 'shrinkWeight'>,
): number {
  return shrunkSpread(
    baseline.spread,
    baseline.seenInPasses,
    classSpread(baseline, typical, method),
    method.shrinkWeight,
  );
}

/**
 * Usual range ±p %, tolerance threshold and minimum detectable change of a baseline (08-REQ-53,
 * 08-REQ-54); a step baseline with several groups of pass medians has the threshold t_m and its
 * groups (08-REQ-60, D-76).
 */
export function baselineTolerance(
  baseline: Baseline,
  typical: TypicalSpreads | null,
  method: MethodSettings,
  kind: Kind,
): {
  usualRangePct: number;
  threshold: number;
  minDetectableChange: number;
  modes: PassModes | null;
} {
  const shrunk = baselineShrunkSpread(baseline, typical, method);
  const t = tolerance(shrunk, baseline.seenInPasses, method);
  const modes = kind === 'step' ? passModes(baseline.passMedians, method.minChangeMs) : null;
  if (modes === null) return { ...t, modes };
  const threshold = modesThreshold(t.threshold, baseline.center, modes, method);
  return {
    usualRangePct: t.usualRangePct,
    threshold,
    minDetectableChange: minDetectableChange(threshold),
    modes,
  };
}

/** A step entry with several groups of pass medians (10-REQ-36). */
export interface MultimodalEntry {
  key: string;
  passMedians: number[];
  modes: PassModes;
  /** L_eff at F = 1 with t_m (08-REQ-56, 08-REQ-60), ms. */
  limit: number;
}

/**
 * Entries of a written step file with several groups of pass medians (10-REQ-36, 08-REQ-60): a
 * measured baseline, not locked, key seen in the run; in key order (UTF-16 code units).
 */
export function multimodalEntries(
  entries: Readonly<Record<string, ThresholdsEntry>>,
  seen: Readonly<Record<string, unknown>>,
  typical: TypicalSpreads | null,
  method: MethodSettings,
): MultimodalEntry[] {
  const list: MultimodalEntry[] = [];
  for (const key of Object.keys(entries).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const entry = entries[key];
    if (entry === undefined || entry.locked === true || !hasBaseline(entry)) continue;
    if (!Object.hasOwn(seen, key)) continue;
    const b = entry.baseline;
    const { threshold, modes } = baselineTolerance(b, typical, method, 'step');
    if (modes === null) continue;
    const { limit } = passExceedance(0, b.center, threshold, 0, method.minChangeMs);
    list.push({ key, passMedians: [...b.passMedians], modes, limit });
  }
  return list;
}

/**
 * The values of an entry the diff compares (DIFF_LIMIT_NAMES, 10-REQ-17): the center, the usual
 * range from the typical spread of the file version, the error limits; a missing one is null.
 */
export function limitsOf(
  entry: ThresholdsEntry,
  typical: TypicalSpreads | null,
  method: MethodSettings,
): EntryLimits {
  const baseline = entry.baseline;
  return {
    center: baseline?.center ?? null,
    // An approximate baseline has no usual range (08-REQ-59); the range does not depend on the kind.
    range: hasBaseline(entry)
      ? baselineTolerance(entry.baseline, typical, method, 'api').usualRangePct
      : null,
    maxErrorRate: entry.maxErrorRate ?? null,
    maxNonSuccessRate: entry.maxNonSuccessRate ?? null,
  };
}

// a ≤ b on values snapped to 1e-6, so that float noise such as 0.947 − 0.937 =
// 0.010000000000000009 compares as 0.01 (the snapping of 02-REQ-08).
function atMost(a: number, b: number): boolean {
  return Math.round(a * 1e6) <= Math.round(b * 1e6);
}

/** |b − a| ≤ allowed, snapped to 1e-6. */
export function within(a: number, b: number, allowed: number): boolean {
  return atMost(Math.abs(b - a), allowed);
}

/**
 * Hysteresis of 10-REQ-18 on the values of the entries: the center within
 * thresholds.hysteresis.relative of the old one, the shrunk spreads of both versions (with the
 * typical spread of the new file) within `spreadRelative` of the old one, the same class, and the
 * error limits within thresholds.hysteresis.ratio. maxNonSuccessRate is compared only when both
 * versions have it: an entry written before 1.1.0 lacks it (10-REQ-27). Self-consistency of the
 * old entry is the caller's part.
 */
export function withinHysteresis(
  before: ThresholdsEntry & { baseline: Baseline },
  after: ThresholdsEntry & { baseline: Baseline },
  typical: TypicalSpreads,
  method: MethodSettings,
  hysteresis: ResolvedConfig['thresholds']['hysteresis'] & { spread: number },
): boolean {
  const a = before.baseline;
  const b = after.baseline;
  if (a.class !== b.class) return false;
  if (!within(a.center, b.center, hysteresis.relative * a.center)) return false;
  const sa = baselineShrunkSpread(a, typical, method);
  const sb = baselineShrunkSpread(b, typical, method);
  if (!within(sa, sb, hysteresis.spread * sa)) return false;
  const rates = ['maxErrorRate', 'maxNonSuccessRate'] as const;
  return rates.every((name) => {
    const x = before[name];
    const y = after[name];
    if (x === undefined || y === undefined) return name === 'maxNonSuccessRate';
    return within(x, y, hysteresis.ratio);
  });
}

/**
 * Hysteresis of the typical spread of one class (10-REQ-28): the old value stays when the new
 * one differs by at most `relative` × old and both have keys, or both have none.
 */
export function keepClassSpread(
  before: TypicalSpread,
  after: TypicalSpread,
  relative: number,
): boolean {
  if (before.keys > 0 !== after.keys > 0) return false;
  return within(before.value, after.value, relative * before.value);
}

/** Direction of a change of one value (10-REQ-17): higher is looser; null for no change. */
export function changeDirection(
  before: number | null,
  after: number | null,
): 'looser' | 'stricter' | null {
  if (before === after) return null;
  if (after === null) return 'looser';
  if (before === null) return 'stricter';
  return after > before ? 'looser' : 'stricter';
}

/**
 * The center grew by more than thresholds.loosenWarnRelative of its old value in one derivation
 * (10-REQ-20).
 */
export function grewMuch(
  limit: LimitName,
  before: number | null,
  after: number | null,
  loosenWarnRelative: number,
): boolean {
  if (limit !== 'center' || before === null || after === null) return false;
  return !atMost(after - before, loosenWarnRelative * before);
}

/** The center of the entry grew much (10-REQ-20). */
export function loosenedMuch(
  before: ThresholdsEntry,
  after: ThresholdsEntry,
  loosenWarnRelative: number,
): boolean {
  return grewMuch(
    'center',
    before.baseline?.center ?? null,
    after.baseline?.center ?? null,
    loosenWarnRelative,
  );
}
