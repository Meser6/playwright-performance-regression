// Run reports built through the whole pipeline (aggregator → evaluate → buildRunReport): the
// golden reports `cold`, `fast-failure`, `workload-shift`, `operations` and `merged` of 02-REQ-43
// (`merged`: two shards, each decided on its own and replayed from its journal, 17-REQ-15,
// 17-REQ-26, 17-REQ-28), stored in test/golden/run-report/valid/ and rendered by the HTML, console
// and junit golden tests. Each is a test run of 2.0 (12-REQ-23): one main pass and, while time
// checks are exceeded in every pass so far, at most thresholds.method.confirmationPasses
// confirmation passes, decided the way the reporter decides them (04-REQ-76, 09-REQ-49).
import { resolveConfig } from '../../../src/core/config/index.ts';
import type { PerfConfigInput, ResolvedConfig } from '../../../src/core/config/index.ts';
import { dueChecks, evaluate } from '../../../src/core/evaluate/index.ts';
import type {
  ConfirmationPassInput,
  Evaluation,
  LoadedThresholds,
  PassTable,
  RunSource,
  ShardTimeCheck,
  ShardTimeChecks,
} from '../../../src/core/evaluate/index.ts';
import { buildRunReport } from '../../../src/core/report/index.ts';
import { Aggregator, resultId, testIdentity } from '../../../src/core/stats/index.ts';
import type { EnrichedRequestSample, TestMeta } from '../../../src/core/stats/index.ts';
import type { RunReport, ThresholdsEntry } from '../../../src/core/types/index.ts';
import { JournalAggregator, replayEntries } from '../../../src/reporter/pass-file.ts';
import type { PassEntry } from '../../../src/reporter/pass-file.ts';
import { loadCases } from '../../contract/golden.ts';
import { files, loaded, missing } from './evaluate-helpers.ts';
import { generated } from './thresholds-helpers.ts';

export const GOLDEN_REPORT_NAMES = [
  'cold',
  'fast-failure',
  'workload-shift',
  'operations',
  'merged',
] as const;
export type GoldenReportName = (typeof GOLDEN_REPORT_NAMES)[number];

const ORIGIN = 'https://app.example';
const START = Date.UTC(2026, 10, 26, 10, 0, 0, 0);
/** A pass (one run of the test command) starts a minute after the previous one. */
const PASS_MS = 60_000;
/** A test starts 10 s after the previous one in its pass. */
const TEST_MS = 10_000;

/** One call of a key in a test result: key, status and duration in ms. */
type Call = [key: string, status: number, duration: number];

/** One test result: its test and its calls in order (ordinal = index). */
interface Result {
  title: string;
  file: string;
  line: number;
  /** Pass of the run, 1 = main pass, 2–3 = confirmation passes (09-REQ-49). */
  pass: number;
  /** Position of the test in its pass: tests start one after another. */
  index: number;
  /** Start of the run (or shard) in ms after START: shard k starts k − 1 seconds later. */
  offset: number;
  calls: Call[];
}

function base(): RunReport {
  const found = loadCases('run-report').find(
    (c) => c.dir === 'valid' && c.file === 'full-run.json',
  );
  return structuredClone(found?.input) as RunReport;
}

function metaOf(r: Result): TestMeta {
  const project = 'chromium';
  // Every pass is a new run of the test command: the same test has the same result id in each.
  return {
    identity: testIdentity(project, r.file, r.title),
    resultId: resultId(`${r.file}:${r.title}`, 0, 0),
    title: r.title,
    project,
    file: r.file,
    line: r.line,
    repeatEachIndex: 0,
    retry: 0,
    failed: false,
    startTime: START + r.offset + (r.pass - 1) * PASS_MS + r.index * TEST_MS,
  };
}

function urlOf(key: string): string {
  const [, path = '/'] = key.split(' ');
  // The operation part (18-REQ-06) is not in the URL.
  return `${ORIGIN}${path.replace(':id', '7').split('#', 1)[0] ?? ''}`;
}

