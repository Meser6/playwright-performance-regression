// An approximate usual time from 1.x only informs (09-REQ-70, D-78): the median rule of a key with
// an approximate baseline never blocks, starts no confirmation pass and is never unresolved; the
// texts of the console, summary.md, HTML and junit.xml say "information only".
import { describe, expect, test } from 'vitest';
import { formatSummary } from '../../../src/console/summary.ts';
import { describeRun, failedRows, nextStep } from '../../../src/core/describe/index.ts';
import { buildOutcome, dueChecks } from '../../../src/core/evaluate/index.ts';
import type { EvaluateOptions, PassTable } from '../../../src/core/evaluate/index.ts';
import { buildJunitXml } from '../../../src/core/report/junit.ts';
import { buildSummaryMarkdown } from '../../../src/core/report/summary.ts';
import type { Check, RunReport } from '../../../src/core/types/index.ts';
import { renderHtmlReport } from '../../../src/html/render.ts';
import { baseline, confirmationPass, config, files, loaded, options } from './evaluate-helpers.ts';
import { LEGACY_1_1, LEGACY_RUN, legacyReport, loadedLegacy } from './legacy-fixtures.ts';
import type { LegacyRunOptions } from './legacy-fixtures.ts';
import { summaryInput } from './summary-fixtures.ts';

const STATUS = 'GET /api/orders?status';
const PAYMENTS = 'POST /api/payments';
const STEP = 'Open the order list';
const PATHS = { reportJson: null, reportHtml: null, thresholds: [], thresholdsDiff: null };
const COMMANDS = {
  test: 'PW_PERF_MODE=test npm run e2e',
  thresholds: 'PW_PERF_MODE=thresholds npm run e2e',
  check: 'PW_PERF_MODE=check npm run e2e',
};
const INFO_SUFFIX =
  '; 1 endpoint slower than the approximate usual time from 1.x (information only)';
const EFFECT_LONG =
  'does not fail: compared with an approximate usual time from 1.x thresholds until they are derived again';

const exitCode = (report: RunReport): number => buildOutcome(report, PATHS).exitCode;
const check = (report: RunReport, key: string, rule: Check['rule']): Check | undefined =>
  (report.endpoints[key] ?? report.steps[key])?.evaluation.checks.find((c) => c.rule === rule);
const status = (c: Check | undefined): string | null =>
  c?.rule === 'median' || c?.rule === 'maxMedian' ? c.confirmation.status : null;
const console120 = (report: RunReport, ascii = false): string =>
  formatSummary(report, { width: 120, color: false, ascii, html: true });

/** Runs of 1 to 3 passes of the same median. */
const passes = (n: number, ms: number, count = 1) => ({
  durations: [[count, ms]] as [number, number][],
  perPass: Array.from({ length: n }, (_, i) => [i + 1, count, ms] as [number, number, number]),
});

/** (b) and (c): POST /api/payments (1.x limit 800) at 950 ms in passes 1–3. */
function withPayments(opts: LegacyRunOptions = {}): RunReport {
  return legacyReport({
    run: { ...LEGACY_RUN, [STATUS]: passes(3, 760, 3), [PAYMENTS]: passes(3, 950) },
    passes: [confirmationPass(2), confirmationPass(3)],
    ...opts,
  });
}

/** The per-pass table the reporter has after the main pass. */
function mainPassTable(report: RunReport): PassTable {
  const table: PassTable = { 1: { api: {}, step: {} } };
  for (const [key, a] of Object.entries(report.endpoints)) {
    const main = a.perPass?.find((p) => p.pass === 1);
    if (main !== undefined && table[1] !== undefined) table[1].api[key] = { ...main };
  }
  return table;
}

