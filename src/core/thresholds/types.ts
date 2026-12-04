// Types of the thresholds derivation and the diff report (10, chapter 10); defined in core/types
// so the console module may use them (01, chapter 4.9).
export { DIFF_CATEGORIES, DIFF_LIMIT_NAMES } from '../types/index.ts';
export type {
  DeriveOptions,
  DerivedFile,
  DerivedThresholds,
  DiffCategory,
  EntryLimits,
  FileSensitivity,
  GeneratedEntry,
  KeyDiff,
  LimitChange,
  LimitName,
  ThresholdsDiff,
  ThresholdsMigration,
  TypicalSpreads,
} from '../types/index.ts';
