import { defineConfig } from '@playwright/test';
import type { PlaywrightTestConfig } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, expectTypeOf, test, vi } from 'vitest';
import { definePerfConfig, withPerf } from '../../../src/config/index.ts';
import * as configEntry from '../../../src/entries/config.ts';
import { ConfigError } from '../../../src/core/types/index.ts';
import { REGISTRY_KEY, getRegistered } from '../../../src/registry/index.ts';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { configDirectory, fileWorkers } from '../../../src/config/baseline-workers.ts';
import packageJson from '../../../package.json' with { type: 'json' };

const EMPTY: PlaywrightTestConfig = {};

function clearRegistry(): void {
  Reflect.deleteProperty(globalThis, REGISTRY_KEY);
  Reflect.deleteProperty(
    globalThis,
    Symbol.for('playwright-performance-regression.mainProcessSetup'),
  );
  Reflect.deleteProperty(
    globalThis,
    Symbol.for('playwright-performance-regression.thresholdsFiles'),
  );
}

const GOLDEN = join(import.meta.dirname, '../../golden/thresholds');
const goldenInput = (path: string): Record<string, unknown> =>
  (JSON.parse(readFileSync(join(GOLDEN, path), 'utf8')) as { input: Record<string, unknown> })
    .input;

/** A valid v4 file of `kind` with generated.workers, or with generated null. */
function v4File(kind: 'api' | 'step', workers: number | null): Record<string, unknown> {
  const generated = goldenInput('valid/generated-api-file.json');
  return workers === null
    ? { schemaVersion: 4, kind, generated: null, entries: {} }
    : {
        ...generated,
        kind,
        generated: { ...(generated.generated as object), workers },
        entries: {},
      };
}

