// Confirmation in this run (09, chapter 5.7; D-59): G14–G17 on the golden set of 08-AC-29/30,
// absolute limits with and without confirmation, the thresholds run and dueChecks (09-REQ-49…53).
import { describe, expect, test } from 'vitest';
import { dueChecks, evaluate } from '../../../src/core/evaluate/index.ts';
import type {
  ConfirmationPassInput,
  EvaluateOptions,
  Evaluation,
  PassTable,
} from '../../../src/core/evaluate/index.ts';
import type { ThresholdsEntry } from '../../../src/core/types/index.ts';
import {
  aggregates,
  config,
  confirmationPass,
  files,
  loaded,
  options,
} from './evaluate-helpers.ts';
import type { AggregateSpec } from './evaluate-helpers.ts';
import { GOLDEN_SET, generated } from './thresholds-helpers.ts';

const ORDERS = 'GET /api/orders/:id';
const EXPORT = 'POST /api/export';

interface GoldenRun {
  run: number;
  medians: Record<string, number | null>;
}
const RUNS = (GOLDEN_SET as unknown as { tests: GoldenRun[] }).tests;

function goldenEntries(): Record<string, ThresholdsEntry> {
  return Object.fromEntries(
    Object.entries(GOLDEN_SET.baselines).map(([key, b]) => [
      key,
      {
        baseline: {
          center: b.center,
          passMedians: b.passMedians as NonNullable<ThresholdsEntry['baseline']>['passMedians'],
          seenInPasses: b.seenInPasses,
          samples: b.samples,
          class: b.class,
          spread: b.spread,
        },
        maxErrorRate: 0.05,
        maxNonSuccessRate: 0.05,
      } satisfies ThresholdsEntry,
    ]),
  );
}

const GOLDEN_FILES = files(
  loaded(
    'api',
    goldenEntries(),
    generated({ sourcePasses: 5, workers: 3 }),
    GOLDEN_SET.typicalSpread,
  ),
);

/**
 * A test run whose passes 1, 2, … are the runs `runs` of 08-AC-30: orders with 4 samples around
 * its median in the main pass, every other key with one sample; later passes as per-pass data.
 */
function goldenPasses(
  runs: number[],
  opts: { passes?: ConfirmationPassInput[]; confirm?: boolean } = {},
): { evaluation: Evaluation; table: PassTable } {
  const medians = (run: number) => RUNS.find((r) => r.run === run)?.medians ?? {};
  const specs: Record<string, AggregateSpec> = {};
  const table: PassTable = {};
  for (const key of Object.keys(GOLDEN_SET.baselines)) {
    const main = medians(runs[0] ?? 1)[key];
    if (main === null || main === undefined) continue;
    const n = key === ORDERS ? 4 : 1;
    const perPass: [number, number, number][] = [];
    runs.forEach((run, index) => {
      const m = medians(run)[key];
      if (m === null || m === undefined) return;
      perPass.push([index + 1, n, m]);
      const pass = (table[index + 1] ??= { api: {}, step: {} });
      pass.api[key] = { pass: index + 1, n, median: m };
    });
    specs[key] = {
      durations:
        key === ORDERS
          ? [
              [1, main - 40],
              [1, main - 10],
              [1, main + 10],
              [1, main + 40],
            ]
          : [[1, main]],
      perPass,
    };
  }
  const cfg = config(opts.confirm === false ? { run: { confirm: false } } : {});
  const passes = opts.passes ?? runs.slice(1).map((_, i) => confirmationPass(i + 2));
  const evaluation = evaluate(aggregates(specs), GOLDEN_FILES, cfg, {
    ...options(),
    confirmation: { enabled: cfg.run.confirm, passes },
  } as EvaluateOptions);
  return { evaluation, table };
}

const codes = (issues: { code: string }[]): string[] => issues.map((i) => i.code);
const median = (e: Evaluation, key: string) =>
  e.perKey.api[key]?.checks.find((c) => c.rule === 'median');

