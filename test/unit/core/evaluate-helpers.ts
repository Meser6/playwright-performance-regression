// Test helpers for the evaluation (09): compact aggregates, config, options and the golden cases
// under test/golden/evaluate/.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveConfig } from '../../../src/core/config/index.ts';
import type { PerfConfigInput, ResolvedConfig } from '../../../src/core/config/index.ts';
import { evaluate as evaluateRun } from '../../../src/core/evaluate/index.ts';
import type {
  ConfirmationPassInput,
  EvaluateOptions,
  Evaluation,
  LoadedThresholds,
  LoadedThresholdsFile,
} from '../../../src/core/evaluate/index.ts';
import { roundMs } from '../../../src/core/format/index.ts';
import { histogram, percentile, percentileNames } from '../../../src/core/stats/index.ts';
import type {
  AggregateStats,
  Kind,
  ThresholdsEntry,
  ThresholdsFile,
} from '../../../src/core/types/index.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';

/**
 * Compact form of an aggregate: `durations` as runs of [count, ms] of successful samples,
 * `errors` error samples (status 500) and `other` samples that are neither (status 404).
 */
export interface AggregateSpec {
  durations?: [number, number][];
  errors?: number;
  other?: number;
  /** Status label of the `other` samples; 404 by default. */
  otherStatus?: string;
  /**
   * Per-pass data as [pass, n, median]; by default one pass 1 with every successful sample and
   * the median of `durations` (08-REQ-48).
   */
  perPass?: [number, number, number][];
}

/** Expands a compact aggregate into AggregateStats as the aggregator (08) builds it. */
export function aggregate(spec: AggregateSpec, level = 'p95'): AggregateStats {
  const durations = (spec.durations ?? [])
    .flatMap(([count, ms]) => Array.from({ length: count }, () => ms))
    .sort((a, b) => a - b);
  const errors = spec.errors ?? 0;
  const other = spec.other ?? 0;
  const n = durations.length;
  const statuses: Record<string, number> = {};
  if (n > 0) statuses['200'] = n;
  if (other > 0) statuses[spec.otherStatus ?? '404'] = other;
  if (errors > 0) statuses['500'] = errors;
  return {
    count: n + errors + other,
    successCount: n,
    errorCount: errors,
    fromFailedTests: 0,
    testCount: 1,
    statuses,
    timeSources: { browser: n + errors + other, node: 0 },
    stats:
      n === 0
        ? null
        : {
            min: durations[0] ?? 0,
            avg: roundMs(durations.reduce((a, b) => a + b, 0) / n),
            max: durations[n - 1] ?? 0,
            percentiles: Object.fromEntries(
              percentileNames(level).map(([name, p]) => [
                name,
                roundMs(percentile(durations, p) ?? 0),
              ]),
            ),
          },
    ttfb: null,
    slowest: [],
    topTests: [],
    samples: { durations, sampled: false },
    histogram: (n === 0 ? null : histogram(durations)) as AggregateStats['histogram'],
    cold: null,
    // 404 and 500 are outside the default successStatuses (08-REQ-46).
    nonSuccessCount: other + errors,
    failedTimings: [],
    perPass:
      spec.perPass?.map(([pass, count, median]) => ({ pass, n: count, median })) ??
      (n === 0 ? [] : [{ pass: 1, n, median: roundMs(percentile(durations, 50) ?? 0) }]),
  };
}

/** testBreakdown of runs without per-test data (08-REQ-37). */
export const NO_TEST_BREAKDOWN = { tests: [], omitted: 0, waterfalls: [] };

export function config(input: PerfConfigInput = {}): ResolvedConfig {
  const result = resolveConfig(input, {});
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.value.config;
}

export const SOURCE: EvaluateOptions['source'] = {
  browsers: ['chromium'],
  playwrightVersion: '1.57.0',
  host: { platform: 'linux', arch: 'x64', ci: true, cpuCount: 4, cpuModel: 'AMD EPYC 7763' },
  normalization: '0a3f9c21d47b6e',
  stepNormalization: null,
};

/** A completed confirmation pass of a test run (09-REQ-50) for the evaluation tests. */
export function confirmationPass(
  pass: number,
  partial: Partial<ConfirmationPassInput> = {},
): ConfirmationPassInput {
  return {
    pass,
    shard: null,
    extra: true,
    status: 'completed',
    tests: { expected: 1, unexpected: 0, flaky: 0, skipped: 0 },
    failedOnlyHere: 0,
    startedAt: '2026-11-18T10:05:00.000Z',
    finishedAt: '2026-11-18T10:10:00.000Z',
    ...partial,
  };
}

type Aggregated = Parameters<typeof evaluateRun>[0];

/**
 * evaluate() of the tests that do not test the confirmation itself (09, chapter 6.2: an
 * exceedance in the tables is a confirmed one): without `confirmation` in the options, a test run
 * repeats its main pass in both confirmation passes, and a thresholds run confirms with its own
 * passes 2 and 3 (09-REQ-15).
 */
