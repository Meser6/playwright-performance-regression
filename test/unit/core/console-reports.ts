// Golden run reports of the console built with evaluate() and buildRunReport() (09, chapter 8.3;
// 09-AC-63, 09-AC-69, 09-AC-70): `failed-run` with every kind of row, `unconfirmed-only` (G15) and
// `confirmation-off` (G17). Also the source of the junit.xml and HTML tests of the same texts.
import type { PerfConfigInput } from '../../../src/core/config/index.ts';
import { resolveConfig } from '../../../src/core/config/index.ts';
import { evaluate, withoutEvaluation } from '../../../src/core/evaluate/index.ts';
import { failedInConfirmationWarning } from '../../../src/core/evaluate/index.ts';
import type { ConfirmationPassInput, EvaluateOptions } from '../../../src/core/evaluate/index.ts';
import { buildRunReport } from '../../../src/core/report/index.ts';
import type { TestCostStats } from '../../../src/core/stats/index.ts';
import type {
  AggregateStats,
  Issue,
  RunReport,
  StepAggregateStats,
  ThresholdsEntry,
  ThresholdsFile,
} from '../../../src/core/types/index.ts';
import { loadCases } from '../../contract/golden.ts';
import type { AggregateSpec } from './evaluate-helpers.ts';
import {
  aggregates,
  baseline,
  confirmationPass,
  files,
  loaded,
  missing,
  options,
  SOURCE,
} from './evaluate-helpers.ts';
import { GOLDEN_SET, generated } from './thresholds-helpers.ts';
import { requestsPendingWarning } from '../../../src/reporter/session.ts';

/** A key of the main pass: its spec, and the medians of confirmation passes 2 and 3. */
export interface KeySpec extends Omit<AggregateSpec, 'perPass'> {
  entry?: ThresholdsEntry;
  later?: number[];
  slowest?: { ms: number; title: string; file: string; line: number };
  /** Tests of the key (topTests, at most 5) and testCount when it differs from their number. */
  tests?: TestRef[];
  testCount?: number;
}

/** A test of project chromium (08-REQ-06). */
export interface TestRef {
  title: string;
  file: string;
  line: number;
}

export interface ReportSpec {
  config?: PerfConfigInput;
  keys: Record<string, KeySpec>;
  steps?: Record<string, KeySpec>;
  env?: string | null;
  /** Number of confirmation passes that ran. */
  confirmations?: number;
  /** Fields of confirmation pass k (2, 3) that differ from a completed pass, e.g. failedOnlyHere. */
  passes?: Record<number, Partial<ConfirmationPassInput>>;
  /** A thresholds run of 5 passes; `later` holds the medians of passes 2 and 3. */
  thresholdsRun?: boolean;
  /** A measure-only run (20): no thresholds, nothing is evaluated. */
  measureOnly?: boolean;
  /** Tool errors of the run (exit code 3). */
  toolErrors?: Issue[];
  /** Warnings of the run before those of the evaluation. */
  warnings?: Issue[];
  /** typicalSpread of the endpoints file; default TYPICAL_SPREAD. */
  typicalSpread?: ThresholdsFile['typicalSpread'];
  /** testBreakdown: tests with the keys they called (08-REQ-37). */
  breakdown?: { tests: (TestRef & { keys: string[] })[]; omitted?: number };
}

/** Sets topTests and testCount of the keys that name their tests. */
function withTests(stats: Record<string, AggregateStats>, keys: Record<string, KeySpec>): void {
  for (const [key, { tests, testCount }] of Object.entries(keys)) {
    const aggregate = stats[key];
    if (aggregate === undefined || tests === undefined) continue;
    aggregate.topTests = tests.map((t) => ({
      ...t,
      project: 'chromium',
      sampleCount: aggregate.count,
    })) as AggregateStats['topTests'];
    aggregate.testCount = testCount ?? tests.length;
  }
}

/** TestCostStats of a test with the keys it called. */
function testCost(test: TestRef & { keys: string[] }): TestCostStats {
  const keys = [...test.keys].sort();
  return {
    ...test,
    project: 'chromium',
    executions: 1,
    requestCount: keys.length,
    errorCount: 0,
    totalMs: 100 * keys.length,
    maxRequestMs: 100,
    keyCount: keys.length,
    topKeys: keys
      .slice(0, 3)
      .map((key) => ({ key, count: 1, totalMs: 100 })) as TestCostStats['topKeys'],
    keys,
  };
}

