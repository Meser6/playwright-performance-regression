// Mocked responses and long polling (05-REQ-41, 09-REQ-66, D-74).
import { describe, expect, test } from 'vitest';
import { resolveConfig } from '../../../src/core/config/index.ts';
import { issueGroup } from '../../../src/core/describe/index.ts';
import {
  Aggregator,
  isRoutedSample,
  resultId,
  testIdentity,
  trafficIssues,
} from '../../../src/core/stats/index.ts';
import type { EnrichedRequestSample, TrafficAggregate } from '../../../src/core/stats/index.ts';
import type { RawRequestSample } from '../../../src/core/types/index.ts';

const ROUTED: RawRequestSample = {
  method: 'GET',
  url: 'http://app.test/api/recs',
  resourceType: 'fetch',
  status: 200,
  startTime: 1763460000000,
  duration: 0.9,
  requestStart: null,
  ttfb: null,
  timeSource: 'browser',
  fromServiceWorker: false,
};

describe('05-AC-25 isRoutedSample', () => {
  test('05-AC-25 a browser response with browser timing and no requestStart came from a route', () => {
    expect(isRoutedSample(ROUTED)).toBe(true);
    expect(isRoutedSample({ ...ROUTED, status: 404 })).toBe(true);
  });

  test('05-AC-25 real requests, node timing, service workers, API calls, FAILED and PENDING do not', () => {
    expect(isRoutedSample({ ...ROUTED, requestStart: 0 })).toBe(false);
    expect(isRoutedSample({ ...ROUTED, requestStart: 0.4 })).toBe(false);
    expect(isRoutedSample({ ...ROUTED, timeSource: 'node' })).toBe(false);
    expect(isRoutedSample({ ...ROUTED, fromServiceWorker: true })).toBe(false);
    expect(isRoutedSample({ ...ROUTED, apiCall: true })).toBe(false);
    expect(isRoutedSample({ ...ROUTED, status: 'FAILED' })).toBe(false);
    expect(isRoutedSample({ ...ROUTED, status: 'PENDING' })).toBe(false);
  });
});

/** An endpoint aggregate with `count` samples, `pending` of them PENDING. */
function agg(count: number, pending = 0): TrafficAggregate {
  const statuses: Record<string, number> = {};
  if (count > pending) statuses['200'] = count - pending;
  if (pending > 0) statuses.PENDING = pending;
  return { count, statuses };
}

describe('09-AC-74 trafficIssues', () => {
  const ENDPOINTS = {
    'GET /api/catalog': agg(4),
    'GET /api/ok': agg(5),
    'GET /api/poll': agg(4, 2),
    'GET /api/recs': agg(3),
    'GET /api/slow': agg(3, 1),
  };

  test('09-AC-74 mocked responses and long polling, in this order, both requiring action', () => {
    const issues = trafficIssues(ENDPOINTS, { 'GET /api/catalog': 1, 'GET /api/recs': 3 });
    expect(issues).toEqual([
      {
        code: 'COLLECTOR_RESPONSES_MOCKED',
        message:
          '4 responses in 2 endpoints came from page.route() mocks (route.fulfill, routeFromHAR), not from the backend: GET /api/recs (3 of 3), GET /api/catalog (1 of 4).',
        hint: 'Exclude mocked URLs with measure.exclude: a mocked response has no backend time, and an endpoint with mocked and real responses (e.g. a HAR replay in one test) mixes both.',
      },
      {
        code: 'COLLECTOR_LONG_POLLING',
        message:
          '1 endpoint did not finish before the end of the test in at least half of its calls (long polling or streaming?): GET /api/poll (2 of 4 pending).',
        hint: 'Exclude long polling and streaming URLs with measure.exclude: their requests wait until the test ends, count as errors and slow every test down.',
      },
    ]);
    const report = { warnings: issues, thresholdFiles: [], evaluation: { environment: [] } };
    for (const issue of issues) expect(issueGroup(issue, report)).toBe('action');
  });

  test('09-AC-74 nothing without routed responses and with PENDING below half of the samples', () => {
    expect(trafficIssues({ 'GET /api/ok': agg(5), 'GET /api/slow': agg(3, 1) }, {})).toEqual([]);
    expect(trafficIssues({}, {})).toEqual([]);
  });

  test('09-AC-74 up to 5 endpoints, then "and N more"; plural and singular', () => {
    const endpoints: Record<string, TrafficAggregate> = {};
    const routed: Record<string, number> = {};
    for (let i = 1; i <= 7; i++) {
      endpoints[`GET /api/m${String(i)}`] = agg(10, i % 2 === 0 ? 10 : 0);
      routed[`GET /api/m${String(i)}`] = i;
    }
    const [mocked, polling] = trafficIssues(endpoints, routed);
    expect(mocked?.message).toBe(
      '28 responses in 7 endpoints came from page.route() mocks (route.fulfill, routeFromHAR), not from the backend: GET /api/m7 (7 of 10), GET /api/m6 (6 of 10), GET /api/m5 (5 of 10), GET /api/m4 (4 of 10), GET /api/m3 (3 of 10), and 2 more.',
    );
    expect(polling?.message).toBe(
      '3 endpoints did not finish before the end of the test in at least half of their calls (long polling or streaming?): GET /api/m2 (10 of 10 pending), GET /api/m4 (10 of 10 pending), GET /api/m6 (10 of 10 pending).',
    );
    const [single] = trafficIssues({ 'GET /api/a': agg(1) }, { 'GET /api/a': 1 });
    expect(single?.message).toContain('1 response in 1 endpoint came from');
  });
});

