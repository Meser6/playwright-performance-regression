// Per-pass data of the aggregator (08-REQ-48) and the baseline from it (08-REQ-50).
import { describe, expect, test } from 'vitest';
import { resolveConfig } from '../../../src/core/config/index.ts';
import { Aggregator, keyBaseline, resultId, testIdentity } from '../../../src/core/stats/index.ts';
import type {
  AggregatorOptions,
  EnrichedRequestSample,
  EnrichedStepSample,
  TestMeta,
} from '../../../src/core/stats/index.ts';

const resolved = resolveConfig({}, {});
if (!resolved.ok) throw new Error('config');
const CFG = resolved.value.config;
const KEY = 'GET /api/tickets';
const START = Date.UTC(2026, 10, 30, 10, 0, 0, 0);

function options(overrides: Partial<AggregatorOptions> = {}): AggregatorOptions {
  return {
    advanced: CFG.advanced,
    successStatuses: CFG.measure.successStatuses,
    errors: { statuses: CFG.checks.errors.statuses },
    measuredProjects: new Set(['chromium']),
    evaluatedPercentile: 'p95',
    rawUrls: false,
    coldSamples: 0,
    minSamples: 5,
    ...overrides,
  };
}

let results = 0;
function meta(): TestMeta {
  const index = results++;
  const file = 'tests/a.spec.ts';
  const title = 'opens tickets';
  return {
    identity: testIdentity('chromium', file, title),
    resultId: resultId(`${file}:${title}`, index, 0),
    title,
    project: 'chromium',
    file,
    line: 3,
    repeatEachIndex: index,
    retry: 0,
    failed: false,
    startTime: START + index * 1000,
  };
}

function request(test: TestMeta, ordinal: number, duration: number): EnrichedRequestSample {
  return {
    method: 'GET',
    url: 'https://app.example/api/tickets',
    resourceType: 'fetch',
    status: 200,
    startTime: test.startTime + ordinal,
    duration,
    requestStart: 1,
    ttfb: null,
    timeSource: 'browser',
    fromServiceWorker: false,
    ordinal,
    test,
  };
}

/** Adds one test result per pass with the given durations of KEY; passes in order. */
function run(passes: (number[] | null)[], overrides: Partial<AggregatorOptions> = {}) {
  const agg = new Aggregator(options(overrides));
  passes.forEach((durations, i) => {
    if (i > 0) agg.newSegment(i + 1);
    const test = meta();
    (durations ?? []).forEach((d, ordinal) => {
      agg.addRequest(KEY, request(test, ordinal, d), 'https://app.example', '', 'chromium');
    });
    agg.endResult(test);
  });
  return agg.finalize();
}

describe('per-pass data (08-REQ-48)', () => {
  test('perPass holds passes with samples in ascending order, medians to 0.1 ms', () => {
    const { passes } = run([[188, 196, 204, 251], null, [183, 191, 199, 260]]);
    expect(passes.api[KEY]?.perPass).toEqual([
      { pass: 1, n: 4, median: 200 },
      { pass: 3, n: 4, median: 195 },
    ]);
    expect(passes.api[KEY]?.pooled).toEqual([183, 188, 191, 196, 199, 204, 251, 260]);
  });

  test('cold samples are decided per pass: 3 calls per pass keep the cold one', () => {
    const { passes } = run(
      Array.from({ length: 5 }, () => [900, 100, 110]),
      { coldSamples: 1 },
    );
    expect(passes.api[KEY]?.perPass).toEqual(
      [1, 2, 3, 4, 5].map((pass) => ({ pass, n: 3, median: 110 })),
    );
  });

  test('cold samples are decided per pass: 7 calls per pass leave 6 warm ones', () => {
    const { passes } = run(
      Array.from({ length: 2 }, () => [900, 100, 101, 102, 103, 104, 105]),
      { coldSamples: 1 },
    );
    expect(passes.api[KEY]?.perPass).toEqual([
      { pass: 1, n: 6, median: 102.5 },
      { pass: 2, n: 6, median: 102.5 },
    ]);
    const baseline = keyBaseline(passes.api[KEY]?.perPass ?? [], passes.api[KEY]?.pooled ?? [], {
      frequentMinSamplesPerPass: 3,
    });
    expect(baseline).toMatchObject({ center: 102.5, seenInPasses: 2, samples: 12, spread: 0 });
  });

  test('a pass boundary without a number is the next pass; a shard starts at pass 1', () => {
    const agg = new Aggregator(options());
    const add = (d: number): void => {
      const test = meta();
      agg.addRequest(KEY, request(test, 0, d), 'https://app.example', '', 'chromium');
      agg.endResult(test);
    };
    add(100);
    agg.newSegment();
    add(200);
    agg.newSegment(1);
    add(120);
    agg.newSegment();
    add(220);
    expect(agg.finalize().passes.api[KEY]?.perPass).toEqual([
      { pass: 1, n: 2, median: 110 },
      { pass: 2, n: 2, median: 210 },
    ]);
  });

  test('steps have their own per-pass data', () => {
    const agg = new Aggregator(options());
    const test = meta();
    const step: EnrichedStepSample = {
      key: 'login',
      title: 'login',
      outcome: 'ok',
      duration: 40,
      endTime: test.startTime + 50,
      location: null,
      ordinal: 0,
      test,
    } as EnrichedStepSample;
    agg.addStep(step);
    agg.endResult(test);
    const { passes } = agg.finalize();
    expect(passes.step.login?.perPass).toEqual([{ pass: 1, n: 1, median: 40 }]);
    expect(passes.api).toEqual({});
  });
});