export function evaluate(
  aggregates: Aggregated,
  thresholds: LoadedThresholds,
  cfg: ResolvedConfig,
  opts: TestEvaluateOptions,
): Evaluation {
  if (opts.confirmation !== undefined) {
    return evaluateRun(aggregates, thresholds, cfg, { ...opts, confirmation: opts.confirmation });
  }
  const all = [...Object.values(aggregates.endpoints), ...Object.values(aggregates.steps ?? {})];
  const later = [...new Set(all.flatMap((stats) => stats.perPass.map((p) => p.pass)))]
    .filter((pass) => pass >= 2 && pass <= 3)
    .sort();
  const extra = opts.mode === 'test';
  const passes = (numbers: number[]) =>
    cfg.run.confirm ? numbers.map((pass) => confirmationPass(pass, { extra })) : [];
  if (later.length > 0) {
    return evaluateRun(aggregates, thresholds, cfg, {
      ...opts,
      confirmation: { enabled: cfg.run.confirm, passes: passes(later) },
    });
  }
  const repeat = <T extends { perPass: { pass: number; n: number; median: number }[] }>(
    stats: T,
  ): T => {
    const main = stats.perPass.find((p) => p.pass === 1);
    return main === undefined
      ? stats
      : { ...stats, perPass: [main, { ...main, pass: 2 }, { ...main, pass: 3 }] };
  };
  const map = <T extends { perPass: { pass: number; n: number; median: number }[] }>(
    record: Record<string, T>,
  ): Record<string, T> =>
    Object.fromEntries(Object.entries(record).map(([key, stats]) => [key, repeat(stats)]));
  const repeated = {
    ...aggregates,
    endpoints: map(aggregates.endpoints),
    ...(aggregates.steps === undefined ? {} : { steps: map(aggregates.steps) }),
  } as Aggregated;
  const evaluation = evaluateRun(repeated, thresholds, cfg, {
    ...opts,
    confirmation: { enabled: cfg.run.confirm, passes: passes([2, 3]) },
  });
  return evaluation;
}

/** Options of the helper evaluate(): without `confirmation`, the main pass repeats. */
export type TestEvaluateOptions = Omit<EvaluateOptions, 'confirmation'> &
  Partial<Pick<EvaluateOptions, 'confirmation'>>;

export function options(partial: Partial<EvaluateOptions> = {}): TestEvaluateOptions {
  return {
    mode: 'test',
    env: null,
    fatalToolError: false,
    source: SOURCE,
    startedAt: '2026-11-18T10:00:00.000Z',
    ...partial,
  };
}

export function thresholdsFile(
  kind: Kind,
  entries: Record<string, ThresholdsEntry>,
  generated: ThresholdsFile['generated'] = null,
  typicalSpread: ThresholdsFile['typicalSpread'] = null,
): ThresholdsFile {
  return { schemaVersion: 4, kind, generated, typicalSpread, entries };
}

/** A baseline of an entry (02-REQ-45): K passes with the same median, spread `spread`. */
export function baseline(
  center: number,
  seenInPasses = 5,
  spread: number | null = seenInPasses === 1 ? null : 0.02,
  cls: 'frequent' | 'rare' = 'frequent',
): NonNullable<ThresholdsEntry['baseline']> {
  return {
    center,
    passMedians: Array.from({ length: Math.min(seenInPasses, 20) }, () => center) as NonNullable<
      ThresholdsEntry['baseline']
    >['passMedians'],
    seenInPasses,
    samples: cls === 'frequent' ? 20 * seenInPasses : seenInPasses,
    class: cls,
    spread,
  };
}

/** Typical spread of a file (08-REQ-52): frequent 0.02 from 3 keys, rare fallback. */
export const TYPICAL_SPREAD: NonNullable<ThresholdsFile['typicalSpread']> = {
  frequent: { value: 0.02, keys: 3 },
  rare: { value: 0.2, keys: 0 },
};

export function loaded(
  kind: Kind,
  entries: Record<string, ThresholdsEntry> = {},
  generated: ThresholdsFile['generated'] = null,
  typicalSpread: ThresholdsFile['typicalSpread'] = TYPICAL_SPREAD,
): LoadedThresholdsFile {
  return {
    status: 'loaded',
    kind,
    path: `pw-perf-thresholds${kind === 'step' ? '.steps' : ''}.json`,
    file: thresholdsFile(kind, entries, generated, typicalSpread),
  };
}

export function missing(kind: Kind, envlessFileExists = false, env?: string): LoadedThresholdsFile {
  const label = env === undefined ? '' : `.${env}`;
  return {
    status: 'missing',
    kind,
    path: `pw-perf-thresholds${kind === 'step' ? '.steps' : ''}${label}.json`,
    envlessFileExists,
  };
}

