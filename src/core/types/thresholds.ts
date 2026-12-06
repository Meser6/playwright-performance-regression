// Types of the thresholds derivation and the diff report (10, chapter 10), with the display
// names of the limits shared by the console and the Markdown diff (10, chapter 9.1).
import type {
  MeasuredBaseline as Baseline,
  ClassSpread,
  Entry as ThresholdsEntry,
  Issue,
  ThresholdsFile,
} from './generated/formats.ts';

type Kind = 'api' | 'step';

/**
 * Values of an entry compared by the diff (10-REQ-17): the center of the baseline, the usual
 * range ±p % (from the typical spread of the file version) and the error limits. Up to 1.1.x the
 * seven time and ratio limits.
 */
export type LimitName = 'center' | 'range' | 'maxErrorRate' | 'maxNonSuccessRate';

/** Values listed in the diff, in display order (10-REQ-17, 10-REQ-25). */
export const DIFF_LIMIT_NAMES: readonly LimitName[] = [
  'center',
  'range',
  'maxErrorRate',
  'maxNonSuccessRate',
];

/** Values of an entry in the diff; a missing one is null. */
export type EntryLimits = Record<LimitName, number | null>;

/** An entry as the generator writes it (02-REQ-21, 02-REQ-45): with a baseline. */
export type GeneratedEntry = ThresholdsEntry & { baseline: Baseline; maxErrorRate: number };

export interface DeriveOptions {
  /** Current environment label, after the --env flag. */
  env: string | null;
  /** PW_PERF_PRUNE=1: remove unlocked entries of keys not seen in the run (10-REQ-10). */
  prune: boolean;
  /** Version of this package, written to generated.tool. */
  toolVersion: string;
  /**
   * Tests that passed in pass 1 and failed in a later pass of the thresholds run, whose samples of
   * those passes are not in the baseline (08-REQ-48, 10-REQ-15); default none.
   */
  failedInLaterPasses?: readonly { file: string; title: string }[];
}

export interface DerivedFile {
  kind: Kind;
  /** null: this kind is not written (10-REQ-14). */
  content: ThresholdsFile | null;
  /** The file must be written (10-REQ-12). When false, content is the existing file unchanged. */
  changed: boolean;
}

export interface DerivedThresholds {
  /** In kind order (api first). */
  files: DerivedFile[];
  warnings: Issue[];
}

export type DiffCategory =
  | 'migrated'
  | 'added'
  | 'removed'
  | 'loosened'
  | 'tightened'
  | 'mixed'
  | 'unchanged'
  | 'locked'
  | 'unseen'
  | 'skipped';

/** Category order of the counters and the change list (10, chapter 9.1). */
export const DIFF_CATEGORIES: readonly DiffCategory[] = [
  'migrated',
  'added',
  'removed',
  'loosened',
  'tightened',
  'mixed',
  'unchanged',
  'locked',
  'unseen',
  'skipped',
];

export interface LimitChange {
  limit: LimitName;
  before: number | null;
  after: number | null;
  direction: 'looser' | 'stricter';
  /** 10-REQ-20: median/percentile/p99 grew by more than thresholds.loosenWarnRelative. */
  large?: true;
}

/** Center of the baseline and L(F = 1) of 08-REQ-56, in ms. */
export interface UsualTime {
  center: number;
  limit: number;
}

