// Views of the redesigned HTML report (11, chapter 6): banner, KPI tiles, rankings, headroom,
// histogram, TTFB split, hints, Tests tab, waterfall, migrated reports and the size budget.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { describeKey, describeRun } from '../../../src/core/describe/index.ts';
import { buildOutcome } from '../../../src/core/evaluate/index.ts';
import { formatFactor, overText } from '../../../src/core/format/violation.ts';
import type { Check, Hint, RunReport } from '../../../src/core/types/index.ts';
import { histogramX, waterfallSvg } from '../../../src/html/charts.ts';
import { toHtmlReportData, stableJson } from '../../../src/html/data.ts';
import { escapeHtml } from '../../../src/html/escape.ts';
import { decidingCheck } from '../../../src/html/context.ts';
import { formatMs, formatPercent, usagePercent, usageText } from '../../../src/html/format.ts';
import { overOf } from '../../../src/html/keys.ts';
import { hintText } from '../../../src/html/hints.ts';
import { renderHtmlReport } from '../../../src/html/index.ts';
import { banner } from '../../../src/html/render.ts';
import { SCRIPT, STYLES } from '../../../src/html/generated/assets.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import {
  HTML_PAGE,
  fullRun,
  largeReport,
  markupCase,
  migratedCase,
  readCase,
  referenceReport,
  stepsRun,
} from './fixtures.ts';

const PATHS = { reportJson: null, reportHtml: null, thresholds: [], thresholdsDiff: null };

function page(report: RunReport): string {
  return renderHtmlReport(report);
}

/** Text of the first element matching a pattern, without tags. */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function section(html: string, id: string): string {
  const start = html.indexOf(`aria-labelledby="${id}"`);
  if (start === -1) return '';
  return html.slice(start, html.indexOf('</section>', start));
}

/** The fields of a median check that only time checks have. */
const MEDIAN = {
  rule: 'median',
  tolerance: { ratio: 1.77, effective: 0.2 },
  confirmation: { status: 'confirmed', required: 3, exceeded: 3, passes: [] },
};

function noThresholds(): RunReport {
  return readCase(join(HTML_PAGE, 'no-thresholds-files.json')).input;
}

describe('verdict banner and KPI tiles (11-REQ-27, 11-REQ-28)', () => {
  test('11-AC-12 banner status and sentence for each case agree with the exit code', () => {
    const cases: [string, RunReport, string, string][] = [];
    const error = fullRun();
    error.toolErrors = [
      { code: 'THRESHOLDS_FILE_INVALID', message: 'bad file', hint: 'fix it' },
      { code: 'OTHER', message: 'x', hint: 'y' },
    ];
    cases.push([
      'tool errors',
      error,
      'ERROR',
      '2 tool errors; the performance result is not trustworthy',
    ]);
    cases.push(['blocking', fullRun(), 'FAILED', '1 endpoint with failing responses']);
    const warned = fullRun();
    warned.evaluation.status = 'warned';
    cases.push([
      'non-blocking',
      warned,
      'PASSED WITH WARNINGS',
      '1 endpoint with failing responses; none fails the run',
    ]);
    const warning = noThresholds();
    warning.warnings = [{ code: 'TESTS_NOT_INSTRUMENTED', message: 'm', hint: 'h' }];
    // Warnings alone do not change the verdict: the same word as the console (D-66).
    const PASSED = 'nothing too slow or failing (2 endpoints checked)';
    cases.push(['warning', warning, 'PASSED', PASSED]);
    const failedTests = noThresholds();
    failedTests.tests = { ...failedTests.tests, status: 'failed', unexpected: 2 };
    cases.push(['failed tests', failedTests, 'PASSED', PASSED]);
    const thresholdsMode = fullRun();
    thresholdsMode.mode = 'thresholds';
    thresholdsMode.evaluation.gateEnabled = false;
    cases.push([
      'thresholds mode',
      thresholdsMode,
      'PASSED WITH WARNINGS',
      '1 endpoint with failing responses compared with the previous thresholds (informational)',
    ]);
    cases.push(['nothing', noThresholds(), 'PASSED', PASSED]);
    const exitOf = { ERROR: 3, FAILED: 2, 'PASSED WITH WARNINGS': 0, PASSED: 0 } as const;
    for (const [name, report, status, sentence] of cases) {
      const b = banner(report);
      expect({ status: b.status, sentence: b.sentence }, name).toEqual({ status, sentence });
      expect(buildOutcome(report, PATHS).exitCode, name).toBe(exitOf[b.status]);
      expect(b.exitCode, name).toBe(exitOf[b.status]);
      const html = page(report);
      expect(html, name).toContain(`<h1 class="status" id="vh">${status}`);
      expect(html, name).toContain(`<p class="summary">${escapeHtml(sentence)}<span class="sub">`);
      expect(html, name).toContain(`exit code ${String(exitOf[b.status])}</span>`);
      expect(html.includes('>gate off<'), name).toBe(!report.evaluation.gateEnabled);
    }
    // Default thresholds only: an info box with the command under the sentence (11, chapter 12).
    expect(banner(noThresholds()).defaultsOnly).toBe(true);
    expect(page(noThresholds())).toContain(
      'Evaluated with default thresholds only; run your test command with <code>PW_PERF_MODE=thresholds</code> to create thresholds files.',
    );
    expect(page(fullRun())).not.toContain('PW_PERF_MODE=thresholds</code>');
    const none = noThresholds();
    for (const agg of Object.values(none.endpoints)) agg.evaluation.result = 'not-evaluated';
    none.evaluation.counts.api.fromDefaults = 0;
    expect(banner(none).sentence).toBe('nothing was checked');
  });

  test('11-AC-13 KPI tiles equal the reference computation, with the passes of the run', () => {
    const report = fullRun();
    report.runConditions.projects = [
      { ...(report.runConditions.projects[0] as RunReport['runConditions']['projects'][number]) },
      { name: 'b', role: 'measured', browserName: 'chromium', repeatEach: 3, retries: 0 },
      { name: 'setup', role: 'dependency', browserName: 'chromium', repeatEach: 1, retries: 0 },
    ];
    report.finishedAt = '2026-11-18T11:02:03.000Z';
    report.passes = { planned: 5, completed: 4, failed: [3] };
    const html = page(report);
    const fields = (h: string) =>
      [
        ...h.matchAll(
          /<div class="kpi[^"]*"><dt>(.*?)<\/dt><dd class="kv">(.*?)<\/dd>(?:<dd class="viz">.*?<\/dd>)?<dd class="ks">(.*?)<\/dd><\/div>/gu,
        ),
      ].map((m) => [m[1], text(m[2] ?? ''), m[3]]);
    const endpoints = Object.values(report.endpoints);
    const requests = endpoints.reduce((n, a) => n + a.count, 0);
    const errors = endpoints.reduce((n, a) => n + a.errorCount, 0);
    const api = report.evaluation.counts.api;
    expect(fields(html)).toEqual([
      [
        'Endpoints',
        String(endpoints.length),
        `${api.fromFile + api.fromDefaults} evaluated · ${api.tooFewSamples} too few`,
      ],
      ['Test runs', '3', '0 failed · 0 flaky · 0 skipped'],
      // Failed checks, with their keys; muted counts failed checks of muted keys (11-AC-40).
      ['Violations', '1', 'in 1 key · 1 blocking · 0 muted'],
      ['Error rate', formatPercent(errors / requests), `${errors} of ${requests} requests`],
      ['Duration', '1 h 02 min', '10:00 → 11:02 UTC'],
      ['Passes', '4 of 5', '2 measured projects'],
    ]);
    expect(formatPercent(errors / requests)).toBe('35.3%');
    // A failed pass is a muted pip; the violations field is red with a split bar.
    expect(html).toContain(
      '<span class="pips" aria-hidden="true"><span></span><span></span><span class="off"></span><span></span><span></span></span>',
    );
    expect(html).toMatch(
      /<div class="kpi bad"><dt>Violations<\/dt><dd class="kv">1<\/dd><dd class="viz"><span class="vsplit" aria-hidden="true"><span class="s-bad w-\d+"><\/span>/u,
    );
    // Steps replace Tests when the report has step keys (11-REQ-28).
    expect(fields(page(stepsRun())).map((f) => f[0])).toEqual([
      'Endpoints',
      'Steps',
      'Violations',
      'Error rate',
      'Duration',
      'Passes',
    ]);
    const empty = page(readCase(join(GOLDEN_DIR, 'run-report', 'valid', 'empty-run.json')).input);
    expect(empty).toContain('<dt>Error rate</dt><dd class="kv">—</dd>');
  });
});

