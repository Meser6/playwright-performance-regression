// The check mode: random hosts, the estimate and the output (04-REQ-50 – 04-REQ-52).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  estimateText,
  msPerTest,
  proposePattern,
  randomHostIssue,
  scaledMsPerTest,
  startEstimate,
} from '../../../src/core/check/index.ts';
import { formatCheckSummary } from '../../../src/console/check-summary.ts';
import type { CheckSummary } from '../../../src/console/check-summary.ts';
import { readModeState } from '../../../src/mode/index.ts';

describe('04-AC-36 CHECK_RANDOM_HOST', () => {
  test('generated hosts get a pattern and a label', () => {
    expect(proposePattern({ origin: 'https://pr-4821.ci.example.com', base: true })).toEqual({
      pattern: 'https://pr-*.ci.example.com',
      label: '',
    });
    expect(proposePattern({ origin: 'https://api-pr-4821.ci.example.com', base: false })).toEqual({
      pattern: 'https://api-pr-*.ci.example.com',
      label: 'api',
    });
    expect(proposePattern({ origin: 'https://k3j9x2ab.example.com', base: false })?.pattern).toBe(
      'https://*.example.com',
    );
  });

  test('ordinary hosts, localhost and IP addresses give no warning', () => {
    const plain = [
      'https://api.example.com',
      'https://v2.example.com',
      'http://localhost:54321',
      'http://10.0.0.12',
    ];
    expect(randomHostIssue(plain.map((origin) => ({ origin, base: false })))).toBeNull();
  });

  test('one warning with a ready keys.origins object', () => {
    const issue = randomHostIssue([
      { origin: 'https://pr-4821.ci.example.com', base: true },
      { origin: 'https://api-pr-4821.ci.example.com', base: false },
    ]);
    expect(issue?.code).toBe('CHECK_RANDOM_HOST');
    expect(issue?.hint).toContain(
      "{ 'https://api-pr-*.ci.example.com': 'api', 'https://pr-*.ci.example.com': '' }",
    );
  });
});

describe('04-AC-45 estimate of the start banner (04-REQ-66)', () => {
  test('10 test runs in 100 s give 10 s per test; without a report the estimate is unknown', () => {
    const report = {
      startedAt: '2026-11-21T10:00:00.000Z',
      finishedAt: '2026-11-21T10:01:40.000Z',
      tests: { status: 'passed' as const, expected: 8, unexpected: 1, flaky: 1, skipped: 4 },
    };
    expect(msPerTest(report)).toBe(10_000);
    expect(
      msPerTest({ ...report, tests: { ...report.tests, expected: 0, unexpected: 0, flaky: 0 } }),
    ).toBeNull();
    expect(startEstimate({ tests: 4, passes: 5, msPerTest: 10_000 })).toBe(
      '≈ 4 min (from the last run)',
    );
    expect(startEstimate({ tests: 4, passes: 5, msPerTest: null })).toBe(
      'unknown (run PW_PERF_MODE=check for an estimate)',
    );
    expect(startEstimate({ tests: 4, passes: 5, msPerTest: 100 })).toBe(
      '< 1 min (from the last run)',
    );
  });

  test('04-AC-73 the estimate of a test run with confirmation gives two times', () => {
    const last = {
      startedAt: '2026-11-18T10:00:00.000Z',
      finishedAt: '2026-11-18T10:01:40.000Z',
      tests: { status: 'passed' as const, expected: 10, unexpected: 0, flaky: 0, skipped: 0 },
    };
    const m = msPerTest(last);
    expect(m).toBe(10_000);
    expect(startEstimate({ tests: 48, passes: 1, msPerTest: m, confirmationPasses: 2 })).toBe(
      '≈ 8 min, up to ≈ 24 min with confirmation (from the last run)',
    );
    expect(startEstimate({ tests: 48, passes: 1, msPerTest: m })).toBe(
      '≈ 8 min (from the last run)',
    );
    // Main pass and 2 confirmation passes of 10 executions each in 300 s: the same m.
    const counts = { expected: 10, unexpected: 0, flaky: 0, skipped: 0 };
    expect(
      msPerTest({
        ...last,
        finishedAt: '2026-11-18T10:05:00.000Z',
        evaluation: { confirmation: { passes: [{ tests: counts }, { tests: counts }] } },
      }),
    ).toBe(10_000);
  });

  test('the check estimate repeats the setup projects in every pass (04-REQ-51)', () => {
    expect(
      estimateText({
        tests: 10,
        workers: 1,
        confirmationPasses: 2,
        passesThresholds: 5,
        meanMs: 6000,
        setupMs: 60_000,
      }),
    ).toBe(
      'measurement run ≈ 2 min, up to ≈ 6 min with confirmation (10 tests × 6.0 s / 1 worker), thresholds run ≈ 10 min (× 5 passes)',
    );
  });
});

