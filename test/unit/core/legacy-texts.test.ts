// Texts of a 1.x thresholds file after the migration test 16f (D-86): no shard comparison with a
// 1.x file, the project's command in the THRESHOLDS_METHOD_OUTDATED hint, and the texts of a 1.x
// file whose limits are all fixed (09-REQ-45, 09-REQ-55, 09-REQ-32 row 6a).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { describeRun, nextStep } from '../../../src/core/describe/index.ts';
import { workersDifferWarning } from '../../../src/core/evaluate/index.ts';
import { aggregates, config, evaluate, files, loaded, options } from './evaluate-helpers.ts';
import { LEGACY_1_1, legacyReport, loadedLegacy } from './legacy-fixtures.ts';
import { generated } from './thresholds-helpers.ts';

const COMMANDS = {
  test: 'PW_PERF_MODE=test npm run e2e',
  thresholds: 'PW_PERF_MODE=thresholds npm run e2e',
  check: 'PW_PERF_MODE=check npm run e2e',
};
const NO_CAUSE = { cores: null };

/** The golden 1.1.x file with generated: null and only locked entries with a median limit. */
function fixedLimitsFile() {
  const doc = JSON.parse(readFileSync(LEGACY_1_1, 'utf8')) as Record<string, unknown>;
  return loadedLegacy(
    '',
    'api',
    JSON.stringify({
      ...doc,
      generated: null,
      entries: { 'GET /api/orders?status': { locked: true, median: 900 } },
    }),
  );
}

describe('09-AC-85 a 1.x file after 16f (D-86)', () => {
  test('09-AC-85 (a) a 1.x file is not compared by shards, only by workers', () => {
    const legacy = files(loadedLegacy(LEGACY_1_1));
    expect(workersDifferWarning(legacy, 1, NO_CAUSE, 3)).toBeNull();
    const v4 = files(loaded('api', {}, generated({ workers: 1, shards: 1 })));
    expect(workersDifferWarning(v4, 1, NO_CAUSE, 3)?.message).toContain(
      'the thresholds run was not split',
    );
    expect(workersDifferWarning(legacy, 2, NO_CAUSE, 1)?.message).toBe(
      'This run uses 2 workers, the thresholds run used 1: the backend load differs, so timings are noisier and false alarms are more likely.',
    );
  });

  test('09-AC-85 (b) the hint of THRESHOLDS_METHOD_OUTDATED names the command of the project', () => {
    const hint = (file: Parameters<typeof files>[0], command?: string): string | undefined =>
      evaluate(
        aggregates({}),
        files(file),
        config(),
        options(command === undefined ? {} : { thresholdsCommand: command }),
      ).warnings.find((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED')?.hint;
    expect(hint(loadedLegacy(LEGACY_1_1), COMMANDS.thresholds)).toMatch(
      /^Derive the thresholds again so that slowdowns fail the run: PW_PERF_MODE=thresholds npm run e2e \(on the CI machines, as before\)\./u,
    );
    const approximate = loaded('api', {
      'GET /api/gone': { baseline: { approximate: true, center: 300, legacyMedian: 420 } },
    });
    expect(hint(approximate, COMMANDS.thresholds)).toBe(
      'Derive the thresholds with the tests that call it, or remove the entry: PW_PERF_MODE=thresholds PW_PERF_PRUNE=1 npm run e2e.',
    );
    expect(hint(approximate)).toBe(
      'Derive the thresholds with the tests that call it, or remove the entry: PW_PERF_MODE=thresholds PW_PERF_PRUNE=1 <your test command>.',
    );
  });

  test('09-AC-85 (c) a 1.x file with fixed limits only: no "information only", no "so that slowdowns fail"', () => {
    const report = legacyReport({ file: fixedLimitsFile() });
    const warning = report.warnings.find((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED');
    expect(warning?.hint).toMatch(/^Derive the thresholds again with the 2\.0 method: /u);
    expect(describeRun(report).legacy?.text).toBe(
      'compared with fixed limits, not with a usual time, until you derive them again:',
    );
    expect(nextStep(report, COMMANDS)).toBe(
      'derive the thresholds again with the 2.0 method: PW_PERF_MODE=thresholds npm run e2e',
    );
    // With approximate entries the texts stay (09-REQ-55).
    const approximate = legacyReport();
    expect(describeRun(approximate).legacy?.text).toBe(
      'compared with an approximate usual time for information only until you derive them again:',
    );
    expect(nextStep(approximate, COMMANDS)).toBe(
      'derive the thresholds again with the 2.0 method, so that slowdowns fail the run: PW_PERF_MODE=thresholds npm run e2e',
    );
  });
});