describe('G14–G17: confirmation of the golden set (09-REQ-49…52)', () => {
  test('09-AC-50 G14: orders exceeded in passes 1, 2 and 3 is confirmed and fails the run', () => {
    const { evaluation: e } = goldenPasses([1, 2, 5]);
    const orders = median(e, ORDERS);
    expect(orders).toMatchObject({ passed: false, blocking: true, actual: 900, limit: 268.4 });
    expect(orders?.confirmation).toEqual({
      status: 'confirmed',
      required: 3,
      exceeded: 3,
      shard: null,
      passes: [
        { pass: 1, actual: 900, limit: 268.4, factor: 1.07, n: 4, exceeded: true },
        expect.objectContaining({ pass: 2, limit: 263.9, factor: 1.06, exceeded: true }),
        expect.objectContaining({ pass: 3, limit: 250, factor: 1, exceeded: true }),
      ],
    });
    // Exceeded only in pass 2: not evaluated and not reported.
    expect(median(e, EXPORT)?.confirmation).toMatchObject({
      status: 'not-exceeded',
      passes: [expect.objectContaining({ pass: 1 })],
    });
    expect(median(e, EXPORT)?.confirmation.passes).toHaveLength(1);
    expect(e.confirmation).toMatchObject({
      mode: 'extra-passes',
      maxPasses: 2,
      exceededInMainPass: 1,
      confirmed: 1,
      notConfirmed: 0,
      unresolved: 0,
      singlePass: 0,
    });
    expect(e.confirmation.passes.map((p) => [p.pass, p.keys, p.exceeded])).toEqual([
      [2, 1, 1],
      [3, 1, 1],
    ]);
    expect(e.environment.map((f) => [f.pass, f.applied])).toEqual([
      [1, true],
      [2, true],
      [3, false],
    ]);
    expect(e.status).toBe('failed');
  });

  test('09-AC-56 G14: the report holds every value of the console line without calculation', () => {
    const { evaluation: e } = goldenPasses([1, 2, 5]);
    const key = e.perKey.api[ORDERS];
    expect(key?.baseline).toMatchObject({ center: 200, usualRangePct: 3 });
    const check = median(e, ORDERS);
    expect(check).toMatchObject({ actual: 900, limit: 268.4 });
    expect(check?.rule === 'median' ? check.tolerance.ratio : null).toBe(4.5);
    expect(check?.confirmation).toMatchObject({ exceeded: 3, required: 3 });
    expect(e.environment.find((f) => f.pass === 1)?.factor).toBe(1.07);
  });

  test('09-AC-51 G15: orders back to usual in pass 2 is not confirmed; no pass 3', () => {
    const { evaluation: e, table } = goldenPasses([1, 3]);
    const orders = median(e, ORDERS);
    expect(orders).toMatchObject({ passed: true, blocking: false });
    expect(e.perKey.api[ORDERS]?.result).toBe('pass');
    expect(orders?.confirmation).toMatchObject({
      status: 'not-confirmed',
      passes: [
        expect.objectContaining({ pass: 1, exceeded: true }),
        expect.objectContaining({ pass: 2, actual: 102, limit: 250, exceeded: false }),
      ],
    });
    const notConfirmed = e.warnings.filter((w) => w.code === 'EVAL_NOT_CONFIRMED');
    expect(notConfirmed).toHaveLength(1);
    expect(notConfirmed[0]?.message).toContain('1 endpoint');
    expect(notConfirmed[0]?.message).toContain(ORDERS);
    const cfg = config();
    const due = dueChecks(table, GOLDEN_FILES, cfg, {
      ...options(),
      confirmation: { enabled: true, passes: [] },
    } as EvaluateOptions);
    expect(due.checks).toEqual([]);
    expect(e.status).toBe('passed');
  });

  test('09-AC-51 G16: a confirmation pass without data leaves orders unresolved, a tool error', () => {
    const { evaluation: e } = goldenPasses([1], {
      passes: [confirmationPass(2, { status: 'no-data', tests: null, exitCode: 1 })],
    });
    const orders = median(e, ORDERS);
    expect(orders).toMatchObject({ passed: true, blocking: false });
    expect(orders?.confirmation).toMatchObject({
      status: 'unresolved',
      passes: [
        expect.objectContaining({ pass: 1 }),
        expect.objectContaining({ pass: 2, actual: null }),
      ],
    });
    const incomplete = e.toolErrors.filter((i) => i.code === 'EVAL_CONFIRMATION_INCOMPLETE');
    expect(incomplete).toHaveLength(1);
    expect(incomplete[0]?.message).toContain('produced no results (exit code 1)');
    // The evaluation passes; the tool error gives exit code 3 (09-REQ-51).
    expect(e.status).toBe('passed');
    expect(e.confirmation.unresolved).toBe(1);
  });

  test('09-AC-53 G17: with run.confirm false orders is single-pass, a warning only', () => {
    const { evaluation: e, table } = goldenPasses([1], { confirm: false, passes: [] });
    const orders = median(e, ORDERS);
    expect(orders).toMatchObject({ passed: false, blocking: false });
    expect(orders?.confirmation.status).toBe('single-pass');
    expect(e.confirmation).toMatchObject({ mode: 'off', passes: [], singlePass: 1 });
    expect(codes(e.warnings)).toContain('EVAL_CONFIRMATION_OFF');
    expect(e.status).toBe('warned');
    const due = dueChecks(table, GOLDEN_FILES, config({ run: { confirm: false } }), {
      ...options(),
      confirmation: { enabled: false, passes: [] },
    } as EvaluateOptions);
    expect(due.checks).toEqual([]);
  });

  test('09-AC-53 a muted key as the only exceedance starts no pass and stays single-pass', () => {
    const entries = goldenEntries();
    const orders = entries[ORDERS];
    if (orders === undefined) throw new Error(ORDERS);
    Object.assign(orders, { gate: 'warn', until: '2026-12-31', note: 'known slow' });
    const muted = files(
      loaded('api', entries, generated({ sourcePasses: 5, workers: 3 }), GOLDEN_SET.typicalSpread),
    );
    const table: PassTable = { 1: { api: { [ORDERS]: { pass: 1, n: 4, median: 900 } }, step: {} } };
    const due = dueChecks(table, muted, config(), {
      ...options(),
      confirmation: { enabled: true, passes: [] },
    } as EvaluateOptions);
    expect(due.checks).toEqual([]);
    const e = evaluate(
      aggregates({
        [ORDERS]: {
          durations: [
            [1, 860],
            [1, 890],
            [1, 910],
            [1, 940],
          ],
        },
      }),
      muted,
      config(),
      { ...options(), confirmation: { enabled: true, passes: [] } } as EvaluateOptions,
    );
    expect(median(e, ORDERS)?.confirmation.status).toBe('single-pass');
    expect(e.status).toBe('warned');
  });

  test('09-AC-49 dueChecks names the checks of pass 2, then of pass 3, then none', () => {
    const { table } = goldenPasses([1, 2, 5]);
    const opts = { ...options(), confirmation: { enabled: true, passes: [] } } as EvaluateOptions;
    const after = (n: number) =>
      dueChecks(
        Object.fromEntries(Object.entries(table).filter(([p]) => Number(p) <= n)),
        GOLDEN_FILES,
        config(),
        opts,
      );
    expect(after(1)).toMatchObject({
      pass: 2,
      checks: [{ kind: 'api', key: ORDERS, rule: 'median' }],
    });
    expect(after(2)).toMatchObject({
      pass: 3,
      checks: [{ kind: 'api', key: ORDERS, rule: 'median' }],
    });
    expect(after(3).checks).toEqual([]);
  });
});

