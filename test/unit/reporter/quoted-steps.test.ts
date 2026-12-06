// The quoted-values variant of STEPS_HIGH_CARDINALITY in a reporter session (06-REQ-40, D-83):
// after the 06-REQ-26 warnings, with the note in THRESHOLDS_KEYS_ON_DEFAULTS of steps.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { parseRunReport } from '../../../src/core/schema/index.ts';
import type { RunReport } from '../../../src/core/types/index.ts';
import type { StepLike } from '../../../src/reporter/steps.ts';
import type { ReporterHost } from '../../../src/reporter/types.ts';
import {
  batch,
  fakeConfig,
  fakeHost,
  fakeTest,
  registered,
  request,
  result,
  session,
  tempDir,
} from './harness.ts';

let dir: string;
beforeEach(() => {
  dir = tempDir();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const STEPS_ON = { measure: { steps: { enabled: true } } };

function readReport(): RunReport {
  const text = readFileSync(join(dir, 'reports/pw-perf', 'report.json'), 'utf8');
  const parsed = parseRunReport(text, 'report.json');
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  return parsed.value;
}

function step(title: string, duration: number): StepLike {
  return {
    category: 'test.step',
    title,
    startTime: new Date(Date.UTC(2026, 10, 18, 10, 0, 0)),
    duration,
    steps: [],
  };
}

/** Ten tests, each with the given step titles and one request. */
function runSteps(s: ReturnType<typeof session>, titles: string[], id = 't'): void {
  for (let i = 0; i < 10; i++) {
    s.testBegin();
    s.testEnd(
      { ...fakeTest(dir, { repeatEachIndex: 0 }), id: `${id}-${String(i)}` },
      result([batch([request('/api/items', 50 + i)])], {
        steps: titles.map((title) => step(title, 200 + i)),
      }),
    );
  }
}

function writeStepFile(keys: string[]): void {
  const entries = Object.fromEntries(keys.map((key) => [key, { maxMedian: 5000 }]));
  writeFileSync(
    join(dir, 'pw-perf-thresholds.steps.json'),
    JSON.stringify({ schemaVersion: 4, kind: 'step', generated: null, entries }),
  );
}

describe('06-AC-23 a test run with quoted test data in step titles', () => {
  test('06-AC-23 one warning and the note on the default-limit steps', async () => {
    writeStepFile([
      'Create milestone "alpha"',
      'Create milestone "beta"',
      'Open project "gamma"',
      'Save',
    ]);
    const host = fakeHost(dir);
    const s = session(host, registered(STEPS_ON, { mode: 'test' }));
    s.begin(fakeConfig(dir), { allTests: () => [] });
    runSteps(s, [
      'Create milestone "delta"',
      'Create milestone "eps"',
      'Open project "zeta"',
      'Save',
    ]);
    await s.end({ status: 'passed' });
    const report = readReport();
    const quoted = report.warnings.filter((w) => w.code === 'STEPS_HIGH_CARDINALITY');
    expect(quoted.map((w) => w.message)).toEqual([
      '3 new steps differ from entries in pw-perf-thresholds.steps.json only by the text in quotes, for example: Create milestone ":value", Open project ":value". The quoted text is probably test data, so every run adds new steps.',
    ]);
    const onDefaults = report.warnings.find(
      (w) => w.code === 'THRESHOLDS_KEYS_ON_DEFAULTS' && w.message.includes('steps.json'),
    );
    expect(onDefaults?.hint).toContain(
      'Some of these steps differ from older entries only by the text in quotes (STEPS_HIGH_CARDINALITY)',
    );
  });

  test('06-AC-23 without a matching unseen entry: no variant and no note', async () => {
    writeStepFile(['Save']);
    const s = session(fakeHost(dir), registered(STEPS_ON, { mode: 'test' }));
    s.begin(fakeConfig(dir), { allTests: () => [] });
    runSteps(s, ['Click "Save"', 'Click "Cancel"', 'Click "Close"', 'Save']);
    await s.end({ status: 'passed' });
    const report = readReport();
    expect(report.warnings.map((w) => w.code)).not.toContain('STEPS_HIGH_CARDINALITY');
    const onDefaults = report.warnings.find((w) => w.code === 'THRESHOLDS_KEYS_ON_DEFAULTS');
    expect(onDefaults?.hint).not.toContain('STEPS_HIGH_CARDINALITY');
  });
});

describe('06-AC-24 a thresholds run with quoted test data in step titles', () => {
  const PASSES = 5;
  const titles = (pass: number) => [
    `Create milestone "v${String(pass)}"`,
    'Click "Save"',
    'Click "Cancel"',
  ];

  function laterPasses(): ReporterHost['runPass'] {
    return async (_command, env) => {
      const [index, total] = (env['PW_PERF_PASS'] ?? '').split('/').map(Number);
      if (index === undefined || total === undefined) throw new Error('no PW_PERF_PASS');
      const s = session(
        fakeHost(dir),
        registered(
          { ...STEPS_ON, run: { passes: { thresholds: total } } },
          { mode: 'thresholds', runId: env['PW_PERF_RUN_ID'] ?? '', pass: { index, total } },
        ),
      );
      s.begin(fakeConfig(dir), { allTests: () => [] });
      runSteps(s, titles(index));
      await s.end({ status: 'passed' });
      return { code: 0, signal: null };
    };
  }

  test('06-AC-24 one key per pass in 5 measured passes: one warning, the Click steps do not count', async () => {
    const s = session(
      fakeHost(dir, { runPass: laterPasses() }),
      registered({ ...STEPS_ON, run: { passes: { thresholds: PASSES } } }, { mode: 'thresholds' }),
    );
    s.begin(fakeConfig(dir), { allTests: () => [] });
    runSteps(s, titles(1));
    await s.end({ status: 'passed' });
    const quoted = readReport().warnings.filter((w) => w.code === 'STEPS_HIGH_CARDINALITY');
    expect(quoted.map((w) => w.message)).toEqual([
      '5 steps were measured in only one pass and differ from each other only by the text in quotes, for example: Create milestone ":value". The quoted text is probably test data, so these steps get a new key in every run.',
    ]);
  });
});
