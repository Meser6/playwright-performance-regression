// Diff of the old and the new thresholds file of one kind (10, chapter 9).
import type { ResolvedConfig } from '../config/index.ts';
import { methodSettings } from '../config/index.ts';
import type { LoadedThresholdsFile } from '../evaluate/index.ts';
import { compareText } from '../evaluate/files.ts';
import { dayOf, keyMuting } from '../evaluate/muting.ts';
import { stringifyStable } from '../format/index.ts';
import type { MethodSettings } from '../stats/index.ts';
import type { AggregateStats, RunReport, ThresholdsEntry } from '../types/index.ts';
import { aggregatesOf, fileSensitivity, kindDerivation } from './derive.ts';
import { changeDirection, grewMuch, hasBaseline, limitsOf } from './entries.ts';
import { fileBaseline, isDerivable } from './formulas.ts';
import { DIFF_CATEGORIES, DIFF_LIMIT_NAMES } from './types.ts';
import type {
  DerivedFile,
  DiffCategory,
  KeyDiff,
  LimitChange,
  ThresholdsDiff,
  TypicalSpreads,
} from './types.ts';

type DiffConfig = Pick<ResolvedConfig, 'checks' | 'thresholds'>;

/** One side of the diff: the entries' values are read with that file version's typical spread. */
interface Side {
  typical: TypicalSpreads | null;
  method: MethodSettings;
}

function limitChanges(
  before: ThresholdsEntry,
  after: ThresholdsEntry,
  sides: { before: Side; after: Side },
  loosenWarnRelative: number,
): LimitChange[] {
  const a = limitsOf(before, sides.before.typical, sides.before.method);
  const b = limitsOf(after, sides.after.typical, sides.after.method);
  const changes: LimitChange[] = [];
  for (const limit of DIFF_LIMIT_NAMES) {
    // maxNonSuccessRate added to an entry of 1.0.x is a new field, not a change (10-REQ-27).
    if (limit === 'maxNonSuccessRate' && (a[limit] === null || b[limit] === null)) continue;
    const direction = changeDirection(a[limit], b[limit]);
    if (direction === null) continue;
    const change: LimitChange = { limit, before: a[limit], after: b[limit], direction };
    if (grewMuch(limit, a[limit], b[limit], loosenWarnRelative)) change.large = true;
    changes.push(change);
  }
  return changes;
}

/** A skipped key with why no entry was derived (10, chapter 9.1, 10-D-21). */
function skipped(key: string, stats: AggregateStats | undefined): KeyDiff {
  if (stats === undefined) return { key, category: 'skipped', changes: [] };
  return {
    key,
    category: 'skipped',
    changes: [],
    samples: {
      success: stats.successCount,
      count: stats.count,
      statuses: { ...stats.statuses },
    },
  };
}

/** Category of a key present in both versions of the file (10-REQ-16). */
function keptKey(
  key: string,
  before: ThresholdsEntry,
  after: ThresholdsEntry,
  stats: AggregateStats | undefined,
  fresh: ThresholdsEntry | null,
  sides: { before: Side; after: Side },
  cfg: DiffConfig,
): KeyDiff {
  if (stats === undefined) return { key, category: 'unseen', changes: [] };
  if (before.locked === true || !hasBaseline(before)) {
    return {
      key,
      category: 'locked',
      changes: [],
      ...(hasBaseline(before) ? {} : { incomplete: true as const }),
    };
  }
  if (!isDerivable(stats)) return skipped(key, stats);
  const changes = limitChanges(before, after, sides, cfg.thresholds.loosenWarnRelative);
  // A kept entry that got fields it lacked from this run (10-REQ-27).
  const newFields =
    (before.maxNonSuccessRate === undefined && after.maxNonSuccessRate !== undefined) ||
    (before.source === undefined && after.source !== undefined);
  if (changes.length > 0) {
    const looser = changes.some((c) => c.direction === 'looser');
    const stricter = changes.some((c) => c.direction === 'stricter');
    const category: DiffCategory = looser && stricter ? 'mixed' : looser ? 'loosened' : 'tightened';
    return { key, category, changes };
  }
  // Unchanged although a fresh derivation differs: kept by hysteresis (10-REQ-18).
  const kept =
    cfg.thresholds.update === 'all' &&
    fresh !== null &&
    stringifyStable(fresh.baseline) !== stringifyStable(after.baseline);
  return {
    key,
    category: 'unchanged',
    changes: [],
    ...(kept ? { withinHysteresis: true as const } : {}),
    ...(newFields ? { newFields: true as const } : {}),
  };
}