export interface KeyDiff {
  key: string;
  category: DiffCategory;
  /** Empty unless loosened / tightened / mixed. */
  changes: LimitChange[];
  /**
   * Limits of the added entry (added) or of the removed entry (removed), so the diff can show
   * them; absent for the other categories.
   */
  limits?: EntryLimits;
  /**
   * Usual time and alarm limit at environment factor 1 before and after, for the listed
   * categories (10-REQ-35); null on a side without a measured usual time.
   */
  usual?: { before: UsualTime | null; after: UsualTime | null };
  /** Locked because the entry is incomplete (10-REQ-08). */
  incomplete?: true;
  /** Unchanged because of 10-REQ-18. */
  withinHysteresis?: true;
  /** Kept entry that got maxNonSuccessRate or source from this run (10-REQ-27). */
  newFields?: true;
  /** 10-REQ-21: muting of the entry; expired relative to the source report's startedAt. */
  muted?: { until: string; expired: boolean };
  /** Skipped keys of the run: why no entry was derived (10, chapter 9.1, 10-D-21). */
  samples?: SkippedSamples;
  /**
   * 10-REQ-33: migrated — the 1.x median limit and the approximate center (null: not invertible)
   * with the new values; unseen — the form a 1.x entry is kept in.
   */
  legacy?: {
    median: number | null;
    approximateCenter: number | null;
    kept?: 'approximate' | 'maxMedian';
    /** Migrated: the new center, its usual range ±p % and limit at factor 1 (10-REQ-33). */
    after?: { center: number; range: number; limit: number };
  };
}

/** Migration of a 1.x file, or of the approximate entries of a version 4 file (10-REQ-33). */
export interface ThresholdsMigration {
  /** null: a version 4 file with approximate entries (10-REQ-34). */
  fromSchemaVersion: number | null;
  migrated: number;
  /** Row 1 of 10-REQ-31: locked or hand-written entries keep the 1.x median limit. */
  absolute: number;
  /** Row 2 of 10-REQ-31. */
  noMedianLimit: number;
  /** Row 4 entries (or approximate version 4 entries) of keys not seen in the run. */
  keptApproximate: number;
  /** Row 5 entries of keys not seen in the run. */
  keptMaxMedian: number;
  /** 1.x file only: measured on 1 worker. */
  workers: { before: 1; after: number } | null;
}

export interface SkippedSamples {
  /** Successful samples of the key. */
  success: number;
  /** All samples of the key. */
  count: number;
  /** Samples per status. */
  statuses: Record<string, number>;
}

/** Statuses shown in the reason of a skipped key. */
const SKIPPED_STATUSES = 3;

/**
 * Why a key was skipped (10, chapter 9.1, 10-REQ-02): a key without an evaluated sample, with
 * the statuses of its samples: `no successful responses (5 × 404)`.
 */
export function skippedReasonText(kind: Kind, samples: SkippedSamples): string {
  const unit = kind === 'step' ? 'run' : 'response';
  let text =
    samples.success === 0
      ? `no successful ${unit}s`
      : `${String(samples.success)} successful ${unit}${samples.success === 1 ? '' : 's'} without timing`;
  if (samples.count > samples.success) {
    const statuses = Object.entries(samples.statuses)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .slice(0, SKIPPED_STATUSES)
      .map(([status, n]) => `${String(n)} × ${status}`);
    if (statuses.length > 0) text += ` (${statuses.join(', ')})`;
  }
  return text;
}

/** Typical spread of one file version (08-REQ-52); null: none (a hand-written file). */
export interface TypicalSpreads {
  frequent: ClassSpread;
  rare: ClassSpread;
}

/** Sensitivity of the written file (10-REQ-29). */
export interface FileSensitivity {
  /** Entries with a baseline whose key was seen in the run. */
  withBaseline: number;
  /** Of these, entries whose minimum detectable change is at least lowSensitivityFactor. */
  lowSensitivity: number;
  /** Of lowSensitivity, entries low only through minChangeMs (09-REQ-46, D-85). */
  lowSensitivityFast: number;
  /** Of these, entries seen in one pass of the thresholds run only (seenInPasses 1). */
  seenOnce: number;
  /** thresholds.method.lowSensitivityFactor, for the text. */
  factor: number;
  /** thresholds.method.minChangeMs, for the text (D-85). */
  minChangeMs: number;
}

