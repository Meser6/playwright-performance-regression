// Formulas of a derived entry (10, chapter 5): the baseline of the key and the limits of the rules
// errors and nonSuccess, from the inputs of 10-REQ-01.
import type { ResolvedConfig } from '../config/index.ts';
import { ceilTo } from '../format/index.ts';
import type { KeyBaseline, KeyPasses, MethodSettings } from '../stats/index.ts';
import { MAX_PASS_MEDIANS, wilsonBounds } from '../stats/index.ts';
import type { AggregateStats, Baseline, Derivation, Kind } from '../types/index.ts';
import { ERR_SELF_GAP } from './constants.ts';
import type { GeneratedEntry } from './types.ts';

type DeriveConfig = Pick<ResolvedConfig, 'checks' | 'thresholds'>;

/**
 * The key has an evaluated sample in at least one pass of the thresholds run (K ≥ 1, 10-REQ-02):
 * it gets a baseline.
 */
export function isDerivable(stats: AggregateStats): boolean {
  return stats.perPass.some((p) => p.n >= 1);
}

/** Per-pass data and the pooled evaluated samples of an aggregate (10-REQ-01, 08-REQ-50). */
export function keyPassesOf(stats: AggregateStats): KeyPasses {
  return {
    perPass: stats.perPass.filter((p) => p.n >= 1).map((p) => ({ ...p })),
    pooled: [...stats.samples.durations].sort((a, b) => a - b),
  };
}

/** generated.derivation: the settings the derivation used for this kind (10-REQ-11). */
export function derivationSettings(
  cfg: DeriveConfig,
  kind: Kind,
  method: Pick<MethodSettings, 'frequentMinSamplesPerPass' | 'fallbackSpread'>,
): Derivation {
  const { errors, nonSuccess } = cfg.checks;
  return structuredClone({
    preset: cfg.thresholds.preset,
    frequentMinSamplesPerPass: method.frequentMinSamplesPerPass,
    fallbackSpread: method.fallbackSpread,
    margins: {
      errors: errors.margin,
      // Endpoint files only: steps have no nonSuccess limit (10-REQ-25).
      ...(kind === 'api' ? { nonSuccess: nonSuccess.margin } : {}),
    },
  });
}

/** min(1, max(r × factor + add, min, rLow + ERR_SELF_GAP)) rounded up (10, chapter 5). */
function rateLimit(
  k: number,
  bigN: number,
  margin: ResolvedConfig['checks']['errors']['margin'],
): number {
  const r = bigN === 0 ? 0 : k / bigN;
  const low = wilsonBounds(k, bigN)?.lower ?? 0;
  return ceilTo(
    Math.min(1, Math.max(r * margin.factor + margin.add, margin.min, low + ERR_SELF_GAP)),
    3,
  );
}

/** The baseline of a key as the file holds it: the first MAX_PASS_MEDIANS pass medians (02-REQ-45). */
export function fileBaseline(baseline: KeyBaseline): Baseline {
  return {
    center: baseline.center,
    passMedians: baseline.passMedians.slice(0, MAX_PASS_MEDIANS) as Baseline['passMedians'],
    seenInPasses: baseline.seenInPasses,
    samples: baseline.samples,
    class: baseline.class,
    spread: baseline.spread,
  };
}

/**
 * Derived entry of one key (10, chapter 5): its baseline (computed for all keys of the kind
 * first, 10-REQ-03), maxErrorRate and, for endpoint keys, maxNonSuccessRate (10-REQ-25). Pure.
 */
export function deriveEntry(
  baseline: KeyBaseline,
  stats: AggregateStats,
  kind: Kind,
  cfg: DeriveConfig,
): GeneratedEntry {
  // Errors: e = errorCount / N with N = count (10-REQ-01).
  const bigN = stats.count;
  const entry: GeneratedEntry = {
    baseline: fileBaseline(baseline),
    maxErrorRate: rateLimit(stats.errorCount, bigN, cfg.checks.errors.margin),
  };
  // Endpoint keys: u = nonSuccessCount / N (10-REQ-25).
  if (kind === 'api' && stats.nonSuccessCount !== null) {
    entry.maxNonSuccessRate = rateLimit(stats.nonSuccessCount, bigN, cfg.checks.nonSuccess.margin);
  }
  return entry;
}
