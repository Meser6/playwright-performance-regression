// Thresholds files of 1.x (versions 1–3) in 2.0.0 (02-REQ-47, D-62, ADR-0018): the content of a
// file that passed the version 3 schema, converted to version 4 in memory (10-REQ-31, 10-REQ-32).
// A run test and a check use the converted content and never write it; only a thresholds run
// writes version 4 (10-REQ-33).
import { ceilTo, floorTo } from '../format/round.ts';
import type { LegacyThresholds, ThresholdsFile } from '../types/index.ts';
import { isRecord } from './dsl.ts';

type JsonObject = Record<string, unknown>;

/** Row of the conversion table of 10-REQ-31. */
export type LegacyRow = 1 | 2 | 3 | 4 | 5;

/** Per key: the row of 10-REQ-31 and the branch of 10-REQ-32 (null: no source, 1.0.x). */
export interface LegacyEntryInfo {
  row: LegacyRow;
  smallSample: boolean | null;
}

export interface LegacyConversion {
  file: ThresholdsFile;
  legacy: LegacyThresholds;
  /** In memory only (02-REQ-47): the thresholds run needs the row, the report the branch. */
  rows: Record<string, LegacyEntryInfo>;
}

/** The seven limits of a complete 1.x entry (10-REQ-27 up to 1.1.x). */
const FULL_FIELDS = [
  't',
  'median',
  'percentile',
  'p99',
  'minApdex',
  'maxWilson',
  'maxErrorRate',
] as const;

/** Limits of 1.x that 2.0.0 no longer checks (09-REQ-47); row 2 when one of them is not null. */
const DROPPED_LIMITS = ['percentile', 'p99', 'minApdex', 'maxWilson'] as const;

/** Fields an entry of version 4 keeps from version 3 unchanged (10-REQ-31). */
const KEPT_FIELDS = [
  'maxErrorRate',
  'maxNonSuccessRate',
  'locked',
  'note',
  'gate',
  'until',
] as const;

/** One of these keeps a converted entry valid against the anyOf of version 4 (02-REQ-45). */
const V4_PRESENCE = ['maxErrorRate', 'maxNonSuccessRate', 'gate', 'locked'] as const;

/** Margin settings of the 1.x median limit (generated.derivation, 10-REQ-32). */
export interface LegacyMargins {
  relative: number;
  smallSampleRelative: number;
  minMs: number;
  smallSampleN: number;
}

function nonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** The margins of the median limit, or null when generated.derivation does not have them. */
export function legacyMargins(generated: unknown): LegacyMargins | null {
  if (!isRecord(generated) || !isRecord(generated.derivation)) return null;
  const derivation = generated.derivation;
  const margins = isRecord(derivation.margins) ? derivation.margins : null;
  const median = margins !== null && isRecord(margins.median) ? margins.median : null;
  if (median === null) return null;
  const { relative, smallSampleRelative, minMs } = median;
  const smallSampleN = derivation.smallSampleN;
  if (!nonNegative(relative) || !nonNegative(smallSampleRelative) || !nonNegative(minMs)) {
    return null;
  }
  if (typeof smallSampleN !== 'number' || !Number.isInteger(smallSampleN) || smallSampleN < 1) {
    return null;
  }
  return { relative, smallSampleRelative, minMs, smallSampleN };
}

/** The 1.x headroom of the median limit before rounding: f(p) = max(p · (1 + r), p + m). */
export function legacyHeadroom(p: number, r: number, m: number): number {
  return Math.max(p * (1 + r), p + m);
}

/** The 1.x median limit of a p50: ceilTo(f(p), 0) (10, chapter 5 in version 0.27). */
export function legacyMedianLimit(p: number, r: number, m: number): number {
  return ceilTo(legacyHeadroom(p, r, m), 0);
}

/** f⁻¹(L) = min(L / (1 + r), L − m): f is strictly increasing (10-REQ-32). */
function inverse(limit: number, r: number, m: number): number {
  return Math.min(limit / (1 + r), limit - m);
}

/**
 * Center reconstructed from a 1.x median limit (10-REQ-32): with the successCount of the source
 * (1.1.x) the branch of the 1.x formula, without it (1.0.x) the higher of the two centers;
 * rounded down to 0.1 ms. Null when the result is negative.
 */
