// withPerf(): the Playwright config wrapper (01, chapter 4.4; ADR-0002, ADR-0006, ADR-0007).
import type { PlaywrightTestConfig } from '@playwright/test';
import { resolveConfig } from '../core/config/index.ts';
import type { PerfConfigInput, ResolvedConfig } from '../core/config/index.ts';
import { docsUrl } from '../core/describe/issues.ts';
import { ConfigError } from '../core/types/index.ts';
import { PACKAGE_NAME } from '../core/types/index.ts';
import type { Issue } from '../core/types/index.ts';
import {
  BASELINE_WORKERS_ENV,
  RUN_ID_ENV,
  argvWarnings,
  generateRunId,
  passesOverride,
  readModeState,
} from '../mode/index.ts';
import type { PerfModeState } from '../mode/index.ts';
import { setRegistered } from '../registry/index.ts';
import type { RegisteredThresholds } from '../registry/index.ts';
import { cachedThresholdsIo } from '../io/thresholds.ts';
import type { SyncThresholdsIo } from '../io/thresholds.ts';
import {
  configDirectory,
  cpuCores,
  nodeBaselineIo,
  readBaselineWorkers,
} from './baseline-workers.ts';
import type { BaselineFiles, BaselineWorkers } from './baseline-workers.ts';
import {
  checksThresholdsFiles,
  invalidThresholdsIssues,
  readThresholdsFiles,
} from './thresholds-files.ts';
import { reporterEntryPath } from './reporter-path.ts';
import { planPerfRun } from './run-conditions.ts';
import { version } from '../../package.json';

const docs = (code: string): string | null => docsUrl(code, version);

/** The configuration error with a link to the docs of every code (09-REQ-61). */
function invalid(issues: ConfigError['issues']): ConfigError {
  return new ConfigError(issues, docs);
}

/**
 * Wraps the Playwright config. Outside perf mode it returns `config` itself and does nothing
 * else (01-REQ-08, P-02). In perf mode it resolves the package config, registers it for the
 * reporter and the fixtures of this process and returns a copy of `config` with the run
 * conditions of perf mode; invalid config or mode variables throw ConfigError before any test
 * runs. The returned config depends only on the arguments and the environment, so it is the same
 * in the main process and in the workers (01-REQ-09). Only in the main process it sets
 * PW_PERF_RUN_ID for the workers and warns about arguments (04-REQ-60, 04-REQ-61); in the first
 * pass of a test or a thresholds run it also checks the thresholds files (01-REQ-45).
 */
export function withPerf<T extends PlaywrightTestConfig>(
  config: T,
  perfConfig?: PerfConfigInput,
): T {
  const first = readModeState(process.env);
  if (!first.ok) throw invalid(first.issues);
  if (first.value === null) return config;
  const argvIssues = mainProcessSetup(first.value.mode);
  const mode = readModeState(process.env);
  if (!mode.ok || mode.value === null) throw new Error('withPerf: the mode state changed');
  const state = mode.value;

  // A check has one pass; the config is resolved as for a measurement run (04-REQ-48).
  const resolved = resolveConfig(perfConfig, {
    mode: state.mode === 'check' ? 'test' : state.mode,
    ...passesOverride(state),
    ...(state.confirm === undefined ? {} : { confirm: state.confirm }),
    ...(state.env === undefined ? {} : { env: state.env }),
    ...(state.thresholdsDir === undefined ? {} : { thresholdsDir: state.thresholdsDir }),
  });
  if (!resolved.ok) throw invalid(resolved.issues);
  const { config: perf, snapshot, warnings } = resolved.value;
  // One reading of every thresholds file for the check and the workers (01-REQ-45, 01-REQ-44).
  const io = cachedThresholdsIo();
  const thresholds = thresholdsBeforeTests(state, perf, io);
  const workers = baselineWorkers(state, perf, io);

  const plan = planPerfRun(config, {
    keepReporters: perf.run.keepReporters,
    grep: perf.run.grep,
    overrideSlowMo: perf.run.overrideSlowMo,
    reporterPath: reporterEntryPath(),
    workers: workers?.workers ?? null,
  });
  if (!plan.ok) throw invalid(plan.issues);

  setRegistered({
    config: perf,
    snapshot,
    mode: state,
    packageVersion: version,
    measuredProjects: plan.value.measuredProjects,
    runConditions: plan.value.runConditions,
    warnings: [...warnings, ...argvIssues],
    perfConfigPassed: perfConfig !== undefined,
    ...(workers === null ? {} : { workers }),
    ...(thresholds === null ? {} : { thresholds }),
  });
  return plan.value.config;
}

