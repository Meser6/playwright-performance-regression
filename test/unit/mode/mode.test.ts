import { describe, expect, test } from 'vitest';
import {
  generateRunId,
  isCiEnv,
  readInitEnv,
  readModeState,
  writeModeState,
} from '../../../src/mode/index.ts';
import type { PerfModeState } from '../../../src/mode/index.ts';

function issuesOf(env: Record<string, string | undefined>): { code: string; message: string }[] {
  const result = readModeState(env);
  if (result.ok) throw new Error('expected issues');
  return result.issues;
}

describe('readModeState', () => {
  test('19-AC-08 PW_PERF_JOB_SUMMARY is 0 or 1; another value is MODE_INVALID_VALUE', () => {
    for (const [value, jobSummary] of [
      ['0', false],
      ['1', true],
    ] as const) {
      expect(readModeState({ PW_PERF_MODE: 'thresholds', PW_PERF_JOB_SUMMARY: value })).toEqual({
        ok: true,
        value: { mode: 'thresholds', jobSummary },
      });
    }
    const found = issuesOf({ PW_PERF_MODE: 'test', PW_PERF_JOB_SUMMARY: 'yes' });
    expect(found.map((i) => i.code)).toEqual(['MODE_INVALID_VALUE']);
    expect(found[0]?.message).toContain('PW_PERF_JOB_SUMMARY');
  });

  test('03-AC-24 PW_PERF_CONFIRM is 0 or 1; another value is MODE_INVALID_VALUE', () => {
    expect(readModeState({ PW_PERF_MODE: 'test', PW_PERF_CONFIRM: '0' })).toEqual({
      ok: true,
      value: { mode: 'test', confirm: false },
    });
    expect(readModeState({ PW_PERF_MODE: 'test', PW_PERF_CONFIRM: '1' })).toEqual({
      ok: true,
      value: { mode: 'test', confirm: true },
    });
    const found = issuesOf({ PW_PERF_MODE: 'test', PW_PERF_CONFIRM: 'yes' });
    expect(found.map((i) => i.code)).toEqual(['MODE_INVALID_VALUE']);
    expect(found[0]?.message).toContain('PW_PERF_CONFIRM');
    expect(writeModeState({ mode: 'test', confirm: false })).toEqual({
      PW_PERF_MODE: 'test',
      PW_PERF_CONFIRM: '0',
    });
  });

  test('perf mode is off without PW_PERF_MODE, whatever the other variables hold', () => {
    expect(readModeState({})).toEqual({ ok: true, value: null });
    expect(readModeState({ PW_PERF_MODE: '' })).toEqual({ ok: true, value: null });
    expect(readModeState({ PW_PERF_PASSES: 'x', PW_PERF_ENV: 'QA!' })).toEqual({
      ok: true,
      value: null,
    });
  });

  test('reads every variable of the environment contract', () => {
    expect(
      readModeState({
        PW_PERF_MODE: 'thresholds',
        PW_PERF_PASSES: '7',
        PW_PERF_PASS: '2/7',
        PW_PERF_ENV: 'staging-2',
        PW_PERF_RUN_ID: '2026-11-18T10-00-00-a1b2',
        PW_PERF_THRESHOLDS_DIR: '/tmp/pw-perf-check-1',
        PW_PERF_BASELINE_WORKERS: '3',
        PW_PERF_PRUNE: '1',
      }),
    ).toEqual({
      ok: true,
      value: {
        mode: 'thresholds',
        passes: 7,
        pass: { index: 2, total: 7 },
        env: 'staging-2',
        runId: '2026-11-18T10-00-00-a1b2',
        thresholdsDir: '/tmp/pw-perf-check-1',
        baselineWorkers: 3,
        prune: true,
      },
    });
    expect(readModeState({ PW_PERF_MODE: 'test' })).toEqual({ ok: true, value: { mode: 'test' } });
  });

  test('the removed internal PW_PERF_OUTCOME_FILE is ignored', () => {
    expect(
      readModeState({ PW_PERF_MODE: 'test', PW_PERF_OUTCOME_FILE: '/tmp/x.outcome.json' }),
    ).toEqual({ ok: true, value: { mode: 'test' } });
  });

  test('empty optional variables count as unset', () => {
    expect(
      readModeState({
        PW_PERF_MODE: 'test',
        PW_PERF_PASSES: '',
        PW_PERF_PASS: '',
        PW_PERF_REPEAT: '',
        PW_PERF_ENV: '',
        PW_PERF_RUN_ID: '',
        PW_PERF_THRESHOLDS_DIR: '',
        PW_PERF_BASELINE_WORKERS: '',
        PW_PERF_PRUNE: '',
      }),
    ).toEqual({ ok: true, value: { mode: 'test' } });
  });

  test('04-AC-38 the removed internal PW_PERF_MIN_SAMPLES is ignored, whatever its value', () => {
    for (const value of ['2', '0', 'two']) {
      expect(readModeState({ PW_PERF_MODE: 'test', PW_PERF_MIN_SAMPLES: value })).toEqual({
        ok: true,
        value: { mode: 'test' },
      });
    }
  });

  test('03-AC-03 MODE_INVALID_VALUE for an unknown PW_PERF_MODE is an error, not mode off', () => {
    const issues = issuesOf({ PW_PERF_MODE: 'tset' });
    expect(issues).toEqual([
      expect.objectContaining({
        code: 'MODE_INVALID_VALUE',
        message: 'PW_PERF_MODE: expected "measure", "test", "thresholds" or "check", got "tset"',
      }),
    ]);
  });

  test('17-AC-07 PW_PERF_MODE=merge before the test command is MODE_INVALID_VALUE with a hint', () => {
    expect(issuesOf({ PW_PERF_MODE: 'merge' })).toEqual([
      {
        code: 'MODE_INVALID_VALUE',
        message: 'PW_PERF_MODE: expected "measure", "test", "thresholds" or "check", got "merge"',
        hint: 'merge runs without tests: PW_PERF_MODE=merge npx pw-perf',
      },
    ]);
  });

  test('03-AC-03 MODE_INVALID_VALUE for PW_PERF_PASSES, PW_PERF_ENV and PW_PERF_PRUNE, all at once', () => {
    const issues = issuesOf({
      PW_PERF_MODE: 'thresholds',
      PW_PERF_PASSES: '2',
      PW_PERF_ENV: 'QA',
      PW_PERF_PRUNE: 'yes',
    });
    expect(issues.map((i) => i.code)).toEqual([
      'MODE_INVALID_VALUE',
      'MODE_INVALID_VALUE',
      'MODE_INVALID_VALUE',
    ]);
    expect(issues[0]?.message).toBe(
      'PW_PERF_PASSES: expected an integer from 3 to 1000, like "5", got "2"',
    );
    expect(issues[1]?.message).toBe(
      'PW_PERF_ENV: expected a label of lowercase letters, digits and "-" (at most 32 characters), like "staging", got "QA"',
    );
    expect(issues[2]?.message).toBe('PW_PERF_PRUNE: expected "1", got "yes"');
    for (const passes of ['1.5', '-2', ' 3', '3e2', '05x', '1001']) {
      expect(issuesOf({ PW_PERF_MODE: 'thresholds', PW_PERF_PASSES: passes })[0]?.code).toBe(
        'MODE_INVALID_VALUE',
      );
    }
    expect(issuesOf({ PW_PERF_MODE: 'test', PW_PERF_ENV: 'a'.repeat(33) })[0]?.code).toBe(
      'MODE_INVALID_VALUE',
    );
  });
});

