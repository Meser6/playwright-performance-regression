// Thresholds files of 1.x as test input (12-REQ-22): the golden file of 10-REQ-32 (1.1.x, and the
// same file as 1.0.x without source) and the files written by 1.0.1 and 1.1.x in the F3 campaign.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ConfirmationPassInput,
  LoadedThresholdsFile,
} from '../../../src/core/evaluate/index.ts';
import { parseThresholdsFile } from '../../../src/core/schema/index.ts';
import { buildRunReport } from '../../../src/core/report/index.ts';
import type { Issue, Kind, RunReport, StepAggregateStats } from '../../../src/core/types/index.ts';
import { requestsPendingWarning } from '../../../src/reporter/session.ts';
import { loadCases } from '../../contract/golden.ts';
import {
  NO_TEST_BREAKDOWN,
  aggregates,
  config,
  evaluate,
  files,
  options,
  SOURCE,
} from './evaluate-helpers.ts';
import type { AggregateSpec } from './evaluate-helpers.ts';

export const THRESHOLDS_GOLDEN = join(import.meta.dirname, '../../golden/thresholds');

/** The golden 1.1.x file of 10-REQ-32 (schemaVersion 3, with source). */
export const LEGACY_1_1 = join(THRESHOLDS_GOLDEN, 'v3', 'legacy-golden-1.1.x.json');
/** The same file as written by 1.0.x (schemaVersion 2, without source). */
export const LEGACY_1_0 = join(THRESHOLDS_GOLDEN, 'v2', 'legacy-golden-1.0.x.json');
/** Files of the F3 campaign (12-REQ-22). */
export const F3_1_0_1 = join(THRESHOLDS_GOLDEN, 'v2', 'f3-1.0.1-api.json');
export const F3_1_1 = join(THRESHOLDS_GOLDEN, 'v3', 'f3-1.1.x-api.json');

/** A thresholds file read as the reporter reads it (io/thresholds.ts). */
export function loadedLegacy(
  path: string,
  kind: Kind = 'api',
  text = readFileSync(path, 'utf8'),
): LoadedThresholdsFile {
  const name = `pw-perf-thresholds${kind === 'step' ? '.steps' : ''}.json`;
  const parsed = parseThresholdsFile(text, name, kind);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  const { file, migratedFrom, legacy, rows } = parsed.value;
  return {
    status: 'loaded',
    kind,
    path: name,
    file,
    ...(migratedFrom === null ? {} : { migratedFrom }),
    ...(legacy === null ? {} : { legacy }),
    ...(rows === null ? {} : { rows }),
  };
}

/** One sample per key at its median (orders with 4 samples), as in 09-AC-57. */
export const LEGACY_RUN: Record<string, AggregateSpec> = {
  'GET /api/orders?status': { durations: [[3, 760]] },
  'GET /api/orders/:id': {
    durations: [
      [2, 250],
      [2, 270],
    ],
  },
  'GET /api/invoices/:id': { durations: [[1, 300]] },
  'POST /api/export': { durations: [[1, 1500]] },
  'POST /api/payments': { durations: [[1, 700]] },
  'POST /api/orders': { durations: [[1, 900]] },
};

/** Variants of the run of 09-AC-57 for 09-AC-79 (b)–(f). */
export interface LegacyRunOptions {
  /** Keys of the run in place of LEGACY_RUN. */
  run?: Record<string, AggregateSpec>;
  /** Steps of the run, with the thresholds file of the steps. */
  steps?: { run: Record<string, AggregateSpec>; file: LoadedThresholdsFile };
  /** The endpoints file in place of the golden 1.1.x file. */
  file?: LoadedThresholdsFile;
  /** Confirmation passes that ran; none by default. */
  passes?: ConfirmationPassInput[];
  mode?: 'test' | 'thresholds';
}

/** The run report of 09-AC-57 and 09-AC-79 (a): a test run with the golden 1.1.x file. */
export function legacyReport(opts: LegacyRunOptions = {}): RunReport {
  const base = structuredClone(
    loadCases('run-report').find((c) => c.dir === 'valid' && c.file === 'full-run.json')?.input,
  ) as RunReport;
  const mode = opts.mode ?? 'test';
  const cfg = config(opts.steps === undefined ? {} : { measure: { steps: true } });
  const aggs = aggregates(opts.run ?? LEGACY_RUN, cfg.checks.time.percentile.level);
  const steps = Object.fromEntries(
    Object.entries(aggregates(opts.steps?.run ?? {}).endpoints).map(([key, stats]) => [
      key,
      {
        ...stats,
        location: { file: 'tests/app.spec.ts', line: 1 },
        stepErrorsFromFailedTests: 0,
      } as StepAggregateStats,
    ]),
  );
  const evaluation = evaluate(
    { ...aggs, steps },
    files(opts.file ?? loadedLegacy(LEGACY_1_1), opts.steps?.file),
    cfg,
    options({
      mode,
      toolVersion: '2.0.0',
      ...(opts.steps === undefined
        ? {}
        : { source: { ...SOURCE, stepNormalization: SOURCE.normalization } }),
      // Without other exceedances no confirmation pass starts (09-AC-79 (a), G18); a thresholds
      // run has the passes of its per-pass data.
      ...(mode === 'thresholds'
        ? {}
        : { confirmation: { enabled: true, passes: opts.passes ?? [] } }),
    }),
  );
  return buildRunReport({
    meta: { ...base, mode },
    config: base.config,
    normalization: base.normalization,
    stepNormalization: opts.steps === undefined ? null : base.normalization,
    runConditions: base.runConditions,
    tests: base.tests,
    aggregates: { ...aggs, steps, origins: [], testBreakdown: NO_TEST_BREAKDOWN },
    evaluation,
    warnings: [
      // A warning raised before the evaluation, with the text of the current code (12-REQ-23).
      ...[requestsPendingWarning(new Map([['GET /api/orders/:id', 1]]))].filter(
        (w): w is Issue => w !== null,
      ),
      ...evaluation.warnings,
    ],
    toolErrors: evaluation.toolErrors,
  });
}
