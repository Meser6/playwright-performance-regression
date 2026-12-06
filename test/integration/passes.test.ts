// Passes with real processes (D-39, 04 chapter 4.12): `PW_PERF_MODE=thresholds npm run e2e` runs
// the whole script (with its setup step) once per pass and the first pass merges the pass files;
// confirmation passes of a measurement run take the same way (04-REQ-76). Only a thresholds run
// has a number of passes since 2.0 (D-61). Needs `pnpm build`, Chromium and npm.
import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { parseRunReport } from '../../src/core/schema/index.ts';
import type { RunReport } from '../../src/core/types/index.ts';
import { RUN_TIMEOUT, startHarness } from './harness.ts';
import type { Harness } from './harness.ts';

let harness: Harness;
let dir = '';

beforeAll(async () => {
  harness = await startHarness();
  dir = harness.copy('passes');
  // The `playwright` command of the scripts, as `npm install` would link it.
  const bin = join(dir, 'node_modules', '.bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, 'playwright'),
    '#!/bin/sh\nexec node "$(dirname "$0")/../@playwright/test/cli.js" "$@"\n',
  );
  chmodSync(join(bin, 'playwright'), 0o755);
  writeFileSync(join(bin, 'playwright.cmd'), '@node "%~dp0\\..\\@playwright\\test\\cli.js" %*\r\n');
});

afterAll(async () => {
  await harness?.close();
});

interface Run {
  status: number | null;
  output: string;
  report: RunReport | null;
}

/** Runs `file args` in the project copy with a clean environment (no PW_PERF_* or npm_*). */
function run(file: string, args: string[], env: Record<string, string>): Promise<Run> {
  for (const old of ['reports/pw-perf', 'test-results', 'prep.log']) {
    rmSync(join(dir, old), { recursive: true, force: true });
  }
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith('PW_PERF_') && !name.toLowerCase().startsWith('npm_'),
    ),
  );
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: dir,
      env: { ...clean, CI: '', NO_COLOR: '1', BASE_URL: harness.server.url, ...env },
      shell: process.platform === 'win32' && !file.endsWith('.exe'),
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', reject);
    child.on('close', (status) => {
      const path = join(dir, 'reports/pw-perf', 'report.json');
      let report: RunReport | null = null;
      if (existsSync(path)) {
        const parsed = parseRunReport(readFileSync(path, 'utf8'), path);
        if (!parsed.ok) return reject(new Error(JSON.stringify(parsed.issues)));
        report = parsed.value;
      }
      resolve({ status, output, report });
    });
  });
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const prepRuns = (): number =>
  existsSync(join(dir, 'prep.log'))
    ? readFileSync(join(dir, 'prep.log'), 'utf8').split('\n').filter(Boolean).length
    : 0;
const passRunIds = (): string[] =>
  readdirSync(join(dir, 'reports/pw-perf'))
    .filter((f) => /^pass-\d+\.json$/u.test(f))
    .sort()
    .map(
      (f) =>
        (JSON.parse(readFileSync(join(dir, 'reports/pw-perf', f), 'utf8')) as { runId: string })
          .runId,
    );

