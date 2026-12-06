// Types of the evaluation (09, chapter 10).
import type { WorkersCause } from './workers.ts';
import type { LegacyEntryInfo, SchemaIssue } from '../schema/index.ts';
import type { ConfirmationOptions, ShardTimeChecks } from './confirmation.ts';
import type {
  ConfirmationSummary,
  EnvironmentFactor,
  EvaluationCounts,
  HostFingerprint,
  Issue,
  EvaluatedKey,
  Kind,
  LegacyThresholds,
  RunReport,
  ThresholdFileInfo,
  ThresholdsFile,
} from '../types/index.ts';

/**
 * A thresholds file as read by the reporter (09-REQ-01, 09-REQ-02). Reading is IO; the core
 * gets the result. `path` is relative to configDir, with forward slashes.
 */
export type LoadedThresholdsFile =
  | {
      status: 'loaded';
      kind: Kind;
      path: string;
      file: ThresholdsFile;
      migratedFrom?: number;
      /** A 1.x file converted in memory (02-REQ-47, 02-REQ-49). */
      legacy?: LegacyThresholds;
      /** Rows of 10-REQ-31 per key of a 1.x file (in memory only). */
      rows?: Readonly<Record<string, LegacyEntryInfo>>;
    }
  | {
      status: 'missing';
      kind: Kind;
      path: string;
      /** A file without the environment label exists next to it (09-REQ-03). */
      envlessFileExists: boolean;
    }
  | { status: 'invalid'; kind: Kind; path: string; issues: SchemaIssue[] };

export type LoadedThresholds = Record<Kind, LoadedThresholdsFile>;

/** Fingerprint of the current run compared with `generated` of a thresholds file (09-REQ-04). */
export interface RunSource {
  /** browserName of the measured projects. */
  browsers: string[];
  playwrightVersion: string;
  host: HostFingerprint;
  /** Normalization fingerprint (07-REQ-21). */
  normalization: string;
  /** Step normalization fingerprint (06-REQ-25); null when measure.steps is off. */
  stepNormalization: string | null;
  /** measure.coldSamples of the run (08-REQ-41); undefined: not compared. */
  coldSamples?: number;
  /** Shards of the run: 1 without shards, shards.total after a merge (17-REQ-30); default 1. */
  shards?: number;
}

/** The source as seen by the thresholds file of one kind: its own fingerprint (09-REQ-31). */
export function sourceForKind(source: RunSource, kind: Kind): RunSource {
  return kind === 'step' ? { ...source, normalization: source.stepNormalization ?? '' } : source;
}

export interface EvaluateOptions {
  mode: 'test' | 'thresholds';
  env: string | null;
  /** Tool errors raised earlier in the reporter that make evaluation impossible. */
  fatalToolError: boolean;
  /** Fingerprint of the current run for 09-REQ-04. */
  source: RunSource;
  /** Run start (RunReport.startedAt, ISO UTC); reference date for muting (09-REQ-26). */
  startedAt: string;
  /** Completed passes of the run, for the workload comparison (09-REQ-40); default 1. */
  passes?: number;
  /** The pass in the role of pass 1 of a thresholds run: the first measured pass (04-REQ-81). */
  mainPass?: number;
  /** Effective workers of the run (09-REQ-40); default 1. */
  workers?: number;
  /** Why the workers may differ from the baseline (09-REQ-45, 01-REQ-44); default: no cause known. */
  workersCause?: WorkersCause;
  /**
   * 09-REQ-49, 09-REQ-52: run.confirm and the passes used as confirmation (the extra passes of a
   * test run, passes 2 and 3 of a thresholds run, 09-REQ-15).
   */
  confirmation: ConfirmationOptions;
  /**
   * 17-REQ-29: merge of a sharded test run — time checks and factors decided in the shards; split
   * keys (checks of a rule in ≥ 2 shards) are evaluated again on the merged main pass.
   */
  shardTimeChecks?: ShardTimeChecks[];
  /** Version of this package, for the docs link of THRESHOLDS_METHOD_OUTDATED (09-REQ-55). */
  toolVersion?: string;
  /** Thresholds command of the project for the THRESHOLDS_METHOD_OUTDATED hint (09-REQ-55, D-86). */
  thresholdsCommand?: string;
  /**
   * Step keys counted by the quoted-values variant of STEPS_HIGH_CARDINALITY (06-REQ-40): the
   * THRESHOLDS_KEYS_ON_DEFAULTS hint of the step file gets a note when it names one (09-REQ-36).
   */
  quotedStepKeys?: readonly string[];
}

export type EvaluationStatus = RunReport['evaluation']['status'];

/**
 * Result of evaluate(). Fits RunReportInput.evaluation; `warnings` and `toolErrors` are merged
 * by the caller into the run warnings and tool errors (02, chapter 9.1).
 */
export interface Evaluation {
  status: EvaluationStatus;
  gateEnabled: boolean;
  counts: Record<Kind, EvaluationCounts>;
  /** Environment factor of every evaluated pass per kind with a baseline (09-REQ-45). */
  environment: EnvironmentFactor[];
  /** 09-REQ-50. */
  confirmation: ConfirmationSummary;
  perKey: Record<Kind, Record<string, EvaluatedKey>>;
  thresholdFiles: ThresholdFileInfo[];
  warnings: Issue[];
  /** Issues of invalid thresholds files (09-REQ-02); they belong to the run's toolErrors. */
  toolErrors: Issue[];
}
