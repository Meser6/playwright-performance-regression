// The changes of the thresholds files in plain language (10-REQ-35, D-64): one sentence per file and
// the text of one change. thresholds-diff.md keeps the category counters (10-REQ-16).
import { LISTED_CATEGORIES } from '../types/index.ts';
import type { KeyDiff, ThresholdsDiff } from '../types/index.ts';
import { ms, noun, pct } from './text.ts';

/** Change of the usual time of a key that is in both versions of the file. */
function centerChange(diff: KeyDiff): number {
  const change = diff.changes.find((c) => c.limit === 'center');
  return change === undefined ? 0 : (change.after ?? 0) - (change.before ?? 0);
}

const CHANGED: ReadonlySet<KeyDiff['category']> = new Set(['loosened', 'tightened', 'mixed']);

/** `Thresholds file <path> (updated)` without the label, e.g. "pw-perf-thresholds.json (new)". */
export function diffFileText(diff: ThresholdsDiff, path: string): string {
  return `${path} (${diffFileStatus(diff)})`;
}

/** "new", "updated", "unchanged" or "not written". */
export function diffFileStatus(diff: Pick<ThresholdsDiff, 'fileStatus'>): string {
  const status = { created: 'new', 'not-written': 'not written' } as Record<string, string>;
  return status[diff.fileStatus] ?? diff.fileStatus;
}

/** `2 endpoints slower, 2 faster, 3 new — review the diff before you commit.` (10-REQ-35). */
export function diffSentence(diff: ThresholdsDiff, temporary: boolean): string {
  const c = diff.counts;
  const changed = diff.keys.filter((k) => CHANGED.has(k.category)).map(centerChange);
  const created = diff.fileStatus === 'created';
  const parts: [number, string][] = created
    ? [[c.added, `with ${c.added === 1 ? 'its' : 'their'} usual time`]]
    : [
        [c.migrated, 'migrated from 1.x'],
        [changed.filter((d) => d > 0).length, 'slower'],
        [changed.filter((d) => d < 0).length, 'faster'],
        [changed.filter((d) => d === 0).length, 'changed'],
        [c.added, 'new'],
      ];
  parts.push(
    [c.removed, 'removed'],
    [c.unchanged, 'unchanged'],
    [c.locked, 'locked'],
    [c.unseen, 'not seen in this run'],
    [c.skipped, 'not measured'],
  );
  const shown = parts
    .filter(([n]) => n > 0)
    .map(([n, text], i) => `${String(n)} ${i === 0 ? `${noun(diff.kind, n)} ` : ''}${text}`);
  const end = temporary
    ? 'temporary, nothing to commit'
    : created
      ? 'commit it'
      : diff.fileStatus === 'updated'
        ? 'review the diff before you commit'
        : 'nothing to commit';
  return `${shown.length === 0 ? 'no entries' : shown.join(', ')} — ${end}.`;
}

/** " (muted until 2026-12-31)" after the text of a change; "" when not muted. */
export function mutedSuffix(k: Pick<KeyDiff, 'muted'>): string {
  return k.muted !== undefined && !k.muted.expired ? ` (muted until ${k.muted.until})` : '';
}

/** Listed changes, the most important first: large ones, by the change of the center, then by key. */
export function sortedChanges(diff: ThresholdsDiff): KeyDiff[] {
  const rank = (k: KeyDiff): number =>
    k.changes.some((c) => c.large === true) ? 0 : CHANGED.has(k.category) ? 1 : 2;
  // |ln(after / before)| orders like max(r, 1 / r), without the logarithm.
  const size = (k: KeyDiff): number => {
    const before = Math.max(1, k.usual?.before?.center ?? 1);
    const after = Math.max(1, k.usual?.after?.center ?? 1);
    return CHANGED.has(k.category) ? Math.max(after / before, before / after) : 0;
  };
  return diff.keys
    .filter((k) => LISTED_CATEGORIES.has(k.category))
    .sort(
      (a, b) =>
        rank(a) - rank(b) || size(b) - size(a) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
}

/** "300 → 520 ms", or "300 ms" when the shown value is the same. */
function step(before: number, after: number): string {
  return Math.round(before) === Math.round(after)
    ? ms(after)
    : `${String(Math.round(before))} → ${ms(after)}`;
}

const RATES = {
  maxErrorRate: 'failing responses',
  maxNonSuccessRate: 'unsuccessful responses',
} as const;

/**
 * Text of one change (10-REQ-35): `usually 300 → 520 ms (×1.73), limit 345 → 640 ms`, `new: usually
 * 280 ms, limit 330 ms` or `removed (was usually 410 ms)`; changed error limits after "; ".
 */
export function diffChange(kind: ThresholdsDiff['kind'], diff: KeyDiff): string {
  const before = diff.usual?.before ?? null;
  const after = diff.usual?.after ?? null;
  if (diff.category === 'removed') {
    return before === null ? 'removed' : `removed (was usually ${ms(before.center)})`;
  }
  const parts: string[] = [];
  if (diff.category === 'added') {
    parts.push(
      after === null ? 'new' : `new: usually ${ms(after.center)}, limit ${ms(after.limit)}`,
    );
  } else if (before !== null && after !== null) {
    const ratio =
      centerChange(diff) === 0 || before.center === 0
        ? ''
        : ` (×${(after.center / before.center).toFixed(2)})`;
    parts.push(
      `usually ${step(before.center, after.center)}${ratio}, limit ${step(before.limit, after.limit)}`,
    );
  }
  for (const c of diff.changes) {
    if (c.limit !== 'maxErrorRate' && c.limit !== 'maxNonSuccessRate') continue;
    if (c.before === null || c.after === null) continue;
    const what = kind === 'step' ? 'failed runs' : RATES[c.limit];
    parts.push(`${what} allowed up to ${pct(c.before)} → ${pct(c.after)}`);
  }
  return parts.join('; ');
}
