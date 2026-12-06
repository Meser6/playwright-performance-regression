import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, expectTypeOf, test } from 'vitest';
import {
  DEFAULT_CONFIG,
  expandSteps,
  definePerfConfig,
  perfDefaults,
  resolveConfig,
} from '../../../src/core/config/index.ts';
import type {
  ConfigOverrides,
  KeyBuilder,
  PerfConfigInput,
  ResolvedConfig,
  ResolvedConfigResult,
  UrlPattern,
} from '../../../src/core/config/index.ts';
import { stringifyStable } from '../../../src/core/format/index.ts';
import type { ConfigIssue } from '../../../src/core/types/index.ts';

function resolved(input: unknown, overrides: ConfigOverrides = {}): ResolvedConfigResult {
  const result = resolveConfig(input as PerfConfigInput, overrides);
  if (!result.ok) throw new Error(`unexpected issues: ${JSON.stringify(result.issues)}`);
  return result.value;
}

function issues(input: unknown, overrides: ConfigOverrides = {}): ConfigIssue[] {
  const result = resolveConfig(input as PerfConfigInput, overrides);
  if (result.ok) throw new Error('expected issues');
  return result.issues;
}

const codes = (list: ConfigIssue[]): string[] => list.map((i) => i.code);

/** The snapshot of an empty config: the schema defaults with measure.steps expanded (03-REQ-18). */
const DEFAULT_SNAPSHOT = {
  ...DEFAULT_CONFIG,
  measure: { ...DEFAULT_CONFIG.measure, steps: expandSteps(true) },
};

describe('defaults and merging (03-REQ-04 – 03-REQ-08)', () => {
  test('03-AC-01 resolveConfig(undefined, {}) equals DEFAULT_CONFIG', () => {
    const { config, snapshot, warnings } = resolved(undefined);
    // measure.steps: the schema default true becomes the full object (03-REQ-18).
    const expected = {
      ...DEFAULT_CONFIG,
      measure: { ...DEFAULT_CONFIG.measure, steps: expandSteps(true) },
    };
    expect(snapshot).toEqual(expected);
    expect(config).toEqual({
      ...expected,
      keys: { ...DEFAULT_CONFIG.keys, keyBuilder: undefined },
    });
    expect(warnings).toEqual([]);
    expect(resolved({}).snapshot).toEqual(expected);
  });

  test('the result shares no objects with DEFAULT_CONFIG or the input', () => {
    const input = { measure: { exclude: ['a'] } };
    const { config, snapshot } = resolved(input);
    config.measure.exclude.push('b');
    snapshot.run.keepReporters.push('junit');
    config.measure.resourceTypes.push('image');
    expect(input.measure.exclude).toEqual(['a']);
    expect(DEFAULT_CONFIG.run.keepReporters).toEqual([]);
    expect(DEFAULT_CONFIG.measure.resourceTypes).toEqual(['document', 'xhr', 'fetch']);
  });

  test('03-AC-05 a user array replaces the default array; objects are merged', () => {
    const { snapshot } = resolved({
      measure: { exclude: ['intercom.io'], resourceTypes: ['fetch'] },
      checks: { time: { median: { limit: { api: 2500 } } } },
    });
    expect(snapshot.measure.exclude).toEqual(['intercom.io']);
    expect(snapshot.measure.resourceTypes).toEqual(['fetch']);
    expect(snapshot.checks.time.median.limit).toEqual({ api: 2500, step: 10000 });
    expect(snapshot.checks.time.median.enabled).toBe(DEFAULT_CONFIG.checks.time.median.enabled);
    expect(snapshot.measure.include).toEqual(DEFAULT_CONFIG.measure.include);
  });

  test('03-AC-05 null and scalars replace the default; an empty array clears a list', () => {
    const { snapshot } = resolved({ run: { grep: null }, measure: { exclude: [] } });
    expect(snapshot.run.grep).toBeNull();
    expect(snapshot.measure.exclude).toEqual([]);
  });

  test('03-AC-05 perfDefaults extends a default list (03-D-02)', () => {
    const { snapshot } = resolved(
      definePerfConfig({ measure: { exclude: [...perfDefaults.measure.exclude, 'intercom.io'] } }),
    );
    expect(snapshot.measure.exclude).toEqual([...DEFAULT_CONFIG.measure.exclude, 'intercom.io']);
  });

  test('properties set to undefined count as not set', () => {
    expect(resolved({ run: { env: undefined }, keys: { keyBuilder: undefined } }).snapshot).toEqual(
      DEFAULT_SNAPSHOT,
    );
  });

  test('$schema of a JSON file is accepted and not part of the effective config', () => {
    const { snapshot } = resolved({ $schema: './node_modules/x/schemas/config.schema.json' });
    expect(snapshot).toEqual(DEFAULT_SNAPSHOT);
  });

  test('03-AC-06 environment overrides win over the config (03-REQ-07)', () => {
    const input = { run: { env: 'staging', passes: { thresholds: 7 } } };
    // Only a thresholds run has a number of passes (03-REQ-23, D-61).
    expect(resolved(input, { env: 'prod', passes: 9 }).snapshot.run).toMatchObject({
      env: 'prod',
      passes: { thresholds: 7 },
    });
    expect(resolved(input, { passes: 9, mode: 'thresholds' }).snapshot.run.passes).toEqual({
      thresholds: 9,
    });
    expect(resolved(input, { env: null }).snapshot.run.env).toBeNull();
    expect(resolved(input, {}).snapshot.run).toMatchObject({ env: 'staging' });
  });

  test('04-AC-38 the thresholds dir of the wizard check replaces thresholds.dir', () => {
    const input = { thresholds: { dir: 'perf' } };
    expect(resolved(input, { thresholdsDir: '/tmp/pw-perf-check-1' }).snapshot.thresholds.dir).toBe(
      '/tmp/pw-perf-check-1',
    );
    expect(resolved(input, {}).snapshot.thresholds.dir).toBe('perf');
  });

  test('invalid overrides are reported with the option they replace', () => {
    const list = issues({}, { env: 'Prod', passes: 0, mode: 'thresholds' });
    expect(list.map((i) => [i.code, i.path])).toEqual([
      ['CONFIG_INVALID_VALUE', 'run.env'],
      ['CONFIG_INVALID_VALUE', 'run.passes.thresholds'],
    ]);
  });

  test('the same input gives a byte-identical snapshot (01-REQ-03)', () => {
    const input = {
      keys: { origins: { 'https://b.example.com': 'b', 'https://a.example.com': 'a' } },
    };
    expect(stringifyStable(resolved(input).snapshot)).toBe(
      stringifyStable(resolved(input).snapshot),
    );
  });
});

