// Quoted values that vary between runs or passes (06-REQ-40, D-83): the shape after rule K2, the
// varying keys of a test run and of a thresholds run, the warning and the note in the
// THRESHOLDS_KEYS_ON_DEFAULTS hint (09-REQ-36).
import { describe, expect, test } from 'vitest';
import { resolveConfig } from '../../../src/core/config/index.ts';
import type { PerfConfigInput } from '../../../src/core/config/index.ts';
import {
  QUOTED_KEYS_ON_DEFAULTS_NOTE,
  issueGroup,
  quotedValuesIssue,
} from '../../../src/core/describe/index.ts';
import type { LoadedThresholdsFile } from '../../../src/core/evaluate/index.ts';
import type { Aggregates } from '../../../src/core/stats/index.ts';
import {
  QUOTED_VALUES_MIN_KEYS,
  quotedValues,
  redactQuotedKey,
  sanitizeStepTitle,
  varyingKeysOfTestRun,
  varyingKeysOfThresholdsRun,
} from '../../../src/core/steps/index.ts';
import type { AggregateStats, StepAggregateStats } from '../../../src/core/types/index.ts';
import { StepRecorder } from '../../../src/reporter/steps.ts';
import { aggregates, config, evaluate, files, loaded, options } from './evaluate-helpers.ts';

const FILE = 'pw-perf-thresholds.steps.json';

function recorder(steps: Record<string, unknown> = {}, env?: string): StepRecorder {
  const input = { measure: { steps: { enabled: true, ...steps } } } as PerfConfigInput;
  const resolved = resolveConfig(input, { mode: 'test', ...(env === undefined ? {} : { env }) });
  if (!resolved.ok) throw new Error(JSON.stringify(resolved.issues));
  return new StepRecorder(resolved.value.config);
}

/** Aggregates with step keys and the passes each key has samples in. */
function run(keys: Record<string, number[]>): Pick<Aggregates, 'steps' | 'passes'> {
  return {
    steps: Object.fromEntries(Object.keys(keys).map((key) => [key, {} as StepAggregateStats])),
    passes: {
      api: {},
      step: Object.fromEntries(
        Object.entries(keys).map(([key, passes]) => [
          key,
          { perPass: passes.map((pass) => ({ pass, n: 3, median: 100 })), pooled: [] },
        ]),
      ),
    },
  } as Pick<Aggregates, 'steps' | 'passes'>;
}

function stepFile(keys: string[]): LoadedThresholdsFile {
  return loaded('step', Object.fromEntries(keys.map((key) => [key, { maxMedian: 5000 }])));
}

const ENTRIES = [
  'Create milestone "alpha"',
  'Create milestone "beta"',
  'Open project "gamma"',
  'Save',
];
const NEW = ['Create milestone "delta"', 'Create milestone "eps"', 'Open project "zeta"', 'Save'];
const inMain = (keys: string[]): Record<string, number[]> =>
  Object.fromEntries(keys.map((key) => [key, [1]]));

describe('06-REQ-40 the shape of a key without quoted text', () => {
  test('rule K2 on every segment; null without a quote pair', () => {
    expect(redactQuotedKey('Create milestone "vapulus"')).toBe('Create milestone ":value"');
    expect(redactQuotedKey("Open “report” › Click 'Save'")).toBe("Open “:value” › Click ':value'");
    expect(redactQuotedKey('cart.spec.ts › cart "a" » Add "x"')).toBe(
      'cart.spec.ts › cart ":value" » Add ":value"',
    );
    expect(redactQuotedKey('Save')).toBeNull();
    expect(redactQuotedKey('It"s fine')).toBeNull();
    expect(redactQuotedKey('Empty ""')).toBeNull();
    // The same as the sanitizer with redactQuotedValues: true.
    const title = 'Search for "red shoes" in (\'Catalog\')';
    expect(redactQuotedKey(title)).toBe(
      sanitizeStepTitle(title, {
        normalizeTitles: true,
        redactQuotedValues: true,
        idPatterns: config().keys.idPatterns,
        extraIdPatterns: [],
      }).text,
    );
  });
});