describe('absolute limits with confirmation (09-REQ-44, 09-REQ-52)', () => {
  const KEY = 'GET /api/report';
  const entry = (maxMedian: number): Record<string, ThresholdsEntry> => ({
    [KEY]: { maxMedian, maxErrorRate: 0.05, maxNonSuccessRate: 0.05 },
  });
  const run = (medians: number[], samples: number, confirm = true): Evaluation => {
    const [main = 0] = medians;
    const cfg = config(confirm ? {} : { run: { confirm: false } });
    return evaluate(
      aggregates({
        [KEY]: {
          durations: [[samples, main]],
          perPass: medians.map((m, i) => [i + 1, samples, m]),
        },
      }),
      files(loaded('api', entry(800))),
      cfg,
      {
        ...options(),
        confirmation: {
          enabled: confirm,
          passes: confirm ? medians.slice(1).map((_, i) => confirmationPass(i + 2)) : [],
        },
      } as EvaluateOptions,
    );
  };
  const maxMedian = (e: Evaluation) =>
    e.perKey.api[KEY]?.checks.find((c) => c.rule === 'maxMedian');

  test('09-AC-48 850, 870, 910 confirm the exceedance; 850, 790 do not', () => {
    const confirmed = maxMedian(run([850, 870, 910], 6));
    expect(confirmed).toMatchObject({ actual: 850, passed: false });
    expect(confirmed?.confirmation.status).toBe('confirmed');
    const back = maxMedian(run([850, 790], 6));
    expect(back).toMatchObject({ passed: true });
    expect(back?.confirmation.status).toBe('not-confirmed');
    expect(back?.confirmation.passes).toHaveLength(2);
  });

  test('09-AC-03 09-AC-48 maxMedian needs no minimum of samples with confirmation, minSamples without', () => {
    expect(maxMedian(run([850, 870, 910], 1))).toBeDefined();
    expect(maxMedian(run([850], 4, false))).toBeUndefined();
    const off = run([850], 6, false);
    expect(maxMedian(off)).toMatchObject({ passed: false, blocking: true });
    expect(maxMedian(off)?.confirmation.status).toBe('single-pass');
    expect(off.status).toBe('failed');
  });
});