describe('Overview: rankings and headroom (11-REQ-29 – 11-REQ-31)', () => {
  /** Endpoint keys with ties in every ranking. */
  function rankingReport(): RunReport {
    const report = fullRun();
    const api = report.endpoints['GET /api/tickets/:id'] as RunReport['endpoints'][string];
    report.endpoints['GET /api/b'] = structuredClone(api);
    report.endpoints['GET /api/a'] = structuredClone(api);
    const passing = structuredClone(api);
    passing.evaluation.muted = null;
    passing.evaluation.checks = passing.evaluation.checks.map((c) => ({ ...c, usage: 0.95 }));
    report.endpoints['GET /api/near'] = passing;
    report.endpoints['GET /api/near-2'] = structuredClone(passing);
    return report;
  }

  function ranking(html: string, id: string): [string, boolean][] {
    const list =
      new RegExp(`<ol class="rank" data-rank="${id}">(.*?)</ol>`, 'su').exec(html)?.[1] ?? '';
    return [
      ...list.matchAll(/<li data-k="(\w+)"( hidden)?><a class="kl" href="#[^"]+">(.*?)<\/a>/gu),
    ].map((m) => [`${m[1] ?? ''}:${text(m[3] ?? '')}`, m[2] !== undefined]);
  }

  test('11-AC-19 rankings: order and ties equal the reference computation; no error-free keys in the error ranking', () => {
    const report = rankingReport();
    const html = page(report);
    const data = toHtmlReportData(report);
    const all = [...Object.entries(data.endpoints).map(([key, a]) => ({ kind: 'api', key, a }))];
    const tie = (x: (typeof all)[number], y: (typeof all)[number]) =>
      (x.kind === y.kind ? 0 : x.kind === 'api' ? -1 : 1) ||
      (x.key < y.key ? -1 : x.key > y.key ? 1 : 0);
    const name = (e: (typeof all)[number]) => `${e.kind}:${e.key}`;
    const slowest = all
      .filter((e) => e.a.stats !== null)
      .sort(
        (x, y) =>
          (y.a.stats?.percentiles['p95'] ?? 0) - (x.a.stats?.percentiles['p95'] ?? 0) || tie(x, y),
      );
    expect(ranking(html, 'slowest').map((r) => r[0])).toEqual(slowest.map(name));
    const called = [...all].sort((x, y) => y.a.count - x.a.count || tie(x, y));
    expect(ranking(html, 'called').map((r) => r[0])).toEqual(called.map(name));
    const errors = all
      .filter((e) => e.a.errorCount > 0)
      .sort(
        (x, y) =>
          y.a.errorCount / y.a.count - x.a.errorCount / x.a.count ||
          y.a.errorCount - x.a.errorCount ||
          tie(x, y),
      );
    expect(ranking(html, 'errors').map((r) => r[0])).toEqual(errors.map(name));
    expect(errors.every((e) => e.a.errorCount > 0)).toBe(true);
  });

  test('11-AC-19 a ranking holds the first 10 of every kind; entries after the first 10 are hidden', () => {
    const report = largeReport(15, 10);
    const rows = ranking(page(report), 'called');
    expect(rows.filter(([k]) => k.startsWith('api:'))).toHaveLength(10);
    expect(rows.filter(([, hidden]) => !hidden)).toHaveLength(10);
  });

  test('11-AC-18 Closest to limit lists only passing keys, by headroom descending, ties by kind and key', () => {
    const report = rankingReport();
    const html = page(report);
    const rows = ranking(html, 'closest').map((r) => r[0]);
    expect(rows).toEqual([
      'api:GET /api/near',
      'api:GET /api/near-2',
      'api:GET /api/a',
      'api:GET /api/b',
      'api:GET /api/tickets/:id',
    ]);
    expect(html).toMatch(
      /\/api\/near<\/span><\/a><span class="tb warn"><span class="w-100"><\/span><\/span><span class="v">maxMedian <b>95%<\/b><\/span>/u,
    );
    expect(page(migratedCase())).not.toContain('data-rank="closest"');
  });

  test('11-AC-18 headroom text: % of limit, +X% over, over (limit 0), >999%', () => {
    expect(usageText(0.87, false)).toBe('87%');
    expect(usageText(0.87, false, true)).toBe('87% of limit');
    expect(usageText(0.29, false)).toBe('29%');
    expect(usageText(1.35, true)).toBe('+35% over');
    expect(usageText(1, true)).toBe('+1% over');
    expect(usageText(null, true)).toBe('over (limit 0)');
    expect(usageText(10, true)).toBe('>999%');
    expect(usageText(60, true, true)).toBe('>999% of limit');
    const html = page(fullRun());
    expect(html).toContain(
      '<label class="hr"><meter max="1.25" low="0.9" high="1" optimum="0" value="1.25"></meter><b class="ov">+59 pp over</b></label>',
    );
  });

  test('11-AC-40 violations are failed checks with their keys; share rules over the limit in points', () => {
    const wilson = { rule: 'wilson', actual: 0.839, limit: 0.03, usage: 27.9667 } as const;
    expect(overOf({ ...wilson, passed: false })).toBe('+81 pp');
    expect(usageText(28, true, false, '+81 pp')).toBe('+81 pp over');
    expect(overOf({ ...wilson, actual: 0.02, passed: true })).toBeUndefined();
    // Time rules: the console text, rounded (09-REQ-19); a limit of 0 keeps "over (limit 0)".
    expect(overOf({ rule: 'p99', actual: 900, limit: 800, usage: 1.125, passed: false })).toBe(
      '+13%',
    );
    expect(
      overOf({ rule: 'p99', actual: 9, limit: 0, usage: null, passed: false }),
    ).toBeUndefined();
    // 8 blocking failed checks in 7 keys.
    const report = fullRun();
    const [key, agg] = Object.entries(report.endpoints).find(([, a]) =>
      a.evaluation.checks.some((c) => !c.passed && c.blocking),
    ) ?? ['', undefined];
    if (agg === undefined) throw new Error('no failed key');
    const failed = agg.evaluation.checks.find((c) => !c.passed && c.blocking);
    if (failed === undefined) throw new Error('no failed check');
    agg.evaluation.checks = [...agg.evaluation.checks, { ...failed, ...MEDIAN } as Check];
    const extra = Object.fromEntries(
      [1, 2, 3, 4, 5, 6].map((i) => [`${key}-${String(i)}`, structuredClone(agg)]),
    );
    report.endpoints = { ...report.endpoints, ...extra };
    const api = report.evaluation.counts.api;
    report.evaluation.counts.api = {
      ...api,
      violations: api.violations + 6,
      blockingViolations: api.blockingViolations + 6,
    };
    const checks = Object.values(report.endpoints).flatMap((a) =>
      a.evaluation.checks.filter((c) => !c.passed),
    ).length;
    expect(checks).toBe(14);
    expect(banner(report).sentence).toBe('7 endpoints too slow');
    expect(page(report)).toMatch(
      /<dt>Violations<\/dt><dd class="kv">14<\/dd>.*?<dd class="ks">in 7 keys · 14 blocking · 0 muted<\/dd>/u,
    );
  });

  test('11-REQ-29 violations list: up to 10 failed keys with pill, kind, headroom and first hint; link to all', () => {
    const html = page(fullRun());
    const list = section(html, 'viol-h');
    expect(list.replace(/<[^>]+>/gu, '|').replace(/\|+/gu, '|')).toContain(
      '|fail · blocking|endpoint|default|POST| |/api/orders|100% of responses were errors (5 × network error; 5 of 5; limit 1%)|+59 pp over|fails the run|Error rate 100.0% is above the limit of 1.0%, mostly FAILED (5 of 5 errors).|',
    );
    expect(list).toContain('<article class="card vio">');
    expect(list).toContain(
      '<a class="more" href="#tab-endpoints" data-show-violations="">All 1 key over the limit →</a>',
    );
    expect(page(noThresholds())).not.toContain('id="viol-h"');
  });
});