function thrown(run: () => unknown): ConfigError {
  try {
    run();
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error('expected a ConfigError');
}

beforeEach(() => {
  clearRegistry();
  for (const name of [
    'PW_PERF_MODE',
    'PW_PERF_REPEAT',
    'PW_PERF_ENV',
    'PW_PERF_PRUNE',
    'PW_PERF_PASSES',
    'PW_PERF_PASS',
    'PW_PERF_BASELINE_WORKERS',
    'PW_PERF_THRESHOLDS_DIR',
    'CI',
  ]) {
    vi.stubEnv(name, undefined);
  }
  // As in a worker: the main-process setup of the environment mode is tested on its own below.
  vi.stubEnv('TEST_WORKER_INDEX', '0');
  vi.stubEnv('PW_PERF_RUN_ID', undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  clearRegistry();
});

describe('withPerf outside perf mode (P-02)', () => {
  test('01-AC-03 returns the same config object, does not validate and leaves the registry empty', () => {
    const config = { workers: 4, reporter: 'html' as const };
    // An invalid package config is not even looked at (01-REQ-08).
    expect(withPerf(config, { run: { passes: { thresholds: 0 } }, nope: 1 } as never)).toBe(config);
    expect(withPerf(config)).toBe(config);
    expect(config).toEqual({ workers: 4, reporter: 'html' });
    expect(getRegistered()).toBeUndefined();
    vi.stubEnv('PW_PERF_MODE', '');
    expect(withPerf(config)).toBe(config);
  });
});

describe('withPerf in perf mode', () => {
  beforeEach(() => {
    vi.stubEnv('PW_PERF_MODE', 'test');
  });

  test('returns a modified copy and registers the resolved config', () => {
    const config = defineConfig({
      workers: 4,
      projects: [
        { name: 'setup' },
        { name: 'chromium', dependencies: ['setup'] },
        { name: 'firefox', use: { browserName: 'firefox' } },
      ],
    });
    const result = withPerf(config, definePerfConfig({ run: { passes: { thresholds: 3 } } }));
    expect(result).not.toBe(config);
    expect(config.workers).toBe(4);
    // A worker without PW_PERF_BASELINE_WORKERS keeps the workers of the config (01-REQ-44).
    expect(result.workers).toBe(4);
    expect(result.projects?.map((p) => [p.name, p.repeatEach])).toEqual([
      ['setup', 1],
      ['chromium', 1],
      ['firefox', 1],
    ]);
    const reporter = result.reporter as [string][];
    expect(reporter[0]).toEqual(['dot']);
    expect(reporter[1]?.[0]).toMatch(/[\\/]reporter\.(?:c?js|ts)$/);

    const state = getRegistered();
    expect(state?.mode).toEqual({ mode: 'test' });
    expect(state?.measuredProjects).toEqual(['chromium', 'firefox']);
    expect(state?.packageVersion).toBe(packageJson.version);
    expect(state?.config.run.passes.thresholds).toBe(3);
    expect(state?.snapshot.run.passes).toEqual({ thresholds: 3 });
    expect(state?.runConditions).toEqual({
      overridden: [],
      removedReporters: [],
      replacedReporters: [],
    });
  });

  test('environment overrides win over the package config (01-REQ-29)', () => {
    vi.stubEnv('PW_PERF_MODE', 'thresholds');
    vi.stubEnv('PW_PERF_PASSES', '7');
    vi.stubEnv('PW_PERF_ENV', 'qa');
    const result = withPerf(EMPTY, { run: { passes: { thresholds: 4 }, env: 'staging' } });
    expect(result.repeatEach).toBe(1);
    expect(getRegistered()?.config.run).toMatchObject({ env: 'qa', passes: { thresholds: 7 } });
    expect(getRegistered()?.mode).toEqual({ mode: 'thresholds', passes: 7, env: 'qa' });
  });

  test('03-AC-16 PW_PERF_PASS=k/N of a later pass wins, so every pass has the same snapshot', () => {
    vi.stubEnv('PW_PERF_MODE', 'thresholds');
    vi.stubEnv('PW_PERF_PASSES', '7');
    vi.stubEnv('PW_PERF_PASS', '2/4');
    withPerf(EMPTY);
    expect(getRegistered()?.config.run.passes.thresholds).toBe(4);
  });

  test('04-REQ-76 PW_PERF_PASS=k/3 of a confirmation pass overrides no number of passes', () => {
    vi.stubEnv('PW_PERF_PASS', '2/3');
    withPerf(EMPTY, { run: { passes: { thresholds: 4 } } });
    expect(getRegistered()?.config.run.passes).toEqual({ thresholds: 4 });
  });

  test('every test runs once per pass and the dot reporter is used on CI', () => {
    vi.stubEnv('PW_PERF_MODE', 'thresholds');
    vi.stubEnv('CI', 'true');
    const result = withPerf(EMPTY);
    expect(result.repeatEach).toBe(1);
    expect(getRegistered()?.config.run.passes.thresholds).toBe(5);
    expect((result.reporter as [string][])[0]).toEqual(['dot']);
  });

  test('keeps resolveConfig warnings in the registry; slowMo is left to the reporter', () => {
    withPerf({ use: { launchOptions: { slowMo: 50 } } }, { thresholds: { method: { z: 4.5 } } });
    // CONFIG_SLOW_MO needs the projects of the run, which only the reporter knows (03-REQ-27).
    expect(getRegistered()?.warnings.map((w) => w.code)).toEqual(['CONFIG_INTERNAL_OPTION']);
  });

  test('03-AC-19 run.overrideSlowMo sets slowMo to 0 without a warning', () => {
    const result = withPerf(
      { use: { launchOptions: { slowMo: 50 } } },
      { run: { overrideSlowMo: true } },
    );
    expect(result.use?.launchOptions?.slowMo).toBe(0);
    expect(getRegistered()?.warnings).toEqual([]);
    expect(getRegistered()?.runConditions.overridden).toContain('slowMo');
  });

  test('03-AC-10 a plain object gives the same result as a defineConfig() object', () => {
    const plain: PlaywrightTestConfig = {
      testDir: 'e2e',
      retries: 2,
      reporter: [['list'], ['junit', { outputFile: 'j.xml' }]],
      use: { baseURL: 'http://localhost:3000', trace: 'on-first-retry' },
      projects: [{ name: 'setup' }, { name: 'chromium', dependencies: ['setup'] }],
    };
    const fromPlain = withPerf(structuredClone(plain));
    const plainState = getRegistered();
    clearRegistry();
    const fromDefine = withPerf(defineConfig(structuredClone(plain)));
    expect(fromDefine).toEqual(expect.objectContaining(fromPlain));
    expect(getRegistered()).toEqual(plainState);
  });

  test('throws ConfigError with MODE_INVALID_VALUE for invalid mode variables (01-REQ-27)', () => {
    vi.stubEnv('PW_PERF_MODE', 'perf');
    vi.stubEnv('PW_PERF_REPEAT', 'many');
    const error = thrown(() => withPerf(EMPTY));
    expect(error.issues.map((i) => i.code)).toEqual(['MODE_INVALID_VALUE', 'MODE_INVALID_VALUE']);
    expect(error.message).toContain(
      '  - PW_PERF_MODE: expected "test", "thresholds" or "check", got "perf"',
    );
    expect(getRegistered()).toBeUndefined();
  });

  test('throws ConfigError listing every package config problem before tests start', () => {
    const error = thrown(() =>
      withPerf(EMPTY, { gate: { tolerance: '5' }, measure: { exclud: [] } } as never),
    );
    expect(error.issues.map((i) => i.code)).toEqual([
      'CONFIG_INVALID_VALUE',
      'CONFIG_UNKNOWN_OPTION',
    ]);
    expect(
      error.message.startsWith(
        'playwright-performance-regression: invalid configuration (2 problems)',
      ),
    ).toBe(true);
    expect(getRegistered()).toBeUndefined();
  });

  test('03-AC-11 run.projects is an unknown option (03-REQ-11, D-44)', () => {
    const error = thrown(() =>
      withPerf({ projects: [{ name: 'a' }] }, { run: { projects: ['a'] } } as never),
    );
    expect(error.issues[0]).toMatchObject({ code: 'CONFIG_UNKNOWN_OPTION', path: 'run.projects' });
  });

  test('a passes override above the maximum is a mode error', () => {
    vi.stubEnv('PW_PERF_MODE', 'thresholds');
    vi.stubEnv('PW_PERF_PASSES', '1001');
    expect(thrown(() => withPerf(EMPTY)).issues[0]?.code).toBe('MODE_INVALID_VALUE');
  });
});

describe('the config entry point', () => {
  test('exports withPerf and definePerfConfig with the config type kept', () => {
    expect(configEntry.withPerf).toBe(withPerf);
    expect(configEntry.definePerfConfig({ run: { passes: { thresholds: 3 } } })).toEqual({
      run: { passes: { thresholds: 3 } },
    });
    const typed = defineConfig<{ account: string }>({ use: { account: 'a' } });
    expectTypeOf(withPerf(typed)).toEqualTypeOf(typed);
  });
});

describe('main process of the environment mode (04-REQ-60, 04-REQ-61)', () => {
  const argv = process.argv;
  beforeEach(() => {
    vi.stubEnv('PW_PERF_MODE', 'test');
    vi.stubEnv('TEST_WORKER_INDEX', undefined);
  });
  afterEach(() => {
    process.argv = argv;
  });

  test('03-AC-21 the registry tells whether the package config was passed', () => {
    process.argv = ['node', 'playwright', 'test'];
    withPerf(EMPTY);
    expect(getRegistered()?.perfConfigPassed).toBe(false);
    clearRegistry();
    withPerf(EMPTY, {});
    expect(getRegistered()?.perfConfigPassed).toBe(true);
  });

  test('04-AC-40 sets PW_PERF_RUN_ID for the workers once, and not in a worker', () => {
    process.argv = ['node', 'playwright', 'test'];
    withPerf(EMPTY);
    const runId = process.env.PW_PERF_RUN_ID;
    expect(runId).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-[0-9a-f]{4}$/u);
    expect(getRegistered()?.mode.runId).toBe(runId);
    withPerf(EMPTY);
    expect(process.env.PW_PERF_RUN_ID).toBe(runId);

    clearRegistry();
    vi.stubEnv('PW_PERF_RUN_ID', undefined);
    vi.stubEnv('TEST_WORKER_INDEX', '0');
    withPerf(EMPTY);
    expect(process.env.PW_PERF_RUN_ID).toBeUndefined();
  });

  test('04-AC-40 RUN_REPORTER_FLAG throws in test and thresholds, warns on stderr in a check', () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      process.argv = ['node', 'playwright', 'test', '--reporter=junit', '--ui'];
      for (const mode of ['test', 'thresholds']) {
        vi.stubEnv('PW_PERF_MODE', mode);
        expect(() => withPerf(EMPTY), mode).toThrow(ConfigError);
        expect(() => withPerf(EMPTY), mode).toThrow(/RUN_REPORTER_FLAG|--reporter replaces/u);
        expect(getRegistered(), mode).toBeUndefined();
      }

      vi.stubEnv('PW_PERF_MODE', 'check');
      withPerf(EMPTY);
      const text = write.mock.calls.map((c) => String(c[0])).join('');
      expect(text).toContain('RUN_REPORTER_FLAG');
      expect(text).toContain('RUN_UNSUPPORTED_FLAG');
      expect(getRegistered()?.warnings.map((w) => w.code)).toEqual(['RUN_UNSUPPORTED_FLAG']);

      clearRegistry();
      write.mockClear();
      vi.stubEnv('PW_PERF_MODE', 'test');
      process.argv = [
        'node',
        'playwright',
        'test',
        '--reporter',
        'line,playwright-performance-regression/reporter',
      ];
      withPerf(EMPTY);
      expect(write.mock.calls.map((c) => String(c[0])).join('')).not.toContain('RUN_REPORTER_FLAG');
    } finally {
      write.mockRestore();
    }
  });
});