/** Entry with a usual time from 5 passes. */
export function usual(center: number, spread = 0.02): ThresholdsEntry {
  return {
    baseline: { ...baseline(center), spread },
    maxErrorRate: 0.05,
    maxNonSuccessRate: 0.05,
    source: { count: 100, successCount: 100, passes: 5, share: 0.1, workers: 3 },
  };
}

function medianOf(spec: KeySpec): number | null {
  const all = (spec.durations ?? []).flatMap(([n, ms]) => Array.from({ length: n }, () => ms));
  all.sort((a, b) => a - b);
  return all[Math.ceil(all.length / 2) - 1] ?? null;
}

function withPasses(keys: Record<string, KeySpec>): Record<string, AggregateSpec> {
  return Object.fromEntries(
    Object.entries(keys).map(([key, spec]) => {
      const n = (spec.durations ?? []).reduce((sum, [count]) => sum + count, 0);
      const main = medianOf(spec);
      const perPass: [number, number, number][] = main === null ? [] : [[1, n, main]];
      (spec.later ?? []).forEach((median, i) => perPass.push([i + 2, n, median]));
      return [key, { ...spec, perPass }];
    }),
  );
}

/** A valid run report of a measurement run with these keys. */
export function buildReport(spec: ReportSpec): RunReport {
  const resolved = resolveConfig(spec.config ?? {}, {});
  if (!resolved.ok) throw new Error(JSON.stringify(resolved.issues));
  const { config: cfg, snapshot } = resolved.value;
  const env = spec.env ?? null;
  const meta = structuredClone(
    loadCases('run-report').find((c) => c.dir === 'valid' && c.file === 'full-run.json')?.input,
  ) as RunReport;
  const data = {
    ...aggregates(withPasses(spec.keys)),
    steps: Object.fromEntries(
      Object.entries(aggregates(withPasses(spec.steps ?? {})).endpoints).map(([key, stats]) => [
        key,
        {
          ...stats,
          location: { file: 'tests/app.spec.ts', line: 1 },
          stepErrorsFromFailedTests: 0,
        } as StepAggregateStats,
      ]),
    ),
    origins: [{ origin: 'https://app.example', label: '', requestCount: 100 }],
    testBreakdown: {
      tests: (spec.breakdown?.tests ?? []).map(testCost),
      omitted: spec.breakdown?.omitted ?? 0,
      waterfalls: [],
    },
    issues: [],
  };
  withTests(data.endpoints, spec.keys);
  withTests(data.steps, spec.steps ?? {});
  for (const [key, { slowest }] of Object.entries(spec.keys)) {
    const aggregate = data.endpoints[key];
    if (slowest === undefined || aggregate === undefined) continue;
    const { ms: duration, title, file, line } = slowest;
    aggregate.slowest = [
      {
        duration,
        startedAt: '2026-11-18T10:00:00.000Z',
        test: { title, file, line, project: 'chromium', repeatEachIndex: 0 },
      },
    ];
  }
  const entries = (keys: Record<string, KeySpec>) =>
    Object.fromEntries(
      Object.entries(keys).flatMap(([key, { entry }]) =>
        entry === undefined ? [] : [[key, entry]],
      ),
    );
  const file = loaded(
    'api',
    entries(spec.keys),
    generated({ sourcePasses: 5, workers: 3, env }),
    ...(spec.typicalSpread === undefined ? [] : [spec.typicalSpread]),
  );
  if (env !== null) file.path = `pw-perf-thresholds.${env}.json`;
  const steps =
    spec.steps === undefined
      ? missing('step')
      : loaded('step', entries(spec.steps), generated({ sourcePasses: 5, workers: 3, env }));
  const mode =
    spec.measureOnly === true ? 'measure' : spec.thresholdsRun === true ? 'thresholds' : 'test';
  const extra = mode === 'test';
  const planned = mode === 'thresholds' ? 5 : 1;
  const numbers = Array.from({ length: spec.confirmations ?? 2 }, (_, i) => i + 2);
  const evaluation =
    mode === 'measure'
      ? withoutEvaluation(data)
      : evaluate(data, files(file, steps), cfg, {
          ...options({ mode, env, passes: planned, workers: 3 }),
          // The step file comes from a run with the same step normalization.
          ...(spec.steps === undefined
            ? {}
            : { source: { ...SOURCE, stepNormalization: SOURCE.normalization } }),
          confirmation: {
            enabled: cfg.run.confirm,
            passes: cfg.run.confirm
              ? numbers.map((pass) => confirmationPass(pass, { extra, ...spec.passes?.[pass] }))
              : [],
          },
        } as EvaluateOptions);
  return buildRunReport({
    meta: {
      ...meta,
      mode,
      env,
      configDir: '/home/ci/app',
      tool: { ...meta.tool, version: '2.0.0' },
      ci: {
        provider: 'github',
        commit: '3f2a91c0d4e5b6a7c8d9e0f1a2b3c4d5e6f7a8b9',
        branch: 'main',
        buildUrl: null,
      },
    },
    config: snapshot,
    normalization: meta.normalization,
    stepNormalization: spec.steps === undefined ? null : meta.normalization,
    passes: {
      planned,
      completed: planned + (extra && cfg.run.confirm ? numbers.length : 0),
      failed: [],
    },
    shards: null,
    runConditions: {
      workers: 3,
      projects: [
        { name: 'chromium', role: 'measured', browserName: 'chromium', repeatEach: 1, retries: 0 },
      ],
      overriddenSettings: [],
    },
    tests: { status: 'passed', expected: 48, unexpected: 0, flaky: 0, skipped: 0 },
    aggregates: data,
    evaluation,
    warnings: [...(spec.warnings ?? []), ...evaluation.warnings],
    toolErrors: [...(spec.toolErrors ?? []), ...evaluation.toolErrors],
  });
}