describe('charts (11-REQ-32, 11-REQ-33)', () => {
  test('11-AC-20 histogram: one step per bin, tallest bar full height, markers inside their bins, label', () => {
    const report = fullRun();
    const agg = report.endpoints['GET /api/tickets/:id'] as RunReport['endpoints'][string];
    const html = page(report);
    const svg = /<svg class="hist ch"[^>]*>.*?<\/svg>/su.exec(html)?.[0] ?? '';
    // The limit is beyond the last edge, so every bin is within it: one neutral outline.
    expect(svg).not.toContain('bars-hi');
    const d = /<path class="bars" d="([^"]+)"/u.exec(svg)?.[1] ?? '';
    const histogram = agg.histogram;
    if (histogram === null) throw new Error('fixture');
    expect(d.match(/h/gu)?.length).toBe(histogram.counts.length);
    // The tallest bar reaches the top of the bar area (72 px above the base).
    const base = Number(/^M8 ([\d.]+)/u.exec(d)?.[1]);
    const tops = [...d.matchAll(/V([\d.]+)/gu)].map((m) => Number(m[1]));
    expect(base - Math.min(...tops)).toBeCloseTo(72, 1);
    // Markers lie in the bins given by the edges.
    const { edges } = histogram;
    const width = 624 / histogram.counts.length;
    for (const value of [agg.stats?.percentiles['p50'] ?? 0, agg.stats?.percentiles['p99'] ?? 0]) {
      const { x } = histogramX(edges, value);
      const bin = edges.findIndex((e, i) => e <= value && value < (edges[i + 1] ?? Infinity));
      expect(x).toBeGreaterThanOrEqual(8 + bin * width - 0.1);
      expect(x).toBeLessThanOrEqual(8 + (bin + 1) * width + 0.1);
    }
    // The limit (maxMedian 900 ms) is beyond the last edge: drawn at the edge, with an arrow.
    expect(svg).toContain('<path class="hl" d="M632 ');
    expect(svg).toContain('>limit 900 ms →</text>');
    const label = /aria-label="([^"]*)"/u.exec(svg)?.[1] ?? '';
    expect(label).toContain(
      `Histogram of ${histogram.counts.reduce((a, b) => a + b, 0)} durations`,
    );
    expect(label).toContain('p50 180 ms, p95 250 ms, p99 250 ms, limit 900 ms');
    expect(svg).toMatch(/role="img"/u);
    // A limit below the first edge is drawn at the left edge.
    expect(histogramX([100, 200], 50)).toEqual({ x: 8, side: 'left' });
    // A migrated report shows the percentile bar (11-REQ-11).
    expect(page(migratedCase())).toContain('<svg class="bar"');
    // A limit inside the range: bins whose lower edge is at or above it are red (bars-hi).
    const inside = fullRun();
    const key = inside.endpoints['GET /api/tickets/:id'] as RunReport['endpoints'][string];
    const lower = histogram.edges[2] ?? 0;
    key.evaluation.limits.maxMedian = lower;
    key.evaluation.checks = key.evaluation.checks.map((c) =>
      c.rule === 'maxMedian' ? { ...c, limit: lower } : c,
    );
    const svg2 = /<svg class="hist ch"[^>]*>.*?<\/svg>/su.exec(page(inside))?.[0] ?? '';
    const neutral = /<path class="bars" d="([^"]+)"/u.exec(svg2)?.[1] ?? '';
    const high = /<path class="bars-hi" d="([^"]+)"/u.exec(svg2)?.[1] ?? '';
    expect(neutral.match(/h/gu)?.length).toBe(2);
    expect((high.match(/h/gu)?.length ?? 0) + 2).toBe(histogram.counts.length);
    expect(high.startsWith(`M${String(Math.round((8 + 2 * width) * 10) / 10)} `)).toBe(true);
  });

  test('11-AC-20 a sampled key says so; equal durations give one bin; no stats give a message', () => {
    const report = fullRun();
    const agg = report.endpoints['GET /api/tickets/:id'] as RunReport['endpoints'][string];
    agg.samples.sampled = true;
    agg.histogram = { edges: [195.7, 205.4], counts: [agg.samples.durations.length] };
    const html = page(report);
    expect(html).toMatch(/aria-label="Histogram of \d+ durations[^"]*; uniform sample of \d+"/u);
    expect(page(fullRun())).toContain('<p>No successful timed samples.</p>');
  });

  test('11-AC-21 TTFB split only for endpoints with otherP50, segments proportional to TTFB p50 and otherP50', () => {
    const report = fullRun();
    const ttfb = report.endpoints['GET /api/tickets/:id']?.ttfb;
    if (ttfb == null || ttfb.otherP50 === null) throw new Error('fixture');
    const html = page(report);
    const svgs = [...html.matchAll(/<svg class="split"[^>]*>(.*?)<\/svg>/gsu)];
    expect(svgs).toHaveLength(1);
    const widths = [...(svgs[0]?.[1] ?? '').matchAll(/width="([\d.]+)"/gu)].map((m) =>
      Number(m[1]),
    );
    expect(widths[0]).toBeCloseTo((640 * ttfb.p50) / (ttfb.p50 + ttfb.otherP50), 1);
    expect((widths[0] ?? 0) + (widths[1] ?? 0)).toBeCloseTo(640, 1);
    // The note only when the sum and p50 differ once formatted (11-REQ-33).
    expect(formatMs(ttfb.p50 + ttfb.otherP50)).toBe('180 ms');
    expect(html).not.toContain('Medians of each part');
    const stats = report.endpoints['GET /api/tickets/:id']?.stats;
    if (stats == null) throw new Error('fixture');
    stats.percentiles['p50'] = 190;
    expect(page(report)).toContain(
      'Medians of each part: their sum (180 ms) can differ from p50 of the duration (190 ms).',
    );
    expect(page(migratedCase())).not.toContain('class="split"');
  });
});