/** Feeds the results to an aggregator in order, within one pass (08-REQ-41). */
export function feed(agg: Aggregator, results: readonly Result[]): void {
  for (const r of results) {
    const test = metaOf(r);
    r.calls.forEach(([key, status, duration], ordinal) => {
      const sample: EnrichedRequestSample = {
        method: key.split(' ')[0] ?? 'GET',
        url: urlOf(key),
        resourceType: 'fetch',
        status,
        startTime: test.startTime + ordinal * 1000,
        duration,
        requestStart: 1,
        ttfb: Math.round(duration * 6) / 10,
        timeSource: 'browser',
        fromServiceWorker: false,
        ordinal,
        test,
      };
      agg.addRequest(key, sample, ORIGIN, '', 'chromium');
    });
    agg.endResult(test);
  }
}

/** Durations around `ms` that differ by a few ms, deterministic. */
function around(ms: number, i: number): number {
  return ms + ((i * 7) % 11) - 5;
}

/** One test of a scenario: its calls in pass `pass` (1 = main pass). */
interface TestSpec {
  title: string;
  file: string;
  line: number;
  calls: (pass: number) => Call[];
}

function testOf(
  title: string,
  calls: (pass: number) => Call[],
  file = 'tests/app.spec.ts',
  line = 12,
): TestSpec {
  return { title, file, line, calls };
}

interface Scenario {
  name: string;
  config: PerfConfigInput;
  /** The tests of the run; a merge (17-REQ-15): the tests of each shard, in shard order. */
  shards: TestSpec[][];
  /** A merged sharded run (17-REQ-17); otherwise one run without shards. */
  merged?: true;
  thresholds: (source: RunSource) => LoadedThresholds;
}

/** The results of every test of `tests` in pass `pass`, in test order. */
function resultsOf(tests: readonly TestSpec[], pass: number, offset = 0): Result[] {
  return tests.map((t, index) => ({
    title: t.title,
    file: t.file,
    line: t.line,
    pass,
    index,
    offset,
    calls: t.calls(pass),
  }));
}

/** Baseline of a key derived from 10 passes of the thresholds run (02-REQ-45). */
function baseline(center: number, samples = 40): NonNullable<ThresholdsEntry['baseline']> {
  return {
    center,
    passMedians: [center, center, center, center, center, center, center, center, center, center],
    seenInPasses: 10,
    samples,
    class: 'frequent',
    spread: 0.02,
  };
}

function generatedFor(source: RunSource): ReturnType<typeof generated> {
  return generated({
    browsers: source.browsers,
    playwrightVersion: source.playwrightVersion,
    host: source.host,
    normalization: source.normalization,
  });
}

/** An entry derived by a thresholds run of 10 passes with `count` samples (02-REQ-45). */
function derived(center: number, count: number, share: number): ThresholdsEntry {
  return {
    baseline: baseline(center, count),
    maxErrorRate: 0.05,
    maxNonSuccessRate: 0.05,
    source: { count, successCount: count, passes: 10, share, workers: 1 },
  };
}

/**
 * A test of shard `shard`: GET /api/tickets three times (its first call in each shard and pass
 * cold, 17-REQ-15) and the shard's own key twice; GET /api/shard2 is slower in the main pass of
 * shard 2 only.
 */
function shardTest(shard: number, title: string, file: string, line: number, i: number): TestSpec {
  return testOf(
    title,
    (pass) => [
      ['GET /api/tickets', 200, pass === 1 && i === 0 ? 1200 + shard * 100 : around(120, pass + i)],
      ['GET /api/tickets', 200, around(120, pass + i + 3)],
      ['GET /api/tickets', 200, around(120, pass + i + 6)],
      ...Array.from({ length: 3 }, (_, k): Call => [
        `GET /api/shard${String(shard)}`,
        200,
        around(shard === 2 && pass === 1 ? 190 : 100, pass + i + k),
      ]),
    ],
    file,
    line,
  );
}