describe('passes in the mode contract (03-REQ-07, 03-REQ-23)', () => {
  test('03-AC-16 PW_PERF_REPEAT is an error with a hint; PW_PERF_PASS needs 2 <= k <= N', () => {
    const [old] = issuesOf({ PW_PERF_MODE: 'test', PW_PERF_REPEAT: '3' });
    expect(old).toMatchObject({ code: 'MODE_INVALID_VALUE' });
    expect((old as { hint?: string }).hint).toContain('PW_PERF_PASSES=3');
    for (const pass of ['3/2', '1/2', '2', '2/1001', 'a/b']) {
      expect(issuesOf({ PW_PERF_MODE: 'test', PW_PERF_PASS: pass })[0]?.code, pass).toBe(
        'MODE_INVALID_VALUE',
      );
    }
  });

  test('04-AC-42 PW_PERF_PASSES in the measurement run is MODE_INVALID_VALUE; a check ignores it', () => {
    expect(issuesOf({ PW_PERF_MODE: 'test', PW_PERF_PASSES: '5' })).toEqual([
      {
        code: 'MODE_INVALID_VALUE',
        message:
          'PW_PERF_PASSES applies only to the thresholds run since 2.0: the measurement run has 1 pass and up to 2 confirmation passes',
        hint: 'Remove PW_PERF_PASSES from the measurement command; PW_PERF_CONFIRM=0 turns the confirmation passes off.',
      },
    ]);
    expect(readModeState({ PW_PERF_MODE: 'check', PW_PERF_PASSES: '5' })).toEqual({
      ok: true,
      value: { mode: 'check' },
    });
    expect(readModeState({ PW_PERF_MODE: 'thresholds', PW_PERF_PASSES: '3' })).toEqual({
      ok: true,
      value: { mode: 'thresholds', passes: 3 },
    });
  });

  test('20-AC-01 PW_PERF_MODE=measure: PW_PERF_PASSES is an error, an unknown mode names the four modes', () => {
    expect(readModeState({ PW_PERF_MODE: 'measure', PW_PERF_ENV: 'qa' })).toEqual({
      ok: true,
      value: { mode: 'measure', env: 'qa' },
    });
    expect(issuesOf({ PW_PERF_MODE: 'measure', PW_PERF_PASSES: '5' })).toEqual([
      {
        code: 'MODE_INVALID_VALUE',
        message:
          'PW_PERF_PASSES applies only to the thresholds run: the measure-only run has 1 pass',
        hint: 'Remove PW_PERF_PASSES from the measure command.',
      },
    ]);
    // Valid values of the variables of other modes have no effect (20-REQ-03).
    expect(
      readModeState({ PW_PERF_MODE: 'measure', PW_PERF_CONFIRM: '1', PW_PERF_PRUNE: '1' }).ok,
    ).toBe(true);
    expect(issuesOf({ PW_PERF_MODE: 'report' })).toEqual([
      {
        code: 'MODE_INVALID_VALUE',
        message: `PW_PERF_MODE: expected "measure", "test", "thresholds" or "check", got "report"`,
        hint: 'Set PW_PERF_MODE to measure, test, thresholds or check, or unset it to run without perf mode.',
      },
    ]);
    const state: PerfModeState = { mode: 'measure', runId: 'r1' };
    expect(readModeState(writeModeState(state))).toEqual({ ok: true, value: state });
  });

  test('01-AC-09 PW_PERF_BASELINE_WORKERS is an integer >= 1 or none', () => {
    expect(readModeState({ PW_PERF_MODE: 'test', PW_PERF_BASELINE_WORKERS: 'none' })).toEqual({
      ok: true,
      value: { mode: 'test', baselineWorkers: 'none' },
    });
    for (const value of ['0', 'x', '1.5']) {
      expect(issuesOf({ PW_PERF_MODE: 'test', PW_PERF_BASELINE_WORKERS: value })[0]?.code).toBe(
        'MODE_INVALID_VALUE',
      );
    }
  });

  test('04-AC-44 PW_PERF_YES is no longer read: any value is ignored, never an error', () => {
    for (const yes of ['1', 'true']) {
      expect(readModeState({ PW_PERF_MODE: 'test', PW_PERF_YES: yes })).toEqual({
        ok: true,
        value: { mode: 'test' },
      });
    }
  });
});

