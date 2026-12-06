// Assembly of the run report (02, chapters 7 and 9.1).
import { roundMs } from '../format/index.ts';
import { SCHEMA_VERSIONS } from '../schema/index.ts';
import type { TestBreakdownStats } from '../stats/index.ts';
import type {
  AggregateStats,
  EvaluatedKey,
  Issue,
  KeyEvaluation,
  Kind,
  RunReport,
  RunReportAggregate,
  RunReportStepAggregate,
  SlowSample,
  StepAggregateStats,
  TestCost,
  ThresholdFileInfo,
} from '../types/index.ts';
import { stepsOutsideRequests } from '../evaluate/steps-outside.ts';
import { keyHints, withUsage } from './hints.ts';
import { collapseIssues } from './issues.ts';

/** The parts of the aggregation result (08) the report needs. */
export interface RunReportAggregates {
  endpoints: Record<string, AggregateStats>;
  /** Step aggregates (06-REQ-28); empty when measure.steps is off. */
  steps: Record<string, StepAggregateStats>;
  origins: RunReport['origins'];
  /** 08-REQ-37, 08-REQ-38; null only when rebuilding a report migrated from version 1. */
  testBreakdown: TestBreakdownStats | null;
}

/** The parts of the evaluation result (09) the report needs; its warnings go to `warnings`. */
export interface RunReportEvaluation {
  status: RunReport['evaluation']['status'];
  gateEnabled: boolean;
  counts: RunReport['evaluation']['counts'];
  /** Environment factor of every evaluated pass per kind (09-REQ-45). */
  environment: RunReport['evaluation']['environment'];
  /** 09-REQ-50. */
  confirmation: RunReport['evaluation']['confirmation'];
  perKey: Record<Kind, Record<string, EvaluatedKey>>;
  thresholdFiles: ThresholdFileInfo[];
}

/** Violated keys listed per test (02-REQ-30). */
const MAX_VIOLATED_KEYS = 10;

export interface RunReportInput {
  meta: Pick<
    RunReport,
    | 'tool'
    | 'runId'
    | 'mode'
    | 'startedAt'
    | 'finishedAt'
    | 'env'
    | 'configDir'
    | 'suite'
    | 'ci'
    | 'host'
    | 'playwright'
  >;
  /** Effective config snapshot (02-REQ-17). */
  config: RunReport['config'];
  /** Normalization fingerprint (07-REQ-21). */
  normalization: string;
  /** Step normalization fingerprint (06-REQ-25); null when measure.steps is off. */
  stepNormalization: string | null;
  /** Passes of the run (02-REQ-37); one pass when left out. */
  passes?: RunReport['passes'];
  /** Shards merged into the report (17-REQ-17); null or left out for a run without shards. */
  shards?: RunReport['shards'];
  runConditions: RunReport['runConditions'];
  tests: RunReport['tests'];
  aggregates: RunReportAggregates;
  evaluation: RunReportEvaluation;
  /** All warnings of the run in order of occurrence, including those of the evaluation. */
  warnings: Issue[];
  toolErrors: Issue[];
}

/** Code unit order, never localeCompare (02-REQ-04). */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareSlowest(a: SlowSample, b: SlowSample): number {
  return (
    b.duration - a.duration ||
    compareText(a.test.file, b.test.file) ||
    a.test.line - b.test.line ||
    a.test.repeatEachIndex - b.test.repeatEachIndex
  );
}