describe('06-AC-23 the quoted-values variant in a test run', () => {
  test('06-AC-23 three new keys that match unseen entries give one warning', () => {
    const found = recorder().quotedValues(run(inMain(NEW)), {
      mode: 'test',
      file: stepFile(ENTRIES),
    });
    expect(found?.keys).toEqual([
      'Create milestone "delta"',
      'Create milestone "eps"',
      'Open project "zeta"',
    ]);
    expect(found?.issue).toEqual({
      code: 'STEPS_HIGH_CARDINALITY',
      message:
        '3 new steps differ from entries in pw-perf-thresholds.steps.json only by the text in quotes, for example: Create milestone ":value", Open project ":value". The quoted text is probably test data, so every run adds new steps.',
      hint: 'Set measure.steps: { redactQuotedValues: true } in the package config: text in quotes becomes ":value" and each of these steps keeps one key. Then derive thresholds again with `PW_PERF_MODE=thresholds <your test command>`. Leave the option off if the quotes hold fixed labels, such as Click "Save".',
    });
    const report = { warnings: [], thresholdFiles: [], evaluation: { environment: [] } };
    expect(issueGroup(found?.issue ?? { code: '' }, report)).toBe('action');
  });

  test('06-AC-23 THRESHOLDS_KEYS_ON_DEFAULTS of steps gets the note', () => {
    const durations = { durations: [[30, 3000]] as [number, number][] };
    const steps = Object.fromEntries(
      Object.entries(
        aggregates(Object.fromEntries(NEW.map((key) => [key, durations]))).endpoints,
      ).map(([key, a]: [string, AggregateStats]) => [
        key,
        { ...a, location: null, stepErrorsFromFailedTests: 0 } as StepAggregateStats,
      ]),
    );
    const hint = (quotedStepKeys?: string[]) =>
      evaluate(
        { endpoints: {}, steps },
        files(loaded('api'), stepFile(ENTRIES)),
        config({ measure: { steps: true } }),
        options(quotedStepKeys === undefined ? {} : { quotedStepKeys }),
      ).warnings.find((w) => w.code === 'THRESHOLDS_KEYS_ON_DEFAULTS')?.hint;
    expect(
      hint(['Create milestone "delta"', 'Create milestone "eps"', 'Open project "zeta"']),
    ).toBe(
      `New endpoints or steps, or keys renamed by a code or normalization change, get the default limit. Add entries with \`PW_PERF_MODE=thresholds <your test command>\`; locked entries are kept. ${QUOTED_KEYS_ON_DEFAULTS_NOTE}`,
    );
    expect(QUOTED_KEYS_ON_DEFAULTS_NOTE).toBe(
      'Some of these steps differ from older entries only by the text in quotes (STEPS_HIGH_CARDINALITY): set measure.steps.redactQuotedValues first, or the next run adds new steps again.',
    );
    expect(hint()).not.toContain('STEPS_HIGH_CARDINALITY');
    expect(hint(['Other "x"'])).not.toContain('STEPS_HIGH_CARDINALITY');
  });

  test('06-AC-23 no variant with 2 varying keys, keys that match only each other, the option on or titles not normalized', () => {
    const variant = (r: StepRecorder, keys: string[], entries = ENTRIES) =>
      r.quotedValues(run(inMain(keys)), { mode: 'test', file: stepFile(entries) });
    expect(
      variant(
        recorder(),
        NEW.filter((key) => key !== 'Open project "zeta"'),
      ),
    ).toBeNull();
    expect(variant(recorder(), ['Click "Save"', 'Click "Cancel"', 'Click "Close"'])).toBeNull();
    expect(variant(recorder({ redactQuotedValues: true }), NEW)).toBeNull();
    expect(variant(recorder({ normalizeTitles: false }), NEW)).toBeNull();
    // A missing, empty or invalid step file.
    const r = recorder();
    const data = run(inMain(NEW));
    expect(r.quotedValues(data, { mode: 'test', file: stepFile([]) })).toBeNull();
    expect(
      r.quotedValues(data, {
        mode: 'test',
        file: { status: 'missing', kind: 'step', path: FILE, envlessFileExists: false },
      }),
    ).toBeNull();
    expect(
      r.quotedValues(data, {
        mode: 'test',
        file: { status: 'invalid', kind: 'step', path: FILE, issues: [] },
      }),
    ).toBeNull();
  });

  test('06-AC-23 a seen entry or a key with an entry is not varying; locked entries count', () => {
    expect(
      varyingKeysOfTestRun(
        ['Create milestone "alpha"', 'Create milestone "delta"', 'Save'],
        ['Create milestone "alpha"', 'Save'],
      ),
    ).toEqual([]);
    expect(varyingKeysOfTestRun(['Open "b"', 'Open "c"'], ['Open "a"', 'Open "b"'])).toEqual([
      'Open "c"',
    ]);
    expect(QUOTED_VALUES_MIN_KEYS).toBe(3);
  });

  test('06-AC-23 the environment follows the command of the hint', () => {
    const found = recorder({}, 'qa').quotedValues(run(inMain(NEW)), {
      mode: 'test',
      file: stepFile(ENTRIES),
    });
    expect(found?.issue.hint).toContain(
      'Then derive thresholds again with `PW_PERF_MODE=thresholds <your test command>` (environment "qa").',
    );
  });
});