const MERGED: Scenario = {
  name: 'merged: two shards with one main pass each; a key slower in the main pass of shard 2 only, not confirmed in its confirmation pass; a cold first call per shard (17-REQ-15…17, 17-REQ-28)',
  config: {},
  merged: true,
  shards: [
    [
      shardTest(1, 'tickets › opens the list', 'tests/tickets.spec.ts', 5, 0),
      shardTest(1, 'tickets › filters the list', 'tests/tickets.spec.ts', 18, 1),
    ],
    [
      shardTest(2, 'admin › opens the tickets', 'tests/admin.spec.ts', 7, 0),
      shardTest(2, 'admin › exports the tickets', 'tests/admin.spec.ts', 21, 1),
    ],
  ],
  thresholds: (source) =>
    files(
      loaded(
        'api',
        {
          'GET /api/tickets': derived(120, 120, 0.5),
          'GET /api/shard1': derived(100, 60, 0.25),
          'GET /api/shard2': derived(100, 60, 0.25),
        },
        { ...generatedFor(source), sourcePasses: 10, sourceSampleCount: 240 },
      ),
    ),
};

const SCENARIOS: Record<GoldenReportName, Scenario> = {
  merged: MERGED,
  // 08-REQ-41…44: the slow first call of the main pass excluded (7 calls), the slow cold sample
  // of a key called twice kept for too few warm samples.
  cold: {
    name: 'cold samples: a slow first call left out of the statistics, one kept with too few warm samples (08-REQ-41…44)',
    config: {},
    shards: [
      [
        testOf('tickets › opens the list', (pass) => [
          ['GET /api/tickets', 200, 1840],
          ...Array.from({ length: 6 }, (_, i): Call => [
            'GET /api/tickets',
            200,
            around(120, pass + 5 + i),
          ]),
          ['GET /api/users', 200, 900],
          ['GET /api/users', 200, around(100, pass)],
          ['POST /api/orders', 200, around(130, pass)],
          ['POST /api/orders', 200, around(125, pass + 3)],
        ]),
      ],
    ],
    thresholds: () => files(missing('api')),
  },
  // 09-REQ-38, 09-REQ-39, 08-REQ-46/47: an endpoint that answered 200 now answers fast 401s.
  'fast-failure': {
    name: 'fast failures: 6 × 401 in 8 ms in the main pass on a key whose thresholds run had 6 × 200 per pass (09-REQ-38, G11)',
    config: {},
    // Nothing is slower than usual, so no confirmation passes.
    shards: [
      [
        testOf('account › shows the profile', (pass) => [
          ...Array.from({ length: 6 }, (_, i): Call => [
            'GET /api/me',
            401,
            around(8, pass - 1 + i),
          ]),
          ['GET /api/cart', 403, 6],
          ['GET /api/cart', 200, around(118, pass + 1)],
          ['POST /api/orders', 500, around(240, pass - 1)],
          ['POST /api/orders', 200, around(235, pass)],
        ]),
      ],
    ],
    thresholds: (source) => {
      const entry = (limits: ThresholdsEntry, count: number, success: number): ThresholdsEntry => ({
        baseline: baseline(120, success),
        maxErrorRate: 0.05,
        ...limits,
        source: { count, successCount: success, passes: 10, share: count / 100, workers: 1 },
      });
      return files(
        loaded(
          'api',
          {
            'GET /api/me': entry({ maxNonSuccessRate: 0.05 }, 60, 60),
            'GET /api/cart': entry({ maxNonSuccessRate: 0.395 }, 20, 15),
            'POST /api/orders': entry(
              { baseline: baseline(240, 20), maxNonSuccessRate: 0.05 },
              20,
              20,
            ),
          },
          generatedFor(source),
        ),
      );
    },
  },
  // 09-REQ-40…42: fewer samples per pass than in the thresholds run; both keys are slower than
  // their baseline in the main pass and in both confirmation passes.
  'workload-shift': {
    name: 'workload shift: samples per pass differ from the thresholds run (09-REQ-40…42)',
    config: {},
    shards: [
      [
        // GET /api/tickets: 3 calls in the main pass vs 40 in 10 passes (4.0): ×0.75.
        testOf('tickets › opens the list', (pass) =>
          Array.from({ length: 3 }, (_, i): Call => [
            'GET /api/tickets',
            200,
            around(310, pass * 3 + i),
          ]),
        ),
        // GET /api/search: 1 call in the main pass vs 40 in 10 passes (4.0): ×0.25, shifted.
        testOf(
          'search › finds a ticket',
          (pass): Call[] => [['GET /api/search', 200, around(420, pass)]],
          'tests/search.spec.ts',
          20,
        ),
      ],
    ],
    thresholds: (source) =>
      files(
        loaded(
          'api',
          {
            'GET /api/tickets': derived(220, 40, 0.5),
            'GET /api/search': derived(300, 40, 0.5),
          },
          { ...generatedFor(source), sourcePasses: 10, sourceSampleCount: 80 },
        ),
      ),
  },
  // 18-REQ-06, 18-REQ-12: the first run after enabling keys.operations.
  operations: {
    name: 'operation keys: the first run after enabling keys.operations, with one slow operation (18-REQ-06, 18-REQ-12)',
    config: {
      keys: {
        operations: [
          { type: 'graphql', match: '/graphql' },
          { type: 'trpc', match: '/api/trpc/' },
        ],
      },
    },
    shards: [
      [
        testOf('tickets › opens the list', (pass) => [
          ['POST /graphql#GetTickets', 200, around(90, pass)],
          ['POST /graphql#GetTickets+GetUser', 200, around(140, pass)],
          ['GET /api/trpc#a.get+b.list', 200, around(60, pass)],
        ]),
        testOf(
          'orders › creates an order',
          (pass) => [
            ['POST /graphql#GetTickets', 200, around(95, pass + 2)],
            ['POST /graphql#CreateOrder', 200, around(2600, pass)],
          ],
          'tests/orders.spec.ts',
          8,
        ),
      ],
    ],
    // The file of 1.0.x: one key for every GraphQL call, derived with another fingerprint.
    thresholds: (source) =>
      files(
        loaded(
          'api',
          {
            'POST /graphql': { baseline: baseline(240), maxErrorRate: 0.05 },
          },
          { ...generatedFor(source), normalization: '1be5f2f3d77e9e' },
        ),
      ),
  },
};

