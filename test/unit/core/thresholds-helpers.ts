// Test helpers for the thresholds derivation and diff (10): run reports from compact aggregates,
// loaded thresholds files and the golden cases under test/golden/derive/ and test/golden/diff/.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PerfConfigInput, ResolvedConfig } from '../../../src/core/config/index.ts';
import type { LoadedThresholds, LoadedThresholdsFile } from '../../../src/core/evaluate/index.ts';
import type { DeriveOptions } from '../../../src/core/thresholds/index.ts';
import type {
  Aggregate,
  AggregateStats,
  Generated,
  KeyEvaluation,
  Kind,
  RunReport,
  ThresholdsEntry,
  ThresholdsFile,
} from '../../../src/core/types/index.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import { aggregate, config } from './evaluate-helpers.ts';
import type { AggregateSpec } from './evaluate-helpers.ts';

/**
 * Compact aggregate of a report: AggregateSpec, optionally with the report's percentiles stated
 * explicitly (10-REQ-01 takes them from stats.percentiles) and the error count of N.
 */
export interface ReportAggregateSpec extends AggregateSpec {
  percentiles?: Record<string, number>;
}

const NO_EVALUATION: KeyEvaluation = {
  result: 'not-evaluated',
  reason: 'no-rules',
  thresholdSource: 'default',
  limits: { maxMedian: 2000, maxErrorRate: 0.05, maxNonSuccessRate: null },
  baseline: null,
  checks: [],
  muted: null,
  workload: null,
};

export function reportAggregate(spec: ReportAggregateSpec, level = 'p95'): Aggregate {
  const stats: AggregateStats = aggregate(spec, level);
  if (spec.percentiles !== undefined && stats.stats !== null) {
    stats.stats = { ...stats.stats, percentiles: { ...spec.percentiles } };
  }
  return { ...stats, evaluation: structuredClone(NO_EVALUATION), hints: [] };
}

export interface ReportSpec {
  endpoints?: Record<string, ReportAggregateSpec>;
  /** Step keys (06-REQ-28); location null, no errors from failed tests. */
  steps?: Record<string, ReportAggregateSpec>;
  stepNormalization?: string | null;
  level?: string;
  runId?: string;
  startedAt?: string;
  mode?: RunReport['mode'];
  env?: string | null;
  tests?: Partial<RunReport['tests']>;
  toolErrors?: RunReport['toolErrors'];
  playwrightVersion?: string;
  host?: Partial<RunReport['host']>;
  normalization?: string;
  projects?: RunReport['runConditions']['projects'];
  /** runConditions.workers; 1 by default. */
  workers?: number;
  /** Completed passes; 10 by default. */
  passes?: number;
  /** shards.total of a merged report; null by default. */
  shards?: number | null;
}

export const HOST: RunReport['host'] = {
  platform: 'linux',
  arch: 'x64',
  nodeVersion: 'v22.18.0',
  ci: true,
  cpuCount: 4,
  cpuModel: 'AMD EPYC 7763',
};