const ORDERS = 'GET /api/orders/:id';
const OPEN_ORDER = {
  ms: 1240,
  title: 'orders › open order',
  file: 'tests/orders.spec.ts',
  line: 42,
};

/**
 * Ten warnings with their own message and the same hint (09-REQ-60), built by the reporter's own
 * function so the texts are those of the current code (12-REQ-23).
 */
export const PENDING: Issue[] = Array.from({ length: 10 }, (_, i) =>
  requestsPendingWarning(new Map([['GET /api/events/live', i + 2]])),
).filter((w): w is Issue => w !== null);

const FAILED_RUN: ReportSpec = {
  env: 'qa',
  warnings: PENDING,
  keys: {
    [ORDERS]: {
      durations: [
        [10, 900],
        [9, 1180],
        [1, 1240],
      ],
      later: [880, 910],
      entry: usual(200, 0.05),
      slowest: OPEN_ORDER,
    },
    'POST /api/orders': {
      durations: [[4, 257]],
      other: 16,
      otherStatus: '401',
      entry: usual(240),
    },
    'GET /api/search?q': { durations: [[20, 900]], later: [322], entry: usual(300, 0.25) },
    'GET /api/reports/:id': { durations: [[20, 2400]], later: [870], entry: usual(800, 0.25) },
    'GET /api/cart': { durations: [[20, 128]], entry: usual(120) },
    'GET /api/tickets': { durations: [[20, 193]], entry: usual(180) },
    'GET /api/teams': { durations: [[20, 161]], entry: usual(150) },
    'GET /api/users/:id': { durations: [[8, 90]] },
    'POST /api/reports/export': {
      durations: [[6, 2150]],
      later: [2140, 2180],
      entry: {
        maxMedian: 2000,
        gate: 'warn',
        until: '2026-12-31',
        note: 'Depends on report service, tracked in backlog',
      },
      slowest: { ms: 2400, title: 'reports › export', file: 'tests/reports.spec.ts', line: 18 },
    },
    'GET /api/version': { other: 3 },
  },
};

/** G14–G17 with few keys: five with a usual time, so the environment is measured. */
export function smallRun(
  orders: Pick<KeySpec, 'durations' | 'later'>,
  config: PerfConfigInput = {},
): ReportSpec {
  const other = (center: number): KeySpec => ({ durations: [[8, center]], entry: usual(center) });
  return {
    config,
    confirmations: orders.later?.length ?? 0,
    keys: {
      [ORDERS]: { ...orders, entry: usual(200, 0.05), slowest: OPEN_ORDER },
      'GET /api/cart': other(120),
      'GET /api/tickets': other(180),
      'GET /api/users': other(90),
      'POST /api/orders': other(240),
    },
  };
}

/** Test T of the step of 09-AC-76. */
export const STEP_TEST: TestRef = {
  title: 'offers › add offer',
  file: 'tests/offers.spec.ts',
  line: 12,
};
/** The 12 endpoints of T (09-AC-76). */
export const STEP_ENDPOINTS = Array.from(
  { length: 12 },
  (_, i) => `GET /api/offers/e${String(i + 1).padStart(2, '0')}`,
);