function aggregatorOptions(cfg: ResolvedConfig): ConstructorParameters<typeof Aggregator>[0] {
  return {
    advanced: cfg.advanced,
    successStatuses: cfg.measure.successStatuses,
    errors: { statuses: cfg.checks.errors.statuses },
    measuredProjects: new Set(['chromium']),
    evaluatedPercentile: cfg.checks.time.percentile.level,
    rawUrls: false,
    coldSamples: cfg.measure.coldSamples,
    minSamples: cfg.thresholds.method.minSamples,
  };
}

/** What one run of the test command (a run without shards or one shard) recorded. */
interface ShardRun {
  /** 1-based shard number; null without shards. */
  shard: number | null;
  journal: PassEntry[];
  aggregator: JournalAggregator;
  confirmation: ConfirmationPassInput[];
  tests: number;
}

const iso = (ms: number): string => new Date(ms).toISOString();

/**
 * Runs the tests of one shard (or of a run without shards) as the reporter does (04-REQ-76,
 * 09-REQ-49): the main pass, then, while time checks that may block are exceeded in every pass
 * so far, the whole command again as a confirmation segment, at most
 * thresholds.method.confirmationPasses times.
 */
function runShard(
  tests: readonly TestSpec[],
  shard: number | null,
  cfg: ResolvedConfig,
  thresholds: LoadedThresholds,
  startedAt: string,
): ShardRun {
  const offset = shard === null ? 0 : (shard - 1) * 1000;
  const aggregator = new JournalAggregator(aggregatorOptions(cfg));
  const journal: PassEntry[] = [];
  aggregator.journal = journal;
  feed(aggregator, resultsOf(tests, 1, offset));
  aggregator.closeSegment();
  const opts = {
    mode: 'test' as const,
    startedAt,
    fatalToolError: false,
    workers: 1,
    confirmation: { enabled: cfg.run.confirm, passes: [] },
  };
  const table: PassTable = { 1: aggregator.passData(1) };
  let due = dueChecks(table, thresholds, cfg, opts);
  const confirmation: ConfirmationPassInput[] = [];
  for (let pass = 2; due.checks.length > 0; pass += 1) {
    const started = START + offset + (pass - 1) * PASS_MS;
    confirmation.push({
      pass,
      shard,
      extra: true,
      status: 'completed',
      tests: { expected: tests.length, unexpected: 0, flaky: 0, skipped: 0 },
      failedOnlyHere: 0,
      startedAt: iso(started),
      finishedAt: iso(started + PASS_MS / 2),
    });
    aggregator.newSegment(pass, 'confirmation');
    feed(aggregator, resultsOf(tests, pass, offset));
    aggregator.closeSegment();
    table[pass] = aggregator.passData(pass);
    due = dueChecks(table, thresholds, cfg, opts);
  }
  return { shard, journal, aggregator, confirmation, tests: tests.length };
}