describe('hints (11-REQ-34)', () => {
  interface Case {
    name: string;
    input: { evaluation: { muted: Parameters<typeof hintText>[2] } };
    expected: Hint[];
    texts: string[];
  }
  const cases = JSON.parse(
    readFileSync(join(GOLDEN_DIR, 'report', 'hints', 'cases.json'), 'utf8'),
  ) as Case[];

  test.each(cases.map((c) => [c.name, c] as const))('11-AC-22 text: %s', (_, c) => {
    expect(c.expected.map((h) => hintText(h, 'p95', c.input.evaluation.muted))).toEqual(c.texts);
  });

  test('11-AC-22 hints appear in the key details, escaped; none in a migrated report', () => {
    const html = page(fullRun());
    expect(html).toContain(
      '<ul class="hints"><li><svg class="i" aria-hidden="true"><use href="#i-bulb"/></svg>Error rate 100.0% is above the limit of 1.0%, mostly FAILED (5 of 5 errors).</li><li><svg class="i" aria-hidden="true"><use href="#i-bulb"/></svg>100.0% of the samples come from failed tests: the results may be distorted.</li></ul>',
    );
    expect(page(migratedCase())).not.toContain('class="hints"');
    const markup = markupCase();
    const agg = Object.values(markup.endpoints)[0] as RunReport['endpoints'][string];
    agg.hints = [
      {
        code: 'HINT_ERRORS_DOMINANT',
        params: { rate: 0.5, limit: 0.1, label: '<b>x</b>', count: 1, errors: 2 },
      },
    ];
    expect(page(markup)).toContain('mostly &lt;b&gt;x&lt;/b&gt; (1 of 2 errors)');
  });
});