/** A valid run report of a thresholds run with the given aggregates. */
export function runReport(spec: ReportSpec = {}): RunReport {
  const level = spec.level ?? 'p95';
  const expand = (specs: Record<string, ReportAggregateSpec> = {}): Record<string, Aggregate> =>
    Object.fromEntries(Object.entries(specs).map(([key, s]) => [key, reportAggregate(s, level)]));
  const counts = {
    keys: 0,
    fromFile: 0,
    fromDefaults: 0,
    notEvaluated: 0,
    tooFewSamples: 0,
    fileEntriesNotEvaluated: 0,
    withBaseline: 0,
    lowSensitivity: 0,
    lowSensitivityFast: 0,
    approximate: 0,
    unseenThresholdEntries: 0,
    violations: 0,
    blockingViolations: 0,
    muted: 0,
  };
  return {
    schemaVersion: 6,
    tool: { name: 'playwright-performance-regression', version: '0.1.0' },
    runId: spec.runId ?? 'run-1',
    mode: spec.mode ?? 'thresholds',
    startedAt: spec.startedAt ?? '2026-11-18T10:00:00.000Z',
    finishedAt: '2026-11-18T10:05:00.000Z',
    env: spec.env === undefined ? null : spec.env,
    configDir: '/home/user/project',
    config: {},
    normalization: spec.normalization ?? '0a3f9c21d47b6e',
    stepNormalization: spec.stepNormalization ?? null,
    ci: null,
    host: { ...HOST, ...spec.host },
    playwright: { version: spec.playwrightVersion ?? '1.57.0' },
    passes: { planned: spec.passes ?? 10, completed: spec.passes ?? 10, failed: [] },
    shards:
      spec.shards === undefined || spec.shards === null
        ? null
        : {
            total: spec.shards,
            missing: [],
            list: Array.from({ length: spec.shards }, (_, i) => ({
              index: i + 1,
              runId: `shard-${String(i + 1)}`,
              startedAt: '2026-11-18T10:00:00.000Z',
              finishedAt: '2026-11-18T10:05:00.000Z',
              status: 'passed' as const,
              passes: { planned: spec.passes ?? 10, completed: spec.passes ?? 10, failed: [] },
              tests: {
                status: 'passed' as const,
                expected: 1,
                unexpected: 0,
                flaky: 0,
                skipped: 0,
              },
              samples: 0,
              host: { ...HOST },
              buildUrl: null,
            })),
          },
    runConditions: {
      workers: spec.workers ?? 1,
      projects: spec.projects ?? [
        {
          name: 'chromium',
          role: 'measured',
          browserName: 'chromium',
          repeatEach: 1,
          retries: 0,
        },
      ],
      overriddenSettings: [],
    },
    tests: { status: 'passed', expected: 10, unexpected: 0, flaky: 0, skipped: 0, ...spec.tests },
    evaluation: {
      status: 'passed',
      gateEnabled: false,
      counts: { api: { ...counts }, step: { ...counts } },
      environment: [],
      confirmation: {
        mode: 'off',
        maxPasses: 0,
        passes: [],
        exceededInMainPass: 0,
        confirmed: 0,
        notConfirmed: 0,
        unresolved: 0,
        singlePass: 0,
      },
    },
    thresholdFiles: [],
    warnings: [],
    toolErrors: spec.toolErrors ?? [],
    origins: [],
    endpoints: expand(spec.endpoints),
    steps: Object.fromEntries(
      Object.entries(expand(spec.steps)).map(([key, a]) => [
        key,
        { ...a, location: null, stepErrorsFromFailedTests: 0 },
      ]),
    ),
    testBreakdown: { tests: [], omitted: 0, waterfalls: [] },
  };
}

export const OPTIONS: DeriveOptions = { env: null, prune: false, toolVersion: '0.1.0' };

export function deriveOptions(partial: Partial<DeriveOptions> = {}): DeriveOptions {
  return { ...OPTIONS, ...partial };
}

/** generated block of a file derived from runReport() with the default config. */
export function generated(partial: Partial<Generated> = {}): Generated {
  return {
    tool: { name: 'playwright-performance-regression', version: '0.1.0' },
    env: null,
    sourceRunId: 'run-0',
    sourceRunStartedAt: '2026-11-17T10:00:00.000Z',
    sourceSampleCount: 100,
    derivation: {
      preset: 'normal',
      frequentMinSamplesPerPass: 3,
      fallbackSpread: 0.2,
      margins: {
        errors: { factor: 1.5, add: 0.02, min: 0.05 },
        nonSuccess: { factor: 1.5, add: 0.02, min: 0.05 },
      },
    },
    browsers: ['chromium'],
    playwrightVersion: '1.57.0',
    host: { platform: 'linux', arch: 'x64', ci: true, cpuCount: 4, cpuModel: 'AMD EPYC 7763' },
    normalization: '0a3f9c21d47b6e',
    coldSamples: 1,
    sourcePasses: 10,
    workers: 1,
    shards: 1,
    ...partial,
  };
}