export function reconstructCenter(
  limit: number,
  margins: LegacyMargins,
  successCount: number | null,
): { center: number; smallSample: boolean | null } | null {
  const { relative, smallSampleRelative, minMs, smallSampleN } = margins;
  let c: number;
  let smallSample: boolean | null;
  if (successCount === null) {
    c = Math.max(inverse(limit, relative, minMs), inverse(limit, smallSampleRelative, minMs));
    smallSample = null;
  } else {
    smallSample = successCount < smallSampleN;
    c = inverse(limit, smallSample ? smallSampleRelative : relative, minMs);
  }
  if (!(c >= 0)) return null;
  return { center: floorTo(c, 1), smallSample };
}

function isFull(entry: JsonObject): boolean {
  return (
    FULL_FIELDS.every((name) => Object.hasOwn(entry, name)) && typeof entry.median === 'number'
  );
}

/** Kept fields of a version 3 entry; source gets workers: 1 (1.x measured on 1 worker, ADR-0006). */
function keptFields(entry: JsonObject): JsonObject {
  const kept: JsonObject = {};
  for (const name of KEPT_FIELDS) {
    if (Object.hasOwn(entry, name)) kept[name] = structuredClone(entry[name]);
  }
  if (isRecord(entry.source)) kept.source = { ...structuredClone(entry.source), workers: 1 };
  return kept;
}

function successCountOf(entry: JsonObject): number | null {
  const source = entry.source;
  return isRecord(source) && typeof source.successCount === 'number' ? source.successCount : null;
}

/** One entry by the first matching row of 10-REQ-31. */
function convertEntry(
  entry: JsonObject,
  margins: LegacyMargins | null,
): { entry: JsonObject; info: LegacyEntryInfo } {
  const converted = keptFields(entry);
  const median = typeof entry.median === 'number' ? entry.median : null;
  if (entry.locked === true || !isFull(entry)) {
    let row: LegacyRow;
    if (median !== null) {
      converted.maxMedian = median;
      row = 1;
    } else {
      row = DROPPED_LIMITS.some((name) => entry[name] !== undefined && entry[name] !== null)
        ? 2
        : 3;
      // An empty entry is not valid version 4: 1.x treated it as locked (10-REQ-31, 02-REQ-45).
      if (!V4_PRESENCE.some((name) => Object.hasOwn(converted, name))) converted.locked = true;
    }
    return { entry: converted, info: { row, smallSample: null } };
  }
  const limit = median ?? 0;
  const center = margins === null ? null : reconstructCenter(limit, margins, successCountOf(entry));
  if (center === null) {
    converted.maxMedian = limit;
    return { entry: converted, info: { row: 5, smallSample: null } };
  }
  converted.baseline = { approximate: true, center: center.center, legacyMedian: limit };
  return { entry: converted, info: { row: 4, smallSample: center.smallSample } };
}

/**
 * The generated block of version 3 as version 4: without evaluatedPercentile, with workers and
 * shards 1 (1.x measured with 1 worker and wrote no shards, 10-REQ-31). derivation keeps its 1.x
 * form: the field exists only in memory, a thresholds run writes its own block (02-REQ-47).
 */
function convertGenerated(generated: JsonObject): JsonObject {
  const { evaluatedPercentile: _percentile, ...rest } = generated;
  return { ...structuredClone(rest), workers: 1, shards: 1 };
}

/**
 * Content of a 1.x thresholds file (after the migrations of 1.x to version 3, validated) as
 * version 4, with the summary of 02-REQ-49 and the row of every entry. Pure: depends on the file
 * only, not on the config or the preset (02-REQ-47). `schemaVersion` is the version on disk.
 */
export function convertLegacyThresholds(
  document: JsonObject,
  schemaVersion: number,
): LegacyConversion {
  const entries = isRecord(document.entries) ? document.entries : {};
  const generated = isRecord(document.generated) ? document.generated : null;
  const margins = generated === null ? null : legacyMargins(generated);
  const legacy: LegacyThresholds = {
    schemaVersion,
    entries: 0,
    approximate: 0,
    absolute: 0,
    noMedianLimit: 0,
  };
  const rows: Record<string, LegacyEntryInfo> = {};
  const converted: Record<string, JsonObject> = {};
  for (const [key, value] of Object.entries(entries)) {
    const result = convertEntry(isRecord(value) ? value : {}, margins);
    converted[key] = result.entry;
    rows[key] = result.info;
    legacy.entries += 1;
    if (result.info.row === 4) legacy.approximate += 1;
    else if (result.info.row === 1 || result.info.row === 5) legacy.absolute += 1;
    else if (result.info.row === 2) legacy.noMedianLimit += 1;
  }
  const file = {
    schemaVersion: 4,
    kind: document.kind,
    generated: generated === null ? null : convertGenerated(generated),
    typicalSpread: null,
    entries: converted,
  } as unknown as ThresholdsFile;
  return { file, legacy, rows };
}