describe('09-AC-74 the aggregation counts routed responses per key', () => {
  const resolved = resolveConfig({}, {});
  if (!resolved.ok) throw new Error(JSON.stringify(resolved.issues));
  const cfg = resolved.value.config;
  const meta = {
    identity: testIdentity('chromium', 'tests/a.spec.ts', 'a'),
    resultId: resultId('a', 0, 0),
    title: 'a',
    project: 'chromium',
    file: 'tests/a.spec.ts',
    line: 1,
    repeatEachIndex: 0,
    retry: 0,
    failed: false,
    startTime: 1763460000000,
  };
  const sample = (
    extra: Partial<EnrichedRequestSample>,
    ordinal: number,
  ): EnrichedRequestSample => ({
    ...ROUTED,
    requestStart: 0.2,
    test: meta,
    ordinal,
    ...extra,
  });

  test('09-AC-74 routed: keys of measured projects with responses from a route, outside the endpoints', () => {
    const a = new Aggregator({
      advanced: cfg.advanced,
      successStatuses: cfg.measure.successStatuses,
      errors: { statuses: cfg.checks.errors.statuses },
      measuredProjects: new Set(['chromium']),
      evaluatedPercentile: cfg.checks.time.percentile.level,
      rawUrls: cfg.report.rawUrls,
    });
    const add = (key: string, extra: Partial<EnrichedRequestSample>, ordinal: number): void => {
      a.addRequest(key, sample(extra, ordinal), 'http://app.test', '', 'chromium');
    };
    add('GET /api/recs', { requestStart: null }, 0);
    add('GET /api/recs', { requestStart: null }, 1);
    add('GET /api/catalog', { requestStart: null }, 2);
    add('GET /api/catalog', {}, 3);
    add('GET /api/ok', {}, 4);
    add('request GET /api/ok', { requestStart: null, timeSource: 'node', apiCall: true }, 5);
    add('GET /api/setup', { requestStart: null, test: { ...meta, project: 'setup' } }, 6);
    a.endResult(meta);
    const aggregates = a.finalize();
    expect(aggregates.routed).toEqual({ 'GET /api/catalog': 1, 'GET /api/recs': 2 });
    expect(aggregates.endpoints['GET /api/recs']?.count).toBe(2);
    expect(trafficIssues(aggregates.endpoints, aggregates.routed)[0]?.message).toContain(
      'GET /api/recs (2 of 2), GET /api/catalog (1 of 2)',
    );
  });
});
