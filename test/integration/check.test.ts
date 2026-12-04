// The check mode with real Playwright (04, chapter 4.11).
import { copyFileSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RUN_TIMEOUT, startHarness } from './harness.ts';
import type { Harness } from './harness.ts';

let harness: Harness;
beforeAll(async () => {
  harness = await startHarness();
});
afterAll(async () => {
  await harness?.close();
});

// Other test files run checks at the same time, so the state directory is found by its own run id.
const stateDir = (runId: string): string =>
  join(tmpdir(), `playwright-performance-regression-${runId}.check`);

describe('check', () => {
  let shared = '';
  beforeAll(() => {
    shared = harness.copy('check');
  });

  test(
    '04-AC-34 04-AC-37 16-AC-05 PW_PERF_MAX_TESTS=2 runs 2 tests, skips 10, runs setup, writes nothing, exit code 0',
    async () => {
      const dir = shared;
      const runId = `check-it-${String(process.pid)}-${String(Date.now())}`;
      const run = await harness.run(dir, {
        env: { PW_PERF_MODE: 'check', PW_PERF_MAX_TESTS: '2', PW_PERF_RUN_ID: runId },
      });
      expect(run.status, run.output).toBe(0);
      expect(run.output).toContain(
        'pw-perf · check · 2 of 12 tests run (2 passed) · 10 skipped by check',
      );
      expect(run.output).toContain('dependency  setup · runs once, not measured');
      expect(run.output).toContain('CHECKED');
      expect(run.output).toMatch(
        /Next: derive thresholds on the CI machines: (?:npx cross-env )?PW_PERF_MODE=thresholds /u,
      );
      expect(existsSync(join(dir, 'reports/pw-perf', 'report.json'))).toBe(false);
      // 16-AC-05: a check writes no junit.xml.
      expect(existsSync(join(dir, 'reports/pw-perf', 'junit.xml'))).toBe(false);
      expect(existsSync(join(dir, 'reports/pw-perf', 'summary.md'))).toBe(false);
      expect(readdirSync(dir).filter((f) => f.startsWith('pw-perf-thresholds'))).toEqual([]);
      expect(existsSync(join(dir, 'reports/pw-perf', 'outcome.json'))).toBe(false);
      expect(existsSync(stateDir(runId))).toBe(false);
    },
    RUN_TIMEOUT,
  );

  test(
    "09-AC-35 the wizard's empty thresholds files: 0 entries and the derive hint",
    async () => {
      const dir = shared;
      const names = { api: 'pw-perf-thresholds.json', step: 'pw-perf-thresholds.steps.json' };
      for (const [kind, name] of Object.entries(names))
        writeFileSync(
          join(dir, name),
          `{\n  "entries": {},\n  "generated": null,\n  "kind": "${kind}",\n  "schemaVersion": 2\n}\n`,
        );
      const run = await harness.run(dir, {
        env: { PW_PERF_MODE: 'check', PW_PERF_MAX_TESTS: '2' },
      });
      for (const name of Object.values(names)) rmSync(join(dir, name));
      expect(run.status, run.output).toBe(0);
      expect(run.output).toContain('api 0 entries (pw-perf-thresholds.json)');
      expect(run.output).toMatch(
        /Next: derive thresholds on the CI machines: (?:npx cross-env )?PW_PERF_MODE=thresholds /u,
      );
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-76 a 1.x thresholds file with entries: N entries (from 1.x: derive them again) and the derive hint',
    async () => {
      const dir = shared;
      const name = join(dir, 'pw-perf-thresholds.json');
      copyFileSync(
        join(import.meta.dirname, '../golden/thresholds/v3/legacy-golden-1.1.x.json'),
        name,
      );
      const run = await harness.run(dir, {
        env: { PW_PERF_MODE: 'check', PW_PERF_MAX_TESTS: '2' },
      });
      rmSync(name);
      expect(run.status, run.output).toBe(0);
      expect(run.output).toContain('6 entries (from 1.x: derive them again)');
      expect(run.output).toMatch(
        /Next: derive thresholds on the CI machines: (?:npx cross-env )?PW_PERF_MODE=thresholds /u,
      );
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-34 04-AC-37 environment mode: failed first tests still run 2 tests; exit code of Playwright 1, no outcome.json',
    async () => {
      const dir = shared;
      rmSync(join(dir, 'reports/pw-perf'), { recursive: true, force: true });
      const run = await harness.run(dir, {
        env: { PW_PERF_MODE: 'check', PW_PERF_MAX_TESTS: '2', CHECK_FAIL_FIRST: '1' },
      });
      expect(run.status, run.output).toBe(1);
      // Each file fails its first test: with several workers any two files take the slots.
      expect(run.output).toContain('2 of 12 tests run (0 passed, 2 failed)');
      expect(run.output).toContain('CHECKED');
      expect(existsSync(join(dir, 'reports/pw-perf', 'outcome.json'))).toBe(false);
    },
    RUN_TIMEOUT,
  );

  test(
    '04-AC-37 17-AC-08 --shard checks the tests of the shard with exit code 0, no shard file',
    async () => {
      const run = await harness.run(shared, {
        env: { PW_PERF_MODE: 'check' },
        args: ['--shard', '1/2'],
      });
      expect(run.status, run.output).toBe(0);
      expect(run.output).toContain('pw-perf · check · shard 1/2');
      expect(run.output).toContain('only the tests of this shard were checked');
      expect(run.output).not.toContain('RUN_SHARDED');
      expect(existsSync(join(shared, 'reports/pw-perf', 'shard-1-of-2.json'))).toBe(false);
    },
    RUN_TIMEOUT,
  );
});