describe('06-AC-24 the quoted-values variant in a thresholds run', () => {
  const MILESTONES = ['a1', 'b2', 'c3', 'd4', 'e5'].map((v) => `Create milestone "${v}"`);
  const fixed = { 'Click "Save"': [1, 2, 3, 4, 5], 'Click "Cancel"': [1, 2, 3, 4, 5] };

  test('06-AC-24 one key per pass in 5 measured passes gives one warning', () => {
    const keys = { ...fixed, ...Object.fromEntries(MILESTONES.map((key, i) => [key, [i + 1]])) };
    const found = recorder().quotedValues(run(keys), { mode: 'thresholds', measuredPasses: 5 });
    expect(found?.keys).toEqual([...MILESTONES]);
    expect(found?.issue.message).toBe(
      '5 steps were measured in only one pass and differ from each other only by the text in quotes, for example: Create milestone ":value". The quoted text is probably test data, so these steps get a new key in every run.',
    );
    expect(found?.issue.hint).toContain('Set measure.steps: { redactQuotedValues: true }');
  });

  test('06-AC-24 two keys, fewer than 3 measured passes or a 06-REQ-26 group: no variant', () => {
    const two = { ...fixed, [MILESTONES[0] ?? '']: [1], [MILESTONES[1] ?? '']: [2] };
    expect(recorder().quotedValues(run(two), { mode: 'thresholds', measuredPasses: 5 })).toBeNull();
    const keys = { ...fixed, ...Object.fromEntries(MILESTONES.map((key, i) => [key, [i + 1]])) };
    expect(
      recorder().quotedValues(run(keys), { mode: 'thresholds', measuredPasses: 2 }),
    ).toBeNull();
    // 12 keys of one template in one pass: the 06-REQ-26 warning only.
    const twelve = Array.from({ length: 12 }, (_, i) => `Create milestone "v${String(i)}"`);
    const found = recorder().quotedValues(run(Object.fromEntries(twelve.map((k) => [k, [1]]))), {
      mode: 'thresholds',
      measuredPasses: 5,
    });
    expect(found).toBeNull();
  });

  test('06-AC-24 keys seen in several passes are not varying', () => {
    expect(
      varyingKeysOfThresholdsRun(['Click "Save"', 'Open "x"', 'Open "y"', 'Plain step']),
    ).toEqual(['Open "x"', 'Open "y"']);
    expect(quotedValues(['Open "x"', 'Open "y"'], ['Open "x"', 'Open "y"'])).toBeNull();
    expect(
      quotedValuesIssue({
        run: 'thresholds',
        keys: 4,
        shapes: ['A ":value"', 'B ":value"', 'C ":value"', 'D ":value"'],
        env: null,
      }).message,
    ).toContain('for example: A ":value", B ":value", C ":value". The');
  });
});

describe('the line without test.step blocks (06-REQ-29)', () => {
  test('06-AC-25 only a thresholds run that measured endpoints prints it', () => {
    const steps = recorder();
    const line = 'No test.step blocks found, so there are no step thresholds.\n';
    expect(steps.noStepsLine([], 'thresholds', 3)).toBe(line);
    expect(steps.noStepsLine(['open shop'], 'thresholds', 3)).toBeNull();
    // A test run, and a thresholds run that measured nothing (failed setup, D-85).
    expect(steps.noStepsLine([], 'test', 3)).toBeNull();
    expect(steps.noStepsLine([], 'thresholds', 0)).toBeNull();
    expect(recorder({ enabled: false }).noStepsLine([], 'thresholds', 3)).toBeNull();
  });
});