/** A step entry of 5 passes whose pass medians fall into two groups (08-AC-38, 09-AC-77). */
export function twoTimesEntry(): ThresholdsEntry {
  return {
    baseline: {
      center: 210,
      passMedians: [200, 205, 470, 480, 210],
      seenInPasses: 5,
      samples: 5,
      class: 'rare',
      spread: 0.02,
    },
    maxErrorRate: 0.05,
    source: { count: 5, successCount: 5, passes: 5, share: 0.1, workers: 3 },
  };
}

/**
 * 09-AC-76: step "Add offer" of one test T (usually 4920 ms, now 12 900 / 12 700 / 13 100 ms), its
 * 12 endpoints as usual (one slower only in the main pass, not confirmed), the environment ×1.00.
 * `endpoint` replaces the spec of the first endpoint, `step` merges into the step's spec.
 */
export function stepOutsideSpec(
  change: {
    endpoint?: KeySpec;
    step?: Partial<KeySpec>;
    endpoints?: (center: number) => KeySpec;
    extraSteps?: Record<string, KeySpec>;
    breakdown?: ReportSpec['breakdown'];
    config?: PerfConfigInput;
  } = {},
): ReportSpec {
  const endpoint =
    change.endpoints ?? ((c: number): KeySpec => ({ durations: [[20, c]], entry: usual(c) }));
  const keys: Record<string, KeySpec> = Object.fromEntries(
    STEP_ENDPOINTS.map((key, i) => [key, endpoint(100 + 10 * i)]),
  );
  keys[STEP_ENDPOINTS[1] ?? ''] = { durations: [[20, 400]], later: [110, 110], entry: usual(110) };
  if (change.endpoint !== undefined) keys[STEP_ENDPOINTS[0] ?? ''] = change.endpoint;
  return {
    ...(change.config === undefined ? {} : { config: change.config }),
    keys,
    steps: {
      'Add offer': {
        durations: [[1, 12900]],
        later: [12700, 13100],
        entry: {
          ...usual(4920),
          source: { count: 5, successCount: 5, passes: 5, share: 0.1, workers: 3 },
        },
        tests: [STEP_TEST],
        ...change.step,
      },
      ...change.extraSteps,
    },
    breakdown: change.breakdown ?? { tests: [{ ...STEP_TEST, keys: STEP_ENDPOINTS }] },
  };
}

/**
 * 09-AC-78: run 4 of 08-AC-30 (every endpoint ×1.40 of its usual time, nothing over its limit) on
 * the baselines of the golden set (08-AC-29), 8 samples per endpoint.
 */
export function environmentSlowSpec(config: PerfConfigInput = {}): ReportSpec {
  const medians =
    (
      GOLDEN_SET as unknown as { tests: { run: number; medians: Record<string, number> }[] }
    ).tests.find((r) => r.run === 4)?.medians ?? {};
  const keys: Record<string, KeySpec> = {};
  for (const [key, b] of Object.entries(GOLDEN_SET.baselines)) {
    const { minDetectableChange: _, ...baseline } = b;
    keys[key] = {
      durations: [[8, medians[key] ?? b.center]],
      entry: {
        baseline: baseline as NonNullable<ThresholdsEntry['baseline']>,
        maxErrorRate: 0.05,
        maxNonSuccessRate: 0.05,
      },
    };
  }
  return { config, keys, typicalSpread: GOLDEN_SET.typicalSpread, confirmations: 0 };
}

const EQUIPMENT_TEST: TestRef = {
  title: 'equipment › check equipment',
  file: 'tests/equipment.spec.ts',
  line: 31,
};

/**
 * G19 (09-AC-81): orders slower in all 3 passes; GET /api/equipment/:id slower in passes 1 and 2
 * and without a sample in pass 3, where its only test passed in the main pass but failed.
 * `confirmed: false`: orders back to usual in pass 2 (09-AC-81 (b)).
 */
export function confirmationIncompleteSpec(confirmed = true): ReportSpec {
  const run = smallRun({ durations: [[8, 900]], later: confirmed ? [880, 910] : [205] });
  return {
    ...run,
    confirmations: 2,
    keys: {
      ...run.keys,
      'GET /api/equipment/:id': {
        durations: [[6, 700]],
        later: [690],
        entry: usual(200, 0.05),
        tests: [EQUIPMENT_TEST],
      },
    },
    passes: {
      3: { failedOnlyHere: 1, tests: { expected: 47, unexpected: 1, flaky: 0, skipped: 0 } },
    },
    warnings: [failedInConfirmationWarning(3, 2, [EQUIPMENT_TEST]) as Issue],
  };
}

