// Mocked responses and long polling in test, thresholds and check runs (09-REQ-66, 04-REQ-52).
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { stripAnsi } from '../../../src/console/color.ts';
import type { RunReport } from '../../../src/core/types/index.ts';
import type { RunSession } from '../../../src/reporter/session.ts';
import {
  batch,
  fakeConfig,
  fakeHost,
  fakeTest,
  registered,
  request,
  result,
  session,
  tempDir,
} from './harness.ts';

const ROOT = { allTests: () => [] };
let dir: string;
beforeEach(() => {
  dir = tempDir();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/**
 * 10 tests: GET /api/recs answered by a route (no requestStart), GET /api/poll pending in every
 * test after one answer, GET /api/items real. `mocked: false` gives the same times from a backend.
 */
function run(s: RunSession, mocked = true): void {
  for (let i = 0; i < 10; i++) {
    s.testBegin();
    const requests = [
      request('/api/items', 50 + (i % 5)),
      request('/api/recs', 1 + (i % 3) / 10, mocked ? { requestStart: null, ttfb: null } : {}),
      request('/api/poll', 300),
      request('/api/poll', 0, {
        status: 'PENDING',
        duration: null,
        ttfb: null,
        requestStart: null,
      }),
      request('/api/poll', 0, {
        status: 'PENDING',
        duration: null,
        ttfb: null,
        requestStart: null,
      }),
    ];
    s.testEnd(fakeTest(dir, { repeatEachIndex: i }), result([batch(requests)]));
  }
}

function readReport(): RunReport {
  return JSON.parse(readFileSync(join(dir, 'reports/pw-perf', 'report.json'), 'utf8')) as RunReport;
}

const codes = (report: RunReport): string[] => report.warnings.map((w) => w.code);

describe('09-AC-74 mocked responses and long polling in the reports', () => {
  test('09-AC-74 a test run lists both right after COLLECTOR_REQUESTS_PENDING', async () => {
    const s = session(fakeHost(dir), registered({}, { mode: 'test' }));
    s.begin(fakeConfig(dir), ROOT);
    run(s);
    await s.end({ status: 'passed' });
    const report = readReport();
    const at = codes(report).indexOf('COLLECTOR_REQUESTS_PENDING');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(codes(report).slice(at, at + 3)).toEqual([
      'COLLECTOR_REQUESTS_PENDING',
      'COLLECTOR_RESPONSES_MOCKED',
      'COLLECTOR_LONG_POLLING',
    ]);
    const mocked = report.warnings.find((w) => w.code === 'COLLECTOR_RESPONSES_MOCKED');
    expect(mocked?.message).toBe(
      '10 responses in 1 endpoint came from page.route() mocks (route.fulfill, routeFromHAR), not from the backend: GET /api/recs (10 of 10).',
    );
    const polling = report.warnings.find((w) => w.code === 'COLLECTOR_LONG_POLLING');
    expect(polling?.message).toBe(
      '1 endpoint did not finish before the end of the test in at least half of its calls (long polling or streaming?): GET /api/poll (20 of 30 pending).',
    );
  });

  test('09-AC-74 a thresholds run warns and writes the same entries as without mocks', async () => {
    const entries = async (mocked: boolean): Promise<[string[], unknown]> => {
      const s = session(fakeHost(dir), registered({}, { mode: 'thresholds' }));
      s.begin(fakeConfig(dir), ROOT);
      run(s, mocked);
      await s.end({ status: 'passed' });
      const file = JSON.parse(readFileSync(join(dir, 'pw-perf-thresholds.json'), 'utf8')) as {
        entries: unknown;
      };
      rmSync(join(dir, 'pw-perf-thresholds.json'));
      return [codes(readReport()), file.entries];
    };
    const [withMocks, mockedEntries] = await entries(true);
    const [without, realEntries] = await entries(false);
    expect(withMocks).toContain('COLLECTOR_RESPONSES_MOCKED');
    expect(withMocks).toContain('COLLECTOR_LONG_POLLING');
    expect(without).not.toContain('COLLECTOR_RESPONSES_MOCKED');
    expect(without).toContain('COLLECTOR_LONG_POLLING');
    expect(mockedEntries).toEqual(realEntries);
  });

  test('04-REQ-52 09-AC-74 a check shows both under Requires action', async () => {
    const captured = fakeHost(dir);
    const s = session(captured, registered({}, { mode: 'check', runId: 'check-1' }));
    s.begin(fakeConfig(dir), { allTests: () => [fakeTest(dir)] });
    run(s);
    await s.end({ status: 'passed' });
    const out = stripAnsi(captured.stdout.join(''));
    const action = out.indexOf('Requires action');
    expect(action).toBeGreaterThanOrEqual(0);
    expect(out.indexOf('COLLECTOR_RESPONSES_MOCKED')).toBeGreaterThan(action);
    expect(out.indexOf('COLLECTOR_LONG_POLLING')).toBeGreaterThan(action);
    expect(out).toContain('Hint: Exclude mocked URLs with measure.exclude');
    expect(out).toContain('troubleshooting.md#collector_long_polling');
  });
});
