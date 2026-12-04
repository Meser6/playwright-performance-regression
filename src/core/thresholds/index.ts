// Thresholds derivation and diff report (10).
export { entrySelfConsistent } from './consistency.ts';
export { ERR_SELF_GAP } from './constants.ts';
export { deriveThresholds } from './derive.ts';
export { thresholdsFileName } from './file-name.ts';
export { deriveEntry, derivationSettings } from './formulas.ts';
export { DIFF_CATEGORIES } from './types.ts';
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
  TypicalSpreads,
} from './types.ts';
export { diffThresholds } from './diff.ts';
export { formatThresholdsDiffMarkdown } from './markdown.ts';