function buildAggregate(
  stats: AggregateStats,
  evaluated: EvaluatedKey,
  rawUrls: boolean,
): RunReportAggregate {
  const evaluation: KeyEvaluation = {
    ...structuredClone(evaluated),
    checks: withUsage(evaluated.checks),
  };
  return {
    ...stats,
    statuses: { ...stats.statuses },
    timeSources: { ...stats.timeSources },
    stats:
      stats.stats === null
        ? null
        : {
            min: roundMs(stats.stats.min),
            avg: roundMs(stats.stats.avg),
            max: roundMs(stats.stats.max),
            percentiles: Object.fromEntries(
              Object.entries(stats.stats.percentiles).map(([name, value]) => [
                name,
                roundMs(value),
              ]),
            ) as typeof stats.stats.percentiles,
          },
    ttfb:
      stats.ttfb === null
        ? null
        : {
            p50: roundMs(stats.ttfb.p50),
            p95: roundMs(stats.ttfb.p95),
            otherP50: stats.ttfb.otherP50 === null ? null : roundMs(stats.ttfb.otherP50),
          },
    // Raw URLs only with report.rawUrls (D-11, 02-REQ-16).
    slowest: stats.slowest
      .map(({ url, ...sample }) => ({
        ...sample,
        test: { ...sample.test },
        duration: roundMs(sample.duration),
        ...(rawUrls && url !== undefined ? { url } : {}),
      }))
      .sort(compareSlowest) as RunReportAggregate['slowest'],
    topTests: stats.topTests
      .map((t) => ({ ...t }))
      .sort(
        (a, b) =>
          b.sampleCount - a.sampleCount ||
          compareText(a.file, b.file) ||
          a.line - b.line ||
          compareText(a.title, b.title) ||
          compareText(a.project, b.project),
      ) as RunReportAggregate['topTests'],
    samples: {
      durations: stats.samples.durations.map(roundMs).sort((a, b) => a - b),
      sampled: stats.samples.sampled,
    },
    // Fields of 1.1.0 (08-REQ-43, 08-REQ-47), copied so the report owns its data.
    cold: stats.cold === null ? null : structuredClone(stats.cold),
    failedTimings: stats.failedTimings.map((f) => ({
      ...f,
    })) as RunReportAggregate['failedTimings'],
    evaluation,
    // Edges are constants of the scale, not rounded (08-REQ-34).
    histogram:
      stats.histogram === null
        ? null
        : {
            edges: [...stats.histogram.edges] as typeof stats.histogram.edges,
            counts: [...stats.histogram.counts] as typeof stats.histogram.counts,
          },
    hints: keyHints(stats) as RunReportAggregate['hints'],
    // Per-pass data (08-REQ-48, 02-REQ-44).
    perPass: stats.perPass.map((p) => ({ ...p })),
  };
}

function buildAggregates(
  kind: Kind,
  aggregates: Record<string, AggregateStats>,
  perKey: Record<string, EvaluatedKey>,
  rawUrls: boolean,
): Record<string, RunReportAggregate> {
  for (const key of Object.keys(perKey)) {
    if (!Object.hasOwn(aggregates, key)) {
      throw new Error(`buildRunReport: evaluation for unknown ${kind} key "${key}"`);
    }
  }
  const result: Record<string, RunReportAggregate> = {};
  for (const key of Object.keys(aggregates).sort()) {
    const stats = aggregates[key];
    const evaluation = Object.hasOwn(perKey, key) ? perKey[key] : undefined;
    if (stats === undefined || evaluation === undefined) {
      throw new Error(`buildRunReport: no evaluation for ${kind} key "${key}"`);
    }
    result[key] = buildAggregate(stats, evaluation, rawUrls);
  }
  return result;
}

/** Step aggregates: the common fields plus location and stepErrorsFromFailedTests (06-REQ-28). */
function buildStepAggregates(
  aggregates: Record<string, StepAggregateStats>,
  perKey: Record<string, EvaluatedKey>,
  outside: ReadonlyMap<string, number>,
): Record<string, RunReportStepAggregate> {
  const common = buildAggregates('step', aggregates, perKey, false);
  const result: Record<string, RunReportStepAggregate> = {};
  for (const [key, aggregate] of Object.entries(common)) {
    const stats = aggregates[key];
    // A failed step whose endpoints did not get slower (09-REQ-68, 11-REQ-34).
    const endpoints = outside.get(key);
    const hints =
      endpoints === undefined
        ? aggregate.hints
        : [
            ...aggregate.hints,
            { code: 'HINT_STEP_OUTSIDE_REQUESTS' as const, params: { endpoints } },
          ].slice(0, 3);
    result[key] = {
      ...aggregate,
      hints: hints as RunReportStepAggregate['hints'],
      location: stats?.location == null ? null : { ...stats.location },
      stepErrorsFromFailedTests: stats?.stepErrorsFromFailedTests ?? 0,
    } as RunReportStepAggregate;
  }
  return result;
}

