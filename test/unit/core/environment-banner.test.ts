// The environment banner (09-REQ-69, D-77): describeRun().environmentBanner and its place in the
// console, summary.md, the HTML report and junit.xml; no repetition in "Requires action". Golden
// console texts test/golden/console/environment-slow.{w100,w60,dumb}.txt; GOLDEN_UPDATE=1 rewrites
// them (12-REQ-16).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { formatSummary } from '../../../src/console/summary.ts';
import { ENVIRONMENT_BANNER_BODY, describeRun } from '../../../src/core/describe/index.ts';
import { environmentSlowWarning } from '../../../src/core/evaluate/index.ts';
import type { EnvironmentFactor } from '../../../src/core/evaluate/index.ts';
import { buildJunitXml } from '../../../src/core/report/index.ts';
import type { RunReport } from '../../../src/core/types/index.ts';
import { renderHtmlReport } from '../../../src/html/index.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import { buildReport, environmentSlowSpec } from './console-reports.ts';
import { golden, summary } from './summary-fixtures.ts';

const DIR = join(GOLDEN_DIR, 'console');
const update = process.env['GOLDEN_UPDATE'] === '1';
const ANCHOR = 'docs/troubleshooting.md#eval_environment_slow';
const HEADLINE = 'Everything is slower than in the thresholds run: endpoints ×1.40';
const ESC = '\u001b';

function expectGolden(suffix: string, text: string): void {
  const file = join(DIR, `environment-slow.${suffix}.txt`);
  if (update) {
    writeFileSync(file, text);
    return;
  }
  expect(existsSync(file), file).toBe(true);
  expect(text).toBe(readFileSync(file, 'utf8'));
}

/** Run 4 of 08-AC-30 as a measurement run report (09-AC-78). */
function slowRun(): RunReport {
  return golden('console', 'environment-slow.json');
}

function env(kind: 'api' | 'step', factor: number, more: Partial<EnvironmentFactor> = {}) {
  return {
    pass: 1,
    shard: null,
    kind,
    keys: 7,
    medianLogRatio: Math.log(factor),
    logFactor: Math.log(factor),
    factor,
    applied: true,
    slow: factor >= 1.25,
    workers: { baseline: 3, run: 3 },
    ...more,
  } as EnvironmentFactor;
}

function withLegacyApi(report: RunReport): RunReport {
  return {
    ...report,
    thresholdFiles: report.thresholdFiles.map((f) =>
      f.kind === 'api'
        ? {
            ...f,
            legacy: { schemaVersion: 3, entries: 7, approximate: 7, absolute: 0, noMedianLimit: 0 },
          }
        : f,
    ),
  };
}

function withSlowSteps(report: RunReport, factor = 1.31): RunReport {
  return {
    ...report,
    evaluation: {
      ...report.evaluation,
      environment: [...report.evaluation.environment, env('step', factor, { keys: 5 })],
    },
  };
}

/**
 * 17-AC-18: a merge of two shards whose main passes have the endpoints at `shard1` and `shard2`,
 * the merged main pass of shared keys at ×1.30; the warning as the merge computes it.
 */
function merged(shard1: number, shard2: number): RunReport {
  const report = slowRun();
  const environment = [
    env('api', 1.3),
    env('api', shard1, { shard: 1 }),
    env('api', shard2, { shard: 2 }),
  ];
  const warning = environmentSlowWarning(environment);
  return {
    ...report,
    shards: golden('run-report', 'valid', 'merged.json').shards,
    evaluation: { ...report.evaluation, environment },
    warnings: warning === null ? [] : [warning],
  };
}

const banner = (report: RunReport) => describeRun(report).environmentBanner;

