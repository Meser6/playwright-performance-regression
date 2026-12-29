// Run reports and inputs of summary.md (19, chapter 11), from the golden reports of the console, the
// run report format, the thresholds diff and the fixtures of 1.x thresholds.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveConfig } from '../../../src/core/config/index.ts';
import { buildSummaryMarkdown, markCode, nextHint } from '../../../src/core/report/index.ts';
import type { SummaryInput, WrittenFile } from '../../../src/core/report/index.ts';
import { deriveThresholds, diffThresholds } from '../../../src/core/thresholds/index.ts';
import type { Aggregate, RunReport } from '../../../src/core/types/index.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import { fullRun, stepsRun } from '../html/fixtures.ts';
import { warnedReport } from './junit-fixtures.ts';
import { LEGACY_1_1, legacyReport, loadedLegacy } from './legacy-fixtures.ts';
import {
  DIFF_GOLDEN_DIR,
  deriveOptions,
  existing,
  goldenExisting,
  loadThresholdsCases,
  passesSpec,
  runReport,
} from './thresholds-helpers.ts';

export const BUILD_URL = 'https://github.com/acme/shop/actions/runs/123456789';
export const COMMANDS = {
  measure: 'PW_PERF_MODE=measure npm run e2e:qa',
  test: 'PW_PERF_MODE=test npm run e2e:qa',
  thresholds: 'PW_PERF_MODE=thresholds npm run e2e:qa',
  check: 'PW_PERF_MODE=check npm run e2e:qa',
};

export function golden(...path: string[]): RunReport {
  return (JSON.parse(readFileSync(join(GOLDEN_DIR, ...path), 'utf8')) as { input: RunReport })
    .input;
}

/** The report as of a run on GitHub Actions with the release the links point to. */
function onCi(report: RunReport): RunReport {
  return {
    ...report,
    tool: { ...report.tool, version: '2.0.0' },
    ci: {
      provider: 'github',
      branch: 'main',
      commit: '3f2a91c0aa',
      ...report.ci,
      buildUrl: BUILD_URL,
    } as RunReport['ci'],
  };
}

/** What the reporter passes to buildSummaryMarkdown. */
export function summaryInput(
  report: RunReport,
  partial: Partial<SummaryInput> = {},
  written: readonly WrittenFile[] = [],
): SummaryInput {
  return {
    report,
    next: nextHint({
      report,
      commands: COMMANDS,
      written,
      temporary: partial.setupCheck === true,
      mark: markCode,
    }),
    thresholdsCommand: COMMANDS.thresholds,
    files: [],
    html: true,
    diffFile: false,
    setupCheck: false,
    ...partial,
  };
}

export function summary(report: RunReport, partial: Partial<SummaryInput> = {}): string {
  return buildSummaryMarkdown(summaryInput(report, partial));
}

/** A thresholds run: derives from the report and diffs like the reporter. */
export function thresholdsInput(
  report: RunReport,
  files: ReturnType<typeof existing>,
  config: Parameters<typeof resolveConfig>[0] = {},
  prune = false,
): SummaryInput {
  const resolved = resolveConfig(config, { mode: 'thresholds' });
  if (!resolved.ok) throw new Error(JSON.stringify(resolved.issues));
  const cfg = resolved.value.config;
  const result = deriveThresholds(report, cfg, files, deriveOptions({ prune }));
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  const run = onCi({
    ...report,
    mode: 'thresholds',
    warnings: [...report.warnings, ...result.value.warnings],
  });
  return summaryInput(
    run,
    {
      files: result.value.files.map((file) => ({
        path: files[file.kind].path,
        diff: diffThresholds(files[file.kind], file, report, cfg),
      })),
      diffFile: true,
    },
    result.value.files.flatMap((file) =>
      file.content === null || !file.changed
        ? []
        : [{ name: files[file.kind].path, entries: Object.keys(file.content.entries).length }],
    ),
  );
}

function diffCase(name: string): SummaryInput {
  const c = loadThresholdsCases(DIFF_GOLDEN_DIR).find((x) => x.file.startsWith(name));
  if (c === undefined) throw new Error(`no diff case ${name}`);
  return thresholdsInput(
    runReport(c.input.report),
    goldenExisting(c),
    c.input.config,
    c.input.options.prune,
  );
}

