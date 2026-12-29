// Views of the HTML report (11, chapter 6): verdict card, what got slower, rankings, histogram, TTFB
// split, notes, the decision trail, Tests tab, waterfall, migrated reports and the size budget.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { describeKey, describeRun, generalNextStep } from '../../../src/core/describe/index.ts';
import { buildOutcome } from '../../../src/core/evaluate/index.ts';
import type { Aggregate, RunReport } from '../../../src/core/types/index.ts';
import { histogramX, waterfallSvg } from '../../../src/html/charts.ts';
import { toHtmlReportData, stableJson } from '../../../src/html/data.ts';
import { escapeHtml } from '../../../src/html/escape.ts';
import { formatMs } from '../../../src/html/format.ts';
import { renderHtmlReport } from '../../../src/html/index.ts';
import { SCRIPT, STYLES } from '../../../src/html/generated/assets.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import {
  HTML_PAGE,
  consoleCase,
  fullRun,
  largeReport,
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

/** The visible text of a page: without the head, the embedded data and the config snapshot. */
function visible(html: string): string {
  return html
    .slice(html.indexOf('<body>'), html.indexOf('<script type="application/json"'))
    .replace(/<pre.*?<\/pre>/gsu, '');
}

/** The verdict card. */
function hero(html: string): string {
  return /<section class="card hero.*?<\/section>/su.exec(html)?.[0] ?? '';
}

function noThresholds(): RunReport {
  return readCase(join(HTML_PAGE, 'no-thresholds-files.json')).input;
}

describe('verdict card (11-REQ-27)', () => {
  test('11-AC-12 verdict and reason for each case agree with describeRun() and the exit code', () => {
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
      const run = describeRun(report);
      expect({ status: run.verdict, sentence: run.reason }, name).toEqual({ status, sentence });
      expect(buildOutcome(report, PATHS).exitCode, name).toBe(
        exitOf[status as keyof typeof exitOf],
      );
      const card = hero(page(report));
      expect(text(/<h1.*?<\/h1>/su.exec(card)?.[0] ?? ''), name).toBe(status);
      expect(card, name).toContain(`<p class="reason">${escapeHtml(sentence)}</p>`);
    }
    // Default thresholds only: an info box with the command under the reason (11, chapter 12).
    expect(page(noThresholds())).toContain(
      'Evaluated with default thresholds only; run your test command with <code>PW_PERF_MODE=thresholds</code> to create thresholds files.',
    );
    expect(page(fullRun())).not.toContain('PW_PERF_MODE=thresholds</code>');
    const none = noThresholds();
    for (const agg of Object.values(none.endpoints)) agg.evaluation.result = 'not-evaluated';
    none.evaluation.counts.api.fromDefaults = 0;
    expect(describeRun(none).reason).toBe('nothing was checked');
  });

  test('11-AC-12 the parts of the card: the same words as the console golden, in this order', () => {
    for (const name of ['failed-run', 'passed', 'legacy-1x', 'thresholds-mode', 'tool-error']) {
      const report = consoleCase(name);
      const console = readFileSync(join(GOLDEN_DIR, 'console', `${name}.w120.txt`), 'utf8');
      const run = describeRun(report);
      const card = hero(page(report));
      expect(console, name).toContain(run.verdict);
      const labels = [...card.matchAll(/<dt>(.*?):<\/dt><dd>(.*?)<\/dd>/gsu)].map((m) => [
        text(m[1] ?? ''),
        text(m[2] ?? ''),
      ]);
      expect(labels.slice(0, run.lines.length), name).toEqual(
        run.lines.map((l) => [l.label, escapeHtml(l.text)]),
      );
      const next = generalNextStep(report);
      expect(card.includes('<b>Next:</b>'), name).toBe(next !== null);
      if (next !== null) expect(text(card), name).toContain(`Next: ${escapeHtml(next)}`);
      const parts = ['<h1', 'class="reason"', 'class="next"', 'class="vl"', 'class="vmeta"']
        .map((p) => card.indexOf(p))
        .filter((i) => i !== -1);
      expect(
        [...parts].sort((a, b) => a - b),
        name,
      ).toEqual(parts);
    }
    const failed = hero(page(consoleCase('failed-run')));
    expect([...failed.matchAll(/<dt>(.*?)<\/dt>/gu)].map((m) => text(m[1] ?? ''))).toEqual([
      'Checked:',
      'Confirmation:',
      'Environment:',
      'Muted:',
    ]);
    // The command is general: the report does not know the test command (11-REQ-27).
    expect(failed).toContain(
      '<code>PW_PERF_MODE=thresholds PW_PERF_ENV=qa &lt;your test command&gt;</code>',
    );
    expect(failed).toContain(
      '<p class="vmeta">Tests: passed (48 test runs) · Performance: failed · Tool errors: none · main pass + 2 confirmation passes · 5 min 00 s</p>',
    );
    // A tool error: the first error with its Docs link under the reason, no red.
    const error = hero(page(consoleCase('tool-error')));
    expect(error).toContain('<p class="verr"><code>SCHEMA_INVALID_JSON</code> ');
    expect(error).toContain('docs/troubleshooting.md#schema_invalid_json"');
    expect(error).not.toContain('c-bad');
  });
});