describe('thresholds run (09-REQ-15)', () => {
  test('09-AC-55 5 passes confirm with passes 2 and 3 only, informationally', () => {
    const KEY = 'GET /api/slow';
    const e = evaluate(
      aggregates({
        [KEY]: {
          durations: [[5, 900]],
          perPass: [1, 2, 3, 4, 5].map((pass) => [pass, 5, 900] as [number, number, number]),
        },
      }),
      files(
        loaded('api', { [KEY]: { maxMedian: 800, maxErrorRate: 0.05, maxNonSuccessRate: 0.05 } }),
      ),
      config(),
      {
        ...options({ mode: 'thresholds', passes: 5 }),
        confirmation: {
          enabled: true,
          passes: [2, 3].map((pass) => confirmationPass(pass, { extra: false })),
        },
      } as EvaluateOptions,
    );
    const check = e.perKey.api[KEY]?.checks.find((c) => c.rule === 'maxMedian');
    expect(check?.confirmation).toMatchObject({ status: 'confirmed', required: 3 });
    expect(check?.confirmation.passes.map((p) => p.pass)).toEqual([1, 2, 3]);
    expect(e.confirmation).toMatchObject({ mode: 'run-passes', maxPasses: 2 });
    expect(e.confirmation.passes.map((p) => [p.pass, p.extra])).toEqual([
      [2, false],
      [3, false],
    ]);
    expect(e.gateEnabled).toBe(false);
    expect(codes(e.toolErrors)).not.toContain('EVAL_CONFIRMATION_INCOMPLETE');
  });
});