/** A measure-only run: 12 endpoints, one with failed responses and one never timed; 2 steps. */
export function measureSpec(over: Partial<ReportSpec> = {}): ReportSpec {
  return {
    measureOnly: true,
    keys: {
      ...Object.fromEntries(
        Array.from({ length: 10 }, (_, i) => [
          `GET /api/list-${String(i).padStart(2, '0')}`,
          { durations: [[8, 100 + 10 * i]] as [number, number][] },
        ]),
      ),
      [ORDERS]: { durations: [[8, 900]], errors: 1, other: 2 },
      'GET /api/gone': { other: 3 },
    },
    breakdown: {
      tests: [
        {
          title: 'orders › open order',
          file: 'tests/orders.spec.ts',
          line: 42,
          keys: [ORDERS, 'GET /api/list-00'],
        },
      ],
    },
    steps: { 'Open the cart': { durations: [[8, 640]] }, Pay: { durations: [[8, 1210]] } },
    ...over,
  };
}

export const CONSOLE_REPORTS: Record<string, { description: string; spec: ReportSpec }> = {
  measure: {
    description:
      '20-AC-06, 20-AC-07, 20-AC-08: a measure-only run, tables of the slowest endpoints and steps, no judgement.',
    spec: measureSpec(),
  },
  'measure-nothing': {
    description: '20-AC-06, 20-AC-08: a measure-only run without requests and steps.',
    spec: measureSpec({ keys: {}, steps: {} }),
  },
  'measure-error': {
    description: '20-AC-06, 20-AC-08: a measure-only run whose result is not trustworthy.',
    spec: measureSpec({
      toolErrors: [
        {
          code: 'TESTS_FAILED_TOO_MANY',
          message: '12 of 48 tests failed (25%); the limit is 10% (gate.maxFailedTestShare).',
          hint: 'Fix the failing tests first.',
        },
      ],
    }),
  },
  'confirmation-incomplete': {
    description:
      'G19, 09-AC-81 (a), 11-AC-57, 16-AC-15, 19-AC-16: orders confirmed in 3 of 3 passes, equipment without a sample in pass 3 (its test failed only there); the run fails with a warning.',
    spec: confirmationIncompleteSpec(),
  },
  'confirmation-incomplete-error': {
    description:
      '09-AC-81 (b): as G19 with orders back to usual in pass 2; equipment could not be confirmed, a tool error.',
    spec: confirmationIncompleteSpec(false),
  },
  'environment-slow': {
    description:
      '09-AC-78, 11-AC-55, 16-AC-13, 19-AC-14: every endpoint ×1.40 slower (run 4 of 08-AC-30), nothing over its limit; the environment banner under PASSED.',
    spec: environmentSlowSpec(),
  },
  'step-outside-requests': {
    description:
      '09-AC-76, 11-AC-54: a step fails the run while the endpoints of its tests are as usual; a step with two usual times (09-AC-77) is not over its limit.',
    spec: stepOutsideSpec({
      extraSteps: {
        'Expand the list if needed': {
          durations: [[1, 520]],
          entry: twoTimesEntry(),
          tests: [STEP_TEST],
        },
      },
    }),
  },
  'thresholds-mode': {
    description:
      'A thresholds run compared with the previous file: one endpoint slower in 3 of 3 passes, ten pending-request warnings (09-REQ-62).',
    spec: {
      ...smallRun({ durations: [[20, 900]], later: [880, 910] }),
      thresholdsRun: true,
      warnings: PENDING,
    },
  },
  'failed-run': {
    description:
      'The example of 09, chapter 8.3: confirmed, not confirmed, muted, new and unchecked keys, a 401 key and ten pending-request warnings.',
    spec: FAILED_RUN,
  },
  'unconfirmed-only': {
    description:
      'G15: the slowdown of the main pass is not confirmed; the run passes (Next row 7a).',
    spec: smallRun({ durations: [[8, 900]], later: [205] }),
  },
  'confirmation-off': {
    description: 'G17: run.confirm false, a slowdown in the only pass just warns.',
    spec: smallRun({ durations: [[8, 900]] }, { run: { confirm: false } }),
  },
};