describe('What got slower and new keys (11-REQ-66, 11-REQ-67)', () => {
  /** Cells of the rows of a table in Overview: status, key and the other cells as text. */
  function rows(html: string, id: string): string[][] {
    const body = /<tbody.*?<\/tbody>/su.exec(section(html, id))?.[0] ?? '';
    return [...body.matchAll(/<tr.*?<\/tr>/gsu)].map((tr) =>
      [...tr[0].matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/gsu)].map((m) => text(m[1] ?? '')),
    );
  }

  test('11-AC-48 the rows equal those of the golden summary.md: order, keys, texts and icons', () => {
    const html = page(consoleCase('failed-run'));
    const summary = readFileSync(join(GOLDEN_DIR, 'summary', 'failed-run.md'), 'utf8');
    const table = summary.slice(summary.indexOf('What got slower'));
    const expected = table
      .slice(0, table.indexOf('\n\n', table.indexOf('\n| ')))
      .split('\n')
      .filter((l) => /^\| (?:❌|⚠️|ℹ️) /u.test(l))
      .map((l) =>
        l
          .split(/(?<!\\)\|/u)
          .slice(1, -1)
          .map((c) => c.trim().replace(/\\(.)/gu, '$1').replace(/`/gu, '')),
      );
    expect(expected.length).toBe(5);
    const mine = rows(html, 'slow-h');
    expect(
      mine.map(([, key, changed, result]) => [key, changed, result].map((c) => c ?? '')),
    ).toEqual(expected.map((c) => c.slice(-3).map(escapeHtml)));
    expect(mine.map((r) => r[0])).toEqual([
      'fails the run',
      'fails the run',
      'does not fail',
      'not confirmed',
      'not confirmed',
    ]);
    expect(mine.filter((r) => r[3] === 'not confirmed (probably chance)')).toHaveLength(2);
    const icons = [
      ...section(html, 'slow-h').matchAll(
        /<tr role="row" class="(\w+)"><td class="st" role="cell"><svg class="i (c-\w+)" aria-hidden="true"><use href="#i-(\w+)"/gu,
      ),
    ].map((m) => [m[1], m[2], m[3]]);
    expect(icons).toEqual([
      ['blocking', 'c-bad', 'bad'],
      ['blocking', 'c-bad', 'bad'],
      ['muted', 'c-warn', 'warn'],
      ['unconfirmed', 'c-dim', 'info'],
      ['unconfirmed', 'c-dim', 'info'],
    ]);
  });

  test('11-AC-48 at most 20 rows, then a link that sets the filters; none in a thresholds run', () => {
    const report = consoleCase('failed-run');
    const slow = report.endpoints['GET /api/orders/:id'] as Aggregate;
    const same = Object.fromEntries(
      Array.from({ length: 25 }, (_, i) => [`GET /api/n${String(i)}`, structuredClone(slow)]),
    );
    const many = { ...report, endpoints: same };
    const html = page(many);
    expect(html).toContain('<h3 id="slow-h">What got slower (25)</h3>');
    expect(rows(html, 'slow-h')).toHaveLength(20);
    expect(section(html, 'slow-h')).toContain(
      '<a href="#tab-endpoints" data-table="table-api" data-show="g=0,1,2">All 25 in the Endpoints table →</a>',
    );
    expect(page(consoleCase('thresholds-mode'))).not.toContain('id="slow-h"');
  });

  test('11-REQ-67 new keys: median, limit and result, without an icon within the limit', () => {
    const html = page(consoleCase('failed-run'));
    expect(html).toContain('<h3 id="new-h">New endpoints (1)</h3>');
    expect(rows(html, 'new-h')).toEqual([
      ['within the limit', 'GET /api/users/:id', '90 ms', '2000 ms', 'within the limit'],
    ]);
    expect(section(html, 'new-h')).toContain(
      '<td class="st" role="cell"><span class="sr">within the limit</span></td>',
    );
    // Without thresholds files every key is new: no such section (11-REQ-67).
    expect(page(noThresholds())).not.toContain('id="new-h"');
  });

  test('11-AC-51 a run without anything slower says so; the long parts are collapsed', () => {
    const html = page(consoleCase('passed'));
    expect(html).toContain('<h3>Nothing got slower</h3>');
    for (const m of html.matchAll(/<details[^>]*>/gu)) expect(m[0]).not.toMatch(/\sopen/u);
    expect(html).toMatch(/<details class="more" data-v=""><summary>More from this run: /u);
    expect(html).toMatch(/<details class="more"><summary>Measurements: /u);
    // In print the measurements of slower keys are open (data-v), not those of other keys.
    const failed = page(consoleCase('failed-run'));
    const body = (key: string): string =>
      failed.split('<tbody data-g=').find((b) => b.includes(`<code class="fk">${key}</code>`)) ??
      '';
    expect(body('<b class="m">GET</b> <span class="key">/api/search?q</span>')).toContain(
      '<details class="more" data-v="">',
    );
    expect(body('<b class="m">GET</b> <span class="key">/api/cart</span>')).toContain(
      '<details class="more"><summary>',
    );
  });
});

describe('Overview: rankings (11-REQ-31)', () => {
  /** Endpoint keys with ties in every ranking. */
  function rankingReport(): RunReport {
    const report = fullRun();
    const api = report.endpoints['GET /api/tickets/:id'] as RunReport['endpoints'][string];
    report.endpoints['GET /api/b'] = structuredClone(api);
    report.endpoints['GET /api/a'] = structuredClone(api);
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
          (y.a.stats?.percentiles['p50'] ?? 0) - (x.a.stats?.percentiles['p50'] ?? 0) || tie(x, y),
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

  test('11-AC-18 the limit used is not shown: no meter, no headroom texts, no Closest to limit', () => {
    const html = page(fullRun());
    expect(html).not.toContain('<meter');
    expect(html).not.toContain('data-rank="closest"');
    expect(visible(html)).not.toMatch(
      /of limit|% over|pp over|Closest to limit|Limit used|Headroom/u,
    );
  });
});

describe('charts (11-REQ-32, 11-REQ-33)', () => {
  test('11-AC-20 histogram: one step per bin, tallest bar full height, markers inside their bins, label', () => {
    const report = fullRun();
    const agg = report.endpoints['GET /api/tickets/:id'] as RunReport['endpoints'][string];
    const html = page(report);
    const svg = /<svg class="hist ch"[^>]*>.*?<\/svg>/su.exec(html)?.[0] ?? '';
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
    for (const value of [agg.stats?.percentiles['p50'] ?? 0, agg.stats?.percentiles['p95'] ?? 0]) {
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
    expect(label).toContain('p50 180 ms, p95 250 ms, limit 900 ms');
    // No usual time in this key: only the line of the limit.
    expect(svg).not.toContain('class="hu"');
    expect(svg).toMatch(/role="img"/u);
    // A limit below the first edge is drawn at the left edge.
    expect(histogramX([100, 200], 50)).toEqual({ x: 8, side: 'left' });
    // A migrated report shows the percentile bar (11-REQ-11).
    expect(page(migratedCase())).toContain('<svg class="bar"');
    // With a usual time: a thin line for it and a dashed one for the limit, in one colour.
    const orders = page(consoleCase('failed-run'))
      .split('<tbody data-g=')
      .find((b) => b.includes('/api/orders/<i>:id</i></span></code>'));
    const both = /<svg class="hist ch"[^>]*>.*?<\/svg>/su.exec(orders ?? '')?.[0] ?? '';
    expect(both).toContain('usual 200 ms, limit 268 ms');
    expect(both).toMatch(/<path class="hu" d="[^"]+"\/>/u);
    expect(both).toMatch(/<path class="hl" d="[^"]+"\/>/u);
    expect(both.match(/class="bars"/gu)).toHaveLength(1);
    // Without a time check there is no line.
    const without = fullRun();
    const bare = without.endpoints['GET /api/tickets/:id'] as Aggregate;
    bare.evaluation.checks = bare.evaluation.checks.filter((c) => c.rule === 'errors');
    expect(/<svg class="hist ch".*?<\/svg>/su.exec(page(without))?.[0]).not.toMatch(
      /class="h[lu]"/u,
    );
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

describe('notes and the decision trail (11-REQ-34, 11-REQ-68)', () => {
  /** The details block of an endpoint key. */
  function details(html: string, key: string): string {
    const body = html
      .split('<tbody data-g=')
      .slice(1)
      .find((b) => text(/<code class="fk">.*?<\/code>/su.exec(b)?.[0] ?? '') === key);
    return /<div class="kd">.*/su.exec(body ?? '')?.[0] ?? '';
  }

  const trails = (html: string): string[][] =>
    [...html.matchAll(/<ol class="trail">(.*?)<\/ol>/gsu)].map((m) =>
      [...(m[1] ?? '').matchAll(/<li>(.*?)<\/li>/gsu)].map((li) => text(li[1] ?? '')),
    );

  test('11-AC-22 the failed-tests note is in the details; no note with a code, none when migrated', () => {
    const html = page(fullRun());
    const note = '100% of the samples come from failed tests: the results may be distorted.';
    expect(details(html, 'POST /api/orders')).toContain(`<span>${note}</span>`);
    expect(details(html, 'GET /api/tickets/:id')).not.toContain('come from failed tests');
    expect(page(migratedCase())).not.toContain('class="kn"');
    expect(visible(html)).not.toContain('HINT_');
  });

  test('11-AC-49 the trail has the lines of describeKey() in both outcomes', () => {
    const report = consoleCase('failed-run');
    const html = page(report);
    const confirmed = details(html, 'GET /api/orders/:id');
    expect(trails(confirmed)).toEqual([
      [
        'Main pass: median 900 ms, limit 268 ms (other endpoints ×1.07) → slower than usual',
        'Confirmation pass 1 of 2: median 880 ms, limit 250 ms → still slower than usual',
        'Confirmation pass 2 of 2: median 910 ms, limit 250 ms → still slower than usual',
        'Result: confirmed in this run (3 of 3 passes)',
      ],
    ]);
    expect(confirmed.match(/<li><svg class="i c-bad"/gu)).toHaveLength(3);
    const unconfirmed = trails(details(html, 'GET /api/search?q'))[0] ?? [];
    expect(unconfirmed.at(-1)).toBe('Result: not confirmed (probably chance)');
    for (const [key, agg] of Object.entries(report.endpoints)) {
      const expected = describeKey('api', agg, report, key).trail.map((t) => [
        ...t.passes.map((p) => escapeHtml(p.text)),
        escapeHtml(t.result),
      ]);
      expect(trails(details(html, key)), key).toEqual(expected);
    }
    // A key with only an errors check has no trail.
    expect(trails(details(page(fullRun()), 'POST /api/orders'))).toEqual([]);
  });

  test('11-AC-49 a key with a usual time and its own limit has two captioned lists', () => {
    const report = consoleCase('failed-run');
    const agg = report.endpoints['GET /api/orders/:id'] as Aggregate;
    const median = agg.evaluation.checks.find((c) => c.rule === 'median');
    if (median?.rule !== 'median') throw new Error('fixture');
    const { tolerance: _, ...base } = structuredClone(median);
    agg.evaluation.checks.push({ ...base, rule: 'maxMedian', observed: null });
    const own = details(page(report), 'GET /api/orders/:id');
    expect(trails(own)).toHaveLength(2);
    expect(own.match(/<p class="sub">[^<]+<\/p><ol class="trail">/gu)).toHaveLength(2);
  });

  test('11-REQ-69 the measurements: passes, numbers, checks in words and the informational percentile', () => {
    const block = details(page(consoleCase('failed-run')), 'GET /api/orders/:id');
    const open = block.indexOf('<details class="more"');
    for (const title of ['How this was decided', 'Usual time']) {
      expect(block.indexOf(`<h3>${title}`)).toBeGreaterThan(-1);
      expect(block.indexOf(`<h3>${title}`)).toBeLessThan(open);
    }
    for (const title of ['Per pass', 'Checks', 'Distribution', 'Statuses', 'Slowest samples']) {
      expect(block.indexOf(`<h3>${title}`), title).toBeGreaterThan(open);
    }
    expect(text(block)).toContain('main20900 ms×1.07confirmation 120880 ms—confirmation 2');
    expect(block).toContain('<dt>median · limit 268 ms</dt><dd>900<small> ms</small></dd>');
    expect(block).toContain('<dt>p95 · for information</dt>');
    expect(block).toContain(
      '<tr><th scope="row">median vs usual time</th><td>900 ms</td><td>268 ms</td><td>fail · fails the run</td></tr>',
    );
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
    expect(html).toContain('<span class="tb tw"><span class="w-100"></span></span>');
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

describe('links to the glossary (11-REQ-71)', () => {
  const BASE =
    'https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/performance-testing-101.md';
  const golden = (name: string): string => readFileSync(join(HTML_PAGE, `${name}.html`), 'utf8');
  const link = (anchor: string, label: string): string =>
    `<a href="${BASE}#${anchor}" rel="noopener noreferrer" target="_blank">${label}</a>`;
  const glossary = link(
    'glossary',
    'What &quot;usually&quot;, &quot;limit&quot; and &quot;confirmed&quot; mean',
  );

  test('11-AC-53 failed-run: the verdict card, What got slower, the labels and the key details', () => {
    const html = golden('failed-run');
    expect(html).toBe(page(consoleCase('failed-run')));
    expect(hero(html)).toContain(glossary);
    expect(section(html, 'slow-h')).toContain(glossary);
    expect(hero(html)).toContain(`<dt>${link('confirmation', 'Confirmation')}:</dt>`);
    expect(hero(html)).toContain(`<dt>${link('other-endpoints-environment', 'Environment')}:</dt>`);
    expect(html).toContain(link('usual-time', 'What is this?'));
    expect(html).toContain(link('decision-trail', 'What is this?'));
    // One link per place, not one per word.
    expect(html.split(link('usual-time', 'What is this?')).length - 1).toBe(
      html.split('<h3>Usual time').length - 1,
    );
  });

  test('11-AC-53 an approximate usual time has its own link', () => {
    expect(golden('legacy-1x')).toMatch(
      /<span class="sub"><a href="[^"]+\/blob\/v0\.1\.0\/docs\/performance-testing-101\.md#approximate-usual-time" rel="noopener noreferrer" target="_blank">What is this\?<\/a><\/span>/u,
    );
    expect(golden('failed-run')).not.toContain('#approximate-usual-time');
  });

  test('11-AC-53 no link without a release version, none in the card of a run with nothing slower', () => {
    const dev = consoleCase('failed-run');
    dev.tool.version = 'dev';
    const html = page(dev);
    expect(html).not.toContain('performance-testing-101.md');
    expect(text(hero(html))).toContain('Confirmation:');
    expect(hero(golden('passed'))).not.toContain('performance-testing-101.md');
  });
});

describe('migrated reports and golden pages (11-REQ-44, 11-AC-28)', () => {
  test('11-AC-29 a report migrated from v1 renders the reduced view', () => {
    const html = page(migratedCase());
    expect(html).toContain('<svg class="bar"');
    expect(html).not.toContain('<meter');
    expect(html).not.toContain('data-rank="closest"');
    expect(html).not.toContain('class="kn"');
    expect(html).toContain('Per-test data is not available');
    expect(html).toContain('Report format v1 (playwright-performance-regression v0.1.0)');
  });

  test('11-AC-28 golden pages exist for full-run, empty-run, thresholds mode, no thresholds files and a v1 report', () => {
    for (const name of [
      'full-run',
      'empty-run',
      'thresholds-mode-sparse-config',
      'no-thresholds-files',
      'migrated-v1',
      'failed-run',
      'passed',
      'legacy-1x',
      'steps',
    ]) {
      const html = readFileSync(join(HTML_PAGE, `${name}.html`), 'utf8');
      expect(html.startsWith('<!doctype html>'), name).toBe(true);
    }
  });

  test('11-AC-52 nothing of the 1.x report is left in the visible text of the golden pages', () => {
    for (const name of [
      'cold',
      'empty-run',
      'failed-run',
      'fast-failure',
      'full-run',
      'legacy-1x',
      'merged',
      'operations',
      'passed',
      'steps',
      'thresholds-mode',
      'tool-error',
      'violations-muted-markup',
      'workload-shift',
    ]) {
      const html = visible(readFileSync(join(HTML_PAGE, `${name}.html`), 'utf8'));
      expect(html, name).not.toMatch(
        /Limit used|Headroom|of limit|near limit|Closest to limit|hard limit|blocking violations|violations in|>Raw<|>Bound<|HINT_/iu,
      );
      // The percentile is information: a column header, the number grid and a histogram marker.
      for (const m of html.matchAll(/(?<=>)[^<>]*\bp95\b[^<>]*(?=<)/gu)) {
        expect(m[0], name).toMatch(
          /^p95 ?$|^p95 · for information$|^(?:(?:p\d+|max)(?:, )?)+ [\d.]+ m?s$|p95 is for information only|^TTFB: p50/u,
        );
      }
    }
  });

  test('11-AC-31 markup in test titles, waterfall titles and keys in What got slower and rankings is escaped; no style or on* attributes', () => {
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
    keyData: kB(3.6),
    keyRow: kB(0.75),
    keyDetails: kB(7.5),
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
    expect(max(all(/<div class="kd">.*?<\/div><\/details><\/td>/gsu))).toBeLessThanOrEqual(
      BUDGET.keyDetails,
    );
    expect(max(all(/<svg class="hist ch".*?<\/svg>/gsu))).toBeLessThanOrEqual(BUDGET.histogram);
    expect(max(all(/<table class="ck"><caption>Checks.*?<\/table>/gsu))).toBeLessThanOrEqual(
      BUDGET.checks,
    );
    expect(max(all(/<p class="kn">.*?<\/p>/gsu))).toBeLessThanOrEqual(BUDGET.hints);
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
    // Header, verdict card, icon sprite, Overview, Warnings and Run & config without the config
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
    expect(html).toContain('<span class="rq">request</span> <b class="m">');
    expect(html).toContain('Source: request (worker clock)');
    expect(html).not.toMatch(/<span class="key"[^>]*>request /u);
  });
});

describe('report details after F2 (11, chapters 6.3–6.14)', () => {
  test('11-AC-41 not timed statuses, tab badges, short source, top keys, projects, boxed steps', () => {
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
      /data-tab="endpoints">Endpoints <span class="n">3<\/span> <span class="n bad">2<span class="sr"> fail the run<\/span><\/span><\/a>/u,
    );
    // Only warnings that require action are counted on the tab (11-REQ-65).
    expect(html).toMatch(/data-tab="warnings">Warnings <span class="n">0<\/span>/u);
    const action = stepsRun();
    action.warnings.push({ code: 'TESTS_NOT_INSTRUMENTED', message: 'm' });
    expect(page(action)).toMatch(/data-tab="warnings">Warnings <span class="n">1</u);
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
    // Key tables have no TTFB column since D-66; the split is in the details.
    expect(html).not.toContain('TTFB p50</button>');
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
  test('11-AC-43 wording: test runs, samples for steps, origin token, step fingerprint', () => {
    const report = stepsRun();
    const step = report.steps['login › submit'] as Aggregate;
    step.hints = [{ code: 'HINT_FAILED_TESTS', params: { share: 0.5 } }];
    const html = page(report);
    expect(hero(html)).toContain('Tests: passed (3 test runs)');
    expect(html).toContain('50% of the samples come from failed tests');
    // An endpoint behind a labelled origin: the label is a token, also in the dialog header.
    const labelled = fullRun();
    labelled.origins.push({ label: 'api', origin: 'http://localhost:3001', requestCount: 1 });
    const agg = labelled.endpoints['GET /api/tickets/:id'];
    if (agg === undefined) throw new Error('fixture');
    labelled.endpoints = { ...labelled.endpoints, 'GET api/api/prices': structuredClone(agg) };
    expect(page(labelled)).toContain(
      '<code class="fk"><b class="m">GET</b> <span class="key"><span class="o" title="origin label: http://localhost:3001">api</span>/api/prices</span></code>',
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
    const titles = [...tab.matchAll(/<h3[^>]*>([^<]+)<|<summary>(Information[^<]+)</gu)].map(
      (m) => m[1] ?? m[2],
    );
    expect(titles).toEqual(['Errors (1)', 'Requires action (1)', 'Information (3)']);
    const entries = tab.split(/(?=<li(?: id="issue-\d+" tabindex="-1")?><svg)/u).slice(1);
    expect(entries).toHaveLength(5);
    const pending = entries.find((e) => e.includes('COLLECTOR_REQUESTS_PENDING')) ?? '';
    expect(pending).toContain('<code>COLLECTOR_REQUESTS_PENDING</code> ×10</p>');
    expect(pending.match(/<li>/gu)).toHaveLength(10);
    expect(pending).toContain('<summary>All 10 messages</summary>');
    // The codes in Overview link to these entries (11-REQ-29).
    expect(html).toMatch(
      /Information \(3\): <a href="#issue-0" title="[^"]+"><code>COLLECTOR_REQUESTS_PENDING<\/code><\/a> ×10/u,
    );
    for (const card of entries) {
      const code = /<code>([A-Z_]+)<\/code>/u.exec(card)?.[1] ?? '';
      expect(card).toContain(`/docs/troubleshooting.md#${code.toLowerCase()}"`);
      expect(card).toContain('>Docs</a>');
    }
  });

  test('11-AC-47 09-AC-68 the description of every exceeded key and the reason are those of the console', () => {
    const report = failed();
    const html = page(report);
    expect(html).toContain(`<p class="reason">${escapeHtml(describeRun(report).reason)}</p>`);
    let exceeded = 0;
    for (const aggregate of Object.values(report.endpoints)) {
      if (aggregate.evaluation.result !== 'fail') continue;
      exceeded += 1;
      expect(html).toContain(escapeHtml(describeKey('api', aggregate, report).description));
    }
    expect(exceeded).toBeGreaterThanOrEqual(3);
    expect(visible(html)).not.toMatch(/HARD limit|violations in/u);
  });
});

describe('the workers in Run & config (11-REQ-46, D-75)', () => {
  test('the number set by the package and the one of the Playwright configuration', () => {
    const report = fullRun();
    const set = page({
      ...report,
      runConditions: { ...report.runConditions, workers: 1, overriddenSettings: ['workers'] },
    });
    expect(text(set)).toContain('1 (set by the package for measurement)');
    const kept = page({
      ...report,
      runConditions: { ...report.runConditions, workers: 4, overriddenSettings: [] },
    });
    expect(text(kept)).toContain('4 (Playwright configuration)');
  });
});

describe('steps with several time modes in the HTML report (D-76)', () => {
  const golden = readFileSync(join(HTML_PAGE, 'step-outside-requests.html'), 'utf8');
  const shown = text(visible(golden))
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/&amp;/gu, '&');

  test('11-AC-54 the step outside requests: description, note and the warning with its hint and Docs', () => {
    expect(golden).toBe(page(consoleCase('step-outside-requests')));
    expect(shown).toContain(
      'median: usually 4920 ms, limit 5412 ms → 12900 ms (×2.6; 3 of 3 passes); endpoints of its tests as usual',
    );
    expect(shown).toContain(
      'None of the 12 endpoints called by the tests of this step got slower: the extra time is outside requests',
    );
    expect(shown).toContain(
      'Requires action: EVAL_STEP_OUTSIDE_REQUESTSStep "Add offer" got slower (usually 4920 ms → 12900 ms)',
    );
    expect(shown).toContain(
      "Hint: If the step's time depends on test data or on waiting in the test",
    );
    expect(golden).toContain('docs/troubleshooting.md#eval_step_outside_requests');
  });

  test('11-AC-54 the step with two usual times: the sentence instead of ±p%', () => {
    expect(shown).toContain(
      'Usual time What is this?Usually 210 ms; in the thresholds run some passes took about 205 ms and others about 475 ms, so the limit covers the slower time',
    );
    expect(shown).not.toContain('between passes); detects a slowdown of ×2.5');
  });
});

