// Thresholds files checked before the tests (01-REQ-45, D-73, ADR-0019). In the main process of
// the first pass of a test or a thresholds run, withPerf() reads the thresholds files with the
// reporter's own logic (io/thresholds) and stops the run with a ConfigError before any test when
// a file is invalid. The result goes to the registry, so the reporter does not read them again.
import type { LoadedThresholds } from '../core/evaluate/index.ts';
import { schemaIssueToIssue } from '../core/schema/index.ts';
import { KINDS } from '../core/types/index.ts';
import type { Issue } from '../core/types/index.ts';
import { loadThresholdsSync } from '../io/thresholds.ts';
import type { SyncThresholdsIo } from '../io/thresholds.ts';
import type { PerfModeState } from '../mode/index.ts';
import type { RegisteredThresholds } from '../registry/index.ts';
import type { BaselineFiles } from './baseline-workers.ts';

/**
 * Whether this process checks the thresholds files (01-REQ-45): test (also a shard) and
 * thresholds runs, in the main process (no TEST_WORKER_INDEX) of the first pass (no PW_PERF_PASS).
 * Not in a check, in workers or in passes 2…N.
 */
export function checksThresholdsFiles(
  state: PerfModeState,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  if (state.mode !== 'test' && state.mode !== 'thresholds') return false;
  return env.TEST_WORKER_INDEX === undefined && state.pass === undefined;
}

/** Results by location: the config may be loaded more than once in the main process. */
const CACHE = Symbol.for('playwright-performance-regression.thresholdsFiles');

function cache(): Map<string, RegisteredThresholds> {
  const store = globalThis as Record<symbol, Map<string, RegisteredThresholds> | undefined>;
  let map = store[CACHE];
  if (map === undefined) {
    map = new Map();
    store[CACHE] = map;
  }
  return map;
}

/** Problems of the invalid files of `files`, api first (02, chapter 10). */
export function invalidThresholdsIssues(files: LoadedThresholds): Issue[] {
  return KINDS.flatMap((kind) => {
    const file = files[kind];
    return file.status === 'invalid' ? file.issues.map(schemaIssueToIssue) : [];
  });
}

/**
 * Reads the thresholds files of the run once per process (01-REQ-45). Paths of the result are
 * relative to `configDir`, as the reporter's.
 */
export function readThresholdsFiles(
  files: BaselineFiles,
  configDir: string,
  io: SyncThresholdsIo,
): RegisteredThresholds {
  const location = {
    configDir,
    dir: files.dir,
    filePrefix: files.filePrefix,
    env: files.env,
    steps: files.steps,
    api: files.api,
  };
  const key = JSON.stringify(location);
  const known = cache().get(key);
  if (known !== undefined) return known;
  const result = { configDir, files: loadThresholdsSync(location, io) };
  cache().set(key, result);
  return result;
}