describe('workers from the baseline (01-REQ-44, D-61)', () => {
  const argv = process.argv;
  let dir: string;
  const write = (name: string, value: unknown): void => {
    writeFileSync(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const v4 = (workers: number | null, kind: 'api' | 'step' = 'api'): unknown =>
    v4File(kind, workers);
  const CONFIG = { workers: 6 };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pw-perf-workers-'));
    vi.stubEnv('PW_PERF_MODE', 'test');
    vi.stubEnv('TEST_WORKER_INDEX', undefined);
    vi.stubEnv('PW_PERF_THRESHOLDS_DIR', dir);
    process.argv = ['node', 'playwright', 'test'];
  });
  afterEach(() => {
    process.argv = argv;
    rmSync(dir, { recursive: true, force: true });
  });

  test('01-AC-09 the api file gives the workers and PW_PERF_BASELINE_WORKERS', () => {
    write('pw-perf-thresholds.json', v4(3));
    write('pw-perf-thresholds.steps.json', v4(4, 'step'));
    expect(withPerf(CONFIG, { measure: { steps: true } }).workers).toBe(
      Math.min(3, availableParallelism()),
    );
    expect(process.env.PW_PERF_BASELINE_WORKERS).toBe('3');
    expect(getRegistered()?.workers).toMatchObject({ baseline: 3, legacy: false });
    expect(getRegistered()?.mode.baselineWorkers).toBe(3);
  });

  test('01-AC-09 only the step file; more workers than CPU cores are capped', () => {
    write('pw-perf-thresholds.steps.json', v4(4000, 'step'));
    expect(withPerf(CONFIG, { measure: { steps: true } }).workers).toBe(availableParallelism());
    expect(getRegistered()?.workers?.cores).toBe(availableParallelism());
  });

  test('01-AC-09 no file, invalid JSON (in a check) or generated null keep the config workers, without a message', () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      for (const [mode, content] of [
        ['test', null],
        ['check', '{'],
        ['test', v4(null)],
      ] as const) {
        vi.stubEnv('PW_PERF_MODE', mode);
        clearRegistry();
        vi.stubEnv('PW_PERF_BASELINE_WORKERS', undefined);
        rmSync(join(dir, 'pw-perf-thresholds.json'), { force: true });
        if (content !== null) write('pw-perf-thresholds.json', content);
        expect(withPerf(CONFIG).workers).toBe(6);
        expect(process.env.PW_PERF_BASELINE_WORKERS).toBe('none');
        expect(getRegistered()?.runConditions.overridden).not.toContain('workers');
      }
      expect(stderr).not.toHaveBeenCalled();
    } finally {
      stderr.mockRestore();
    }
  });

  test('01-AC-09 a 1.x file with entries gives 1 worker (D-62)', () => {
    write('pw-perf-thresholds.json', readFileSync(join(GOLDEN, 'v3/f3-1.1.x-api.json'), 'utf8'));
    expect(withPerf(CONFIG).workers).toBe(1);
    expect(getRegistered()?.workers).toMatchObject({ baseline: 1, legacy: true });
    expect(getRegistered()?.runConditions.overridden).toContain('workers');
  });

  test('01-AC-09 -c e2e/playwright.config.ts reads the files of e2e/<thresholds.dir>', () => {
    vi.stubEnv('PW_PERF_THRESHOLDS_DIR', undefined);
    mkdirSync(join(dir, 'e2e', 'perf'), { recursive: true });
    writeFileSync(join(dir, 'e2e', 'perf', 'pw-perf-thresholds.json'), JSON.stringify(v4(2)));
    process.argv = ['node', 'playwright', 'test', '-c', join(dir, 'e2e', 'playwright.config.ts')];
    expect(withPerf(CONFIG, { thresholds: { dir: 'perf' } }).workers).toBe(
      Math.min(2, availableParallelism()),
    );
    expect(
      configDirectory({
        cwd: dir,
        argv: ['n', 'p', 'test', '--config=e2e'],
        isDirectory: () => true,
      }),
    ).toBe(join(dir, 'e2e'));
  });

  test('01-AC-09 a thresholds run reads no file and keeps the workers', () => {
    vi.stubEnv('PW_PERF_MODE', 'thresholds');
    write('pw-perf-thresholds.json', v4(3));
    expect(withPerf(CONFIG).workers).toBe(6);
    expect(process.env.PW_PERF_BASELINE_WORKERS).toBeUndefined();
    expect(getRegistered()?.workers).toBeUndefined();
  });

  test('01-AC-09 a set PW_PERF_BASELINE_WORKERS and a worker read no file', () => {
    write('pw-perf-thresholds.json', v4(7));
    vi.stubEnv('PW_PERF_BASELINE_WORKERS', '1');
    expect(withPerf(CONFIG).workers).toBe(1);
    clearRegistry();
    vi.stubEnv('PW_PERF_BASELINE_WORKERS', undefined);
    vi.stubEnv('TEST_WORKER_INDEX', '0');
    expect(withPerf(CONFIG).workers).toBe(6);
    expect(process.env.PW_PERF_BASELINE_WORKERS).toBeUndefined();
  });

  test('01-AC-09 PW_PERF_BASELINE_WORKERS=x is MODE_INVALID_VALUE', () => {
    vi.stubEnv('PW_PERF_BASELINE_WORKERS', 'x');
    expect(thrown(() => withPerf(CONFIG)).issues[0]?.code).toBe('MODE_INVALID_VALUE');
  });

  test('01-AC-09 fileWorkers reads generated.workers without the schema', () => {
    expect(fileWorkers(JSON.stringify(v4(3)))).toEqual({ workers: 3, legacy: false });
    expect(fileWorkers(JSON.stringify({ generated: { workers: 0 } }))).toBeNull();
    expect(fileWorkers(JSON.stringify({ schemaVersion: 2, entries: {} }))).toBeNull();
    expect(fileWorkers('[')).toBeNull();
  });
});

