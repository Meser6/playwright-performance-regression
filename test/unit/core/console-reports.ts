// Golden run reports of the console built with evaluate() and buildRunReport() (09, chapter 8.3;
// 09-AC-63, 09-AC-69, 09-AC-70): `failed-run` with every kind of row, `unconfirmed-only` (G15) and
// `confirmation-off` (G17). Also the source of the junit.xml and HTML tests of the same texts.
import type { PerfConfigInput } from '../../../src/core/config/index.ts';
import { resolveConfig } from '../../../src/core/config/index.ts';
import { evaluate } from '../../../src/core/evaluate/index.ts';
import type { EvaluateOptions } from '../../../src/core/evaluate/index.ts';
import { buildRunReport } from '../../../src/core/report/index.ts';
import type {
  Issue,
  RunReport,
  StepAggregateStats,
  ThresholdsEntry,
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
} from './evaluate-helpers.ts';
import { generated } from './thresholds-helpers.ts';
import { requestsPendingWarning } from '../../../src/reporter/session.ts';

/** A key of the main pass: its spec, and the medians of confirmation passes 2 and 3. */
export interface KeySpec extends Omit<AggregateSpec, 'perPass'> {
  entry?: ThresholdsEntry;
  later?: number[];
  slowest?: { ms: number; title: string; file: string; line: number };
}

export interface ReportSpec {
  config?: PerfConfigInput;
  keys: Record<string, KeySpec>;
  steps?: Record<string, KeySpec>;
  env?: string | null;
  /** Number of confirmation passes that ran. */
  confirmations?: number;
  /** A thresholds run of 5 passes; `later` holds the medians of passes 2 and 3. */
  thresholdsRun?: boolean;
  /** Warnings of the run before those of the evaluation. */
  warnings?: Issue[];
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
    testBreakdown: { tests: [], omitted: 0, waterfalls: [] },
    issues: [],
  };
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
  const file = loaded('api', entries(spec.keys), generated({ sourcePasses: 5, workers: 3, env }));
  if (env !== null) file.path = `pw-perf-thresholds.${env}.json`;
  const steps =
    spec.steps === undefined
      ? missing('step')
      : loaded('step', entries(spec.steps), generated({ sourcePasses: 5, workers: 3, env }));
  const mode = spec.thresholdsRun === true ? 'thresholds' : 'test';
  const extra = mode === 'test';
  const planned = extra ? 1 : 5;
  const numbers = Array.from({ length: spec.confirmations ?? 2 }, (_, i) => i + 2);
  const evaluation = evaluate(data, files(file, steps), cfg, {
    ...options({ mode, env, passes: planned, workers: 3 }),
    confirmation: {
      enabled: cfg.run.confirm,
      passes: cfg.run.confirm ? numbers.map((pass) => confirmationPass(pass, { extra })) : [],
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
    toolErrors: evaluation.toolErrors,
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

export const CONSOLE_REPORTS: Record<string, { description: string; spec: ReportSpec }> = {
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