/**
 * Diff of one thresholds file (10-REQ-16, 10-REQ-17, 10-REQ-20, 10-REQ-21, 10-REQ-28,
 * 10-REQ-29): every key of both versions of the file, and every key of the run without an
 * evaluated sample, in exactly one category. The report tells unseen and skipped keys from
 * unchanged ones; `cfg` is the config of the derivation (preset, update mode, loosenWarnRelative).
 */
export function diffThresholds(
  before: LoadedThresholdsFile,
  after: DerivedFile,
  report: RunReport,
  cfg: DiffConfig,
): ThresholdsDiff {
  const kind = after.kind;
  const method = methodSettings(cfg.thresholds.preset);
  const loaded = before.status === 'loaded' ? before.file : null;
  const old = loaded?.entries ?? {};
  const now = after.content === null ? old : after.content.entries;
  const typicalBefore = loaded?.typicalSpread ?? null;
  const typicalAfter =
    after.content === null ? typicalBefore : (after.content.typicalSpread ?? null);
  const sides = {
    before: { typical: typicalBefore, method },
    after: { typical: typicalAfter, method },
  };
  const aggregates = aggregatesOf(report, kind);
  const fresh = kindDerivation(report, kind, method).baselines;
  const runDay = dayOf(report.startedAt);
  const keys = new Set([...Object.keys(old), ...Object.keys(now)]);
  for (const [key, stats] of Object.entries(aggregates)) {
    if (!isDerivable(stats)) keys.add(key);
  }

  const diffs: KeyDiff[] = [];
  for (const key of [...keys].sort(compareText)) {
    const b = Object.hasOwn(old, key) ? old[key] : undefined;
    const a = Object.hasOwn(now, key) ? now[key] : undefined;
    const stats = Object.hasOwn(aggregates, key) ? aggregates[key] : undefined;
    let diff: KeyDiff;
    if (b !== undefined && a !== undefined) {
      const baseline = fresh[key];
      const freshEntry = baseline === undefined ? null : { baseline: fileBaseline(baseline) };
      diff = keptKey(key, b, a, stats, freshEntry, sides, cfg);
    } else if (a !== undefined) {
      diff = { key, category: 'added', changes: [], limits: limitsOf(a, typicalAfter, method) };
    } else if (b !== undefined) {
      diff = { key, category: 'removed', changes: [], limits: limitsOf(b, typicalBefore, method) };
    } else {
      diff = skipped(key, stats);
    }
    const entry = a ?? b;
    const muting = entry === undefined ? null : keyMuting(entry, runDay);
    if (muting !== null) diff.muted = { until: muting.until, expired: muting.expired };
    diffs.push(diff);
  }

  const counts = Object.fromEntries(DIFF_CATEGORIES.map((c) => [c, 0])) as Record<
    DiffCategory,
    number
  >;
  for (const diff of diffs) counts[diff.category] += 1;
  return {
    kind,
    fileStatus:
      after.content === null
        ? 'not-written'
        : !after.changed
          ? 'unchanged'
          : before.status === 'loaded'
            ? 'updated'
            : 'created',
    keys: diffs,
    counts,
    typicalSpread: { before: typicalBefore, after: after.content === null ? null : typicalAfter },
    // A file of 1.x gets its workers in the migration line, not here (10-REQ-30, D-62).
    workers: {
      before:
        loaded === null || (before.status === 'loaded' && (before.migratedFrom ?? 4) <= 3)
          ? null
          : (loaded.generated?.workers ?? null),
      after: after.content === null ? null : (after.content.generated?.workers ?? null),
    },
    sensitivity:
      after.content === null
        ? null
        : fileSensitivity(after.content.entries, aggregates, typicalAfter, method),
  };
}