describe('04-AC-35 estimate and output', () => {
  test('04-AC-75 N 214, m 6.2 s, 3 workers: divided by the workers, with and without confirmation', () => {
    const input = { tests: 214, workers: 3, passesThresholds: 5, meanMs: 6200, setupMs: 0 };
    expect(estimateText({ ...input, confirmationPasses: 2 })).toBe(
      'measurement run ≈ 8 min, up to ≈ 23 min with confirmation (214 tests × 6.2 s / 3 workers), thresholds run ≈ 37 min (× 5 passes)',
    );
    expect(estimateText({ ...input, confirmationPasses: null })).toBe(
      'measurement run ≈ 8 min (214 tests × 6.2 s / 3 workers), thresholds run ≈ 37 min (× 5 passes)',
    );
    expect(estimateText({ ...input, confirmationPasses: 2, meanMs: null })).toBe(
      'not available (no measured test ran)',
    );
  });

  test('04-AC-74 the start estimate scales the time per test by the workers of the last run', () => {
    const report = {
      startedAt: '2026-11-21T10:00:00.000Z',
      finishedAt: '2026-11-21T10:01:40.000Z',
      tests: { status: 'passed' as const, expected: 10, unexpected: 0, flaky: 0, skipped: 0 },
      runConditions: { workers: 1 },
    };
    expect(scaledMsPerTest(report, 4)).toBe(2500);
    expect(scaledMsPerTest(report, 1)).toBe(10_000);
    expect(scaledMsPerTest({ ...report, runConditions: { workers: 3 } }, 6)).toBe(5000);
  });

  test('the output of a golden data set equals the golden console file at width 120', () => {
    const data: CheckSummary = {
      packageName: 'pw-perf',
      toolVersion: '2.0.0',
      ran: 10,
      selected: 214,
      passed: 10,
      failed: 0,
      skippedByCheck: 204,
      projects: [
        {
          name: 'E2E',
          role: 'measured',
          browserName: 'chromium',
          baseURL: 'https://pr-4821.ci.example.com',
          requests: 312,
          tests: 10,
        },
        {
          name: 'setup',
          role: 'dependency',
          browserName: 'chromium',
          baseURL: null,
          requests: 0,
          tests: 0,
        },
      ],
      reporters: { kept: ['dot', 'pw-perf'], replaced: ['list'], removed: ['html', 'junit'] },
      requests: 312,
      apiKeys: 17,
      stepKeys: 0,
      origins: [
        { origin: 'https://pr-4821.ci.example.com', label: '', requests: 214, source: 'baseURL' },
        {
          origin: 'https://api-pr-4821.ci.example.com',
          label: 'api-pr-4821.ci.example.com',
          requests: 98,
          source: 'host',
        },
      ],
      topKeys: [
        { kind: 'api', key: 'GET /api/session', samples: 20, tests: 10 },
        { kind: 'api', key: 'GET api-pr-4821.ci.example.com/v1/catalog', samples: 18, tests: 9 },
        { kind: 'step', key: 'checkout › pay', samples: 1, tests: 1 },
      ],
      thresholdsFiles: [{ kind: 'api', name: 'pw-perf-thresholds.json', state: 'missing' }],
      warnings: [
        randomHostIssue([
          { origin: 'https://pr-4821.ci.example.com', base: true },
          { origin: 'https://api-pr-4821.ci.example.com', base: false },
        ]) ?? { code: 'X', message: '' },
      ],
      toolErrors: [],
      estimate: estimateText({
        tests: 214,
        workers: 3,
        confirmationPasses: 2,
        passesThresholds: 5,
        meanMs: 6200,
        setupMs: 0,
      }),
    };
    const text = formatCheckSummary(data, { width: 120, color: false });
    expect(text).toContain(
      'checkout › pay                                     1 sample · 1 test\n',
    );
    const file = join(import.meta.dirname, '../../golden/console/check.w120.txt');
    if (process.env.GOLDEN_UPDATE === '1') writeFileSync(file, text);
    expect(text).toBe(readFileSync(file, 'utf8'));
  });

  test('04-AC-65 a project with request calls only is (no browser) in the check', () => {
    const base: CheckSummary = {
      packageName: 'pw-perf',
      toolVersion: '2.0.0',
      ran: 2,
      selected: 2,
      passed: 2,
      failed: 0,
      skippedByCheck: 0,
      projects: [
        {
          name: 'api',
          role: 'measured',
          browserName: 'chromium',
          requestOnly: true,
          baseURL: null,
          requests: 4,
          tests: 1,
        },
        {
          name: 'web',
          role: 'measured',
          browserName: 'chromium',
          requestOnly: false,
          baseURL: null,
          requests: 3,
          tests: 1,
        },
      ],
      reporters: { kept: [], replaced: [], removed: [] },
      requests: 7,
      apiKeys: 2,
      stepKeys: 0,
      origins: [],
      topKeys: [],
      thresholdsFiles: [],
      warnings: [],
      toolErrors: [],
      estimate: 'not available (no measured test ran)',
    };
    const text = formatCheckSummary(base, { width: 120, color: false });
    expect(text).toContain(
      '  measured    api (no browser) · baseURL (not set) · 4 requests in 1 test\n',
    );
    expect(text).toContain(
      '  measured    web (chromium) · baseURL (not set) · 3 requests in 1 test\n',
    );
  });

  test('04-AC-70 a measured project with 1 test and 1 request uses the singular; an empty baseURL is (empty)', () => {
    const one: CheckSummary = {
      packageName: 'pw-perf',
      toolVersion: '2.0.0',
      ran: 1,
      selected: 1,
      passed: 1,
      failed: 0,
      skippedByCheck: 0,
      projects: [
        {
          name: 'desktop',
          role: 'measured',
          browserName: null,
          baseURL: null,
          requests: 1,
          tests: 1,
        },
      ],
      reporters: { kept: [], replaced: [], removed: [] },
      requests: 1,
      apiKeys: 1,
      stepKeys: 0,
      origins: [],
      topKeys: [],
      thresholdsFiles: [],
      warnings: [],
      toolErrors: [],
      estimate: 'not available (no measured test ran)',
    };
    const text = formatCheckSummary(one, { width: 120, color: false });
    expect(text).toContain('  measured    desktop · baseURL (not set) · 1 request in 1 test\n');
    // 04-AC-70: an empty baseURL is shown as (empty).
    const empty = formatCheckSummary(
      { ...one, projects: one.projects.map((p) => ({ ...p, baseURL: '' })) },
      { width: 120, color: false },
    );
    expect(empty).toContain('  measured    desktop · baseURL (empty) · 1 request in 1 test\n');
    expect(text).toContain('1 request · 1 api key · 0 step keys · 0 origins');
    expect(text).toContain('1 of 1 test run (1 passed)');
  });
});

describe('check in the mode contract (04-REQ-48, 04-REQ-49)', () => {
  test('PW_PERF_MODE=check and PW_PERF_MAX_TESTS', () => {
    expect(readModeState({ PW_PERF_MODE: 'check', PW_PERF_MAX_TESTS: '3' })).toEqual({
      ok: true,
      value: { mode: 'check', maxTests: 3 },
    });
    const bad = readModeState({ PW_PERF_MODE: 'check', PW_PERF_MAX_TESTS: '1001' });
    expect(bad.ok ? [] : bad.issues.map((i) => i.code)).toEqual(['MODE_INVALID_VALUE']);
  });
});