export interface ThresholdsDiff {
  kind: Kind;
  fileStatus: 'created' | 'updated' | 'unchanged' | 'not-written';
  /** Sorted by key. */
  keys: KeyDiff[];
  counts: Record<DiffCategory, number>;
  /** Typical spread before and after (10-REQ-28); null on a side without one. */
  typicalSpread: { before: TypicalSpreads | null; after: TypicalSpreads | null };
  /** Sensitivity of the file after the derivation (10-REQ-29); null when nothing is written. */
  sensitivity: FileSensitivity | null;
  /**
   * generated.workers before and after (10-REQ-30, D-61); null on a side without one (new file,
   * manual file, file of 1.x, nothing written).
   */
  workers?: {
    before: number | null;
    after: number | null;
    /** generated.shards before and after (17-REQ-30); null on a side without one. */
    shards?: { before: number | null; after: number | null };
  };
  /** 10-REQ-33: the existing file was 1.x or had approximate entries; null otherwise. */
  migration?: ThresholdsMigration | null;
  /**
   * 10-REQ-36 (D-76): steps of the written file with several groups of pass medians, in key
   * order, with L_eff at F = 1 from t_m; empty or left out otherwise.
   */
  multimodal?: { key: string; passMedians: number[]; limit: number }[];
}

/** Short name of a value in the diff output (10, chapter 9.1). */
export function limitLabel(limit: LimitName): string {
  switch (limit) {
    case 'center':
      return 'usually';
    case 'range':
      return 'usual range';
    case 'maxErrorRate':
      return 'errors';
    case 'maxNonSuccessRate':
      return 'nonSuccess';
  }
}

/** A value in the diff output: the center in ms, the range as ±p %, ratios with 3 places. */
export function limitValueText(limit: LimitName, value: number | null): string {
  if (value === null) return 'null';
  if (limit === 'center') return `${String(value)} ms`;
  if (limit === 'range') return `±${String(value)}%`;
  return value.toFixed(3);
}

const MARKERS: Record<DiffCategory, string> = {
  migrated: '~',
  added: '+',
  removed: '-',
  loosened: '↑',
  tightened: '↓',
  mixed: '±',
  unchanged: '=',
  locked: '#',
  unseen: '?',
  skipped: '.',
};

/** Marker of a key in the change list: + - ↑ ↓ ±, with "!" for a large loosening (10-REQ-20). */
export function diffMarker(diff: KeyDiff): string {
  const large = diff.changes.some((c) => c.large === true);
  return `${MARKERS[diff.category]}${large ? '!' : ''}`;
}

/** Categories listed with their values; the others are counters only (10, chapter 9.1). */
export const LISTED_CATEGORIES: ReadonlySet<DiffCategory> = new Set<DiffCategory>([
  'added',
  'removed',
  'loosened',
  'tightened',
  'mixed',
]);

/** Category counters of one file, e.g. "3 added · 30 unchanged (18 within hysteresis)". */
export function diffCountsText(diff: ThresholdsDiff): string {
  const parts: string[] = [];
  for (const category of DIFF_CATEGORIES) {
    const n = diff.counts[category];
    if (n === 0) continue;
    let extra = '';
    if (category === 'unchanged') {
      const kept = diff.keys.filter((k) => k.withinHysteresis === true).length;
      const added = diff.keys.filter((k) => k.newFields === true).length;
      const notes = [
        ...(kept > 0 ? [`${kept} within hysteresis`] : []),
        ...(added > 0 ? [`${added} +new fields`] : []),
      ];
      if (notes.length > 0) extra = ` (${notes.join(', ')})`;
    } else if (category === 'locked') {
      const incomplete = diff.keys.filter((k) => k.incomplete === true).length;
      if (incomplete > 0)
        extra = ` (${incomplete} incomplete ${incomplete === 1 ? 'entry' : 'entries'})`;
    }
    parts.push(`${n} ${category}${extra}`);
  }
  return parts.length === 0 ? 'no entries' : parts.join(' · ');
}