describe('URL patterns and the key builder (03, chapter 5; 02-REQ-17)', () => {
  test('RegExp and { regex, flags } compile to RegExp; strings stay substrings', () => {
    const { config, snapshot } = resolved({
      measure: { include: ['/api/', /^https:\/\/x\//i, { regex: '\\.json$' }] },
      keys: { extraIdPatterns: [{ regex: '^[a-z]{3}-\\d+$', flags: 'u' }] },
    });
    expect(config.measure.include[0]).toBe('/api/');
    expect(config.measure.include[1]).toEqual(/^https:\/\/x\//i);
    expect(config.measure.include[2]).toEqual(/\.json$/);
    expect(config.keys.extraIdPatterns[0]).toEqual(/^[a-z]{3}-\d+$/u);
    expect(snapshot.measure.include).toEqual([
      '/api/',
      { regex: '^https:\\/\\/x\\/', flags: 'i' },
      { regex: '\\.json$', flags: '' },
    ]);
    expect(snapshot.keys.extraIdPatterns).toEqual([{ regex: '^[a-z]{3}-\\d+$', flags: 'u' }]);
  });

  test('g and y flags are dropped when compiling; the snapshot keeps them', () => {
    const { config, snapshot } = resolved({
      measure: { exclude: [/socket/gi, { regex: 'poll', flags: 'yu' }] },
      keys: { extraIdPatterns: [{ regex: '^[A-Z]{2}-[0-9]+$', flags: 'g' }] },
    });
    expect(config.measure.exclude.map((p) => (p as RegExp).flags)).toEqual(['i', 'u']);
    expect((config.keys.extraIdPatterns[0] as RegExp).flags).toBe('');
    const pattern = config.keys.extraIdPatterns[0] as RegExp;
    expect([pattern.test('PL-1'), pattern.test('PL-1')]).toEqual([true, true]);
    expect(snapshot.measure.exclude).toEqual([
      { regex: 'socket', flags: 'gi' },
      { regex: 'poll', flags: 'yu' },
    ]);
    expect(snapshot.keys.extraIdPatterns).toEqual([{ regex: '^[A-Z]{2}-[0-9]+$', flags: 'g' }]);
  });

  test('a snapshot resolves to the same snapshot', () => {
    const first = resolved({ measure: { exclude: [/socket/g] } }).snapshot;
    expect(resolved(first, { source: 'snapshot' }).snapshot).toEqual(first);
  });

  test('a keyBuilder function is kept and written as "[function]" in the snapshot', () => {
    const keyBuilder: KeyBuilder = (req) =>
      req.url.includes('/graphql') ? 'POST graphql' : undefined;
    const { config, snapshot } = resolved({ keys: { keyBuilder } });
    expect(config.keys.keyBuilder).toBe(keyBuilder);
    expect(snapshot.keys.keyBuilder).toBe('[function]');
    expect(resolved({}).snapshot.keys).not.toHaveProperty('keyBuilder');
  });

  test('03-AC-11 keys.keyBuilder in a JSON config file is CONFIG_INVALID_TYPE; in a snapshot it is accepted', () => {
    const input = { keys: { keyBuilder: '[function]' } };
    const list = issues(input, { source: 'json' });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ code: 'CONFIG_INVALID_TYPE', path: 'keys.keyBuilder' });
    expect(list[0]?.message).toContain('not allowed in a JSON config file');

    const { config, snapshot } = resolved(input, { source: 'snapshot' });
    expect(snapshot.keys.keyBuilder).toBe('[function]');
    expect(config.keys.keyBuilder).toBeUndefined();
  });

  test('03-AC-03 a keyBuilder that is not a function gives CONFIG_INVALID_TYPE', () => {
    const [problem, ...rest] = issues({ keys: { keyBuilder: '[function]' } });
    expect(rest).toEqual([]);
    expect(problem).toMatchObject({ code: 'CONFIG_INVALID_TYPE', path: 'keys.keyBuilder' });
    expect(problem?.message).toBe('keys.keyBuilder: must be a function, got "[function]"');
    expect(problem?.hint).toContain('function');
    expect(codes(issues({ keys: { keyBuilder: () => 'k' } }, { source: 'snapshot' }))).toEqual([
      'CONFIG_INVALID_TYPE',
    ]);
  });

  test('perfDefaults is the resolved default config, deeply frozen', () => {
    expect(perfDefaults).toEqual(resolved(undefined).config);
    expect(Object.isFrozen(perfDefaults)).toBe(true);
    expect(Object.isFrozen(perfDefaults.measure.exclude)).toBe(true);
    expect(Object.isFrozen(perfDefaults.checks.time.median.limit)).toBe(true);
    expect(() => {
      (perfDefaults.measure.exclude as string[]).push('x');
    }).toThrow(TypeError);
  });

  test('definePerfConfig returns its argument unchanged', () => {
    const config = { run: { passes: { thresholds: 3 } } };
    expect(definePerfConfig(config)).toBe(config);
  });

  test('the input type accepts RegExp, { regex, flags } and a key builder function', () => {
    expectTypeOf<UrlPattern>().toEqualTypeOf<string | RegExp | { regex: string; flags?: string }>();
    expectTypeOf<{
      measure: { include: UrlPattern[] };
      keys: { keyBuilder: KeyBuilder; extraIdPatterns: RegExp[] };
      checks: { time: { median: { enabled: false } } };
    }>().toExtend<PerfConfigInput>();
    expectTypeOf<{ measure: { exclude: number[] } }>().not.toExtend<PerfConfigInput>();
    expectTypeOf<{ unknownOption: true }>().not.toExtend<PerfConfigInput>();
    expectTypeOf<ResolvedConfig['keys']['keyBuilder']>().toEqualTypeOf<KeyBuilder | undefined>();
    expectTypeOf<ResolvedConfig['measure']['exclude']>().toEqualTypeOf<(string | RegExp)[]>();
  });
});

describe('validation and error catalog (03-REQ-09 – 03-REQ-12)', () => {
  test('03-AC-04 an unknown option with a typo suggests the correct name', () => {
    const [problem] = issues({ measure: { exclud: ['x'] } });
    expect(problem).toMatchObject({ code: 'CONFIG_UNKNOWN_OPTION', path: 'measure.exclud' });
    expect(problem?.message).toBe(
      'measure.exclud: unknown option. Did you mean "measure.exclude"?',
    );
    expect(problem?.hint).toContain('measure.exclude');
  });

  test('03-AC-04 suggestions: nested options, misplaced options and no suggestion beyond distance 2', () => {
    expect(issues({ checks: { time: { percentil: {} } } })[0]?.message).toContain(
      'Did you mean "checks.time.percentile"?',
    );
    expect(issues({ keys: { keybuilder: () => 'k' } })[0]?.message).toContain(
      'Did you mean "keys.keyBuilder"?',
    );
    const pattern = issues({ measure: { include: [{ regexp: 'x' }] } });
    expect(pattern.find((i) => i.code === 'CONFIG_UNKNOWN_OPTION')?.message).toContain(
      'Did you mean "measure.include[0].regex"?',
    );
    expect(issues({ tolerance: 5 })[0]?.message).toContain('Did you mean "gate.tolerance"?');
    const far = issues({ measure: { somethingElse: true } })[0];
    expect(far?.message).toBe('measure.somethingElse: unknown option');
    expect(far?.hint).toContain('schemas/config.schema.json');
  });

  test('03-AC-03 CONFIG_UNKNOWN_OPTION names the option', () => {
    expect(issues({ run: { passs: 3 } })[0]).toMatchObject({
      code: 'CONFIG_UNKNOWN_OPTION',
      path: 'run.passs',
      message: 'run.passs: unknown option. Did you mean "run.passes"?',
    });
  });

  test('03-AC-16 run.passes is { thresholds: 5 }, at least 3; run.passes.test and run.repeat are unknown with a hint (03-REQ-23)', () => {
    expect(resolved({}).snapshot.run.passes).toEqual({ thresholds: 5 });
    expect(resolved({}, { passes: 3, mode: 'thresholds' }).snapshot.run.passes.thresholds).toBe(3);
    for (const value of [2, 0]) {
      expect(issues({ run: { passes: { thresholds: value } } })[0]).toMatchObject({
        code: 'CONFIG_INVALID_VALUE',
        path: 'run.passes.thresholds',
        hint: 'Set at least 3 passes: the usual range of each key is learned from the differences between passes. Default: 5.',
      });
    }
    const [test] = issues({ run: { passes: { test: 5 } } });
    expect(test).toMatchObject({ code: 'CONFIG_UNKNOWN_OPTION', path: 'run.passes.test' });
    expect(test?.hint).toContain('1 pass and up to 2 confirmation passes');
    expect(test?.hint).toContain('run.confirm: false');
    const [old] = issues({ run: { repeat: { test: 3 } } });
    expect(old).toMatchObject({ code: 'CONFIG_UNKNOWN_OPTION', path: 'run.repeat' });
    expect(old?.hint).toContain('Renamed to run.passes');
  });

  test('03-AC-03 CONFIG_INVALID_TYPE gives the path, the value received and an example', () => {
    const [problem] = issues({ report: { dir: 5 } });
    expect(problem).toEqual({
      code: 'CONFIG_INVALID_TYPE',
      path: 'report.dir',
      message: 'report.dir: must be string, got 5',
      hint: 'Default: "reports/pw-perf". schemas/config.schema.json in the package lists every option and its format.',
    });
    expect(issues(5)[0]).toMatchObject({ code: 'CONFIG_INVALID_TYPE', path: '' });
    expect(issues({ report: { html: () => true } })[0]?.message).toBe(
      'report.html: must be boolean, got a function',
    );
  });

  test('03-AC-03 CONFIG_INVALID_VALUE gives the expected format with an example', () => {
    const [problem] = issues({ gate: { tolerance: '5' } });
    expect(problem).toMatchObject({ code: 'CONFIG_INVALID_VALUE', path: 'gate.tolerance' });
    expect(problem?.message).toBe(
      'gate.tolerance: must be an integer >= 0 (ms) or a percentage like "5%", got "5"',
    );
    expect(problem?.hint).toContain('Default: 0.');
    expect(issues({ keys: { origins: { 'api.example.com': 'api' } } })[0]).toMatchObject({
      code: 'CONFIG_INVALID_VALUE',
      path: 'keys.origins["api.example.com"]',
    });
  });

  test('03-AC-03 CONFIG_INVALID_REGEX names the pattern and the reason', () => {
    const list = issues({
      measure: { include: [{ regex: '(' }] },
      keys: { extraIdPatterns: ['ok', { regex: 'a', flags: 'uv' }] },
    });
    expect(list.map((i) => [i.code, i.path])).toEqual([
      ['CONFIG_INVALID_REGEX', 'measure.include[0]'],
      ['CONFIG_INVALID_REGEX', 'keys.extraIdPatterns[1]'],
    ]);
    expect(list[0]?.message).toMatch(
      /^measure\.include\[0\]: regular expression does not compile \(/u,
    );
    expect(list[0]?.hint).toContain('RegExp');
  });

  test('03-AC-11 checks.time.percentile.level "p40" gives CONFIG_INVALID_VALUE', () => {
    const [problem, ...rest] = issues({ checks: { time: { percentile: { level: 'p40' } } } });
    expect(rest).toEqual([]);
    expect(problem).toMatchObject({
      code: 'CONFIG_INVALID_VALUE',
      path: 'checks.time.percentile.level',
      message: 'checks.time.percentile.level: must be at least "p50", got "p40"',
    });
    expect(resolved({ checks: { time: { percentile: { level: 'p50' } } } }).warnings).toEqual([]);
  });

  test('03-AC-03 T bounds need min <= max', () => {
    const list = issues({ checks: { slowShare: { t: { api: { min: 2500 } } } } });
    expect(list.map((i) => [i.code, i.path])).toEqual([
      ['CONFIG_INVALID_VALUE', 'checks.slowShare.t.api.min'],
    ]);
    expect(list[0]?.message).toBe(
      'checks.slowShare.t.api.min: must be <= checks.slowShare.t.api.max (2000), got 2500',
    );
  });

  test('03-AC-03 03-AC-17 at least one rule must be enabled, without an exception', () => {
    const off = { enabled: false };
    const checks = { time: { median: off }, errors: off };
    expect(issues({ checks })[0]).toMatchObject({
      code: 'CONFIG_INVALID_VALUE',
      path: 'checks',
      hint: 'Enable at least one rule in checks.',
    });
    expect(resolved({ checks: { ...checks, errors: { enabled: true } } }).warnings).toEqual([]);
    // nonSuccess does not count (03-REQ-30).
    expect(codes(issues({ checks: { ...checks, nonSuccess: { enabled: true } } }))).toEqual([
      'CONFIG_INVALID_VALUE',
    ]);
  });

  test('03-AC-03 warnings: duplicate origin label, eventsource; p99 as the percentile is fine', () => {
    const { warnings } = resolved({
      measure: { resourceTypes: ['fetch', 'eventsource'] },
      keys: {
        origins: {
          'https://a.example.com': 'api',
          'https://b.example.com': 'api',
          'https://c.example.com': 'c',
        },
      },
      checks: { time: { percentile: { level: 'p99' } } },
    });
    expect(warnings.map((w) => [w.code, w.path])).toEqual([
      ['CONFIG_RESOURCE_TYPE_LONG_LIVED', 'measure.resourceTypes'],
      ['CONFIG_DUPLICATE_ORIGIN_LABEL', 'keys.origins'],
    ]);
    expect(warnings[1]?.message).toBe(
      'keys.origins: "https://a.example.com", "https://b.example.com" share the label "api", so their endpoint keys are merged',
    );
    for (const warning of warnings) expect(warning.hint).toBeTruthy();
  });

  test('all problems are reported at once, in the order of the input (03-REQ-09)', () => {
    const list = issues({
      report: { html: 'yes' },
      gate: { tolerance: -1 },
      checks: { time: { percentile: { level: 'p10' } } },
      measure: { exclud: [], include: [{ regex: '[' }] },
      run: { passes: { thresholds: 0 } },
    });
    expect(list.map((i) => i.path)).toEqual([
      'report.html',
      'gate.tolerance',
      'checks.time.percentile.level',
      'measure.exclud',
      'measure.include[0]',
      'run.passes.thresholds',
    ]);
  });

  test('an unknown property named __proto__ is reported and does not change prototypes', () => {
    const input = JSON.parse(
      '{"__proto__": {"polluted": true}, "run": {"__proto__": 1}}',
    ) as unknown;
    expect(codes(issues(input))).toEqual(['CONFIG_UNKNOWN_OPTION', 'CONFIG_UNKNOWN_OPTION']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('removed custom measurements (03-REQ-19, D-32)', () => {
  test('03-AC-13 a custom limit or a custom T gives CONFIG_UNKNOWN_OPTION with a hint about measure.steps', () => {
    const inputs = [
      { checks: { time: { median: { limit: { custom: 5000 } } } } },
      { checks: { slowShare: { t: { custom: { min: 500 } } } } },
      { checks: { errors: { limit: { custom: 0.05 } } } },
    ];
    const paths = [
      'checks.time.median.limit.custom',
      'checks.slowShare.t.custom',
      'checks.errors.limit.custom',
    ];
    inputs.forEach((input, i) => {
      const found = issues(input);
      expect(found).toHaveLength(1);
      expect(found[0]).toEqual({
        code: 'CONFIG_UNKNOWN_OPTION',
        path: paths[i],
        message: `${paths[i]}: unknown option`,
        hint: expect.stringContaining('measure.steps'),
      });
      expect(found[0]?.hint).toContain('custom measurements were removed in 0.1.0-next.3');
    });
  });

  test('03-AC-13 perfDefaults and DEFAULT_CONFIG have no custom keys', () => {
    expect(JSON.stringify(perfDefaults)).not.toContain('"custom"');
    expect(JSON.stringify(DEFAULT_CONFIG)).not.toContain('"custom"');
    expect(Object.keys(perfDefaults.checks.time.median.limit)).toEqual(['api', 'step']);
    expect(Object.keys(perfDefaults.checks.slowShare.t)).toEqual(['api', 'step']);
  });

  test('an option named custom outside the checks still gets the usual hint', () => {
    expect(issues({ measure: { custom: true } })[0]).toMatchObject({
      code: 'CONFIG_UNKNOWN_OPTION',
      hint: expect.not.stringContaining('measure.steps'),
    });
  });
});

test('the package entry point exports definePerfConfig and perfDefaults', async () => {
  const entry = await import('../../../src/entries/index.ts');
  expect(Object.keys(entry).sort()).toEqual(['definePerfConfig', 'perfDefaults']);
  expect(entry.perfDefaults).toBe(perfDefaults);
});

describe('step settings (03-REQ-18, 03-REQ-22)', () => {
  test('03-REQ-18 false, true and an object become the full settings', () => {
    expect(resolved({}).snapshot.measure.steps).toEqual({
      enabled: true,
      include: [],
      exclude: [],
      maxDepth: 3,
      categories: ['test.step'],
      groupBy: 'step',
      normalizeTitles: true,
      redactQuotedValues: false,
    });
    expect(resolved({ measure: { steps: false } }).snapshot.measure.steps.enabled).toBe(false);
    const object = resolved({ measure: { steps: { maxDepth: 2, include: [/^login/u] } } });
    expect(object.snapshot.measure.steps).toMatchObject({
      enabled: true,
      maxDepth: 2,
      include: [{ regex: '^login', flags: 'u' }],
    });
    expect(object.config.measure.steps.include[0]).toBeInstanceOf(RegExp);
    expect(
      resolved({ measure: { steps: { enabled: false, maxDepth: 2 } } }).snapshot.measure.steps
        .enabled,
    ).toBe(false);
    expect(perfDefaults.measure.steps.categories).toEqual(['test.step']);
  });

  test('03-AC-12 steps input forms, invalid values and the default step limit', () => {
    const defaults = resolved({}).snapshot.measure.steps;
    expect(defaults.enabled).toBe(true);
    for (const steps of [true, {}]) {
      expect(resolved({ measure: { steps } }).snapshot.measure.steps).toEqual(defaults);
    }
    expect(resolved({ measure: { steps: { maxDepth: 2 } } }).snapshot.measure.steps).toEqual({
      ...defaults,
      maxDepth: 2,
    });
    for (const steps of [false, { enabled: false }]) {
      expect(resolved({ measure: { steps } }).snapshot.measure.steps.enabled).toBe(false);
    }
    for (const steps of [{ maxDepth: 0 }, { categories: [] }, { categories: ['test.attach'] }]) {
      expect(issues({ measure: { steps } }).map((i) => i.code)).toContain('CONFIG_INVALID_VALUE');
    }
    expect(resolved({}).snapshot.checks.time.median.limit.step).toBe(10000);
    expect(perfDefaults.checks.time.median.limit.step).toBe(10000);
  });

  test('03-AC-13 redactQuotedValues is false by default and keepQuotedValues was renamed', () => {
    expect(resolved({ measure: { steps: {} } }).snapshot.measure.steps.redactQuotedValues).toBe(
      false,
    );
    expect(
      resolved({ measure: { steps: { redactQuotedValues: true } } }).snapshot.measure.steps
        .redactQuotedValues,
    ).toBe(true);
    const [found] = issues({ measure: { steps: { keepQuotedValues: true } } });
    expect(found).toMatchObject({
      code: 'CONFIG_UNKNOWN_OPTION',
      path: 'measure.steps.keepQuotedValues',
    });
    expect(found?.hint).toContain('renamed to redactQuotedValues with the opposite meaning');
  });

  test('03-REQ-18 invalid step settings', () => {
    const codes = (input: unknown) => issues(input).map((i) => [i.code, i.path]);
    expect(codes({ measure: { steps: { maxDepth: 11 } } })).toEqual([
      ['CONFIG_INVALID_VALUE', 'measure.steps.maxDepth'],
    ]);
    expect(codes({ measure: { steps: { categories: [] } } })[0]?.[0]).toBe('CONFIG_INVALID_VALUE');
    expect(codes({ measure: { steps: { categories: ['test.attach'] } } })[0]?.[0]).toBe(
      'CONFIG_INVALID_VALUE',
    );
    expect(codes({ measure: { steps: { exclude: [{ regex: '(' }] } } })).toEqual([
      ['CONFIG_INVALID_REGEX', 'measure.steps.exclude[0]'],
    ]);
    expect(issues({ measure: { steps: { maxDept: 2 } } })[0]?.message).toContain(
      'Did you mean "measure.steps.maxDepth"?',
    );
  });

  test('03-REQ-22 the environment labels steps and requests are reserved', () => {
    for (const label of ['steps', 'requests']) {
      expect(issues({ run: { env: label } })[0]).toMatchObject({
        code: 'CONFIG_INVALID_VALUE',
        path: 'run.env',
      });
      expect(issues({}, { env: label })[0]?.code).toBe('CONFIG_INVALID_VALUE');
    }
    expect(resolved({ run: { env: 'steps-env' } }).snapshot.run.env).toBe('steps-env');
  });
});

describe('removed gate.warnOnly (D-40)', () => {
  test('03-AC-17 gate.warnOnly is CONFIG_UNKNOWN_OPTION with a hint about continue-on-error', () => {
    const [issue] = issues({ gate: { warnOnly: true } });
    expect(issue).toMatchObject({ code: 'CONFIG_UNKNOWN_OPTION', path: 'gate.warnOnly' });
    expect(issue?.hint).toContain('continue-on-error');
    expect(DEFAULT_CONFIG.gate).not.toHaveProperty('warnOnly');
  });
});

describe('sensitivity presets (D-41, D-63)', () => {
  test('10-AC-20 a preset sets z and the error margins; the other method values are the same', () => {
    const at = (preset?: 'strict' | 'normal' | 'loose') =>
      resolved(preset === undefined ? {} : { thresholds: { preset } }).config;
    const same = {
      minChangeFactor: 1.1,
      minChangeMs: 50,
      shrinkWeight: 4,
      frequentMinSamplesPerPass: 3,
      fallbackSpread: 0.2,
      approximateSpread: 0.1,
      environmentWarnFactor: 1.25,
      lowSensitivityFactor: 2,
      lowSensitivityShare: 0.5,
      confirmationPasses: 2,
      minSamples: 5,
    };
    for (const [preset, z, factor] of [
      ['strict', 3.5, 1.25],
      ['loose', 5, 2],
      [undefined, 4, 1.5],
      ['normal', 4, 1.5],
    ] as const) {
      const config = at(preset);
      expect(config.thresholds.method).toEqual({ z, ...same });
      expect(config.checks.errors.margin).toEqual({ factor, add: 0.02, min: 0.05 });
      expect(config.checks.nonSuccess.margin).toEqual({ factor, add: 0.02, min: 0.05 });
      expect(config.thresholds.hysteresis).toEqual({ relative: 0.1, spread: 0.25, ratio: 0.01 });
    }
    // normal equals the schema defaults.
    expect(at('normal').checks).toEqual(DEFAULT_CONFIG.checks);
    expect(at('normal').thresholds).toEqual(DEFAULT_CONFIG.thresholds);
    expect(codes(issues({ thresholds: { preset: 'tight' } }))).toEqual(['CONFIG_INVALID_VALUE']);
  });

  test('10-AC-20 a snapshot with a preset resolves to the same margins (thresholds --from)', () => {
    const first = resolved({ thresholds: { preset: 'strict' } }).snapshot;
    const again = resolved(first, { source: 'snapshot' }).snapshot;
    expect(again).toEqual(first);
  });
});

describe('run.grep (03-REQ-25)', () => {
  test('03-AC-18 run.grep must compile; null by default', () => {
    expect(DEFAULT_CONFIG.run.grep).toBeNull();
    expect(resolved({ run: { grep: '@perf' } }).snapshot.run.grep).toBe('@perf');
    expect(codes(issues({ run: { grep: '(' } }))).toEqual(['CONFIG_INVALID_REGEX']);
    expect(codes(issues({ run: { grep: '' } }))).toEqual(['CONFIG_INVALID_VALUE']);
  });
});

describe('run.overrideSlowMo (03-REQ-27, D-45)', () => {
  test('03-AC-19 run.overrideSlowMo is false by default and must be a boolean', () => {
    expect(DEFAULT_CONFIG.run.overrideSlowMo).toBe(false);
    expect(resolved({ run: { overrideSlowMo: true } }).snapshot.run.overrideSlowMo).toBe(true);
    expect(codes(issues({ run: { overrideSlowMo: 'yes' } }))).toEqual(['CONFIG_INVALID_TYPE']);
  });
});

describe('run.confirm (03-REQ-31, D-59)', () => {
  test('03-AC-24 run.confirm is true by default; PW_PERF_CONFIRM overrides it', () => {
    expect(DEFAULT_CONFIG.run.confirm).toBe(true);
    expect(resolved({}, { confirm: false }).snapshot.run.confirm).toBe(false);
    expect(resolved({}, { confirm: false }).config.run.confirm).toBe(false);
    expect(resolved({ run: { confirm: false } }, { confirm: true }).snapshot.run.confirm).toBe(
      true,
    );
    expect(resolved({ run: { confirm: false } }).snapshot.run.confirm).toBe(false);
    expect(codes(issues({ run: { confirm: 'no' } }))).toEqual(['CONFIG_INVALID_TYPE']);
  });
});

describe('measure.api (03-REQ-28, D-46)', () => {
  test('03-AC-20 measure.api is true by default; api and steps cannot both be off', () => {
    expect(DEFAULT_CONFIG.measure.api).toBe(true);
    expect(resolved({ measure: { api: false } }).snapshot.measure.api).toBe(false);
    expect(codes(issues({ measure: { api: 'no' } }))).toEqual(['CONFIG_INVALID_TYPE']);
    expect(resolved({ measure: { api: false } }).config.measure.steps.enabled).toBe(true);
    expect(resolved({ measure: { steps: false } }).config.measure.api).toBe(true);
    for (const steps of [false, { enabled: false }]) {
      const found = issues({ measure: { api: false, steps } });
      expect(codes(found)).toEqual(['CONFIG_INVALID_VALUE']);
      expect(found[0]?.path).toBe('measure');
      expect(found[0]?.message).toContain('measure.api and measure.steps are both off');
    }
  });
});

describe('options after the new comparison method (03-REQ-32 – 03-REQ-34, D-63)', () => {
  const REMOVED: [string, unknown, string][] = [
    ['checks.time.median.margin', { checks: { time: { median: { margin: {} } } } }, 'fixed margin'],
    [
      'checks.time.percentile.margin',
      { checks: { time: { percentile: { margin: {} } } } },
      'fixed margin',
    ],
    ['checks.time.p99.margin', { checks: { time: { p99: { margin: {} } } } }, 'fixed margin'],
    [
      'checks.slowShare.apdex.margin',
      { checks: { slowShare: { apdex: { margin: {} } } } },
      'fixed margin',
    ],
    [
      'checks.slowShare.wilson.margin',
      { checks: { slowShare: { wilson: { margin: {} } } } },
      'fixed margin',
    ],
    ['thresholds.smallSampleN', { thresholds: { smallSampleN: 20 } }, 'fixed margin'],
    [
      'checks.time.percentile.enabled',
      { checks: { time: { percentile: { enabled: false } } } },
      'no longer fail',
    ],
    [
      'checks.time.percentile.minSamples',
      { checks: { time: { percentile: { minSamples: 5 } } } },
      'no longer fail',
    ],
    [
      'checks.time.percentile.limit',
      { checks: { time: { percentile: { limit: { api: 1 } } } } },
      'no longer fail',
    ],
    ['checks.time.p99', { checks: { time: { p99: { enabled: false } } } }, 'no longer fail'],
    ['checks.slowShare.apdex', { checks: { slowShare: { apdex: {} } } }, 'no longer fail'],
    ['checks.slowShare.wilson', { checks: { slowShare: { wilson: {} } } }, 'no longer fail'],
    [
      'checks.time.median.minSamples',
      { checks: { time: { median: { minSamples: 5 } } } },
      'from 1 sample',
    ],
    ['checks.errors.minSamples', { checks: { errors: { minSamples: 5 } } }, 'from 1 sample'],
    [
      'checks.nonSuccess.minSamples',
      { checks: { nonSuccess: { minSamples: 5 } } },
      'from 1 sample',
    ],
    ['gate.hardLimitFactor', { gate: { hardLimitFactor: null } }, 'without a hard limit'],
    ['run.passes.test', { run: { passes: { test: 1 } } }, 'confirmation passes'],
  ];

  test('03-AC-25 every removed option gives CONFIG_UNKNOWN_OPTION with its hint and the upgrading link', () => {
    for (const [path, input, text] of REMOVED) {
      const found = issues(input);
      // The margin of a removed block is reported on the block, with the hint of the margins.
      const at = /^checks\.(?:time\.p99|slowShare\.(?:apdex|wilson))\.margin$/u.test(path)
        ? path.slice(0, -'.margin'.length)
        : path;
      expect(found, path).toHaveLength(1);
      expect(found[0], path).toMatchObject({ code: 'CONFIG_UNKNOWN_OPTION', path: at });
      expect(found[0]?.message, path).toBe(`${at}: unknown option`);
      expect(found[0]?.hint, path).toContain(text);
      expect(found[0]?.hint, path).toMatch(/See docs\/upgrading\.md#removed-options-20\.$/u);
    }
    // A removed block gives one issue on the block; a margin field one on the margin.
    expect(issues({ checks: { time: { p99: { enabled: false, minSamples: 50 } } } })).toHaveLength(
      1,
    );
    expect(issues({ checks: { time: { median: { margin: { relative: 0.3 } } } } })).toMatchObject([
      { code: 'CONFIG_UNKNOWN_OPTION', path: 'checks.time.median.margin' },
    ]);
    // perfDefaults and the schema have none of them.
    const schemaText = JSON.stringify(configSchema());
    for (const [path] of REMOVED) {
      const segments = path.split('.');
      const value = segments.reduce<unknown>(
        (node, name) =>
          node !== null && typeof node === 'object'
            ? (node as Record<string, unknown>)[name]
            : undefined,
        perfDefaults,
      );
      expect(value, path).toBeUndefined();
    }
    for (const name of ['hardLimitFactor', 'smallSampleN', '"p99":', '"apdex":', '"wilson":']) {
      expect(schemaText.split('"$defs"')[0], name).not.toContain(name);
    }
    // The internal margins and the percentile of the report stay.
    expect(
      resolved({ checks: { errors: { margin: { factor: 2 } } } }).config.checks.errors.margin
        .factor,
    ).toBe(2);
    expect(
      resolved({ checks: { time: { percentile: { level: 'p90' } } } }).config.checks.time.percentile
        .level,
    ).toBe('p90');
  });

  test('03-AC-26 an internal option applies with CONFIG_INTERNAL_OPTION; the preset sets the rest', () => {
    const z = resolved({ thresholds: { method: { z: 4.5 } } });
    expect(z.config.thresholds.method.z).toBe(4.5);
    expect(z.warnings).toEqual([
      {
        code: 'CONFIG_INTERNAL_OPTION',
        path: 'thresholds.method.z',
        message:
          "thresholds.method.z: internal option, normally set by thresholds.preset ('normal' uses 4); this run uses 4.5.",
        hint: "Prefer thresholds.preset: 'strict' catches smaller slowdowns, 'loose' gives fewer false alarms. Remove the option unless you are calibrating the method (docs/configuration.md#internals).",
      },
    ]);
    const loose = resolved({ thresholds: { preset: 'loose' } });
    expect(loose.config.thresholds.method.z).toBe(5);
    expect(loose.config.checks.errors.margin.factor).toBe(2);
    expect(loose.warnings).toEqual([]);
    const strict = resolved({ thresholds: { preset: 'strict', method: { z: 4 } } });
    expect(strict.config.thresholds.method.z).toBe(4);
    expect(strict.config.checks.errors.margin.factor).toBe(1.25);
    expect(strict.warnings.map((w) => w.message)).toEqual([
      "thresholds.method.z: internal option, normally set by thresholds.preset ('strict' uses 3.5); this run uses 4.",
    ]);
    expect(resolved({ thresholds: { loosenWarnRelative: 0.3 } }).warnings[0]?.message).toBe(
      'thresholds.loosenWarnRelative: internal option (default 0.5); this run uses 0.3.',
    );
    // One warning per leaf, in the order of the input; the value equal to the preset counts too.
    expect(
      resolved({
        advanced: { seed: 1 },
        checks: {
          errors: { margin: { factor: 1.5, add: 0.01 } },
          slowShare: { t: { api: { min: 400 } } },
        },
      }).warnings.map((w) => w.path),
    ).toEqual([
      'advanced.seed',
      'checks.errors.margin.factor',
      'checks.errors.margin.add',
      'checks.slowShare.t.api.min',
    ]);
    // A snapshot holds every value: no warnings.
    expect(resolved(z.snapshot, { source: 'snapshot' }).warnings).toEqual([]);
    expect(resolved(z.snapshot, { source: 'snapshot' }).config.thresholds.method.z).toBe(4.5);
    for (const method of [{ confirmationPasses: 0 }, { z: 0 }]) {
      expect(codes(issues({ thresholds: { method } }))).toEqual(['CONFIG_INVALID_VALUE']);
    }
  });

  test('03-AC-27 every leaf of the schema is either public or internal; internal ones are marked', () => {
    const schema = configSchema();
    const leaves: { path: string; internal: boolean; description: string }[] = [];
    const visit = (node: Record<string, unknown>, prefix: string, inside: boolean): void => {
      const properties = (node['properties'] ?? {}) as Record<string, Record<string, unknown>>;
      for (const [name, child] of Object.entries(properties)) {
        const path = prefix === '' ? name : `${prefix}.${name}`;
        const internal = inside || child['x-internal'] === true;
        if (child['properties'] === undefined) {
          leaves.push({ path, internal, description: String(child['description'] ?? '') });
        } else visit(child, path, internal);
      }
    };
    visit(schema, '', false);
    const internal = leaves.filter((l) => l.internal).map((l) => l.path);
    expect(internal).toEqual(INTERNAL_LEAVES);
    for (const leaf of leaves.filter((l) => l.internal)) {
      expect(leaf.description, leaf.path).toMatch(/^Internal[.:]/u);
    }
    const isPublic = (path: string): boolean =>
      PUBLIC_OPTIONS.some((p) => path === p || path.startsWith(`${p}.`));
    for (const leaf of leaves) {
      expect(isPublic(leaf.path) !== leaf.internal, leaf.path).toBe(true);
    }
  });
});

describe('run.apiOnly (03-REQ-36, D-75)', () => {
  test('03-AC-28 the default is false, the option is public and a value other than a boolean is CONFIG_INVALID_TYPE', () => {
    expect(DEFAULT_CONFIG.run.apiOnly).toBe(false);
    expect(resolved({}).config.run.apiOnly).toBe(false);
    expect(resolved({ run: { apiOnly: true } }).config.run.apiOnly).toBe(true);
    expect(PUBLIC_OPTIONS).toContain('run.apiOnly');
    const schema = JSON.parse(
      readFileSync(join(import.meta.dirname, '../../../schemas/config.schema.json'), 'utf8'),
    ) as { properties: { run: { properties: Record<string, Record<string, unknown>> } } };
    const option = schema.properties.run.properties.apiOnly;
    expect(option).toMatchObject({ type: 'boolean', default: false });
    expect(option).not.toHaveProperty('x-internal');
    const list = issues({ run: { apiOnly: 'yes' } });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ code: 'CONFIG_INVALID_TYPE', path: 'run.apiOnly' });
  });
});

/** Leaves of the options of 03-REQ-33, in schema order. */
const INTERNAL_LEAVES = [
  ...['api', 'step'].flatMap((kind) =>
    ['min', 'max', 'medianFactor'].map((f) => `checks.slowShare.t.${kind}.${f}`),
  ),
  ...['errors', 'nonSuccess'].flatMap((rule) =>
    ['factor', 'add', 'min'].map((f) => `checks.${rule}.margin.${f}`),
  ),
  ...[
    'z',
    'minChangeFactor',
    'minChangeMs',
    'shrinkWeight',
    'frequentMinSamplesPerPass',
    'fallbackSpread',
    'approximateSpread',
    'confirmationPasses',
    'environmentWarnFactor',
    'lowSensitivityFactor',
    'lowSensitivityShare',
    'minSamples',
  ].map((name) => `thresholds.method.${name}`),
  'thresholds.hysteresis.relative',
  'thresholds.hysteresis.spread',
  'thresholds.hysteresis.ratio',
  'thresholds.loosenWarnRelative',
  'thresholds.workloadShift.factor',
  'advanced.maxSamplesPerKey',
  'advanced.seed',
];

/** The public options of 03-REQ-34 (objects stand for all their fields). */
const PUBLIC_OPTIONS = [
  '$schema',
  'run.env',
  'run.passes.thresholds',
  'run.confirm',
  'run.grep',
  'run.keepReporters',
  'run.overrideSlowMo',
  'run.apiOnly',
  'measure',
  'keys',
  'checks.time.median.enabled',
  'checks.time.median.limit.api',
  'checks.time.median.limit.step',
  'checks.time.percentile.level',
  'checks.errors.enabled',
  'checks.errors.statuses',
  'checks.errors.limit.api',
  'checks.errors.limit.step',
  'checks.nonSuccess.enabled',
  'checks.nonSuccess.limit.api',
  'gate.tolerance',
  'gate.defaultThresholds',
  'gate.maxFailedTestShare',
  'thresholds.preset',
  'thresholds.dir',
  'thresholds.filePrefix',
  'thresholds.update',
  'report',
];

function configSchema(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(import.meta.dirname, '../../../schemas/config.schema.json'), 'utf8'),
  ) as Record<string, unknown>;
}