/** Adds violatedKeys from the evaluation of the endpoints and drops the key lists (08-REQ-37). */
function buildTestBreakdown(
  breakdown: TestBreakdownStats | null,
  endpoints: Record<string, RunReportAggregate>,
): RunReport['testBreakdown'] {
  if (breakdown === null) return null;
  const tests = breakdown.tests.map(({ keys, topKeys, ...test }): TestCost => {
    const violated = keys
      .filter((key) => endpoints[key]?.evaluation.result === 'fail')
      .sort(compareText);
    return {
      ...test,
      topKeys: topKeys.map((k) => ({ ...k })) as TestCost['topKeys'],
      violatedKeys: violated.slice(0, MAX_VIOLATED_KEYS) as TestCost['violatedKeys'],
      violatedKeyCount: violated.length,
    };
  });
  return {
    tests,
    omitted: breakdown.omitted,
    waterfalls: structuredClone(breakdown.waterfalls) as NonNullable<
      RunReport['testBreakdown']
    >['waterfalls'],
  };
}

/**
 * Builds the run report from the results of the run. Pure; applies rounding (02-REQ-07),
 * ordering (02-REQ-20) and the raw URL policy (02-REQ-16), and adds check.usage (11-REQ-30),
 * hints (11-REQ-34) and testBreakdown.tests[].violated* (08-REQ-37). Every aggregate must have
 * exactly one evaluation; a mismatch is a programming error and throws.
 */
export function buildRunReport(input: RunReportInput): RunReport {
  const { meta, aggregates, evaluation } = input;
  const rawUrls = input.config.report?.rawUrls === true;
  const kindOrder: Record<Kind, number> = { api: 0, step: 1 };
  const endpoints = buildAggregates('api', aggregates.endpoints, evaluation.perKey.api, rawUrls);
  return {
    schemaVersion: SCHEMA_VERSIONS.runReport,
    tool: { ...meta.tool },
    runId: meta.runId,
    mode: meta.mode,
    startedAt: meta.startedAt,
    finishedAt: meta.finishedAt,
    env: meta.env,
    configDir: meta.configDir,
    ...(meta.suite === undefined ? {} : { suite: { ...meta.suite } }),
    config: structuredClone(input.config),
    normalization: input.normalization,
    stepNormalization: input.stepNormalization,
    ci: meta.ci === null ? null : { ...meta.ci },
    host: { ...meta.host },
    playwright: { ...meta.playwright },
    passes:
      input.passes === undefined
        ? { planned: 1, completed: 1, failed: [] }
        : { ...input.passes, failed: [...input.passes.failed].sort((a, b) => a - b) },
    shards:
      input.shards === undefined || input.shards === null ? null : structuredClone(input.shards),
    runConditions: structuredClone(input.runConditions),
    tests: { ...input.tests },
    evaluation: {
      status: evaluation.status,
      gateEnabled: evaluation.gateEnabled,
      counts: structuredClone(evaluation.counts),
      environment: structuredClone(evaluation.environment),
      confirmation: structuredClone(evaluation.confirmation),
    },
    thresholdFiles: evaluation.thresholdFiles
      .map((file) => ({
        ...file,
        generated: file.generated === null ? null : structuredClone(file.generated),
        unseenKeys: [...file.unseenKeys].sort(compareText),
      }))
      .sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind]),
    warnings: firstIssue(collapseIssues(input.warnings), 'THRESHOLDS_METHOD_OUTDATED'),
    toolErrors: collapseIssues(input.toolErrors),
    origins: aggregates.origins
      .map((o) => ({ ...o }))
      .sort((a, b) => compareText(a.origin, b.origin)),
    endpoints,
    steps: buildStepAggregates(
      aggregates.steps,
      evaluation.perKey.step,
      new Map(stepsOutsideRequests(aggregates, evaluation).map((s) => [s.key, s.endpoints])),
    ),
    testBreakdown: buildTestBreakdown(aggregates.testBreakdown, endpoints),
  };
}

/**
 * The issue with `code` moved to the front (09-REQ-55: THRESHOLDS_METHOD_OUTDATED is the first
 * warning of every output); the others keep their order.
 */
function firstIssue(issues: Issue[], code: string): Issue[] {
  const first = issues.filter((issue) => issue.code === code);
  return first.length === 0 ? issues : [...first, ...issues.filter((issue) => issue.code !== code)];
}
