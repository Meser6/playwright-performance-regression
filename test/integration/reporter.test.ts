// Runs real Playwright with Chromium on test/integration/projects/reporter against the demo
// server, in perf mode set through PW_PERF_* as the CLI will (04, chapter 4.2), with the built
// package (dist/). Needs the Chromium of the installed Playwright.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { parseOutcome, parseRunReport } from '../../src/core/schema/index.ts';
import type { Outcome, RunReport } from '../../src/core/types/index.ts';
import { createAjv, validator } from '../contract/schemas.ts';
import { startDemoServer } from '../demo-server/server.ts';
import type { DemoServer } from '../demo-server/server.ts';

const root = join(import.meta.dirname, '../..');
const project = join(import.meta.dirname, 'projects/reporter');
const playwrightCli = join(root, 'node_modules/@playwright/test/cli.js');
const RUN_TIMEOUT = 120_000;
const ajv = createAjv();
const validReport = validator(ajv, 'run-report.schema.json');
const validOutcome = validator(ajv, 'outcome.schema.json');

let scratch = '';
let server: DemoServer;
let runs = 0;

beforeAll(async () => {
  if (!existsSync(join(root, 'dist/reporter.js'))) {
    throw new Error('The integration tests use the built package: run "pnpm build" first.');
  }
  scratch = mkdtempSync(join(tmpdir(), 'pw-perf-reporter-'));
  server = await startDemoServer();
});

afterAll(async () => {
  await server?.close();
  if (scratch !== '') rmSync(scratch, { recursive: true, force: true });
});

interface Run {
  status: number | null;
  output: string;
  out: string;
  /** null when no report was written. */
  report: RunReport | null;
  /** null when no outcome file was written. */
  outcome: Outcome | null;
}

function readReport(path: string): RunReport | null {
  if (!existsSync(path)) return null;
  const text = readFileSync(path, 'utf8');
  expect(validReport(JSON.parse(text)), JSON.stringify(validReport.errors)).toBe(true);
  const parsed = parseRunReport(text, path);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  return parsed.value;
}

function readOutcome(path: string): Outcome | null {
  if (!existsSync(path)) return null;
  const text = readFileSync(path, 'utf8');
  expect(validOutcome(JSON.parse(text)), JSON.stringify(validOutcome.errors)).toBe(true);
  const parsed = parseOutcome(text, path);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  return parsed.value;
}