/**
 * 1000 keys of 2000 characters over their limit, with characters of Markdown in them, and messages
 * too long for the full variant (19-AC-05).
 */
export function oversizedReport(): RunReport {
  const report = onCi(golden('console', 'failed-run.json'));
  const slow = report.endpoints['GET /api/orders/:id'] as Aggregate;
  const key = (i: number): string =>
    `GET /${String(i).padStart(4, '0')}/a|b\\|c/\`x\`\`y/@team/<img src=x>/#12/${'segment/'.repeat(250)}`.slice(
      0,
      2000,
    );
  report.endpoints = Object.fromEntries(
    Array.from({ length: 1000 }, (_, i) => [key(i), structuredClone(slow)]),
  );
  report.warnings = Array.from({ length: 12 }, (_, i) => ({
    code: 'TESTS_NOT_INSTRUMENTED',
    message: `Case ${String(i)}: ${key(i)}, ${key(i + 1)}, ${key(i + 2)} and more. ${'A long text. '.repeat(800)}`,
    hint: `Ask @team, see https://example.com/${String(i)} or ${key(i)}.`,
  }));
  return report;
}

/** Golden cases: test/golden/summary/<name>.md (19, chapter 11). */
export const SUMMARY_CASES: Record<string, () => SummaryInput> = {
  'failed-run': () => summaryInput(onCi(golden('console', 'failed-run.json'))),
  passed: () => summaryInput(onCi(golden('console', 'passed.json'))),
  warned: () => summaryInput(onCi(warnedReport())),
  'tool-error': () => summaryInput(golden('console', 'tool-error.json')),
  empty: () => summaryInput(golden('run-report', 'valid', 'empty-run.json')),
  steps: () => summaryInput(stepsRun()),
  'full-run': () => summaryInput(fullRun(), { html: false }),
  'legacy-1x': () => summaryInput(onCi(legacyReport())),
  merged: () =>
    summaryInput(golden('run-report', 'valid', 'merged.json'), {
      thresholdsCommand: 'PW_PERF_MODE=thresholds <your test command>',
    }),
  'thresholds-updated': () => diffCase('F02'),
  'thresholds-new': () => diffCase('F01'),
  'thresholds-migrated': () =>
    thresholdsInput(
      runReport({
        passes: 5,
        endpoints: {
          'GET /api/orders/:id': passesSpec([178, 181, 180, 183, 179]),
          'GET /api/orders?status': passesSpec([480, 500, 510, 495, 505]),
          'GET /api/users': passesSpec([88, 91, 90, 93, 89]),
        },
      }),
      existing(loadedLegacy(LEGACY_1_1)),
    ),
  oversized: () => summaryInput(oversizedReport()),
  // 20-AC-08: measure-only runs: measured, nothing measured, an error.
  measure: () => summaryInput(onCi(golden('console', 'measure.json'))),
  'measure-nothing': () => summaryInput(onCi(golden('console', 'measure-nothing.json'))),
  'measure-error': () => summaryInput(onCi(golden('console', 'measure-error.json'))),
  // 19-AC-13: EVAL_STEP_OUTSIDE_REQUESTS (09-AC-76) and THRESHOLDS_MULTIMODAL (10-AC-37).
  'step-outside-requests': () =>
    summaryInput(onCi(golden('console', 'step-outside-requests.json'))),
  'environment-slow': () => summaryInput(onCi(golden('console', 'environment-slow.json'))),
  // 19-AC-16: EVAL_CONFIRMATION_INCOMPLETE as a warning beside a confirmed regression, and as an error.
  'confirmation-incomplete': () =>
    summaryInput(onCi(golden('console', 'confirmation-incomplete.json'))),
  'confirmation-incomplete-error': () =>
    summaryInput(onCi(golden('console', 'confirmation-incomplete-error.json'))),
  'thresholds-multimodal': () =>
    thresholdsInput(
      runReport({
        passes: 5,
        stepNormalization: '0a3f9c21d47b6e',
        steps: {
          A: passesSpec([870, 1870, 867, 1886, 871], 1),
          B: passesSpec([205, 207, 206, 245, 213], 1),
          C: passesSpec([4996, 4554, 8492, 4488, 4504], 1),
        },
      }),
      existing(),
      { measure: { steps: true } },
    ),
};