describe('writeModeState', () => {
  test('writes only the variables of the given fields and reads back the same state', () => {
    const full: PerfModeState = {
      mode: 'thresholds',
      passes: 3,
      pass: { index: 2, total: 3 },
      env: 'qa',
      runId: 'r1',
      thresholdsDir: '/tmp/t',
      baselineWorkers: 2,
      prune: true,
    };
    expect(writeModeState(full)).toEqual({
      PW_PERF_MODE: 'thresholds',
      PW_PERF_PASSES: '3',
      PW_PERF_PASS: '2/3',
      PW_PERF_ENV: 'qa',
      PW_PERF_RUN_ID: 'r1',
      PW_PERF_THRESHOLDS_DIR: '/tmp/t',
      PW_PERF_BASELINE_WORKERS: '2',
      PW_PERF_PRUNE: '1',
    });
    expect(readModeState(writeModeState(full))).toEqual({ ok: true, value: full });
    expect(writeModeState({ mode: 'test', prune: false })).toEqual({ PW_PERF_MODE: 'test' });
  });

  test('04-AC-10 the format of 04-REQ-10; two ids in the same second differ with other random values', () => {
    const at = new Date(Date.UTC(2026, 10, 18, 10, 0, 0, 999));
    const a = generateRunId(at, () => 0.0408);
    const b = generateRunId(at, () => 0.9999);
    expect(a).toBe('2026-11-18T10-00-00-0a71');
    expect(b).toMatch(/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-[0-9a-f]{4}$/u);
    expect(a).not.toBe(b);
    expect(generateRunId(at, () => 0)).toBe('2026-11-18T10-00-00-0000');
  });
});

