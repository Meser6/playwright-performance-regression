// Quoted values that vary between runs or passes (06-REQ-40, D-83): step keys compared by their
// shape after rule K2, reported as a variant of STEPS_HIGH_CARDINALITY.
import { highCardinalityStepKeys } from './explosion.ts';
import { redactQuotedKey } from './sanitize.ts';

/** Fewest varying keys for the warning (06-REQ-40 point 4, P-13). */
export const QUOTED_VALUES_MIN_KEYS = 3;

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Test run (06-REQ-40 point 2): keys of the run without an entry whose shape without quotes equals
 * the shape of an entry not seen in this run (locked entries included). Sorted.
 */
export function varyingKeysOfTestRun(
  runKeys: readonly string[],
  entryKeys: readonly string[],
): string[] {
  const run = new Set(runKeys);
  const entries = new Set(entryKeys);
  const unseen = new Set(
    entryKeys.filter((key) => !run.has(key)).flatMap((key) => redactQuotedKey(key) ?? []),
  );
  return [...run]
    .filter((key) => !entries.has(key) && unseen.has(redactQuotedKey(key) ?? '\u0000'))
    .sort(compare);
}

/**
 * Thresholds run (06-REQ-40 point 3): keys with samples in only one pass whose shape without
 * quotes is shared with another such key. Sorted.
 */
export function varyingKeysOfThresholdsRun(singlePassKeys: readonly string[]): string[] {
  const byShape = new Map<string, string[]>();
  for (const key of new Set(singlePassKeys)) {
    const shape = redactQuotedKey(key);
    if (shape === null) continue;
    const keys = byShape.get(shape);
    if (keys === undefined) byShape.set(shape, [key]);
    else keys.push(key);
  }
  return [...byShape.values()]
    .filter((keys) => keys.length > 1)
    .flat()
    .sort(compare);
}

/** The keys and shapes of the warning, or null below QUOTED_VALUES_MIN_KEYS. */
export interface QuotedValues {
  /** Varying keys without those of the 06-REQ-26 groups, sorted. */
  keys: string[];
  /** Their distinct shapes without quotes, sorted. */
  shapes: string[];
}

/**
 * Varying keys of the warning (06-REQ-40 point 4): those in a 06-REQ-26 group of the run are left
 * out, so a key is not reported twice; null with fewer than QUOTED_VALUES_MIN_KEYS left.
 */
export function quotedValues(
  varying: readonly string[],
  runKeys: readonly string[],
): QuotedValues | null {
  const grouped = highCardinalityStepKeys(runKeys);
  const keys = varying.filter((key) => !grouped.has(key));
  if (keys.length < QUOTED_VALUES_MIN_KEYS) return null;
  const shapes = [...new Set(keys.flatMap((key) => redactQuotedKey(key) ?? []))].sort(compare);
  return { keys, shapes };
}