export function invalid(kind: Kind): LoadedThresholdsFile {
  const path = `pw-perf-thresholds${kind === 'step' ? '.steps' : ''}.json`;
  return {
    status: 'invalid',
    kind,
    path,
    issues: [
      {
        code: 'SCHEMA_INVALID_JSON',
        source: path,
        message: `${path}: not valid JSON`,
        problems: [],
      },
    ],
  };
}

/** The thresholds files of every kind. */
export function files(
  api: LoadedThresholdsFile = loaded('api'),
  step: LoadedThresholdsFile = {
    status: 'missing',
    kind: 'step',
    path: 'pw-perf-thresholds.steps.json',
    envlessFileExists: false,
  },
): LoadedThresholds {
  return { api, step };
}

export function aggregates(
  endpoints: Record<string, AggregateSpec>,
  level = 'p95',
): { endpoints: Record<string, AggregateStats> } {
  const expand = (specs: Record<string, AggregateSpec>) =>
    Object.fromEntries(Object.entries(specs).map(([key, s]) => [key, aggregate(s, level)]));
  return { endpoints: expand(endpoints) };
}

/** One golden case of test/golden/evaluate/ (12-REQ-15). */
export interface EvaluateGoldenCase {
  file: string;
  name: string;
  description: string;
  input: {
    config: PerfConfigInput;
    options: Partial<EvaluateOptions>;
    thresholds: LoadedThresholds;
    aggregates: { endpoints: Record<string, AggregateSpec> };
  };
  expected: EvaluationSummary;
}

export const EVALUATE_GOLDEN_DIR = join(GOLDEN_DIR, 'evaluate');

export function loadEvaluateCases(): EvaluateGoldenCase[] {
  return readdirSync(EVALUATE_GOLDEN_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((file) => ({
      file,
      ...(JSON.parse(readFileSync(join(EVALUATE_GOLDEN_DIR, file), 'utf8')) as Omit<
        EvaluateGoldenCase,
        'file'
      >),
    }));
}

export function runGoldenCase(c: EvaluateGoldenCase): {
  evaluation: Evaluation;
  cfg: ResolvedConfig;
} {
  const cfg = config(c.input.config);
  const level = cfg.checks.time.percentile.level;
  const evaluation = evaluateInput(c, cfg, level);
  return { evaluation, cfg };
}

function evaluateInput(c: EvaluateGoldenCase, cfg: ResolvedConfig, level: string): Evaluation {
  return evaluate(
    aggregates(c.input.aggregates.endpoints, level),
    { ...files(), ...c.input.thresholds },
    cfg,
    options(c.input.options),
  );
}

/** The part of an Evaluation a golden case states: gate result, counters, violations, issues. */
export interface EvaluationSummary {
  status: Evaluation['status'];
  gateEnabled: boolean;
  counts: Evaluation['counts'];
  violations: {
    kind: Kind;
    key: string;
    rule: string;
    actual: number;
    limit: number;
    blocking: boolean;
  }[];
  notEvaluated: { kind: Kind; key: string; reason: string | null }[];
  warnings: string[];
  toolErrors: string[];
}

export function summarize(evaluation: Evaluation): EvaluationSummary {
  const kinds: Kind[] = ['api'];
  return {
    status: evaluation.status,
    gateEnabled: evaluation.gateEnabled,
    counts: evaluation.counts,
    violations: kinds.flatMap((kind) =>
      Object.entries(evaluation.perKey[kind]).flatMap(([key, e]) =>
        e.checks
          .filter((c) => !c.passed)
          .map((c) => ({
            kind,
            key,
            rule: c.rule,
            actual: c.actual,
            limit: c.limit,
            blocking: c.blocking,
          })),
      ),
    ),
    notEvaluated: kinds.flatMap((kind) =>
      Object.entries(evaluation.perKey[kind])
        .filter(([, e]) => e.result === 'not-evaluated')
        .map(([key, e]) => ({ kind, key, reason: e.reason })),
    ),
    warnings: evaluation.warnings.map((w) => w.code),
    toolErrors: evaluation.toolErrors.map((w) => w.code),
  };
}

/**
 * Compact JSON of the golden files: a value whose one-line form fits in 140 columns stays on
 * one line, so an aggregate or a violation is one line.
 */
export function compactJson(value: unknown, indent = ''): string {
  const flat = JSON.stringify(value);
  if (value === null || typeof value !== 'object' || flat.length + indent.length <= 140) {
    return flat;
  }
  const next = `${indent}  `;
  if (Array.isArray(value)) {
    return `[\n${value.map((v) => next + compactJson(v, next)).join(',\n')}\n${indent}]`;
  }
  const body = Object.entries(value)
    .map(([k, v]) => `${next}${JSON.stringify(k)}: ${compactJson(v, next)}`)
    .join(',\n');
  return `{\n${body}\n${indent}}`;
}