describe('merge of a sharded test run (17-REQ-29)', () => {
  type Shard = NonNullable<EvaluateOptions['shardTimeChecks']>[number];

  /** Orders in one pass: 4 samples around `m`, the other golden keys at their run-1 medians. */
  const specOf = (medians: number[]): Record<string, AggregateSpec> => {
    const [main = 0] = medians;
    const run1 = RUNS.find((r) => r.run === 1)?.medians ?? {};
    const specs: Record<string, AggregateSpec> = {};
    for (const [key, m] of Object.entries(run1)) {
      if (m === null || key === ORDERS) continue;
      specs[key] = { durations: [[1, m]], perPass: medians.map((_, i) => [i + 1, 1, m]) };
    }
    specs[ORDERS] = {
      durations: [
        [1, main - 40],
        [1, main - 10],
        [1, main + 10],
        [1, main + 40],
      ],
      perPass: medians.map((m, i) => [i + 1, 4, m]),
    };
    return specs;
  };

  /**
   * What shard `shard` writes (17-REQ-28): its time checks, factors and confirmation passes from
   * an evaluation of its own data; `medians` of orders in its passes, `broken` passes without data.
   */
  function shardOf(shard: number, medians: number[], broken: number[] = []): Shard {
    const passes = [2, 3]
      .filter((pass) => pass <= medians.length || broken.includes(pass))
      .map((pass) =>
        confirmationPass(pass, {
          shard,
          ...(broken.includes(pass)
            ? { status: 'no-data' as const, tests: null, exitCode: 1 }
            : {}),
        }),
      );
    const e = evaluate(aggregates(specOf(medians)), GOLDEN_FILES, config(), {
      ...options(),
      confirmation: { enabled: true, passes },
    } as EvaluateOptions);
    const timeChecks: Shard['timeChecks'] = { api: {}, step: {} };
    for (const [key, evaluated] of Object.entries(e.perKey.api)) {
      const checks = evaluated.checks.flatMap((check) => {
        if (check.rule !== 'median' && check.rule !== 'maxMedian') return [];
        const { blocking: _b, confirmation, ...rest } = check;
        return [
          {
            ...rest,
            observed: null,
            confirmation: { ...confirmation, shard: confirmation.shard === null ? null : shard },
          } as Shard['timeChecks']['api'][string][number],
        ];
      });
      if (checks.length > 0) timeChecks.api[key] = checks;
    }
    return {
      shard,
      timeChecks,
      environment: e.environment.map((f) => ({ ...f, shard })),
      confirmation: e.confirmation.passes.map((p) => ({ ...p, shard })),
    };
  }

  function merged(mainMedian: number, shards: Shard[]): Evaluation {
    const passes = shards.flatMap((s) => s.confirmation.map((p) => ({ ...p, shard: s.shard })));
    return evaluate(aggregates(specOf([mainMedian])), GOLDEN_FILES, config(), {
      ...options(),
      confirmation: { enabled: true, passes },
      shardTimeChecks: shards,
    } as EvaluateOptions);
  }

  test('17-AC-14 a split key below the limit on the merged main pass is not exceeded', () => {
    // Shard 1 calls orders ~900 ms (confirmed there), shard 2 ~120 ms; merged median ≈ 210 ms.
    const shard1 = shardOf(1, [900, 900, 900]);
    const shard2 = shardOf(2, [120]);
    expect(shard1.timeChecks.api[ORDERS]?.[0]?.confirmation.status).toBe('confirmed');
    const e = merged(210, [shard1, shard2]);
    const orders = median(e, ORDERS);
    expect(orders).toMatchObject({ passed: true, blocking: false });
    expect(orders?.confirmation).toMatchObject({ status: 'not-exceeded', shard: null });
    expect(e.confirmation.passes.map((p) => [p.shard, p.pass])).toEqual([
      [1, 2],
      [1, 3],
    ]);
    expect(e.environment).toContainEqual(expect.objectContaining({ pass: 1, shard: null }));
    expect(e.status).toBe('passed');
  });

  test('17-AC-14 the same key slowed down ×2 everywhere is confirmed on the merged main pass', () => {
    const e = merged(900, [shardOf(1, [900, 900, 900]), shardOf(2, [900, 900, 900])]);
    const orders = median(e, ORDERS);
    expect(orders).toMatchObject({ passed: false, blocking: true, actual: 900 });
    expect(orders?.confirmation).toMatchObject({ status: 'confirmed', shard: 1 });
    expect(e.status).toBe('failed');
  });

  test('17-AC-13 a split key takes the worst shard status, with the merged main pass first', () => {
    const e = merged(880, [shardOf(1, [900, 102]), shardOf(2, [900, 900, 900])]);
    const orders = median(e, ORDERS);
    expect(orders).toMatchObject({ passed: false, actual: 880 });
    expect(orders?.confirmation.shard).toBe(2);
    expect(orders?.confirmation.passes[0]).toMatchObject({ pass: 1, actual: 880 });
    expect(orders?.confirmation.passes.map((p) => p.pass)).toEqual([1, 2, 3]);
  });

  test('17-AC-13 unresolved in shard 1 and not exceeded in shard 2: code 3 only when the merged main pass is exceeded', () => {
    const shards = (): Shard[] => [shardOf(1, [900], [2]), shardOf(2, [120])];
    const exceeded = merged(880, shards());
    expect(median(exceeded, ORDERS)?.confirmation.status).toBe('unresolved');
    expect(codes(exceeded.toolErrors)).toContain('EVAL_CONFIRMATION_INCOMPLETE');
    const below = merged(210, shards());
    expect(median(below, ORDERS)?.confirmation.status).toBe('not-exceeded');
    expect(codes(below.toolErrors)).not.toContain('EVAL_CONFIRMATION_INCOMPLETE');
  });

  test('17-REQ-29 a key of one shard keeps the check of that shard', () => {
    const shard1 = shardOf(1, [900, 900, 900]);
    // Shard 2 has no time check of orders (it did not call it).
    const shard2: Shard = {
      shard: 2,
      timeChecks: { api: {}, step: {} },
      environment: [],
      confirmation: [],
    };
    const e = merged(900, [shard1, shard2]);
    expect(median(e, ORDERS)?.confirmation).toMatchObject({ status: 'confirmed', shard: 1 });
    expect(e.environment.every((f) => f.shard !== null)).toBe(true);
  });
});