/**
 * What a shard of a test run decides on its own keys for the merge (17-REQ-28): its time checks
 * with their confirmation, its environment factors and its confirmation passes.
 */
function shardTimeChecks(
  run: ShardRun & { shard: number },
  evaluation: Evaluation,
): ShardTimeChecks {
  const timeChecks: ShardTimeChecks['timeChecks'] = { api: {}, step: {} };
  for (const kind of ['api', 'step'] as const) {
    for (const [key, evaluated] of Object.entries(evaluation.perKey[kind])) {
      const checks = evaluated.checks.flatMap((check): ShardTimeCheck[] => {
        if (check.rule !== 'median' && check.rule !== 'maxMedian') return [];
        const { blocking: _blocking, confirmation, ...rest } = check;
        return [
          {
            ...(rest as Omit<ShardTimeCheck, 'confirmation'>),
            observed: null,
            confirmation: {
              ...confirmation,
              shard: confirmation.shard === null ? null : run.shard,
            },
          } as ShardTimeCheck,
        ];
      });
      if (checks.length > 0) timeChecks[kind][key] = checks;
    }
  }
  return {
    shard: run.shard,
    timeChecks,
    environment: evaluation.environment.map((factor) => ({ ...factor, shard: run.shard })),
    confirmation: evaluation.confirmation.passes.map((pass) => ({ ...pass, shard: run.shard })),
  };
}

/** Passes whose data reached the report: the main pass and the confirmation passes (02-REQ-37). */
function completedOf(run: ShardRun): number {
  return 1 + run.confirmation.filter((p) => p.status === 'completed').length;
}

/** The shards field of a merged golden report (17-REQ-17). */
function shardsOf(runs: readonly ShardRun[], meta: RunReport): RunReport['shards'] {
  const start = Date.parse(meta.startedAt);
  return {
    total: runs.length,
    missing: [],
    list: runs.map((run, i) => ({
      index: i + 1,
      runId: `2026-11-27T10-00-0${String(i)}-00a${String(i + 1)}`,
      startedAt: new Date(start + i * 1000).toISOString(),
      finishedAt: new Date(start + 600_000 + i * 45_000).toISOString(),
      status: 'passed' as const,
      passes: { planned: 1, completed: completedOf(run), failed: [] },
      tests: {
        status: 'passed' as const,
        expected: run.tests,
        unexpected: 0,
        flaky: 0,
        skipped: 0,
      },
      samples: run.journal.filter((e) => e[0] === 'r' || e[0] === 's').length,
      host: { ...meta.host },
      buildUrl: `https://github.com/acme/shop/actions/runs/42/job/${String(i + 1)}`,
    })),
  };
}

/**
 * The results of the tests of a scenario in pass `pass`, in input order (08-REQ-41): the main pass
 * by default; later passes for simulations of a run with several passes.
 */
export function scenarioResults(name: GoldenReportName, pass = 1): readonly Result[] {
  return SCENARIOS[name].shards.flatMap((tests) => resultsOf(tests, pass));
}

interface Built {
  name: string;
  report: RunReport;
  runs: ShardRun[];
}