export function file(
  kind: Kind,
  entries: Record<string, ThresholdsEntry> = {},
  gen: Generated | null = generated(),
  typicalSpread: ThresholdsFile['typicalSpread'] = null,
): LoadedThresholdsFile {
  return {
    status: 'loaded',
    kind,
    path: `pw-perf-thresholds${kind === 'step' ? '.steps' : ''}.json`,
    file: { schemaVersion: 4, kind, generated: gen, typicalSpread, entries },
  };
}

export function absent(kind: Kind): LoadedThresholdsFile {
  return {
    status: 'missing',
    kind,
    path: `pw-perf-thresholds${kind === 'step' ? '.steps' : ''}.json`,
    envlessFileExists: false,
  };
}

export function existing(
  api: LoadedThresholdsFile = absent('api'),
  step: LoadedThresholdsFile = absent('step'),
): LoadedThresholds {
  return { api, step };
}

export function cfg(input: PerfConfigInput = {}): ResolvedConfig {
  return config(input);
}

/** Golden case of test/golden/derive/ or test/golden/diff/ (12-REQ-14, 12-REQ-15). */
export interface ThresholdsGoldenCase {
  file: string;
  name: string;
  description: string;
  input: {
    config: PerfConfigInput;
    options: Partial<DeriveOptions>;
    report: ReportSpec;
    existing: { api: LoadedThresholdsFile | null };
  };
  expected: unknown;
}

export const DERIVE_GOLDEN_DIR = join(GOLDEN_DIR, 'derive');
export const DIFF_GOLDEN_DIR = join(GOLDEN_DIR, 'diff');

export function loadThresholdsCases(dir: string): ThresholdsGoldenCase[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({
      file: f,
      ...(JSON.parse(readFileSync(join(dir, f), 'utf8')) as Omit<ThresholdsGoldenCase, 'file'>),
    }));
}

export function goldenExisting(c: ThresholdsGoldenCase): LoadedThresholds {
  return existing(c.input.existing.api ?? absent('api'));
}

/** A loaded thresholds file with the given content, e.g. the result of an earlier derivation. */
export function loadedFile(content: ThresholdsFile, migratedFrom?: number): LoadedThresholdsFile {
  return {
    status: 'loaded',
    kind: content.kind,
    path: `pw-perf-thresholds${content.kind === 'step' ? '.steps' : ''}.json`,
    file: structuredClone(content),
    ...(migratedFrom === undefined ? {} : { migratedFrom }),
  };
}

/** The golden set of 08-AC-29 (test/golden/stats/baseline.json). */
export interface GoldenSet {
  thresholdsRun: Record<string, (number[] | null)[]>;
  typicalSpread: ThresholdsFile['typicalSpread'];
  baselines: Record<
    string,
    {
      center: number;
      passMedians: number[];
      seenInPasses: number;
      samples: number;
      class: 'frequent' | 'rare';
      spread: number | null;
      minDetectableChange: number;
    }
  >;
}

export const GOLDEN_SET = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../golden/stats/baseline.json'), 'utf8'),
) as GoldenSet;

/**
 * The golden set as aggregates of a thresholds run: the evaluated samples of every pass, the pass
 * medians of the golden table (08-AC-29).
 */
export function goldenSetEndpoints(): Record<string, ReportAggregateSpec> {
  const result: Record<string, ReportAggregateSpec> = {};
  for (const [key, passes] of Object.entries(GOLDEN_SET.thresholdsRun)) {
    const medians = [...(GOLDEN_SET.baselines[key]?.passMedians ?? [])];
    const perPass: [number, number, number][] = [];
    const durations: [number, number][] = [];
    passes.forEach((samples, i) => {
      if (samples === null) return;
      perPass.push([i + 1, samples.length, medians.shift() ?? 0]);
      for (const ms of samples) durations.push([1, ms]);
    });
    result[key] = { durations, perPass };
  }
  return result;
}

/**
 * A key seen in every pass with `perPassN` samples at the given pass medians (each pass's
 * samples all equal its median).
 */
export function passesSpec(medians: number[], perPassN = 40): ReportAggregateSpec {
  return {
    durations: medians.map((m) => [perPassN, m]),
    perPass: medians.map((m, i) => [i + 1, perPassN, m]),
  };
}