describe('Tests tab and waterfall (11-REQ-35, 11-REQ-36)', () => {
  test('11-AC-23 rows and order equal testBreakdown.tests; omitted note; v1 message with the tool version', () => {
    const report = referenceReport(30);
    const breakdown = report.testBreakdown;
    if (breakdown === null) throw new Error('fixture');
    breakdown.omitted = 7;
    const html = page(report);
    const rows = [
      ...html.matchAll(
        /<tr data-i="(\d+)"[^>]*><th scope="row" class="tc"><span class="tn">(.*?)<\/span>/gu,
      ),
    ].map((m) => [Number(m[1]), text(m[2] ?? '')]);
    expect(rows).toEqual(breakdown.tests.map((t, i) => [i, t.title]));
    expect(html).toContain('and 7 more tests with a smaller total wait (not stored in the report)');
    const first = breakdown.tests[0];
    expect(html).toContain(`<a class="kl" href="#key-api-`);
    // Total wait bars are relative to the largest total wait, with width classes (11-REQ-55).
    expect(html).toContain('<span class="tb neu tw"><span class="w-100"></span></span>');
    expect(first?.violatedKeyCount).toBe(2);
    const migrated = page(migratedCase());
    expect(migrated).toContain(
      'Per-test data is not available: this report was created by playwright-performance-regression v0.1.0 (report format v1). Re-run the tests with a newer version.',
    );
    expect(
      page(readCase(join(GOLDEN_DIR, 'run-report', 'valid', 'empty-run.json')).input),
    ).toContain('No test made backend requests in measured projects.');
  });

  test('11-AC-24 five waterfalls in report order; 200 rows and a note for omitted; diamonds for requests without a time', () => {
    const report = referenceReport(30);
    const waterfalls = report.testBreakdown?.waterfalls ?? [];
    const html = page(report);
    const charts = [
      ...html.matchAll(
        /<figure class="card wfb"><figcaption class="wf-h"><div><h4>(.*?)<\/h4>.*?<\/figure>/gsu,
      ),
    ];
    expect(charts.map((m) => text(m[1] ?? ''))).toEqual(waterfalls.map((w) => w.test.title));
    const first = charts[0]?.[0] ?? '';
    expect(first.match(/<g class="w\w">/gu)?.length).toBe(200);
    expect(first).toContain('<p class="tfoot">and 30 more requests not shown</p>');
    expect(first).toContain('<dt>Span</dt><dd>45.7 s</dd>');
    const w = waterfalls[0];
    if (w === undefined) throw new Error('fixture');
    const failed = w.requests[0];
    expect(failed?.duration).toBeNull();
    expect(first).toContain(
      `<g class="we"><title>${escapeHtml(failed?.key ?? '')} · FAILED · start +0.0 ms · no duration</title>`,
    );
    expect(first).toContain(
      '<path d="M350 28l6 6-6 6-6-6z"/><text class="d" x="360" y="38">FAILED</text>',
    );
    const second = w.requests[1];
    expect(first).toContain(
      `<title>${escapeHtml(second?.key ?? '')} · 200 · start +220 ms · 124 ms</title>`,
    );
    // The axis ends at spanMs, with + labels at 0, ¼, ½, ¾ and the end.
    expect(first).toContain('x="880" y="12">+45.7 s</text>');
    // The time after the bar, with the status when it is not 2xx/3xx.
    expect(first).toMatch(
      /height="12" rx="2"\/><text class="d(?: ae)?" x="[\d.]+" y="58">124 ms<\/text>/u,
    );
    expect([...first.matchAll(/<text class="wt[^"]*" x="[\d.]+" y="12">\+/gu)]).toHaveLength(5);
    const svg = waterfallSvg(w, 't').text;
    expect(svg).toMatch(
      /^<svg class="wf ch" viewBox="0 0 960 \d+" role="img" aria-label="Waterfall of 230 requests over 45.7 s; longest request /u,
    );
  });

  test('11-REQ-36 status classes: 5xx, FAILED, PENDING error; 4xx warning; ABORTED muted', async () => {
    const { waterfallClass } = await import('../../../src/html/charts.ts');
    expect(
      ['503', 'FAILED', 'PENDING', '404', 'ABORTED', '200', '304'].map(waterfallClass),
    ).toEqual(['we', 'we', 'we', 'ww', 'wm', 'wn', 'wn']);
  });
});

describe('migrated reports and golden pages (11-REQ-44, 11-AC-28)', () => {
  test('11-AC-29 a report migrated from v1 renders the reduced view', () => {
    const html = page(migratedCase());
    expect(html).toContain('<svg class="bar"');
    expect(html).not.toContain('<meter');
    expect(html).not.toContain('data-rank="closest"');
    expect(html).not.toContain('class="hints"');
    expect(html).toContain('Per-test data is not available');
    expect(html).toContain('Report format v1 (playwright-performance-regression v0.1.0)');
    // Headroom column: — for every key.
    const rows = [
      ...html.matchAll(
        /<tbody data-g[^>]*><tr class="[^"]+"><th scope="row" class="k">.*?<\/th>(?:<td class="es">[a-z]+<\/td>)?<td class="r">.*?<\/td><td class="z">(.*?)<\/td>/gsu,
      ),
    ];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((m) => m[1] === '—')).toBe(true);
  });

  test('11-AC-28 golden pages exist for full-run, empty-run, thresholds mode, no thresholds files and a v1 report', () => {
    for (const name of [
      'full-run',
      'empty-run',
      'thresholds-mode-sparse-config',
      'no-thresholds-files',
      'migrated-v1',
    ]) {
      const html = readFileSync(join(HTML_PAGE, `${name}.html`), 'utf8');
      expect(html.startsWith('<!doctype html>'), name).toBe(true);
    }
  });

  test('11-AC-31 markup in test titles, waterfall titles and keys in hints and rankings is escaped; no style or on* attributes', () => {
    const report = referenceReport(10);
    const evil = '<img src=x onerror=alert(1)>';
    const breakdown = report.testBreakdown;
    if (breakdown === null) throw new Error('fixture');
    (breakdown.tests[0] as (typeof breakdown.tests)[number]).title = evil;
    (breakdown.waterfalls[0] as (typeof breakdown.waterfalls)[number]).test.title = evil;
    const key = Object.keys(report.endpoints)[0] as string;
    const agg = report.endpoints[key] as RunReport['endpoints'][string];
    report.endpoints = Object.fromEntries(
      Object.entries(report.endpoints).filter(([k]) => k !== key),
    );
    report.endpoints[`GET /${evil}`] = agg;
    const waterfall = breakdown.waterfalls[0] as (typeof breakdown.waterfalls)[number];
    waterfall.requests[0] = {
      ...(waterfall.requests[0] as (typeof waterfall.requests)[number]),
      key: `GET /${evil}`,
    };
    const html = page(report);
    const body = html.slice(0, html.indexOf('<script type="application/json"'));
    expect(body).not.toContain('<img');
    expect(body).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(body.replace(/"[^"]*"/gu, '""')).not.toMatch(/<[a-z]+\s[^>]*\s(?:style|on[a-z]+)=/u);
  });
});

describe('size budget (11-REQ-43)', () => {
  const B = (s: string) => Buffer.byteLength(s, 'utf8');
  const max = (xs: number[]) => Math.max(...xs);
  const kB = (n: number) => Math.round(n * 1024);
  // The budget table of 11-REQ-43 (bytes before compression). A change here needs a change of
  // the table in the specification first.
  const BUDGET = {
    total: 10 * 1024 * 1024,
    assets: kB(60),
    keyData: kB(3.4),
    keyRow: kB(0.75),
    keyDetails: kB(7.1),
    histogram: kB(1.1),
    checks: kB(1.8),
    hints: kB(0.55),
    test: kB(2.4),
    waterfallData: kB(25),
    waterfallSvg: kB(60),
    rest: kB(0.1 * 1024),
  };
  const report = referenceReport();
  const html = renderHtmlReport(report);
  const data = toHtmlReportData(report);
  const keys = Object.keys(data.endpoints);
  const all = (pattern: RegExp) => [...html.matchAll(pattern)].map((m) => B(m[0]));

  test('11-AC-25 the reference report is below 10 MB; CSS and JS together below 60 kB', () => {
    expect(keys).toHaveLength(500);
    expect(report.testBreakdown?.tests).toHaveLength(500);
    expect(report.testBreakdown?.waterfalls).toHaveLength(5);
    expect(B(html)).toBeLessThan(BUDGET.total);
    expect(B(STYLES) + B(SCRIPT)).toBeLessThan(BUDGET.assets);
  });

  test('11-AC-25 every element stays within its budget', () => {
    expect(max(keys.map((k) => B(stableJson(data.endpoints[k]))))).toBeLessThanOrEqual(
      BUDGET.keyData,
    );
    const keyRows = all(/<tbody data-g[^>]*><tr class=.*?<\/tr>/gsu);
    expect(keyRows).toHaveLength(keys.length);
    expect(max(keyRows)).toBeLessThanOrEqual(BUDGET.keyRow);
    expect(max(all(/<div class="kd">.*?<\/div><\/details>/gsu))).toBeLessThanOrEqual(
      BUDGET.keyDetails,
    );
    expect(max(all(/<svg class="hist ch".*?<\/svg>/gsu))).toBeLessThanOrEqual(BUDGET.histogram);
    expect(max(all(/<table class="ck">.*?<\/table>/gsu))).toBeLessThanOrEqual(BUDGET.checks);
    expect(max(all(/<ul class="hints">.*?<\/ul>/gsu))).toBeLessThanOrEqual(BUDGET.hints);
    const tests = data.testBreakdown?.tests ?? [];
    const rows = all(/<tr data-i=.*?<\/tr>/gsu);
    expect(tests).toHaveLength(rows.length);
    expect(max(tests.map((t, i) => B(stableJson(t)) + (rows[i] ?? 0)))).toBeLessThanOrEqual(
      BUDGET.test,
    );
    const waterfalls = data.testBreakdown?.waterfalls ?? [];
    expect(max(waterfalls.map((w) => B(stableJson(w))))).toBeLessThanOrEqual(BUDGET.waterfallData);
    expect(max(all(/<svg class="wf ch".*?<\/svg>/gsu))).toBeLessThanOrEqual(BUDGET.waterfallSvg);
  });

  test('11-AC-25 adding one key, test or waterfall grows the page by at most its budget', () => {
    const base = referenceReport();
    const grown = referenceReport();
    const [key, agg] = Object.entries(grown.endpoints)[1] as [
      string,
      RunReport['endpoints'][string],
    ];
    grown.endpoints[`${key}&extra`] = structuredClone(agg);
    const perKey = B(renderHtmlReport(grown)) - B(renderHtmlReport(base));
    expect(perKey).toBeLessThanOrEqual(BUDGET.keyData + BUDGET.keyRow + BUDGET.keyDetails);
    const fewer = referenceReport();
    fewer.testBreakdown?.tests.pop();
    fewer.testBreakdown?.waterfalls.pop();
    const perTestAndWaterfall = B(renderHtmlReport(base)) - B(renderHtmlReport(fewer));
    expect(perTestAndWaterfall).toBeLessThanOrEqual(
      BUDGET.test + BUDGET.waterfallData + BUDGET.waterfallSvg,
    );
    // Header, banner, tiles, icon sprite, Overview, Warnings and Run & config without the config
    // snapshot.
    const rest =
      B(html) -
      keys.reduce((n, k) => n + B(stableJson(data.endpoints[k])), 0) -
      all(/<tbody data-g.*?<\/details><\/td><\/tr><\/tbody>/gsu).reduce((a, b) => a + b, 0) -
      all(/<tr data-i=.*?<\/tr>/gsu).reduce((a, b) => a + b, 0) -
      B(stableJson(data.testBreakdown)) -
      all(/<figure class="card wfb">.*?<\/figure>/gsu).reduce((a, b) => a + b, 0) -
      B(STYLES) -
      B(SCRIPT) -
      2 * B(stableJson(report.config, '  '));
    expect(rest).toBeLessThanOrEqual(BUDGET.rest);
  });
});

describe('APIRequestContext keys (15-REQ-15)', () => {
  test('15-AC-08 the Endpoints table has a Source column; request keys show a token without the prefix', () => {
    const report = fullRun();
    const [key, agg] = Object.entries(report.endpoints)[0] ?? [];
    if (key === undefined || agg === undefined) throw new Error('no endpoint');
    report.endpoints[`request ${key}`] = { ...agg, ttfb: null };
    const html = page(report);
    expect(html).toContain(
      '<th scope="col" data-sort="source"><button type="button">Source</button></th>',
    );
    expect(html).toContain('<td class="es">request</td>');
    expect(html).toContain('<td class="es">browser</td>');
    expect(html).toContain('<span class="rq">request</span> <b class="m');
    expect(html).toContain('Source: request (worker clock)');
    expect(html).not.toMatch(/<span class="key"[^>]*>request /u);
  });
});

describe('report details after F2 (11, chapters 6.3–6.14)', () => {
  test('11-AC-41 not timed statuses, tab badges, short source, top keys, projects, TTFB column, boxed steps', () => {
    const report = stepsRun();
    const orders = report.endpoints['POST /api/orders'] as RunReport['endpoints'][string];
    // A key with only 404 responses: no timed samples, no errors (F2 decision 6).
    report.endpoints['GET /api/notes/:id'] = {
      ...structuredClone(orders),
      count: 5,
      errorCount: 0,
      successCount: 0,
      statuses: { '404': 5 },
    };
    const html = page(report);
    const row = html.slice(html.indexOf('GET /api/notes/:id'));
    expect(row).toMatch(
      /^[^]*?<td class="num">0 \/ 5<small class="why">5 × 404 \(not timed\)<\/small><\/td>/u,
    );
    expect(row).toContain('No successful timed samples: 5 × 404 (not timed).');
    // A neutral count of keys and a red badge of failing keys (F2 decision 9).
    expect(html).toMatch(
      /data-tab="endpoints">Endpoints <span class="n">3<\/span> <span class="n bad">2<span class="sr"> with violations<\/span><\/span><\/a>/u,
    );
    // Only warnings that require action are counted on the tab (11-REQ-65).
    expect(html).toMatch(/data-tab="warnings">Warnings <span class="n">0<\/span>/u);
    const action = stepsRun();
    action.warnings.push({ code: 'TESTS_NOT_INSTRUMENTED', message: 'm' });
    expect(page(action)).toMatch(/data-tab="warnings">Warnings <span class="n warn">1/u);
    // The source of a thresholds file shortened, the full text in title.
    expect(html).toContain(
      '<td title="generated by playwright-performance-regression v0.1.0 from run 2026-11-18T10-00-00-a1b2 (2026-11-18 10:00:00 UTC), 1200 samples">generated v0.1.0 · 2026-11-18</td>',
    );
    // Top keys: each key in its own block, its time below (F2 decision 12).
    expect(html).toMatch(
      /<td class="tk tk2"><span><a [^>]*>.*?<\/a> <span class="sub">[^<]+ · \d+%<\/span><\/span>/u,
    );
    // One measured project: no project under the title; two: the project (F2 decision 20).
    const file = report.testBreakdown?.tests[0]?.file ?? '';
    expect(section(html, 'exp-h')).toContain(`<span class="sub">${file}:`);
    report.runConditions.projects.push({
      ...(report.runConditions.projects[0] as RunReport['runConditions']['projects'][number]),
      name: 'narrow',
    });
    expect(section(page(report), 'exp-h')).toContain(`<span class="sub">chromium · ${file}:`);
    // A step without a location (box: true, F2 decision 36).
    (report.steps['login › submit'] as RunReport['steps'][string]).location = null;
    expect(page(report)).toContain('<td class="loc">boxed step (no location)</td>');
    // Endpoints without TTFB: no TTFB column (F2 decision 27).
    expect(html).toContain('TTFB p50');
    for (const agg of Object.values(report.endpoints)) agg.ttfb = null;
    expect(page(report)).not.toContain('TTFB p50</button>');
  });
});

describe('suite in the header (11-REQ-49, 02-REQ-42)', () => {
  test('11-AC-42 the suite names the report in the header, title and Run; without it the package', () => {
    const report = fullRun();
    report.suite = { name: '@acme/web', source: 'package' };
    report.runConditions.projects.push({
      ...(report.runConditions.projects[0] as RunReport['runConditions']['projects'][number]),
      name: 'api',
      requestOnly: true,
    });
    const html = page(report);
    expect(html).toContain('<title>@acme/web · Performance report run-1</title>');
    expect(html).toContain('<b class="suite" title="@acme/web">@acme/web</b>');
    expect(html).toContain('<dt>Suite</dt><dd><code>@acme/web</code> (package name)</dd>');
    expect(html).toMatch(/<th scope="row">api<\/th><td>measured<\/td><td>no browser<\/td>/u);
    const plain = page(fullRun());
    expect(plain).toContain('<title>Performance report run-1</title>');
    expect(plain).toContain(
      '<b>playwright-performance-regression</b> <span class="ver">v0.1.0</span>',
    );
    expect(plain).not.toContain('<dt>Suite</dt>');
  });
});

describe('owner notes on the demo report (11-AC-43, v5 item 10b)', () => {
  // Checks of any rule, also the legacy ones of a migrated report (02-REQ-44).
  const check = (rule: Check['rule'], over: Record<string, unknown> = {}): Check =>
    ({
      rule,
      actual: 100,
      limit: 200,
      n: 20,
      observed: rule === 'median' || rule === 'percentile' || rule === 'p99' ? null : 0,
      passed: true,
      blocking: false,
      hardLimitExceeded: false,
      usage: 0.5,
      ...(rule === 'median' ? MEDIAN : {}),
      ...over,
    }) as Check;
  /** fullRun() with GET /api/tickets/:id evaluated by the given checks and limits. */
  function withChecks(checks: Check[], _t: number | null = null): RunReport {
    const report = fullRun();
    const agg = report.endpoints['GET /api/tickets/:id'];
    if (agg === undefined) throw new Error('fixture');
    agg.evaluation.checks = checks;
    agg.evaluation.result = checks.every((c) => c.passed) ? 'pass' : 'fail';
    return report;
  }

  test('11-AC-43 multiples and percentages are rounded, never across the threshold', () => {
    expect(formatFactor(2.6733, 2)).toBe('2.67');
    expect(formatFactor(2.0499, 2)).toBe('2.05');
    expect(formatFactor(2.0001, 2)).toBe('2.01');
    expect(formatFactor(2.05)).toBe('2.05');
    const hard: Hint = {
      code: 'HINT_HARD_LIMIT',
      params: { rule: 'median', usage: 2.7145, factor: 2 },
    };
    expect(hintText(hard, 'p95', null)).toBe(
      'Median is 2.71× its limit, above the hard limit of 2×: it fails the run regardless of tolerance.',
    );
    // The same text as the console and junit.xml (09-REQ-19).
    const p95 = {
      rule: 'percentile',
      actual: 543.4,
      limit: 258,
      usage: 2.1062,
      passed: false,
    } as const;
    expect(overText(p95)).toBe('+111%');
    expect(overOf(p95)).toBe('+111%');
    expect(usageText(0.558, false, true)).toBe('56% of limit');
    expect(usagePercent(0.8996)).toBe(89);
    expect(usagePercent(0.9)).toBe(90);
    expect(usagePercent(0.9996)).toBe(100);
  });

  test('11-AC-43 the violation card and the Limit used cell show the rule that decided: hard limit first', () => {
    const checks = [
      check('median', { actual: 405.9, limit: 229, usage: 1.7725, passed: false, blocking: true }),
      check('percentile', {
        actual: 543.4,
        limit: 258,
        usage: 2.1062,
        passed: false,
        blocking: true,
        hardLimitExceeded: true,
      }),
      check('wilson', {
        actual: 0.0807,
        limit: 0.03,
        observed: 0.2,
        usage: 2.69,
        passed: false,
        blocking: true,
      }),
    ];
    expect(decidingCheck(checks)?.rule).toBe('percentile');
    expect(decidingCheck(checks.map((c) => ({ ...c, hardLimitExceeded: false })))?.rule).toBe(
      'wilson',
    );
    const full = page(withChecks(checks));
    const html = section(full, 'viol-h');
    expect(text(html)).toContain(
      'median: limit 229 ms → 406 ms (×1.8; 3 of 3 passes); percentile: limit 258 ms → 543 ms (1.x rule)',
    );
    // The Limit used column of the key's table row shows the same check as the card.
    const body =
      full
        .split('<tbody data-g=')
        .slice(1)
        .find((b) => b.includes('/api/tickets/')) ?? '';
    const row = /<tr class="[^"]+">(.*?)<\/tr>/su.exec(body)?.[1] ?? '';
    expect(row).toContain('<b class="ov">+111% over</b>');
    expect(row).not.toContain('pp over');
  });

  test('11-AC-43 checks table: Raw and Bound with a legend, Limit used, no T', () => {
    const checks = [
      check('median', {
        actual: 803.5,
        limit: 296,
        usage: 2.7145,
        passed: false,
        blocking: true,
        hardLimitExceeded: true,
      }),
      check('apdex', { actual: 1, observed: 1, limit: 0.95, usage: 0 }),
      check('wilson', {
        actual: 0.0807,
        observed: 0.2,
        limit: 0.03,
        usage: 2.69,
        passed: false,
        blocking: true,
      }),
    ];
    const report = withChecks(checks, 640);
    const html = page(report);
    expect(html).toContain(
      '<th scope="col" class="num">Raw</th><th scope="col" class="num">Bound</th>',
    );
    expect(html).not.toContain('>Actual<');
    expect(html).not.toContain('>Observed<');
    expect(html).toContain('<th scope="col">Limit used</th>');
    expect(html).not.toContain('Headroom');
    // Raw of the slow share is the observed share, Bound the confidence bound (red: it failed).
    expect(html).toContain('<td>0.200</td><td class="ov">0.081</td>');
    expect(html).toContain('Share rules compare Bound, the 95% confidence bound');
    // From 2.0.0 there is no T: the legend does not explain it (D-60).
    expect(html).not.toContain('T = 640 ms');
  });

  test('11-AC-43 limits of rules that were not evaluated are not shown', () => {
    // GET /api/tickets/:id has median and errors checks only (n = 10).
    const html = page(fullRun());
    const body = html.slice(html.indexOf('<tbody data-g="2"'));
    expect(body).toMatch(/<td class="num">\d+<span class="lim"> \/ —<\/span><\/td>/u);
    expect(html).toContain('/ — : rule not evaluated (too few samples or rule off)');
    expect(html).toContain('<dt>p95 · not evaluated</dt>');
  });

  test('11-AC-43 wording: test runs, samples for steps, origin token, step fingerprint', () => {
    const hint: Hint = { code: 'HINT_SLOWDOWN', params: { usage: 1.5 } };
    expect(hintText(hint, 'p95', null, 'step')).toBe(
      'The median is 50% over its limit: most samples are slower, not only the tail.',
    );
    expect(hintText(hint, 'p95', null)).toContain('most responses are slower');
    const report = stepsRun();
    const html = page(report);
    expect(text(section(html, 'vh'))).not.toContain('passed 3 tests');
    expect(html).toMatch(
      /<dt>Steps<\/dt><dd class="kv">2<\/dd><dd class="ks">\d+ over limit · \d+ near limit<\/dd>/u,
    );
    // An endpoint behind a labelled origin: the label is a token, also in the dialog header.
    const labelled = fullRun();
    labelled.origins.push({ label: 'api', origin: 'http://localhost:3001', requestCount: 1 });
    const agg = labelled.endpoints['GET /api/tickets/:id'];
    if (agg === undefined) throw new Error('fixture');
    labelled.endpoints = { ...labelled.endpoints, 'GET api/api/prices': structuredClone(agg) };
    expect(page(labelled)).toContain(
      '<code class="fk"><b class="m GET">GET</b> <span class="key"><span class="o" title="origin label: http://localhost:3001">api</span>/api/prices</span></code>',
    );
    // A step thresholds file is compared with the step fingerprint (06-REQ-25).
    const steps = stepsRun();
    steps.stepNormalization = '1ce40951042b97';
    const file = structuredClone(steps.thresholdFiles[0]);
    if (file === undefined || file.generated === null) throw new Error('fixture');
    file.kind = 'step';
    (file.generated as { normalization: string }).normalization = '1ce40951042b97';
    steps.thresholdFiles.push(file);
    expect(page(steps)).toContain('<code>1ce40951042b97</code> matches this run');
  });
});