describe('passes of the test script (04-REQ-63, 04-REQ-64)', () => {
  // The thresholds runs write their files next to the config; the confirmation tests below
  // bring their own.
  afterAll(() => {
    for (const name of ['pw-perf-thresholds.json', 'pw-perf-thresholds.steps.json']) {
      rmSync(join(dir, name), { force: true });
    }
  });

  test(
    '04-AC-42 04-AC-64 PW_PERF_MODE=thresholds PW_PERF_PASSES=3 npm run e2e runs the script with its setup step once per pass',
    async () => {
      const result = await run(npm, ['run', 'e2e', '--', '--grep', 'cart'], {
        PW_PERF_MODE: 'thresholds',
        PW_PERF_PASSES: '3',
      });
      expect(result.status, result.output).toBe(0);
      expect(prepRuns(), result.output).toBe(3);
      const report = result.report;
      expect(report?.passes).toEqual({ planned: 3, completed: 3, failed: [] });
      // --grep cart reached every pass: one test, three times.
      expect(report?.tests).toMatchObject({ expected: 3, unexpected: 0 });
      expect(report?.endpoints['GET /api/cart']?.count).toBe(3);
      expect(report?.endpoints['GET /api/items/:id']).toBeUndefined();
      expect(new Set(passRunIds())).toEqual(new Set([report?.runId]));
      expect(passRunIds()).toHaveLength(3);
      // 04-AC-64 the command as the user types it, without absolute paths.
      expect(result.output).toContain('pass 2/3: npm run e2e -- --grep cart\n');
      expect(result.output).toContain('Tests    │ 1 test × 3 passes = 3 test runs');
      expect(
        JSON.parse(readFileSync(join(dir, 'reports/pw-perf', 'outcome.json'), 'utf8')).exitCode,
      ).toBe(0);
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-43 a setup step that fails in the second run gives RUN_PASS_FAILED and 3 of 4 passes',
    async () => {
      // 4 passes: 3 measured passes are the minimum of a thresholds file (10-REQ-13).
      const result = await run(npm, ['run', 'e2e'], {
        PW_PERF_MODE: 'thresholds',
        PW_PERF_PASSES: '4',
        PREP_FAIL_AT: '2',
      });
      expect(prepRuns(), result.output).toBe(4);
      expect(result.report?.passes).toEqual({ planned: 4, completed: 3, failed: [2] });
      expect(result.report?.tests.expected).toBe(6);
      expect(result.report?.warnings.map((w) => w.code)).toContain('RUN_PASS_FAILED');
      expect(result.status, result.output).toBe(0);
    },
    RUN_TIMEOUT,
  );

  // pnpm passes the arguments after the script name without "--" (04-REQ-63).
  const pnpm = process.env['npm_execpath'] ?? '';
  test.skipIf(!/pnpm/u.test(pnpm))(
    '04-AC-42 the same run through pnpm',
    async () => {
      const result = await run(process.execPath, [pnpm, 'run', 'e2e', '--grep', 'cart'], {
        PW_PERF_MODE: 'thresholds',
        PW_PERF_PASSES: '3',
      });
      expect(result.status, result.output).toBe(0);
      expect(prepRuns(), result.output).toBe(3);
      expect(result.report?.passes).toEqual({ planned: 3, completed: 3, failed: [] });
      expect(result.report?.tests.expected).toBe(3);
    },
    RUN_TIMEOUT,
  );
});

describe('confirmation passes through the test script (04-REQ-76)', () => {
  /** The slow page takes 80 ms against a limit of 20 ms: slower than usual in every pass. */
  const SLOW = 'GET /api/delay?ms';
  const withLimit = async <T>(body: () => Promise<T>): Promise<T> => {
    const file = join(dir, 'pw-perf-thresholds.json');
    writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        kind: 'api',
        generated: null,
        entries: { [SLOW]: { median: 20, percentile: 40, p99: 60 } },
      }),
    );
    try {
      return await body();
    } finally {
      rmSync(file, { force: true });
    }
  };
  const exitCode = (): number =>
    (
      JSON.parse(readFileSync(join(dir, 'reports/pw-perf', 'outcome.json'), 'utf8')) as {
        exitCode: number;
      }
    ).exitCode;

  test(
    '04-AC-71 04-AC-79 16-AC-07 19-AC-07 a slowdown in every pass runs the script 3 times and fails the run',
    async () => {
      // 6 calls per pass: the first is cold, 5 warm ones are evaluated (08-REQ-41).
      const result = await withLimit(() =>
        run(npm, ['run', 'e2e', '--', '--grep', 'slow', '--repeat-each', '6'], {
          PW_PERF_MODE: 'test',
          SLOW_PAGE: '1',
        }),
      );
      expect(prepRuns(), result.output).toBe(3);
      expect(result.output).toContain(
        'Running confirmation 1 of 2 to rule out chance: npm run e2e -- --grep slow --repeat-each 6',
      );
      expect(result.output).toContain(
        `confirmation 2 of 2: ${SLOW} was slower than usual in 3 of 3 passes`,
      );
      expect(result.report?.passes).toEqual({ planned: 1, completed: 3, failed: [] });
      expect(result.report?.tests).toMatchObject({ expected: 6, unexpected: 0 });
      expect(result.report?.endpoints[SLOW]?.perPass.map((p) => p.pass)).toEqual([1, 2, 3]);
      // 16-AC-07: one junit.xml, written by pass 1 with the evaluation of all passes.
      const junit = readFileSync(join(dir, 'reports/pw-perf', 'junit.xml'), 'utf8');
      expect(junit).toContain(`name="${SLOW}"`);
      // 04-AC-79 19-AC-07: one summary.md of all passes, after junit.xml and before outcome.json.
      const file = (name: string): string => join(dir, 'reports/pw-perf', name);
      const summary = readFileSync(file('summary.md'), 'utf8');
      expect(summary.match(/pw-perf-summary:/gu)).toHaveLength(1);
      expect(summary).toContain(`| ❌ | \`${SLOW}\` |`);
      const [a = 0, b = 0, c = 0] = ['junit.xml', 'summary.md', 'outcome.json'].map(
        (name) => statSync(file(name)).mtimeMs,
      );
      expect(a <= b && b <= c, [a, b, c].join(' ')).toBe(true);
      // A 1.x file with entries: the thresholds were measured on 1 worker (01-REQ-44, D-62).
      expect(result.output).toContain(
        'Workers  │ 1 (thresholds from 1.x were measured on 1 worker)',
      );
      expect(result.status, result.output).toBe(1);
      expect(exitCode()).toBe(2);
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-71 PW_PERF_CONFIRM=0 runs the script once',
    async () => {
      const result = await withLimit(() =>
        run(npm, ['run', 'e2e', '--', '--grep', 'slow'], {
          PW_PERF_MODE: 'test',
          SLOW_PAGE: '1',
          PW_PERF_CONFIRM: '0',
        }),
      );
      expect(prepRuns(), result.output).toBe(1);
      expect(result.report?.evaluation.confirmation.mode).toBe('off');
      expect(result.status, result.output).toBe(0);
      expect(exitCode()).toBe(0);
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-72 a setup step that fails in confirmation 1 leaves the slowdown unresolved: exit code 3',
    async () => {
      const result = await withLimit(() =>
        run(npm, ['run', 'e2e', '--', '--grep', 'slow', '--repeat-each', '6'], {
          PW_PERF_MODE: 'test',
          SLOW_PAGE: '1',
          PREP_FAIL_AT: '2',
        }),
      );
      expect(prepRuns(), result.output).toBe(2);
      const failed = result.report?.warnings.find((w) => w.code === 'RUN_PASS_FAILED');
      expect(failed?.message).toContain('confirmation 1 of 2 produced no results');
      expect(result.report?.toolErrors.map((e) => e.code)).toContain(
        'EVAL_CONFIRMATION_INCOMPLETE',
      );
      expect(exitCode()).toBe(3);
    },
    RUN_TIMEOUT,
  );

  test(
    '09-AC-81 (d) the same with an endpoint that returns 500: the run fails anyway, exit code 2',
    async () => {
      const result = await withLimit(() =>
        run(npm, ['run', 'e2e', '--', '--grep', 'slow', '--repeat-each', '6'], {
          PW_PERF_MODE: 'test',
          SLOW_PAGE: '1',
          FAILING_STATUS: '1',
          PREP_FAIL_AT: '2',
        }),
      );
      expect(prepRuns(), result.output).toBe(2);
      expect(result.report?.toolErrors, result.output).toEqual([]);
      const entry = result.report?.warnings.find((w) => w.code === 'EVAL_CONFIRMATION_INCOMPLETE');
      expect(entry?.message).toContain(
        'confirmation pass 1 of 2 produced no results (exit code 1)',
      );
      expect(entry?.message).toContain('The run fails anyway; it may be slower too.');
      expect(entry?.hint).toMatch(/^The test command ended with exit code 1/u);
      expect(result.report?.evaluation.confirmation.passes[0]?.cause).toMatchObject({
        kind: 'no-results',
        exitCode: 1,
      });
      expect(result.output).toContain('1 endpoint could not be confirmed');
      expect(exitCode()).toBe(2);
    },
    RUN_TIMEOUT,
  );
});