describe('a confirmed regression beside an unresolved confirmation (11-REQ-74, D-81)', () => {
  /** Cells of the rows of a table in a section: status, key and the other cells as text. */
  function rows(html: string, id: string): string[][] {
    const body = /<tbody.*?<\/tbody>/su.exec(section(html, id))?.[0] ?? '';
    return [...body.matchAll(/<tr.*?<\/tr>/gsu)].map((tr) =>
      [...tr[0].matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/gsu)].map((m) => text(m[1] ?? '')),
    );
  }

  test('11-AC-57 G19: FAILED card, the entry under Requires action, the order of What got slower and the Why column', () => {
    const report = consoleCase('confirmation-incomplete');
    const html = page(report);
    expect(html).toBe(readFileSync(join(HTML_PAGE, 'confirmation-incomplete.html'), 'utf8'));
    const card = hero(html);
    expect(card).toContain(
      '<p class="reason">1 endpoint too slow; 1 endpoint could not be confirmed</p>',
    );
    expect(card).toContain('Tool errors: none');
    expect(card).not.toContain('class="verr"');
    const panel = html.slice(html.indexOf('id="tab-warnings"'));
    const tab = panel.slice(0, panel.indexOf('<section class="panel"'));
    expect(tab).not.toContain('>Errors (');
    expect(tab).toContain('Requires action (2)');
    const entry = tab.slice(tab.indexOf('<code>EVAL_CONFIRMATION_INCOMPLETE</code>'));
    expect(text(entry)).toContain('The run fails anyway; it may be slower too.');
    expect(entry).toContain('docs/troubleshooting.md#eval_confirmation_incomplete"');
    // Overview: the entry under Requires action, not in a block of tool errors.
    expect(text(visible(html))).toContain(
      'Requires action: EVAL_CONFIRMATION_INCOMPLETE1 endpoint slower than usual in the main pass could not be confirmed',
    );
    expect(rows(html, 'slow-h').map((r) => [r[1], r[3]])).toEqual([
      ['GET /api/orders/:id', 'fails the run'],
      ['GET /api/equipment/:id', 'could not be confirmed'],
    ]);
    const passes = rows(html, 'confirmation-h');
    expect(section(html, 'confirmation-h')).toContain('<th scope="col">Why</th>');
    expect(passes.map((r) => r[2])).toEqual(['', '']);

    const error = page(consoleCase('confirmation-incomplete-error'));
    expect(hero(error)).toContain('<p class="verr"><code>EVAL_CONFIRMATION_INCOMPLETE</code> ');
    const errors = error.slice(error.indexOf('id="tab-warnings"'));
    expect(errors.slice(0, errors.indexOf('<section class="panel"'))).toContain('Errors (1)');
  });

  test('11-REQ-74 the Why column names the cause of a pass without values', () => {
    const report = consoleCase('confirmation-incomplete');
    const [, third] = report.evaluation.confirmation.passes;
    if (third === undefined) throw new Error('no pass 3');
    Object.assign(third, {
      status: 'no-data',
      tests: null,
      cause: {
        kind: 'no-results',
        exitCode: 1,
        failedDependencies: [],
        notRun: null,
        measured: null,
      },
    });
    const passes = rows(page(report), 'confirmation-h');
    expect(passes.map((r) => [r[1], r[2]])).toEqual([
      ['completed', ''],
      ['no results', 'no results (exit code 1)'],
    ]);
  });
});