/** Values of one side of a listed key, e.g. "usually 300 ms  errors 0.050" (joined by `separator`). */
export function diffValuesText(diff: KeyDiff, side: 'before' | 'after', separator: string): string {
  if (diff.limits !== undefined) {
    const shown = (diff.category === 'added') === (side === 'after');
    if (!shown) return '';
    const limits = diff.limits;
    // The usual range goes with the center: "usually 120 ms (±2%)" (10-AC-21); an entry
    // without a baseline has neither.
    const center =
      limits.center === null
        ? []
        : [
            `${limitLabel('center')} ${limitValueText('center', limits.center)}${limits.range === null ? '' : ` (${limitValueText('range', limits.range)})`}`,
          ];
    // maxNonSuccessRate only when the entry has it (endpoint entries of 1.1.0, 10-REQ-25).
    const rates = (['maxErrorRate', 'maxNonSuccessRate'] as const)
      .filter((name) => name !== 'maxNonSuccessRate' || limits[name] !== null)
      .map((name) => `${limitLabel(name)} ${limitValueText(name, limits[name])}`);
    return [...center, ...rates].join(separator);
  }
  return diff.changes
    .map((c) => `${limitLabel(c.limit)} ${limitValueText(c.limit, c[side])}`)
    .join(separator);
}

/** Typical spread of one class: "0.0257", or "0.2 (no keys)" for the fallback value. */
function classSpreadText(spread: ClassSpread): string {
  return spread.keys === 0 ? `${String(spread.value)} (no keys)` : String(spread.value);
}

/**
 * Typical spread line of thresholds-diff.md (10-REQ-28): `Usual noise between passes: frequent
 * 0.0257 → 0.0301, rare 0.0813 (kept)`; null when the file has none after the derivation.
 */
export function typicalSpreadText(diff: ThresholdsDiff): string | null {
  const { before, after } = diff.typicalSpread;
  if (after === null) return null;
  const part = (cls: 'frequent' | 'rare'): string => {
    const now = after[cls];
    const old = before?.[cls];
    if (old === undefined) return `${cls} ${classSpreadText(now)}`;
    return old.value === now.value && old.keys === now.keys
      ? `${cls} ${classSpreadText(now)} (kept)`
      : `${cls} ${classSpreadText(old)} → ${classSpreadText(now)}`;
  };
  return `Usual noise between passes: ${part('frequent')}, ${part('rare')}`;
}

/**
 * Workers line of the diff (10-REQ-30): `Workers: 3 → 6 (measurement runs will use 6 workers)`,
 * with shards `Workers: 3 → 3 × 4 shards (measure with --shard=i/4 and 3 workers per shard)`
 * (17-REQ-30); null when nothing changed or one side has no workers.
 */
export function workersChangeText(diff: ThresholdsDiff): string | null {
  const w = diff.workers;
  if (w === undefined || w.before === null || w.after === null) return null;
  // A side without shards counts as 1 (17-REQ-30); 1 shard has no suffix.
  const shardsBefore = w.shards?.before ?? 1;
  const shardsAfter = w.shards?.after ?? 1;
  if (w.before === w.after && shardsBefore === shardsAfter) return null;
  const side = (workers: number, shards: number): string =>
    shards > 1 ? `${String(workers)} × ${String(shards)} shards` : String(workers);
  const n = String(w.after);
  const tail =
    shardsAfter > 1
      ? `measure with --shard=i/${String(shardsAfter)} and ${n} ${w.after === 1 ? 'worker' : 'workers'} per shard`
      : `measurement runs will use ${n} ${w.after === 1 ? 'worker' : 'workers'}`;
  return `Workers: ${side(w.before, shardsBefore)} → ${side(w.after, shardsAfter)} (${tail})`;
}

/**
 * Sensitivity line of the diff (10-REQ-29): `Sensitivity: 12 of 40 endpoints detect only a
 * slowdown of ×2 or more; 3 were seen in one pass only.`; null without entries to describe.
 */
