// Thresholds files of 1.x (versions 1–3) in 2.0.0 (02-REQ-47, D-62): the content of a file that
// passed the version 3 schema, converted to version 4 in memory. A run test and a check use the
// converted content and never write it; only a thresholds run writes version 4 (10-REQ-33).
import type { ThresholdsFile } from '../types/index.ts';
import { isRecord } from './dsl.ts';

type JsonObject = Record<string, unknown>;

/** Fields an entry of version 4 keeps from version 3 unchanged (02-REQ-45). */
const KEPT_FIELDS = [
  'maxErrorRate',
  'maxNonSuccessRate',
  'source',
  'locked',
  'note',
  'gate',
  'until',
] as const;

/**
 * Entry of version 3 as version 4: the median limit of 1.x becomes the manual absolute limit
 * maxMedian (it had its headroom built in), the other time limits and T go away, the error
 * limits, source, locked, note and muting stay. Reconstructing an approximate baseline from the
 * median limit (10-REQ-32) refines this for the entries that can be inverted.
 */
function convertEntry(entry: JsonObject): JsonObject {
  const converted: JsonObject = {};
  if (typeof entry.median === 'number') converted.maxMedian = entry.median;
  for (const name of KEPT_FIELDS) {
    if (Object.hasOwn(entry, name)) converted[name] = structuredClone(entry[name]);
  }
  return converted;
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
 * Content of a 1.x thresholds file (schemaVersion 3 after the migrations of 1.x, validated) as
 * version 4. Pure: depends on the file only, not on the config or the preset (02-REQ-47).
 */
export function convertLegacyThresholds(document: JsonObject): ThresholdsFile {
  const entries = isRecord(document.entries) ? document.entries : {};
  const generated = isRecord(document.generated) ? convertGenerated(document.generated) : null;
  return {
    schemaVersion: 4,
    kind: document.kind,
    generated,
    typicalSpread: null,
    entries: Object.fromEntries(
      Object.entries(entries).map(([key, entry]) => [
        key,
        convertEntry(isRecord(entry) ? entry : {}),
      ]),
    ),
  } as unknown as ThresholdsFile;
}