describe('environment banner in describeRun (09-REQ-69)', () => {
  test('09-AC-78 run 4 of 08-AC-30 (×1.40, PASSED): headline, the fixed body and the docs anchor', () => {
    const report = slowRun();
    expect(report.evaluation.status).toBe('passed');
    expect(report.warnings.map((w) => w.code)).toEqual(['EVAL_ENVIRONMENT_SLOW']);
    const run = describeRun(report);
    expect(run.verdict).toBe('PASSED');
    expect(run.environmentBanner).toEqual({
      headline: HEADLINE,
      body: ENVIRONMENT_BANNER_BODY,
      docs: `https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/${ANCHOR}`,
    });
    expect(ENVIRONMENT_BANNER_BODY).toBe(
      'This may be a regression of the whole application (for example a backend upgrade, new middleware or logging), not only a busier test environment. Endpoint limits are adjusted to the other endpoints and step limits only to the other steps, so steps that wait for many requests can still be reported as slower; then a slowdown of the whole application is more likely than chance. Check the load of the test environment and run again; if everything is still slower, look for a change that affects every request.',
    );
    // The words of the package (09-REQ-56).
    expect(`${HEADLINE} ${ENVIRONMENT_BANNER_BODY}`).not.toMatch(/factor|baseline|\bkeys?\b/u);
  });

  test('09-AC-78 no banner with EVAL_WORKERS_DIFFER or a 1.x endpoints file: Information as before', () => {
    const report = slowRun();
    const differ: RunReport = {
      ...report,
      warnings: [...report.warnings, { code: 'EVAL_WORKERS_DIFFER', message: 'm', hint: 'h' }],
    };
    const legacy = withLegacyApi(report);
    for (const r of [differ, legacy]) {
      expect(banner(r)).toBeNull();
      const text = formatSummary(r, { width: 120, color: false });
      expect(text).toMatch(/ℹ Information \(\d\): [^\n]*EVAL_ENVIRONMENT_SLOW/u);
      expect(text).not.toContain('Everything is slower');
    }
  });

  test('09-AC-78 a 1.x endpoints file with slower steps of a v4 file: the banner names the steps', () => {
    expect(banner(withSlowSteps(withLegacyApi(slowRun())))?.headline).toBe(
      'Everything is slower than in the thresholds run: steps ×1.31',
    );
    expect(banner(withSlowSteps(slowRun()))?.headline).toBe(
      'Everything is slower than in the thresholds run: endpoints ×1.40, steps ×1.31',
    );
    // Steps below the threshold are left out.
    expect(banner(withSlowSteps(slowRun(), 1.12))?.headline).toBe(HEADLINE);
  });

  test('09-AC-78 FAILED (G14) with ×1.40 has the banner under the verdict; a thresholds run none', () => {
    const spec = environmentSlowSpec();
    const orders = spec.keys['GET /api/orders/:id'];
    if (orders === undefined) throw new Error('orders');
    spec.keys['GET /api/orders/:id'] = { ...orders, durations: [[8, 900]], later: [880, 910] };
    const failed = buildReport({ ...spec, confirmations: 2 });
    expect(failed.evaluation.status).toBe('failed');
    expect(banner(failed)?.headline).toBe(HEADLINE);
    const text = formatSummary(failed, { width: 100, color: false });
    expect(text).toMatch(
      /│ ❌ {2}FAILED {2}1 endpoint too slow +│\n│ +│\n│ ⚠ Everything is slower than in the thresholds run: endpoints ×1\.40 +│\n/u,
    );
    expect(banner({ ...slowRun(), mode: 'thresholds' })).toBeNull();
  });

  test('17-AC-18 a merge: the slowest shard ×1.40 gives the banner; ×1.10 and ×1.20 none, whatever the merged main pass', () => {
    const slow = merged(1.1, 1.4);
    expect(slow.warnings).toHaveLength(1);
    expect(slow.warnings[0]?.message).toContain('×1.40 slower in shard 2');
    const headline = `${HEADLINE} (slowest shard)`;
    expect(banner(slow)?.headline).toBe(headline);
    expect(formatSummary(slow, { width: 200, color: false })).toContain(`│ ⚠ ${headline} `);
    expect(summary(slow)).toContain(`> ⚠️ **${headline}**<br>`);
    expect(renderHtmlReport(slow)).toContain(`<h2 id="environment-banner-title">${headline}</h2>`);
    expect(buildJunitXml(slow)).toContain(`Warning: ${headline}\n`);
    const calm = merged(1.1, 1.2);
    expect(calm.warnings).toEqual([]);
    expect(banner(calm)).toBeNull();
  });
});