export function sensitivityText(diff: ThresholdsDiff): string | null {
  const s = diff.sensitivity;
  if (s === null || s.withBaseline === 0) return null;
  const nouns = diff.kind === 'step' ? ['step', 'steps'] : ['endpoint', 'endpoints'];
  const noun = s.withBaseline === 1 ? nouns[0] : nouns[1];
  // "1 of 7 endpoints detect …": the verb agrees with the plural noun (10-REQ-29).
  const verb = s.withBaseline === 1 ? 'detects' : 'detect';
  const factor = `×${String(Math.round(s.factor * 100) / 100)}`;
  const once =
    s.seenOnce === 0
      ? ''
      : `; ${String(s.seenOnce)} ${s.seenOnce === 1 ? 'was' : 'were'} seen in one pass only`;
  const fast = fastPart(s.lowSensitivityFast, s.factor, s.minChangeMs);
  return `Sensitivity: ${String(s.lowSensitivity)} of ${String(s.withBaseline)} ${noun ?? ''} ${verb} only a slowdown of ${factor} or more${fast}${once}.`;
}

/**
 * `, 9 of them because they take 50 ms or less` (09-REQ-46, 10-REQ-29, D-85): keys whose low
 * sensitivity comes only from minChangeMs; the ms are minChangeMs / (factor − 1).
 */
export function fastPart(fast: number, factor: number, minChangeMs: number): string {
  if (fast === 0) return '';
  const limit = factor > 1 ? Math.round(minChangeMs / (factor - 1)) : minChangeMs;
  const they = fast === 1 ? 'it takes' : 'they take';
  return `, ${String(fast)} of them because ${they} ${String(limit)} ms or less`;
}

const KIND_NOUNS: Record<Kind, [string, string]> = {
  api: ['endpoint', 'endpoints'],
  step: ['step', 'steps'],
};

/**
 * Migration line of the diff (10-REQ-33): `Migration from 1.x: 41 endpoints now have a measured
 * usual time; …. Measurement runs will use 6 workers (1.x: 1).`; parts with 0 are left out, the
 * workers only when they differ; null without a migration or with nothing to say (D-86).
 */
export function migrationText(diff: ThresholdsDiff): string | null {
  const m = diff.migration;
  if (m === undefined || m === null) return null;
  const [one, many] = KIND_NOUNS[diff.kind];
  const n = (count: number, singular: string, plural: string): string =>
    `${String(count)} ${count === 1 ? singular : plural}`;
  const parts: string[] = [];
  if (m.migrated > 0) {
    parts.push(n(m.migrated, `${one} now has`, `${many} now have`) + ' a measured usual time');
  }
  if (m.absolute > 0) {
    parts.push(
      n(
        m.absolute,
        'locked or hand-written entry keeps its',
        'locked or hand-written entries keep their',
      ) + ' 1.x median limit',
    );
  }
  if (m.noMedianLimit > 0) {
    parts.push(
      n(m.noMedianLimit, 'entry', 'entries') +
        ' had only limits 2.0 no longer checks (default limit applies)',
    );
  }
  if (m.keptApproximate > 0) {
    parts.push(
      n(
        m.keptApproximate,
        `${one} not seen in this run keeps`,
        `${many} not seen in this run keep`,
      ) +
        ` an approximate usual time (information only until a thresholds run calls ${m.keptApproximate === 1 ? 'it' : 'them'})`,
    );
  }
  if (m.keptMaxMedian > 0) {
    parts.push(
      n(
        m.keptMaxMedian,
        'entry not seen in this run keeps its',
        'entries not seen in this run keep their',
      ) + ' 1.x median limit',
    );
  }
  // The workers only when they change; no line when nothing is left to say (D-86).
  const workers =
    m.workers === null || m.workers.after === m.workers.before
      ? null
      : `measurement runs will use ${n(m.workers.after, 'worker', 'workers')} (1.x: ${String(m.workers.before)}).`;
  if (parts.length === 0) return workers === null ? null : `Migration from 1.x: ${workers}`;
  const tail = workers === null ? '' : ` M${workers.slice(1)}`;
  return `Migration from 1.x: ${parts.join('; ')}.${tail}`;
}
