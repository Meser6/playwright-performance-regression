// core/describe: the one source of the texts of the console, the HTML report and junit.xml
// (09-REQ-56…65): phrases of the checks, warning groups, the code catalog and the vocabulary.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  GLOSSARY_LINK_TEXT,
  GLOSSARY_TERMS,
  ISSUE_CATALOG,
  NO_BROWSER_TESTS_ACTION,
  OPERATIONS_NOTE_MIN_SAMPLES,
  describeKey,
  describeRun,
  docsUrl,
  glossaryUrl,
  hasGlossaryLink,
  issueGroup,
  groupedWarnings,
} from '../../../src/core/describe/index.ts';
import type { GroupContext } from '../../../src/core/describe/index.ts';
import type { Issue, RunReport } from '../../../src/core/types/index.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import { buildReport, usual } from './console-reports.ts';
import { legacyReport } from './legacy-fixtures.ts';

const ROOT = join(import.meta.dirname, '../../..');

function golden(name: string): RunReport {
  const text = readFileSync(join(GOLDEN_DIR, 'console', `${name}.json`), 'utf8');
  return (JSON.parse(text) as { input: RunReport }).input;
}

describe('the code catalog and the warning groups (09-REQ-59, 09-REQ-63)', () => {
  test('09-AC-65 the catalog equals the copy of the specification table in spec-ids.json', () => {
    const copy = (
      JSON.parse(readFileSync(join(ROOT, 'spec-ids.json'), 'utf8')) as {
        issues: { code: string; group: string | null }[];
      }
    ).issues;
    expect([...ISSUE_CATALOG].sort(([a], [b]) => (a < b ? -1 : 1))).toEqual(
      copy.map((i) => [i.code, i.group]),
    );
  });

  const context = (codes: string[], legacy = false, slow = true): GroupContext => ({
    warnings: codes.map((code): Issue => ({ code, message: code })),
    thresholdFiles: [{ kind: 'api', legacy: legacy ? {} : null }] as never,
    evaluation: { environment: [{ kind: 'api', slow }] as never },
  });

  test('09-AC-65 the conditional groups depend on the other warnings and on a 1.x file', () => {
    const slow = { code: 'EVAL_ENVIRONMENT_SLOW' };
    const workers = { code: 'EVAL_WORKERS_DIFFER' };
    expect(issueGroup(slow, context([slow.code]))).toBe('action');
    expect(issueGroup(slow, context([slow.code, workers.code]))).toBe('info');
    expect(issueGroup(slow, context([slow.code], true))).toBe('info');
    expect(issueGroup(workers, context([workers.code]))).toBe('action');
    expect(issueGroup(workers, context([workers.code], true))).toBe('info');
    expect(issueGroup({ code: 'SOMETHING_NEW' }, context([]))).toBe('action');
  });

  test('09-AC-86 (a) RUN_NO_BROWSER_TESTS takes its group from the message variant', () => {
    const action: Issue = {
      code: 'RUN_NO_BROWSER_TESTS',
      message: `${NO_BROWSER_TESTS_ACTION}: perf runs measure browser tests on 1 worker unless run.apiOnly is true.`,
      hint: 'a',
    };
    const info: Issue = {
      code: 'RUN_NO_BROWSER_TESTS',
      message: 'No measured test opened a browser, yet perf runs use 1 worker for browser tests.',
      hint: 'i',
    };
    expect(ISSUE_CATALOG.get('RUN_NO_BROWSER_TESTS')).toBe('conditional');
    expect(issueGroup(action, context([]))).toBe('action');
    expect(issueGroup(info, context([]))).toBe('info');
    expect(issueGroup({ code: 'RUN_NO_BROWSER_TESTS' }, context([]))).toBe('info');
    const report = { ...context([]), warnings: [action, info] };
    const groups = groupedWarnings(report);
    expect(groups.action.map((e) => e.message)).toEqual([action.message]);
    expect(groups.info.map((e) => e.message)).toEqual([info.message]);
  });

  test('09-AC-59 with a 1.x file the workers and the environment are information, the outdated method is first', () => {
    const report = legacyReport();
    report.warnings = [
      { code: 'EVAL_WORKERS_DIFFER', message: 'w' },
      { code: 'EVAL_ENVIRONMENT_SLOW', message: 'e' },
      { code: 'TESTS_NOT_INSTRUMENTED', message: 't' },
      ...report.warnings.filter((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED'),
    ];
    report.evaluation.environment = report.evaluation.environment.map((e) => ({
      ...e,
      slow: true,
    }));
    const groups = groupedWarnings(report);
    expect(groups.action.map((e) => e.code)).toEqual([
      'THRESHOLDS_METHOD_OUTDATED',
      'TESTS_NOT_INSTRUMENTED',
    ]);
    expect(groups.info.map((e) => e.code)).toEqual([
      'EVAL_WORKERS_DIFFER',
      'EVAL_ENVIRONMENT_SLOW',
    ]);
  });

  test('09-AC-67 docsUrl: only catalog codes and semver versions', () => {
    expect(docsUrl('EVAL_NOT_CONFIRMED', '2.0.0-rc.1')).toBe(
      'https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0-rc.1/docs/troubleshooting.md#eval_not_confirmed',
    );
    expect(docsUrl('SOMETHING_NEW', '2.0.0')).toBeNull();
    expect(docsUrl('EVAL_NOT_CONFIRMED', '2.0.0/../../evil')).toBeNull();
  });
});

describe('links to the glossary (09-REQ-65)', () => {
  test('09-AC-73 glossaryUrl: #glossary for no term, the anchor of a term, null without semver', () => {
    expect(glossaryUrl(null, '2.0.0')).toBe(
      'https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/performance-testing-101.md#glossary',
    );
    expect(glossaryUrl('notConfirmed', '2.0.0')).toMatch(/#not-confirmed-probably-chance$/u);
    expect(glossaryUrl('usualTime', 'x')).toBeNull();
    expect(glossaryUrl(null, 'dev')).toBeNull();
    expect(GLOSSARY_LINK_TEXT).toBe('What "usually", "limit" and "confirmed" mean');
  });

  test('09-AC-73 GLOSSARY_TERMS has the 21 terms of the glossary with their anchors', () => {
    expect(Object.keys(GLOSSARY_TERMS)).toHaveLength(21);
    expect(GLOSSARY_TERMS).toMatchObject({
      usualTime: 'usual-time',
      environment: 'other-endpoints-environment',
      notConfirmed: 'not-confirmed-probably-chance',
      decisionTrail: 'decision-trail',
      approximate: 'approximate-usual-time',
    });
    expect(new Set(Object.values(GLOSSARY_TERMS)).size).toBe(21);
  });

  test('09-AC-73 a link only when something was slower than usual in a measurement run', () => {
    expect(hasGlossaryLink(golden('failed-run'))).toBe(true);
    expect(hasGlossaryLink(golden('unconfirmed-only'))).toBe(true);
    expect(hasGlossaryLink(golden('passed'))).toBe(false);
    expect(hasGlossaryLink(golden('thresholds-mode'))).toBe(false);
  });
});

describe('phrases of the checks (09-REQ-57)', () => {
  const describeOf = (report: RunReport, key: string) => {
    const aggregate = report.endpoints[key];
    if (aggregate === undefined) throw new Error(`no ${key}`);
    return describeKey('api', aggregate, report);
  };

  test('09-AC-60 an approximate usual time and a limit of 1.x', () => {
    const report = legacyReport();
    expect(describeOf(report, 'GET /api/orders?status').description).toMatch(
      /^median: usually ≈500 ms, limit 746 ms → /u,
    );
    const payments = report.endpoints['POST /api/payments'];
    if (payments === undefined) throw new Error('fixture');
    payments.evaluation.result = 'fail';
    payments.evaluation.checks = payments.evaluation.checks.map((c) =>
      c.rule === 'maxMedian'
        ? {
            ...c,
            passed: false,
            blocking: true,
            actual: 900,
            confirmation: { ...c.confirmation, status: 'confirmed', required: 3, exceeded: 3 },
          }
        : c,
    );
    expect(describeOf(report, 'POST /api/payments').description).toBe(
      'median: limit 800 ms (1.x limit) → 900 ms (3 of 3 passes)',
    );
  });

  test('09-REQ-57 the share of the thresholds run counts only responses, not cold samples', () => {
    const report = buildReport({
      keys: { 'POST /a': { other: 16, otherStatus: '401', entry: usual(240) } },
    });
    const key = report.endpoints['POST /a'];
    const workload = key?.evaluation.workload;
    if (key === undefined || workload === null || workload === undefined)
      throw new Error('fixture');
    const cold = (report.config.measure?.coldSamples ?? 0) * workload.base.passes;
    expect(cold).toBeGreaterThan(0);
    const text = (untimed: number): string => {
      workload.base = { ...workload.base, count: 100, successCount: 100 - untimed };
      return describeOf(report, 'POST /a').description;
    };
    expect(text(0)).toContain('was 0%, limit');
    // Exactly the cold samples are missing: every response of the thresholds run was successful.
    expect(text(cold)).toContain('was 0%, limit');
    expect(text(cold + 10)).not.toContain('was ');
    report.config = { ...report.config, measure: { ...report.config.measure, coldSamples: 0 } };
    expect(text(10)).toContain('was 10%, limit');
  });
});

describe('texts of the key details (09-REQ-64)', () => {
  type Passes = { actual: number | null; limit: number | null; factor: number | null }[];
  const report = buildReport({
    keys: {
      'GET /a': { durations: [[20, 410]], later: [395, 402], entry: usual(200) },
      'GET /limit': { durations: [[20, 900]], later: [900, 900], entry: { maxMedian: 800 } },
      'GET /both': {
        durations: [[20, 410]],
        later: [395, 402],
        entry: { ...usual(200), maxMedian: 300 },
      },
      'GET /usual': { durations: [[20, 200]], entry: usual(200) },
    },
  });
  const of = (key: string) => {
    const aggregate = report.endpoints[key];
    if (aggregate === undefined) throw new Error(`no ${key}`);
    return { aggregate, text: describeKey('api', aggregate, report, key) };
  };
  /** `GET /a` with the observations of 09-AC-72. */
  function trailOf(status: string, passes: Passes, kind: 'api' | 'step' = 'api') {
    const aggregate = structuredClone(of('GET /a').aggregate);
    const check = aggregate.evaluation.checks.find((c) => c.rule === 'median');
    if (check?.rule !== 'median') throw new Error('fixture');
    const exceeded = (p: Passes[number]) =>
      p.actual === null || p.limit === null ? null : p.actual > p.limit;
    check.confirmation = {
      status,
      required: 3,
      exceeded: passes.filter((p) => exceeded(p) === true).length,
      passes: passes.map((p, i) => ({ ...p, pass: i + 1, n: 20, exceeded: exceeded(p) })),
      shard: null,
    } as typeof check.confirmation;
    const list = describeKey(kind, aggregate, report).trail.find((t) => t.rule === 'median');
    return [...(list?.passes.map((p) => p.text) ?? []), list?.result];
  }
  const MAIN = { actual: 410, limit: 268, factor: 1 };

  test('09-AC-72 the trail has one line per pass and the result', () => {
    expect(
      trailOf('confirmed', [
        MAIN,
        { actual: 395, limit: 279, factor: 1.04 },
        { actual: 402, limit: 268, factor: 1 },
      ]),
    ).toEqual([
      'Main pass: median 410 ms, limit 268 ms → slower than usual',
      'Confirmation pass 1 of 2: median 395 ms, limit 279 ms (other endpoints ×1.04) → still slower than usual',
      'Confirmation pass 2 of 2: median 402 ms, limit 268 ms → still slower than usual',
      'Result: confirmed in this run (3 of 3 passes)',
    ]);
    expect(trailOf('not-confirmed', [MAIN, { actual: 250, limit: 268, factor: 1 }])).toEqual([
      'Main pass: median 410 ms, limit 268 ms → slower than usual',
      'Confirmation pass 1 of 2: median 250 ms, limit 268 ms → back to usual',
      'Result: not confirmed (probably chance)',
    ]);
  });

  test('09-AC-72 a pass without data and a single pass', () => {
    const none = { actual: null, limit: null, factor: null };
    expect(trailOf('unresolved', [MAIN, none])).toEqual([
      'Main pass: median 410 ms, limit 268 ms → slower than usual',
      'Confirmation pass 1 of 2: no responses in this pass',
      // The cause of the key in a completed pass (09-REQ-72 point 4).
      'Result: could not be confirmed (confirmation pass 1 of 2 had no samples of this endpoint (the tests did not call it in this pass))',
    ]);
    expect(trailOf('unresolved', [MAIN, none], 'step')[1]).toBe(
      'Confirmation pass 1 of 2: no runs in this pass',
    );
    expect(trailOf('single-pass', [MAIN]).at(-1)).toBe('Result: checked in the main pass only');
    const off = buildReport({
      config: { run: { confirm: false } },
      keys: { 'GET /a': { durations: [[20, 410]], entry: usual(200) } },
    });
    const a = off.endpoints['GET /a'];
    expect(a && describeKey('api', a, off).trail[0]?.result).toBe(
      'Result: checked in one pass only (confirmation off)',
    );
  });

  test('09-AC-72 a manual limit, both rules, a thresholds run and the captions', () => {
    const [limit] = of('GET /limit').text.trail;
    expect(limit?.caption).toBe('limit only');
    expect(limit?.passes.map((p) => p.text)).toEqual([
      'Main pass: median 900 ms, limit 800 ms (manual) → over the limit',
      'Confirmation pass 1 of 2: median 900 ms, limit 800 ms (manual) → still over the limit',
      'Confirmation pass 2 of 2: median 900 ms, limit 800 ms (manual) → still over the limit',
    ]);
    expect(of('GET /both').text.trail.map((t) => t.caption)).toEqual([
      'compared with the usual time',
      'limit only',
    ]);
    const run = golden('thresholds-mode');
    const trails = Object.entries(run.endpoints).flatMap(([key, a]) =>
      describeKey('api', a, run, key).trail.flatMap((t) => t.passes.map((p) => p.text)),
    );
    expect(trails.length).toBeGreaterThan(0);
    for (const line of trails) expect(line).toMatch(/^Pass \d of 5: /u);
  });

  test('09-AC-72 the short result and the notes of a key', () => {
    expect(of('GET /usual').text.summary).toBe('as usual');
    expect(of('GET /usual').text.trail[0]?.result).toBe('Result: not slower than usual');
    const rates = structuredClone(of('GET /usual').aggregate);
    rates.evaluation.checks = rates.evaluation.checks.filter((c) => c.rule === 'errors');
    expect(rates.evaluation.checks).toHaveLength(1);
    expect(describeKey('api', rates, report)).toMatchObject({
      summary: 'within the limit',
      trail: [],
    });
    rates.evaluation = {
      ...rates.evaluation,
      checks: [],
      result: 'not-evaluated',
      reason: 'too-few-samples',
    };
    expect(describeKey('api', rates, report).summary).toBe('not checked');
    const notes = (hints: RunReport['endpoints'][string]['hints']) =>
      describeKey('api', { ...of('GET /a').aggregate, hints }, report, 'GET /a').notes;
    expect(notes([{ code: 'HINT_FAILED_TESTS', params: { share: 0.5 } }])).toEqual([
      '50% of the samples come from failed tests: the results may be distorted.',
    ]);
    expect(notes([{ code: 'HINT_SLOWDOWN', params: { usage: 1.4 } }])).toEqual([]);
  });

  test('18-REQ-13 the keys.operations note: a POST key with GraphQL or tRPC, from 20 samples', () => {
    const notes = (
      key: string,
      count: number,
      operations: unknown[] = [],
      kind: 'api' | 'step' = 'api',
    ) =>
      describeKey(
        kind,
        { ...of('GET /a').aggregate, count, hints: [] },
        { ...report, config: { ...report.config, keys: { operations } } } as RunReport,
        key,
      ).notes;
    const graphql = [
      'This looks like GraphQL: one key mixes all operations. Set keys.operations to get a key per operation (docs/configuration.md#operations).',
    ];
    expect(OPERATIONS_NOTE_MIN_SAMPLES).toBe(20);
    expect(notes('POST /graphql', 20)).toEqual(graphql);
    expect(notes('POST api/v1/graphql?x', 25)).toEqual(graphql);
    expect(notes('request POST /graphql', 20)).toEqual(graphql);
    expect(notes('POST /api/trpc/post.byId,user.me', 30)[0]).toContain('This looks like tRPC');
    for (const key of ['GET /graphql', 'POST /graphql/v2', 'POST /api/trpcx/a']) {
      expect(notes(key, 50)).toEqual([]);
    }
    expect(notes('POST /graphql', 19)).toEqual([]);
    expect(notes('POST /graphql', 50, [], 'step')).toEqual([]);
    expect(notes('POST /graphql', 50, [{ type: 'graphql', match: '/graphql' }])).toEqual([]);
  });
});

describe('one source of the texts (09-REQ-56)', () => {
  const files = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
      .filter((e) => e.isFile() && e.name.endsWith('.ts'))
      .map((e) => join(e.parentPath, e.name));

  test('09-AC-68 the phrases are written only in core/describe', () => {
    const channels = [
      ...files('src/console'),
      ...files('src/html'),
      join(ROOT, 'src/core/report/junit.ts'),
    ];
    const phrases = [
      'slower than usual',
      'compared with their usual time',
      'probably chance',
      'of responses were',
      'too slow',
      'with failing responses',
    ];
    for (const file of channels) {
      const code = readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/u.test(line))
        .join('\n');
      for (const phrase of phrases) expect(code.includes(phrase), `${file}: ${phrase}`).toBe(false);
    }
  });

  test('09-AC-69 no text of the golden reports has the words of the statistics', () => {
    const names = ['failed-run', 'unconfirmed-only', 'confirmation-off', 'legacy-1x'];
    for (const name of [...names, 'fast-failure', 'thresholds-mode', 'passed']) {
      const report = golden(name);
      const run = describeRun(report);
      const keys = Object.values(report.endpoints).map((a) => describeKey('api', a, report));
      expect(JSON.stringify([run, keys]), name).not.toMatch(/\b(?:factor|baseline|spread)\b/u);
    }
  });
});