describe('readInitEnv', () => {
  const LANGS = ['en', 'pl'];

  test('04-AC-19 04-AC-23 04-AC-25 the wizard variables; unset or empty means off', () => {
    expect(readInitEnv({}, LANGS)).toEqual({
      ok: true,
      value: { dryRun: false, noTutorial: false },
    });
    expect(readInitEnv({ PW_PERF_DRY_RUN: '', PW_PERF_LANG: '' }, LANGS)).toEqual({
      ok: true,
      value: { dryRun: false, noTutorial: false },
    });
    expect(
      readInitEnv({ PW_PERF_DRY_RUN: '1', PW_PERF_NO_TUTORIAL: '1', PW_PERF_LANG: 'PL' }, LANGS),
    ).toEqual({ ok: true, value: { dryRun: true, noTutorial: true, lang: 'pl' } });
  });

  test('03-AC-03 04-AC-19 04-AC-23 MODE_INVALID_VALUE for each invalid variable, all at once', () => {
    const result = readInitEnv(
      { PW_PERF_DRY_RUN: 'yes', PW_PERF_NO_TUTORIAL: 'true', PW_PERF_LANG: 'xx' },
      LANGS,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((i) => i.code)).toEqual([
      'MODE_INVALID_VALUE',
      'MODE_INVALID_VALUE',
      'MODE_INVALID_VALUE',
    ]);
    expect(result.issues.map((i) => i.message)).toEqual([
      'PW_PERF_DRY_RUN: expected "1", got "yes"',
      'PW_PERF_NO_TUTORIAL: expected "1", got "true"',
      'PW_PERF_LANG: expected one of en, pl, got "xx"',
    ]);
    expect(result.issues[2]?.hint).toContain('one of en, pl');
  });
});

describe('isCiEnv', () => {
  test('a non-empty CI variable means CI, like the default reporter of Playwright', () => {
    expect(isCiEnv({ CI: 'true' })).toBe(true);
    expect(isCiEnv({ CI: '1' })).toBe(true);
    expect(isCiEnv({ CI: '' })).toBe(false);
    expect(isCiEnv({})).toBe(false);
  });
});