describe('texts of core/describe in the report (11-REQ-65, D-64)', () => {
  const failed = (): RunReport => readCase(join(GOLDEN_DIR, 'console', 'failed-run.json')).input;

  test('11-AC-47 the Warnings tab: groups, merged entries with their messages, Docs on every entry', () => {
    const report = failed();
    report.toolErrors = [{ code: 'SCHEMA_INVALID_JSON', message: 'bad file' }];
    const html = page(report);
    const panel = html.slice(html.indexOf('id="tab-warnings"'));
    const tab = panel.slice(0, panel.indexOf('<section class="panel"'));
    const titles = [...tab.matchAll(/class="sh">([^<]+)</gu)].map((m) => m[1]);
    expect(titles).toEqual(['Errors (1)', 'Requires action (1)', 'Information (3)']);
    const pending =
      /<article[^>]*><span[^>]*>.*?<\/span><code>COLLECTOR_REQUESTS_PENDING<\/code><span class="n ">×10<\/span>.*?<\/article>/su.exec(
        tab,
      )?.[0] ?? '';
    expect(pending.match(/<li>/gu)).toHaveLength(10);
    expect(pending).toContain('<summary>All 10 messages</summary>');
    const cards = [...tab.matchAll(/<article.*?<\/article>/gsu)].map((m) => m[0]);
    expect(cards).toHaveLength(5);
    for (const card of cards) {
      const code = /<code>([A-Z_]+)<\/code>/u.exec(card)?.[1] ?? '';
      expect(card).toContain(`/docs/troubleshooting.md#${code.toLowerCase()}"`);
      expect(card).toContain('>Docs</a>');
    }
  });

  test('11-AC-47 09-AC-68 the description of every exceeded key and the reason are those of the console', () => {
    const report = failed();
    const html = page(report);
    expect(html).toContain(`<p class="summary">${escapeHtml(describeRun(report).reason)}`);
    let exceeded = 0;
    for (const aggregate of Object.values(report.endpoints)) {
      if (aggregate.evaluation.result !== 'fail') continue;
      exceeded += 1;
      expect(html).toContain(escapeHtml(describeKey('api', aggregate, report).description));
    }
    expect(exceeded).toBeGreaterThanOrEqual(3);
    const visible = html.slice(
      html.indexOf('<body>'),
      html.indexOf('<script type="application/json"'),
    );
    expect(visible).not.toMatch(/HARD limit|violations in/u);
  });
});