/** Runs Playwright asynchronously (the demo server lives in this process). */
function runPlaywright(env: Record<string, string>, args: string[] = []): Promise<Run> {
  const id = ++runs;
  const out = join(scratch, `run-${id}`);
  mkdirSync(out);
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('PW_PERF_')),
  );
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [playwrightCli, 'test', ...args], {
      cwd: project,
      env: {
        ...clean,
        CI: '',
        NO_COLOR: '1',
        INTEGRATION_OUT: out,
        DEMO_URL: server.url,
        ...env,
      },
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', reject);
    child.on('close', (status) => {
      try {
        resolve({
          status,
          output,
          out,
          report: readReport(join(out, 'reports/pw-perf', 'report.json')),
          outcome: readOutcome(join(out, 'reports/pw-perf', 'outcome.json')),
        });
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}

const codes = (issues: { code: string }[]): string[] => issues.map((i) => i.code);

describe('reporter with real Playwright', () => {
  test(
    'test mode without thresholds files writes report.json, the outcome and the summary',
    async () => {
      const run = await runPlaywright({ PW_PERF_MODE: 'test' });
      expect(run.status, run.output).toBe(0);
      const report = run.report;
      if (report === null) throw new Error(run.output);
      expect(report).toMatchObject({ mode: 'test', configDir: project });
      // One pass: a measurement run has no number of passes (D-61).
      expect(report.tests).toEqual({
        status: 'passed',
        expected: 4,
        unexpected: 0,
        flaky: 0,
        skipped: 0,
      });
      expect(report.endpoints['GET /api/cart']?.count).toBe(3);
      expect(report.endpoints['GET /api/items/:id']?.testCount).toBe(3);
      expect(report.endpoints['GET /api/orders']?.count).toBe(1);
      expect(report.runConditions).toMatchObject({
        workers: 1,
        projects: [{ name: 'chromium', role: 'measured', repeatEach: 1, retries: 0 }],
      });
      expect(report.passes).toEqual({ planned: 1, completed: 1, failed: [] });
      expect(codes(report.warnings)).toEqual(expect.arrayContaining(['THRESHOLDS_FILE_MISSING']));
      expect(report.toolErrors).toEqual([]);
      expect(run.outcome).toMatchObject({ runId: report.runId, exitCode: 0 });
      expect(run.outcome?.paths.reportJson).toBe(join(run.out, 'reports/pw-perf', 'report.json'));
      expect(run.output).toContain('Tests    │ 4 tests × 1 pass (up to 3 if something is slower)');
      expect(run.output).toContain(
        'Workers  │ 1 (browser tests, forced for measurement; no thresholds yet)',
      );
      expect(run.output).not.toContain('pass 2/');
      expect(run.output).toContain('PASSED');
    },
    RUN_TIMEOUT,
  );

  test(
    'thresholds mode writes the thresholds files and the diff; test mode then uses them',
    async () => {
      const dir = join(scratch, 'thresholds');
      const derived = await runPlaywright({ PW_PERF_MODE: 'thresholds', THRESHOLDS_DIR: dir });
      expect(derived.status, derived.output).toBe(0);
      expect(derived.report?.passes).toEqual({ planned: 5, completed: 5, failed: [] });
      expect(derived.output).toContain('Workers  │ 1 (browser tests, forced for measurement)');
      // 06-AC-25: a thresholds run with endpoints and no steps says so (06-REQ-29).
      expect(derived.output).toContain('No test.step blocks found');
      expect(readdirSync(dir).sort()).toEqual(['pw-perf-thresholds.json']);
      expect(derived.outcome?.paths.thresholds).toEqual([join(dir, 'pw-perf-thresholds.json')]);
      const diff = derived.outcome?.paths.thresholdsDiff ?? '';
      expect(readFileSync(diff, 'utf8')).toContain('# Thresholds diff');
      expect(derived.output.indexOf('Thresholds file')).toBeGreaterThan(
        derived.output.indexOf('PASSED'),
      );

      // The test is about loading the derived files, not about the verdict: timings of a few
      // milliseconds jitter past the derived limits on a loaded runner, so violations only warn.
      const evaluated = await runPlaywright({
        PW_PERF_MODE: 'test',
        THRESHOLDS_DIR: dir,
        GATE_WARN_ONLY: '1',
      });
      expect(evaluated.status, evaluated.output).toBe(0);
      // 04-AC-74: the workers of the thresholds run (01-REQ-44, D-61).
      expect(evaluated.output).toContain('Workers  │ 1 (as in the thresholds run)');
      expect(codes(evaluated.report?.warnings ?? [])).not.toContain('EVAL_WORKERS_DIFFER');
      // Steps are measured by default; this project has none, so no step file (06-REQ-29).
      expect(evaluated.report?.thresholdFiles.map((f) => [f.kind, f.status])).toEqual([
        ['api', 'loaded'],
        ['step', 'missing'],
      ]);
      // 06-AC-25: only a thresholds run says so, not a test run (D-85).
      expect(evaluated.output).not.toContain('No test.step blocks found');
      const keys = Object.keys(evaluated.report?.endpoints ?? {});
      expect(keys).toContain('GET /api/cart');
      expect(evaluated.report?.evaluation.counts.api.fromFile).toBe(keys.length);
      expect(evaluated.outcome?.exitCode).toBe(0);
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-74 browser tests get 1 worker; with run.apiOnly the thresholds run takes the workers of the config and the measurement run its number',
    async (context) => {
      if (availableParallelism() < 2) context.skip();
      const dir = join(scratch, 'workers');
      // Browser tests: 1 worker, whatever the config says (D-75).
      const browser = await runPlaywright({
        PW_PERF_MODE: 'thresholds',
        PW_PERF_PASSES: '3',
        THRESHOLDS_DIR: join(scratch, 'workers-browser'),
        INTEGRATION_WORKERS: '2',
      });
      expect(browser.status, browser.output).toBe(0);
      expect(browser.output).toContain('Workers  │ 1 (browser tests, forced for measurement)');
      expect(browser.report?.runConditions.workers).toBe(1);
      expect(browser.output).toMatch(/perf mode overrides [^.]*workers/u);

      const derived = await runPlaywright({
        PW_PERF_MODE: 'thresholds',
        PW_PERF_PASSES: '3',
        THRESHOLDS_DIR: dir,
        INTEGRATION_WORKERS: '2',
        API_ONLY: '1',
      });
      expect(derived.status, derived.output).toBe(0);
      expect(derived.output).toContain('Workers  │ 2 (API tests only, run.apiOnly)');
      const file = JSON.parse(readFileSync(join(dir, 'pw-perf-thresholds.json'), 'utf8')) as {
        generated: { workers: number };
      };
      expect(file.generated.workers).toBe(2);
      // These tests open a browser after all (09-REQ-67).
      const parallel = derived.report?.warnings.find(
        (w) => w.code === 'RUN_BROWSER_TESTS_PARALLEL',
      );
      expect(parallel?.hint, derived.output).toContain('Remove run.apiOnly');

      // The config now says 1 worker: the measurement run keeps the 2 of the thresholds run.
      const env = { PW_PERF_MODE: 'test', THRESHOLDS_DIR: dir, GATE_WARN_ONLY: '1' };
      const same = await runPlaywright({ ...env, API_ONLY: '1' });
      expect(same.output).toContain('Workers  │ 2 (as in the thresholds run)');
      expect(same.report?.runConditions.workers).toBe(2);
      expect(codes(same.report?.warnings ?? [])).not.toContain('EVAL_WORKERS_DIFFER');
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-80 --workers with another number stops a perf run before the tests; a check only warns',
    async () => {
      for (const args of [['--workers=4'], ['-j4']]) {
        const run = await runPlaywright({ PW_PERF_MODE: 'thresholds' }, args);
        expect(run.status, run.output).toBe(1);
        expect(run.output).toContain(
          `playwright-performance-regression: ${args[0] ?? ''} is not used in perf runs: this run measures on 1 worker (browser tests, forced for measurement); no test was run`,
        );
        expect(run.output).toContain('Remove --workers (-j) from the perf command');
        expect(run.output).toMatch(/Docs: \S+#run_workers_flag/u);
        expect(run.output).not.toContain('Workers  │');
        expect(run.report).toBeNull();
        expect(run.outcome).toBeNull();
      }
      const same = await runPlaywright({ PW_PERF_MODE: 'test' }, ['--workers=1']);
      expect(same.status, same.output).toBe(0);
      expect(same.output).not.toContain('RUN_WORKERS_FLAG');

      const check = await runPlaywright({ PW_PERF_MODE: 'check' }, ['--workers=2']);
      expect(check.status, check.output).toBe(0);
      expect(check.output).toContain('Workers  │ 2 (--workers; perf runs use 1)');
      expect(check.output).toMatch(/Requires action[\s\S]*RUN_WORKERS_FLAG/u);
      expect(check.output).toMatch(/Estimate: measurement run .*\/ 1 worker\)/u);
    },
    RUN_TIMEOUT,
  );

  test(
    "the wizard's check (PW_PERF_THRESHOLDS_DIR): absolute path, no commit hints (04-REQ-58)",
    async () => {
      const dir = join(scratch, 'check-thresholds');
      const run = await runPlaywright({
        PW_PERF_MODE: 'thresholds',
        PW_PERF_THRESHOLDS_DIR: dir,
      });
      expect(run.status, run.output).toBe(0);
      expect(readdirSync(dir)).toContain('pw-perf-thresholds.json');
      const output = run.output.replace(/\n {2}/gu, ' ');
      expect(output).toContain(`Thresholds file ${join(dir, 'pw-perf-thresholds.json')} (`);
      expect(output).toContain('temporary, nothing to commit');
      expect(run.output).not.toContain('commit the thresholds files');
      expect(run.output).not.toContain('Next: commit');
    },
    RUN_TIMEOUT,
  );

  test(
    '01-AC-07 --list in perf mode writes no report and no outcome and keeps the exit code',
    async () => {
      const run = await runPlaywright({ PW_PERF_MODE: 'test' }, ['--list']);
      expect(run.status, run.output).toBe(0);
      expect(run.report).toBeNull();
      expect(run.outcome).toBeNull();
      expect(run.output).not.toContain('PASSED');

      const none = await runPlaywright({ PW_PERF_MODE: 'test' }, ['--grep', 'matches-no-test']);
      expect(none.report).toBeNull();
      expect(none.outcome).toBeNull();
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-11 failed tests within the share give exit code 0, above it 3',
    async () => {
      // 1 failed test of 4 in the one pass of the measurement run (D-61).
      const few = await runPlaywright({
        PW_PERF_MODE: 'test',
        FAIL_REPEATS: '1',
        FAILED_SHARE: '0.3',
      });
      expect(few.outcome?.exitCode, few.output).toBe(0);
      expect(codes(few.report?.warnings ?? [])).toContain('TESTS_FAILED');
      expect(few.report?.tests.unexpected).toBe(1);
      // Playwright keeps its own status (01-REQ-17): the CLI reads the outcome file.
      expect(few.status).toBe(1);

      const many = await runPlaywright({
        PW_PERF_MODE: 'test',
        FAIL_REPEATS: '1',
        FAILED_SHARE: '0.2',
      });
      expect(many.outcome?.exitCode, many.output).toBe(3);
      expect(codes(many.outcome?.toolErrors ?? [])).toEqual(['TESTS_FAILED_TOO_MANY']);
      expect(many.status).toBe(1);
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-16 retries of the Playwright config stay; both attempts are measured and the test is flaky',
    async () => {
      const run = await runPlaywright({ PW_PERF_MODE: 'test', INTEGRATION_RETRIES: '1' });
      expect(run.report?.tests, run.output).toMatchObject({ flaky: 1, unexpected: 0 });
      expect(run.report?.runConditions.projects[0]?.retries).toBe(1);
      // One call per attempt, two attempts in the one pass.
      expect(run.report?.endpoints['GET /api/cart']?.count).toBe(2);
      expect(run.report?.endpoints['GET /api/cart']?.fromFailedTests).toBe(1);
      const warnings = codes(run.report?.warnings ?? []);
      expect(warnings).not.toContain('RUN_CONDITIONS_CHANGED');
      expect(warnings).not.toContain('TESTS_FAILED');
      expect(run.outcome?.exitCode).toBe(0);
    },
    RUN_TIMEOUT,
  );
});

describe('environment mode with real Playwright (04-REQ-60 – 04-REQ-62)', () => {
  test(
    '04-AC-39 04-AC-40 outcome.json in report.dir, the Outcome line and the run id of the workers',
    async () => {
      const run = await runPlaywright({ PW_PERF_MODE: 'test', RECORD_RUN_ID: '1' });
      expect(run.status, run.output).toBe(0);
      expect(run.outcome?.exitCode).toBe(0);
      const runId = run.report?.runId ?? '';
      expect(runId).toMatch(/^\d{4}-\d{2}-\d{2}T/u);
      expect(run.outcome?.runId).toBe(runId);
      const seen = readFileSync(join(run.out, 'worker-run-id.txt'), 'utf8').trim().split('\n');
      expect(new Set(seen)).toEqual(new Set([runId]));
      expect(run.output).toContain(
        `Outcome: Playwright exit code 0 · details: performance passed (code 0) in ${join(run.out, 'reports/pw-perf', 'outcome.json')}`,
      );
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-39 a failed test without violations: Playwright 1, outcome exit code 0',
    async () => {
      const run = await runPlaywright({
        PW_PERF_MODE: 'test',
        FAIL_REPEATS: '1',
        FAILED_SHARE: '0.3',
      });
      expect(run.status, run.output).toBe(1);
      expect(run.outcome?.exitCode).toBe(0);
      expect(codes(run.report?.warnings ?? [])).toContain('TESTS_FAILED');
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-40 --reporter=dot fails a test run before the tests, a check only warns',
    async () => {
      const run = await runPlaywright({ PW_PERF_MODE: 'test' }, ['--reporter=dot']);
      expect(run.status, run.output).toBe(1);
      expect(run.output).toContain('--reporter replaces the pw-perf reporter');
      expect(run.report).toBeNull();
      expect(run.outcome).toBeNull();
      const check = await runPlaywright({ PW_PERF_MODE: 'check' }, ['--reporter=dot']);
      expect(check.status, check.output).toBe(0);
      expect(check.output).toContain('warning RUN_REPORTER_FLAG');
    },
    RUN_TIMEOUT,
  );
});