describe('thresholds files checked before the tests (01-REQ-45, D-73)', () => {
  const argv = process.argv;
  let dir: string;
  const write = (name: string, value: unknown): void => {
    writeFileSync(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const API = 'pw-perf-thresholds.json';
  const STEP = 'pw-perf-thresholds.steps.json';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pw-perf-check-'));
    vi.stubEnv('PW_PERF_MODE', 'test');
    vi.stubEnv('TEST_WORKER_INDEX', undefined);
    process.argv = ['node', 'playwright', 'test', '-c', join(dir, 'playwright.config.ts')];
  });
  afterEach(() => {
    process.argv = argv;
    rmSync(dir, { recursive: true, force: true });
  });
  const codes = (error: ConfigError): string[] => error.issues.map((issue) => issue.code);

  test('01-AC-10 a file of a newer package stops the run before the tests', () => {
    write(API, { ...v4File('api', 3), schemaVersion: 99 });
    const error = thrown(() => withPerf({}));
    expect(codes(error)).toEqual(['SCHEMA_VERSION_TOO_NEW']);
    const lines = error.message.split('\n');
    expect(lines[0]).toBe(
      'playwright-performance-regression: invalid thresholds file (1 problem); no test was run',
    );
    expect(lines[1]).toMatch(/^ {2}- pw-perf-thresholds\.json: /u);
    expect(lines[2]).toBe(
      '    The file was written by a newer version of the package; update the package to read it.',
    );
    expect(lines[3]).toMatch(/^ {4}Docs: .*troubleshooting\.md#schema_version_too_new$/u);
    expect(lines).toHaveLength(4);
    expect(getRegistered()).toBeUndefined();
  });

  test('01-AC-10 each kind of invalid file gives its code', () => {
    const cases: [string, unknown, string][] = [
      [API, '{', 'SCHEMA_INVALID_JSON'],
      [API, { kind: 'api', generated: null, entries: {} }, 'SCHEMA_VERSION_MISSING'],
      [
        API,
        {
          schemaVersion: 4,
          kind: 'api',
          generated: null,
          entries: { 'GET /a': { maxMedian: 'x' } },
        },
        'SCHEMA_VALIDATION_FAILED',
      ],
      [STEP, v4File('api', null), 'THRESHOLDS_KIND_MISMATCH'],
    ];
    for (const [name, content, code] of cases) {
      clearRegistry();
      rmSync(join(dir, API), { force: true });
      rmSync(join(dir, STEP), { force: true });
      write(name, content);
      expect(codes(thrown(() => withPerf({}, { measure: { steps: true } })))).toEqual([code]);
    }
  });

  test('01-AC-10 two invalid files give one error with two problems', () => {
    write(API, '{');
    write(STEP, { ...v4File('step', null), schemaVersion: 99 });
    const error = thrown(() => withPerf({}, { measure: { steps: true } }));
    expect(codes(error)).toEqual(['SCHEMA_INVALID_JSON', 'SCHEMA_VERSION_TOO_NEW']);
    expect(error.message.split('\n')[0]).toBe(
      'playwright-performance-regression: invalid thresholds files (2 problems); no test was run',
    );
  });

  test('01-AC-10 files that are not read give no error', () => {
    // The step file while steps are off, and the file without the label of the environment.
    write(STEP, '{');
    write(API, '{');
    vi.stubEnv('PW_PERF_ENV', 'qa');
    expect(() => withPerf({})).not.toThrow();
    expect(getRegistered()?.thresholds?.files.api).toMatchObject({
      status: 'missing',
      path: 'pw-perf-thresholds.qa.json',
      envlessFileExists: true,
    });
    expect(getRegistered()?.thresholds?.files.step.status).toBe('missing');
  });

  test('01-AC-10 no file, an empty v4 file and a 1.x file run; the registry has their state', () => {
    expect(() => withPerf({})).not.toThrow();
    expect(getRegistered()?.thresholds).toEqual({
      configDir: dir,
      files: {
        api: { status: 'missing', kind: 'api', path: API, envlessFileExists: false },
        step: { status: 'missing', kind: 'step', path: STEP, envlessFileExists: false },
      },
    });

    clearRegistry();
    vi.stubEnv('PW_PERF_BASELINE_WORKERS', undefined);
    write(API, v4File('api', null));
    withPerf({});
    expect(getRegistered()?.thresholds?.files.api).toMatchObject({ status: 'loaded', path: API });

    clearRegistry();
    vi.stubEnv('PW_PERF_BASELINE_WORKERS', undefined);
    write(API, readFileSync(join(GOLDEN, 'v3/f3-1.1.x-api.json'), 'utf8'));
    withPerf({});
    const api = getRegistered()?.thresholds?.files.api;
    expect(api).toMatchObject({ status: 'loaded', migratedFrom: 3 });
    expect(api?.status === 'loaded' ? api.legacy : undefined).toBeDefined();
  });

  test('01-AC-10 a thresholds run checks the files too', () => {
    vi.stubEnv('PW_PERF_MODE', 'thresholds');
    write(API, { ...v4File('api', 3), schemaVersion: 99 });
    expect(codes(thrown(() => withPerf({})))).toEqual(['SCHEMA_VERSION_TOO_NEW']);
  });

  test('01-AC-10 a check, passes 2…N and workers do not check the files', () => {
    write(API, '{');
    for (const env of [
      { PW_PERF_MODE: 'check' },
      { PW_PERF_PASS: '2/3', PW_PERF_BASELINE_WORKERS: 'none' },
      { TEST_WORKER_INDEX: '0', PW_PERF_BASELINE_WORKERS: 'none' },
    ]) {
      clearRegistry();
      vi.stubEnv('PW_PERF_MODE', 'test');
      vi.stubEnv('PW_PERF_PASS', undefined);
      vi.stubEnv('PW_PERF_BASELINE_WORKERS', undefined);
      vi.stubEnv('TEST_WORKER_INDEX', undefined);
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      expect(() => withPerf({})).not.toThrow();
      expect(getRegistered()?.thresholds).toBeUndefined();
    }
  });

  test('01-AC-10 a second withPerf() in the process does not read the files again', () => {
    write(API, v4File('api', null));
    withPerf({});
    const first = getRegistered()?.thresholds;
    rmSync(join(dir, API));
    withPerf({});
    expect(getRegistered()?.thresholds).toBe(first);
    expect(first?.files.api.status).toBe('loaded');
  });
});