describe('20-AC-07 a measure-only run in the HTML report (20-REQ-11)', () => {
  test('20-AC-07 rankings instead of a judgement; no limits, results or evaluation tables', () => {
    const html = page(consoleCase('measure'));
    const card = hero(html);
    expect(card).toContain('MEASURED');
    expect(card).toContain('12 endpoints and 2 steps; not compared with thresholds');
    expect(card).toContain('Performance: not compared');
    // The rankings are not inside the collapsed "More from this run".
    expect(html).toContain('id="rank-h"');
    expect(html).not.toContain('More from this run');
    expect(html).toContain('id="exp-h"');
    for (const id of ['slow-h', 'new-h', 'confirmation-h', 'environment-h', 'thresholds-h']) {
      expect(html, id).not.toContain(`id="${id}"`);
    }
    for (const column of ['result', 'usual', 'limit', 'violations']) {
      expect(html, column).not.toContain(`data-sort="${column}"`);
    }
    expect(html).toContain('data-sort="median"');
    expect(html).toContain('class="search"');
    expect(html).toContain('<details class="more" open>');
    const visible = html
      .replace(/<(script|style)\b.*?<\/\1>/gsu, '')
      .replace(/<pre.*?<\/pre>/gsu, '')
      // The next step may speak of slowdowns and usual times (20-REQ-09).
      .replace(/<p class="next">.*?<\/p>/su, '')
      .replace(/<[^>]+>/gu, ' ');
    expect(visible).not.toMatch(
      /slower|usual|\blimit|for information|not checked|not evaluated|Evaluation counts|slowdown|attention/iu,
    );
    // The same report of a test run keeps them.
    expect(page(consoleCase('passed'))).toContain('data-sort="limit"');
  });

  test('20-AC-07 nothing measured and an error', () => {
    expect(hero(page(consoleCase('measure-nothing')))).toContain('NOTHING MEASURED');
    const error = hero(page(consoleCase('measure-error')));
    expect(error).toContain('ERROR');
    expect(error).toContain('TESTS_FAILED_TOO_MANY');
    expect(error).toContain('Performance: not compared');
  });
});