function build(name: GoldenReportName): Built {
  const s = SCENARIOS[name];
  const resolved = resolveConfig(s.config, {});
  if (!resolved.ok) throw new Error(JSON.stringify(resolved.issues));
  const cfg = resolved.value.config;
  const meta = base();
  const { nodeVersion: _, ...host } = meta.host;
  const source: RunSource = {
    browsers: ['chromium'],
    playwrightVersion: meta.playwright.version,
    host,
    normalization: meta.normalization,
    stepNormalization: null,
    coldSamples: cfg.measure.coldSamples,
  };
  const thresholds = s.thresholds(source);
  const options = {
    mode: 'test' as const,
    env: null,
    fatalToolError: false,
    source,
    startedAt: meta.startedAt,
    // The aggregate of a test run covers its main pass only (09-REQ-40, 09-REQ-54).
    passes: 1,
    workers: 1,
  };
  const runs = s.shards.map((tests, i) =>
    runShard(tests, s.merged === true ? i + 1 : null, cfg, thresholds, meta.startedAt),
  );
  let aggregator: Aggregator;
  let confirmation: ConfirmationPassInput[];
  let shardChecks: ShardTimeChecks[] | undefined;
  if (s.merged !== true) {
    const [run] = runs;
    if (run === undefined) throw new Error(`${name}: no tests`);
    aggregator = run.aggregator;
    confirmation = run.confirmation;
  } else {
    // Each shard decides on its own keys (17-REQ-28); the merge replays the shard journals, every
    // shard from its pass 1 (17-REQ-15, 08-REQ-48).
    shardChecks = runs.map((run) => {
      const own = run.aggregator.finalize();
      const evaluation = evaluate(own, thresholds, cfg, {
        ...options,
        confirmation: { enabled: cfg.run.confirm, passes: run.confirmation },
      });
      return shardTimeChecks(run as ShardRun & { shard: number }, evaluation);
    });
    aggregator = new Aggregator(aggregatorOptions(cfg));
    for (const run of runs) {
      aggregator.newSegment(1);
      replayEntries(aggregator, JSON.parse(JSON.stringify(run.journal)) as PassEntry[]);
    }
    confirmation = shardChecks.flatMap((shard) => shard.confirmation);
  }
  const aggregates = aggregator.finalize();
  const evaluation = evaluate(aggregates, thresholds, cfg, {
    ...options,
    confirmation: { enabled: cfg.run.confirm, passes: confirmation },
    ...(shardChecks === undefined ? {} : { shardTimeChecks: shardChecks }),
  });
  const tests = runs.reduce((n, run) => n + run.tests, 0);
  const report = buildRunReport({
    meta: { ...meta, mode: 'test', env: null },
    config: resolved.value.snapshot,
    normalization: meta.normalization,
    stepNormalization: null,
    // A merge: the smallest completed of the shards (17-REQ-16).
    passes: { planned: 1, completed: Math.min(...runs.map(completedOf)), failed: [] },
    shards: s.merged === true ? shardsOf(runs, meta) : null,
    runConditions: {
      workers: 1,
      projects: [
        { name: 'chromium', role: 'measured', browserName: 'chromium', repeatEach: 1, retries: 0 },
      ],
      overriddenSettings: [],
    },
    tests: { status: 'passed', expected: tests, unexpected: 0, flaky: 0, skipped: 0 },
    aggregates,
    evaluation,
    warnings: [...aggregates.issues, ...evaluation.warnings],
    toolErrors: evaluation.toolErrors,
  });
  return { name: s.name, report, runs };
}

/** The golden case of `name`: { name, input: run report, expected: { ok: true } }. */
export function goldenReportCase(name: GoldenReportName): {
  name: string;
  input: RunReport;
  expected: { ok: true };
} {
  const built = build(name);
  return { name: built.name, input: built.report, expected: { ok: true } };
}

/** The journal of each shard of a scenario (one without shards: the run), as it was recorded. */
export function scenarioJournals(name: GoldenReportName): PassEntry[][] {
  return build(name).runs.map((run) => run.journal);
}