describe('confirmation passes (08-REQ-48, D-59)', () => {
  function testMeta(title: string, failed: boolean, retry = 0): TestMeta {
    const file = `tests/${title}.spec.ts`;
    return {
      identity: testIdentity('chromium', file, title),
      resultId: resultId(`${file}:${title}`, 0, retry),
      title,
      project: 'chromium',
      file,
      line: 1,
      repeatEachIndex: 0,
      retry,
      failed,
      startTime: START,
    };
  }

  function add(agg: Aggregator, test: TestMeta, durations: number[]): void {
    durations.forEach((d, ordinal) => {
      agg.addRequest(KEY, request(test, ordinal, d), 'https://app.example', '', 'chromium');
    });
    agg.endResult(test);
  }

  function mainPass(agg: Aggregator): void {
    add(agg, testMeta('A', false), [200, 210]);
    add(agg, testMeta('B', false), [220]);
    add(agg, testMeta('C', true), [400]);
  }

  test('08-AC-34 a confirmation segment feeds only perPass, without tests that failed only there', () => {
    const plain = new Aggregator(options());
    mainPass(plain);
    const expected = plain.finalize();

    const agg = new Aggregator(options());
    mainPass(agg);
    agg.closeSegment();
    expect(agg.passData(1).api[KEY]).toEqual({ pass: 1, n: 4, median: 215 });
    agg.newSegment(2, 'confirmation');
    add(agg, testMeta('A', true), [900]);
    add(agg, testMeta('B', false), [230]);
    add(agg, testMeta('C', true), [410]);
    agg.closeSegment();
    expect(agg.passData(2).api[KEY]).toEqual({ pass: 2, n: 2, median: 320 });
    expect(agg.failedInConfirmation(2)).toEqual([
      { project: 'chromium', file: 'tests/A.spec.ts', title: 'A' },
    ]);
    const result = agg.finalize();
    const key = result.endpoints[KEY];
    const base = expected.endpoints[KEY];
    expect(key?.perPass).toEqual([
      { pass: 1, n: 4, median: 215 },
      { pass: 2, n: 2, median: 320 },
    ]);
    for (const field of [
      'count',
      'successCount',
      'statuses',
      'stats',
      'slowest',
      'topTests',
      'histogram',
    ] as const) {
      expect(key?.[field]).toEqual(base?.[field]);
    }
    expect(result.testBreakdown).toEqual(expected.testBreakdown);
  });

  test('08-AC-34 a flaky test in the confirmation pass stays in its data', () => {
    const agg = new Aggregator(options());
    mainPass(agg);
    agg.newSegment(2, 'confirmation');
    const first = testMeta('A', true, 0);
    agg.endResult(first);
    add(agg, testMeta('A', false, 1), [900]);
    add(agg, testMeta('B', false), [230]);
    agg.closeSegment();
    expect(agg.passData(2).api[KEY]).toEqual({ pass: 2, n: 2, median: 565 });
    expect(agg.failedInConfirmation(2)).toEqual([]);
  });

  test('09-AC-54 errors and non-success responses of a confirmation pass do not reach the aggregate', () => {
    const plain = new Aggregator(options({ coldSamples: 0 }));
    const agg = new Aggregator(options({ coldSamples: 0 }));
    const twenty = Array.from({ length: 20 }, (_, i) => 100 + i);
    add(plain, testMeta('A', false), twenty);
    add(agg, testMeta('A', false), twenty);
    agg.newSegment(2, 'confirmation');
    const test = testMeta('A', false);
    twenty.forEach((d, ordinal) => {
      agg.addRequest(
        KEY,
        { ...request(test, ordinal, d), status: 500 },
        'https://app.example',
        '',
        'chromium',
      );
    });
    agg.endResult(test);
    const key = agg.finalize().endpoints[KEY];
    const base = plain.finalize().endpoints[KEY];
    expect(key?.count).toBe(20);
    expect(key?.errorCount ?? 0).toBe(0);
    for (const field of ['statuses', 'stats', 'slowest', 'histogram'] as const) {
      expect(key?.[field]).toEqual(base?.[field]);
    }
    // 500 responses give no usable sample: pass 2 has no element (08-REQ-48).
    expect(key?.perPass.map((p) => p.pass)).toEqual([1]);
  });

  test('a confirmation pass decides its cold samples on the samples that are left', () => {
    const agg = new Aggregator(options({ coldSamples: 1 }));
    mainPass(agg);
    agg.newSegment(2, 'confirmation');
    add(agg, testMeta('B', false), [900, 100, 101, 102, 103, 104]);
    agg.closeSegment();
    expect(agg.passData(2).api[KEY]).toEqual({ pass: 2, n: 5, median: 102 });
  });
});