describe('environment banner in the console (09-REQ-69)', () => {
  test('09-AC-78 golden texts at width 100, 60 and TERM=dumb; Docs under the frame, no Requires action', () => {
    const report = slowRun();
    const w100 = formatSummary(report, { width: 100, color: false });
    expectGolden('w100', w100);
    expectGolden('w60', formatSummary(report, { width: 60, color: false }));
    const dumb = formatSummary(report, { width: 100, color: false, ascii: true });
    expectGolden('dumb', dumb);
    expect(w100).toContain(
      `│ ✅  PASSED  nothing too slow or failing (7 endpoints checked)                                    │\n│                                                                                                  │\n│ ⚠ ${HEADLINE}                               │\n│ This may be a regression of the whole application (for example a backend upgrade, new middleware │\n`,
    );
    expect(w100).toContain(
      `╯\nDocs: https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/${ANCHOR}\nReport: `,
    );
    expect(w100).not.toContain('Requires action');
    expect(dumb).toContain(`| ! ${HEADLINE} `);
    expect(dumb).not.toContain('Requires action');
  });

  test('09-AC-78 with colors the frame stays green and the headline is bold yellow', () => {
    const text = formatSummary(slowRun(), { width: 100, color: true });
    expect(text).toContain(`${ESC}[32m╭`);
    expect(text).toContain(`${ESC}[1;33m⚠ ${HEADLINE}${ESC}[0m`);
  });
});

describe('environment banner in the other channels', () => {
  test('19-AC-14 summary.md: the quote right under the heading, no Requires action, whole in the minimal variant', () => {
    const md = summary(slowRun());
    const quote = `> ⚠️ **${HEADLINE}**<br>\n> ${ENVIRONMENT_BANNER_BODY} [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/${ANCHOR})`;
    expect(md).toContain(
      `## ✅ Performance: PASSED — nothing too slow or failing (7 endpoints checked)\n\n${quote}\n\nplaywright-performance-regression 2.0.0 · `,
    );
    expect(md).not.toContain('Requires action');
    const long = slowRun();
    long.ci = { ...long.ci, branch: 'b'.repeat(70_000) } as RunReport['ci'];
    const minimal = summary(long);
    expect(minimal).toContain('Details were too long for this summary');
    expect(minimal).toContain(quote);
    const differ = slowRun();
    differ.warnings.push({ code: 'EVAL_WORKERS_DIFFER', message: 'm', hint: 'h' });
    const info = summary(differ);
    expect(info).not.toContain('> ⚠️ **Everything');
    expect(info).toMatch(/ℹ️ \*\*Information \(1\):\*\* [^\n]*EVAL_ENVIRONMENT_SLOW/u);
  });

  test('16-AC-13 junit.xml: three lines under PASSED, no EVAL_ENVIRONMENT_SLOW entry, no failure or error', () => {
    const xml = buildJunitXml(slowRun());
    expect(xml).toContain(
      `PASSED nothing too slow or failing (7 endpoints checked)\nWarning: ${HEADLINE}\n  ${ENVIRONMENT_BANNER_BODY}\n  docs: https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/${ANCHOR}\nChecked: `,
    );
    expect(xml).not.toContain('EVAL_ENVIRONMENT_SLOW:');
    expect(xml).not.toContain('Requires action:');
    expect(xml).not.toMatch(/<failure|<error/u);
  });

  test('11-AC-55 HTML: the environment card between the verdict card and the tabs; Warnings keeps the entry', () => {
    const html = renderHtmlReport(slowRun());
    expect(html).toMatch(
      /<\/section><aside class="card envb" role="note" aria-labelledby="environment-banner-title">.*?<\/aside><nav class="tabs"/su,
    );
    expect(html).toContain(`<h2 id="environment-banner-title">${HEADLINE}</h2>`);
    expect(html).toContain(`${ENVIRONMENT_BANNER_BODY} <a href="https://github.com/`);
    expect(html).toContain(`${ANCHOR}" rel="noopener noreferrer">Docs</a>`);
    expect(html).toContain(
      '<a href="#environment-h" data-in="run">Environment in Run &amp; config →</a>',
    );
    expect(html).not.toContain('id="oa-h"');
    expect(html).toMatch(/data-tab="warnings">Warnings <span class="n">1<\/span>/u);
    expect(html).toMatch(/id="tab-warnings"[\s\S]*EVAL_ENVIRONMENT_SLOW/u);
    expect(html).toContain(
      '<svg class="i c-ok" aria-hidden="true"><use href="#i-ok"/></svg>PASSED',
    );
    const differ = slowRun();
    differ.warnings.push({ code: 'EVAL_WORKERS_DIFFER', message: 'm', hint: 'h' });
    expect(renderHtmlReport(differ)).not.toContain('<aside class="card envb"');
  });
});
