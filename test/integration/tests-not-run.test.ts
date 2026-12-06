// Measured tests that did not run because a setup project failed (09-REQ-71, D-80, D-82): real
// Playwright with Chromium on test/integration/projects/setup-failure against the demo server,
// with the built package (dist/). Needs the Chromium of the installed Playwright.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { parseOutcome, parseRunReport } from '../../src/core/schema/index.ts';
import type { Outcome, RunReport } from '../../src/core/types/index.ts';
import { startDemoServer } from '../demo-server/server.ts';
import type { DemoServer } from '../demo-server/server.ts';

const root = join(import.meta.dirname, '../..');
const project = join(import.meta.dirname, 'projects/setup-failure');
const playwrightCli = join(root, 'node_modules/@playwright/test/cli.js');
const RUN_TIMEOUT = 120_000;

let scratch = '';
let server: DemoServer;
let runs = 0;

beforeAll(async () => {
  if (!existsSync(join(root, 'dist/reporter.js'))) {
    throw new Error('The integration tests use the built package: run "pnpm build" first.');
  }
  scratch = mkdtempSync(join(tmpdir(), 'pw-perf-setup-'));
  server = await startDemoServer();
});

afterAll(async () => {
  await server?.close();
  if (scratch !== '') rmSync(scratch, { recursive: true, force: true });
});

interface Run {
  status: number | null;
  output: string;
  report: RunReport;
  outcome: Outcome;
}

function runPlaywright(env: Record<string, string>, args: string[] = []): Promise<Run> {
  const out = join(scratch, `run-${String(++runs)}`);
  mkdirSync(out);
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('PW_PERF_')),
  );
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [playwrightCli, 'test', ...args], {
      cwd: project,
      env: { ...clean, CI: '', NO_COLOR: '1', INTEGRATION_OUT: out, DEMO_URL: server.url, ...env },
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', reject);
    child.on('close', (status) => {
      const read = (name: string): string =>
        readFileSync(join(out, 'reports/pw-perf', name), 'utf8');
      try {
        const report = parseRunReport(read('report.json'), 'report.json');
        const outcome = parseOutcome(read('outcome.json'), 'outcome.json');
        if (!report.ok || !outcome.ok) throw new Error(output);
        resolve({ status, output, report: report.value, outcome: outcome.value });
      } catch (error) {
        reject(new Error(`${String(error)}\n${output}`));
      }
    });
  });
}

const codes = (issues: readonly { code: string }[]): string[] => issues.map((i) => i.code);

describe('a failed setup project with real Playwright (09-REQ-71)', () => {
  test(
    '09-AC-80 (a) nothing measured: TESTS_NOT_RUN error, exit code 3, Playwright 1',
    async () => {
      const run = await runPlaywright({ PW_PERF_MODE: 'test', SETUP_FAIL: '1' }, [
        '--project',
        'e2e',
      ]);
      expect(run.status, run.output).toBe(1);
      expect(run.report.toolErrors.find((e) => e.code === 'TESTS_NOT_RUN')?.message).toBe(
        'Nothing was measured: the setup project "setup" failed, so the 3 tests that depend on it did not run.',
      );
      expect(codes(run.report.warnings)).toContain('TESTS_FAILED');
      expect(codes(run.report.warnings)).not.toContain('EVAL_NO_SAMPLES');
      expect(run.output).toContain(
        'ERROR  nothing was measured (the setup project "setup" failed); the performance result is not trustworthy',
      );
      expect(run.output).not.toContain('Next:');
      expect(run.outcome.exitCode).toBe(3);
    },
    RUN_TIMEOUT,
  );

  test(
    '09-AC-80 (b) 09-AC-82 (a) a partial measurement is a warning: the api keys are checked',
    async () => {
      const run = await runPlaywright({ PW_PERF_MODE: 'test', SETUP_FAIL: '1' });
      expect(run.status, run.output).toBe(1);
      expect(run.report.toolErrors).toEqual([]);
      expect(run.report.warnings.find((w) => w.code === 'TESTS_NOT_RUN')?.message).toMatch(
        /^3 of 5 measured tests did not run: the setup project "setup" failed\. /u,
      );
      expect(run.report.endpoints['GET /api/cart']?.count).toBe(2);
      expect(run.output).toContain('; some measured tests did not run');
      expect(run.outcome.exitCode).toBe(0);
    },
    RUN_TIMEOUT,
  );

  test(
    '09-AC-80 (c) tests skipped in code have a result: EVAL_NO_SAMPLES, no TESTS_NOT_RUN',
    async () => {
      const run = await runPlaywright({ PW_PERF_MODE: 'test', SKIP_E2E: '1' }, [
        '--project',
        'e2e',
      ]);
      expect(run.status, run.output).toBe(0);
      expect(run.report.tests.skipped).toBe(3);
      expect(codes([...run.report.toolErrors, ...run.report.warnings])).not.toContain(
        'TESTS_NOT_RUN',
      );
      const noSamples = run.report.warnings.find((w) => w.code === 'EVAL_NO_SAMPLES');
      expect(noSamples?.hint).toContain('withPerfFixtures');
      expect(run.output).toContain('Next: nothing was measured: check use.baseURL');
      expect(run.outcome.exitCode).toBe(0);
    },
    RUN_TIMEOUT,
  );
});