/** Where the thresholds files of the run are (09-REQ-01). */
function thresholdsFiles(perf: ResolvedConfig): BaselineFiles {
  return {
    dir: perf.thresholds.dir,
    filePrefix: perf.thresholds.filePrefix,
    env: perf.run.env,
    api: perf.measure.api,
    steps: perf.measure.steps.enabled,
  };
}

/**
 * The thresholds files checked before the tests (01-REQ-45): an invalid file throws a ConfigError,
 * so no test runs. Null where the files are not checked (a check, workers, passes 2…N).
 */
function thresholdsBeforeTests(
  state: PerfModeState,
  perf: ResolvedConfig,
  io: SyncThresholdsIo,
): RegisteredThresholds | null {
  if (!checksThresholdsFiles(state, process.env)) return null;
  const read = readThresholdsFiles(thresholdsFiles(perf), configDirectory(nodeBaselineIo()), io);
  const issues = invalidThresholdsIssues(read.files);
  if (issues.length > 0) throw new ConfigError(issues, docs, 'thresholds');
  return read;
}

/**
 * Workers of a test or a check from the baseline (01-REQ-44, D-61): min(W_b, R). The main process
 * reads W_b from the thresholds files once and sets PW_PERF_BASELINE_WORKERS (a number or none) for
 * the workers and passes 2…N, which only read the variable. Null in a thresholds run (04-REQ-77).
 * Updates `state` with the value, so the registered mode state carries it.
 */
function baselineWorkers(
  state: PerfModeState,
  perf: ResolvedConfig,
  io: SyncThresholdsIo,
): BaselineWorkers | null {
  if (state.mode === 'thresholds') return null;
  let baseline: number | null;
  let legacy = false;
  if (state.baselineWorkers !== undefined) {
    baseline = state.baselineWorkers === 'none' ? null : state.baselineWorkers;
  } else if (process.env.TEST_WORKER_INDEX !== undefined) {
    // A worker without the variable (it did not reach the worker): the config stays.
    baseline = null;
  } else {
    const read = readBaselineWorkers(
      thresholdsFiles(perf),
      nodeBaselineIo((path) => {
        const text = io.readText(path);
        if (text === null) throw new Error(`${path}: no file`);
        return text;
      }),
    );
    baseline = read?.workers ?? null;
    legacy = read?.legacy ?? false;
    process.env[BASELINE_WORKERS_ENV] = baseline === null ? 'none' : String(baseline);
    state.baselineWorkers = baseline ?? 'none';
  }
  const cores = cpuCores();
  return {
    baseline,
    cores,
    workers: baseline === null ? null : Math.min(baseline, cores),
    legacy,
  };
}

/** Set once per process: the config may be loaded more than once in the main process. */
const SETUP_DONE = Symbol.for('playwright-performance-regression.mainProcessSetup');

/**
 * Main process (04-REQ-60, 04-REQ-61): a run id for the workers and the argument warnings on
 * stderr. Returns the warnings that also go to the report. RUN_REPORTER_FLAG throws a ConfigError
 * in test and thresholds: such a run would measure nothing and still end green. Workers
 * (TEST_WORKER_INDEX set) do nothing.
 */
function mainProcessSetup(mode: PerfModeState['mode']): Issue[] {
  if (process.env.TEST_WORKER_INDEX !== undefined) return [];
  const store = globalThis as Record<symbol, Issue[] | undefined>;
  const done = store[SETUP_DONE];
  if (done !== undefined) return done;
  if ((process.env[RUN_ID_ENV] ?? '') === '') {
    process.env[RUN_ID_ENV] = generateRunId(new Date(), Math.random);
  }
  const found = argvWarnings(process.argv, PACKAGE_NAME, mode);
  if (found.reporter !== null && mode !== 'check') throw invalid([found.reporter]);
  const report: Issue[] = [];
  for (const issue of [found.reporter, found.unsupported]) {
    if (issue === null) continue;
    process.stderr.write(
      `${PACKAGE_NAME}: warning ${issue.code}: ${issue.message}\n  Hint: ${issue.hint}\n  Docs: ${docs(issue.code)}\n`,
    );
  }
  if (found.unsupported !== null) report.push(found.unsupported);
  store[SETUP_DONE] = report;
  return report;
}