describe('09-AC-79 an approximate usual time from 1.x only informs (09-REQ-70)', () => {
  test('09-AC-79 (a) G18: no confirmation pass, single-pass, PASSED with the note, exit code 0', () => {
    const report = legacyReport();
    const due = dueChecks(mainPassTable(report), files(loadedLegacy(LEGACY_1_1)), config(), {
      ...options(),
      confirmation: { enabled: true, passes: [] },
    } as EvaluateOptions);
    expect(due.checks).toEqual([]);
    const median = check(report, STATUS, 'median');
    expect(status(median)).toBe('single-pass');
    expect(median).toMatchObject({ passed: false, blocking: false });
    expect(report.evaluation.status).toBe('passed');
    expect(report.evaluation.counts.api.blockingViolations).toBe(0);
    expect(exitCode(report)).toBe(0);
    const run = describeRun(report);
    expect(run.verdict).toBe('PASSED');
    expect(run.reason.endsWith(INFO_SUFFIX)).toBe(true);
    expect(run.lines.find((l) => l.label === 'Confirmation')?.text).toContain(
      '1 not checked again (approximate usual time from 1.x, information only)',
    );
    expect(run.legacy?.text).toContain('for information only');
    const text = console120(report);
    expect(text).toMatch(/│ ℹ │ GET \/api\/orders\?status .*│ information only │/u);
    expect(console120(report, true)).toMatch(/\| i \| GET \/api\/orders\?status /u);
    const outdated = report.warnings.find((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED');
    expect(outdated?.message).toContain('for information only');
    expect(nextStep(report, COMMANDS)).toContain('so that slowdowns fail the run');
  });

  test('09-AC-79 (b) passes start only for the 1.x limit; the approximate key never blocks', () => {
    const report = withPayments();
    const pending = dueChecks(mainPassTable(report), files(loadedLegacy(LEGACY_1_1)), config(), {
      ...options(),
      confirmation: { enabled: true, passes: [] },
    } as EvaluateOptions);
    expect(pending.checks.map((c) => `${c.key} ${c.rule}`)).toEqual([`${PAYMENTS} maxMedian`]);
    expect(status(check(report, PAYMENTS, 'maxMedian'))).toBe('confirmed');
    expect(check(report, PAYMENTS, 'maxMedian')?.blocking).toBe(true);
    const median = check(report, STATUS, 'median');
    expect(status(median)).toBe('confirmed');
    expect(median?.blocking).toBe(false);
    expect(report.evaluation.status).toBe('failed');
    expect(exitCode(report)).toBe(2);
    expect(describeRun(report).reason).toBe('1 endpoint too slow');
    expect(failedRows(report).map((r) => [r.key, r.informational])).toEqual([
      [PAYMENTS, false],
      [STATUS, true],
    ]);
  });

  test('09-AC-79 (c) a pass without data leaves only the 1.x limit unresolved', () => {
    const report = withPayments({
      passes: [confirmationPass(2, { status: 'no-data', tests: null, exitCode: 1 })],
    });
    expect(status(check(report, PAYMENTS, 'maxMedian'))).toBe('unresolved');
    expect(status(check(report, STATUS, 'median'))).toBe('single-pass');
    const errors = report.toolErrors.filter((e) => e.code === 'EVAL_CONFIRMATION_INCOMPLETE');
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain('1 endpoint');
    expect(errors[0]?.message).toContain(PAYMENTS);
    expect(errors[0]?.message).not.toContain(STATUS);
    expect(exitCode(report)).toBe(3);
  });

  test('09-AC-79 (d) mixed files: a confirmed step of a version 4 file blocks, the ℹ row is last', () => {
    const report = legacyReport({
      steps: {
        run: { [STEP]: passes(3, 900) },
        file: loaded('step', { [STEP]: { baseline: baseline(200) } }),
      },
      passes: [confirmationPass(2), confirmationPass(3)],
    });
    expect(status(check(report, STEP, 'median'))).toBe('confirmed');
    expect(check(report, STEP, 'median')?.blocking).toBe(true);
    expect(status(check(report, STATUS, 'median'))).toBe('single-pass');
    expect(report.evaluation.status).toBe('failed');
    expect(exitCode(report)).toBe(2);
    const text = console120(report);
    expect(text.indexOf(`❌ │ ${STEP}`)).toBeGreaterThan(0);
    expect(text.indexOf(`ℹ  │ ${STATUS}`)).toBeGreaterThan(text.indexOf(`❌ │ ${STEP}`));
  });

  test('09-AC-79 (e) an approximate entry of a version 4 file informs as well', () => {
    const key = 'GET /api/x';
    const report = legacyReport({
      run: { [key]: { durations: [[1, 300]] } },
      file: loaded('api', {
        [key]: { baseline: { approximate: true, center: 100, legacyMedian: 200 } },
      }),
    });
    expect(status(check(report, key, 'median'))).toBe('single-pass');
    expect(check(report, key, 'median')).toMatchObject({ passed: false, blocking: false });
    expect(report.evaluation.status).toBe('passed');
    expect(exitCode(report)).toBe(0);
    expect(describeRun(report).reason.endsWith(INFO_SUFFIX)).toBe(true);
    expect(report.warnings.find((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED')?.message).toBe(
      '1 endpoint still has an approximate usual time from 1.x thresholds for information only (a slowdown there does not fail the run): the last thresholds run did not call it.',
    );
  });

  test('09-AC-79 (f) a thresholds run names the approximate keys apart: a measurement run would not fail', () => {
    const report = legacyReport({
      mode: 'thresholds',
      run: { ...LEGACY_RUN, [STATUS]: passes(3, 760, 3) },
    });
    expect(describeRun(report).comparison).toBe(
      '1 endpoint was slower than its approximate usual time from 1.x (information only); a measurement run would not fail.',
    );
  });
});

describe('information only in summary.md, HTML and junit.xml (19-REQ-18, 11-REQ-73, 16-REQ-24)', () => {
  const markdown = (report: RunReport): string => buildSummaryMarkdown(summaryInput(report));

  test('19-AC-15 the heading, the 1.x quote, Next and an ℹ️ row after the ❌ row', () => {
    const text = markdown(legacyReport());
    expect(text).toContain(`## ✅ Performance: PASSED — `);
    expect(text).toContain(`${INFO_SUFFIX}\n`);
    expect(text).toMatch(/^> ⚠️ Thresholds from 1\.x: .*for information only/mu);
    expect(text).toMatch(/^\*\*Next:\*\* .*so that slowdowns fail the run/mu);
    expect(text).toMatch(/^\| ℹ️ \| `GET \/api\/orders\?status` \| .* \| information only \|$/mu);
    const mixed = markdown(withPayments());
    expect(mixed.indexOf('| ❌ | `POST /api/payments`')).toBeGreaterThan(0);
    expect(mixed.indexOf('| ℹ️ | `GET /api/orders?status`')).toBeGreaterThan(
      mixed.indexOf('| ❌ | `POST /api/payments`'),
    );
  });

  test('11-AC-56 PASSED with the ok icon, an info row, information only and the trail line', () => {
    const page = renderHtmlReport(legacyReport());
    const hero = page.slice(page.indexOf('<section class="card hero'), page.indexOf('</section>'));
    expect(hero).toContain('<svg class="i c-ok"');
    expect(hero).toContain(INFO_SUFFIX);
    expect(hero).toContain('for information only');
    const slower = page.slice(
      page.indexOf('id="slow-h"'),
      page.indexOf('</section>', page.indexOf('id="slow-h"')),
    );
    const row = slower.slice(slower.indexOf('<tr role="row" class="info">'));
    expect(row).toContain('<use href="#i-info"/>');
    expect(row).toContain('<span class="sr">Information</span>');
    expect(row).not.toMatch(/c-warn|c-bad/u);
    expect(row).toContain(`title="${EFFECT_LONG}">information only</td>`);
    expect(page).toContain(
      'Result: checked in the main pass only (approximate usual time from 1.x, information only)',
    );
    const mixed = renderHtmlReport(withPayments());
    const table = mixed.slice(mixed.indexOf('id="slow-h"'));
    expect(table.indexOf('class="blocking"')).toBeLessThan(table.indexOf('class="info"'));
  });

  test('16-AC-14 a passed testcase with the long effect; a failure only for the 1.x limit', () => {
    const xml = buildJunitXml(legacyReport());
    expect(xml).not.toContain('<failure');
    const testcase = xml.slice(xml.indexOf(`name="${STATUS}"`));
    expect(testcase.slice(0, testcase.indexOf('</testcase>'))).toContain(EFFECT_LONG);
    expect(xml).toContain(INFO_SUFFIX);
    const mixed = buildJunitXml(withPayments());
    const failures = mixed.split('<testcase').filter((t) => t.includes('<failure'));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain(PAYMENTS);
  });
});
