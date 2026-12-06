// Workers of perf mode (01-REQ-44, 04-REQ-77, D-61, D-75, ADR-0017, ADR-0021): the number forced
// by the package and the number of the baseline. With the check of
// the thresholds files (01-REQ-45) the only I/O of withPerf() (01-REQ-09): in the main process of
// a test or a check it reads generated.workers of the thresholds files once, and passes the result to the workers and to passes 2…N in
// PW_PERF_BASELINE_WORKERS, so they read nothing and compute the same config.
import { readFileSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, isAbsolute, resolve } from 'node:path';
import { thresholdsFileName } from '../core/thresholds/file-name.ts';
import { configArgument, testArgsFromArgv } from '../mode/index.ts';
import type { Kind } from '../core/types/index.ts';

/**
 * A workers value resolved like Playwright does (01-REQ-44, 04-REQ-77, 04-REQ-80): an integer
 * >= 1 (also as text, from --workers), a percentage 'N%' of the CPU cores rounded down with a
 * minimum of 1; null for any other value (Playwright reports it itself).
 */
export function resolveWorkers(value: unknown, cores: number): number | null {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 1 ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (/^[0-9]+$/u.test(text)) {
    const n = Number(text);
    return n >= 1 ? n : null;
  }
  const percent = /^([0-9]+(?:\.[0-9]+)?)%$/u.exec(text);
  if (percent === null) return null;
  return Math.max(1, Math.floor((cores * Number(percent[1])) / 100));
}

/**
 * W_c (01-REQ-44): workers of the Playwright config; without a valid value half of the CPU cores
 * rounded down, at least 1, like Playwright.
 */
export function configuredWorkers(value: unknown, cores: number): number {
  return resolveWorkers(value, cores) ?? Math.max(1, Math.floor(cores / 2));
}

/**
 * W_f (04-REQ-77, D-75): the number of workers perf mode forces without a baseline and in a
 * thresholds run: 1 for a run with browser tests (any run without run.apiOnly), min(W_c, R) for
 * API-only tests.
 */
export function forcedWorkers(apiOnly: boolean, configured: number, cores: number): number {
  return apiOnly ? Math.max(1, Math.min(configured, cores)) : 1;
}

/** Where the thresholds files of the run are (09-REQ-01). */
export interface BaselineFiles {
  /** thresholds.dir, or PW_PERF_THRESHOLDS_DIR. */
  dir: string;
  filePrefix: string;
  env: string | null;
  api: boolean;
  steps: boolean;
}

export interface BaselineIo {
  readFile: (path: string) => string;
  isDirectory: (path: string) => boolean;
  cwd: string;
  argv: readonly string[];
}

/** The I/O of this process; `readFile` defaults to readFileSync and throws without a file. */
export function nodeBaselineIo(readFile?: (path: string) => string): BaselineIo {
  return {
    readFile: readFile ?? ((path) => readFileSync(path, 'utf8')),
    isDirectory: (path) => statSync(path).isDirectory(),
    cwd: process.cwd(),
    argv: process.argv,
  };
}

/** CPU cores of this machine (R in 01-REQ-44). */
export function cpuCores(): number {
  return availableParallelism();
}

/**
 * Directory of the Playwright config, the base of a relative thresholds.dir: the directory of
 * -c/--config (a file → its directory, a directory → itself), else the working directory, where
 * Playwright looks for playwright.config.* (01-REQ-44).
 */
export function configDirectory(io: Pick<BaselineIo, 'isDirectory' | 'cwd' | 'argv'>): string {
  const arg = configArgument(testArgsFromArgv(io.argv));
  if (arg === null) return io.cwd;
  const path = resolve(io.cwd, arg);
  try {
    return io.isDirectory(path) ? path : dirname(path);
  } catch {
    return dirname(path);
  }
}

/**
 * Workers of the thresholds run in one file text: generated.workers (an integer >= 1), 1 for a
 * 1.x file (schemaVersion 1–3) with entries (D-62), else null. Not validated against the schema;
 * the reporter reports the state of the file (09-REQ-02).
 */
export function fileWorkers(text: string): { workers: number; legacy: boolean } | null {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof document !== 'object' || document === null) return null;
  const file = document as { schemaVersion?: unknown; entries?: unknown; generated?: unknown };
  const version = file.schemaVersion;
  if (typeof version === 'number' && Number.isInteger(version) && version >= 1 && version <= 3) {
    const entries = file.entries;
    const any = typeof entries === 'object' && entries !== null && Object.keys(entries).length > 0;
    return any ? { workers: 1, legacy: true } : null;
  }
  const generated = file.generated;
  if (typeof generated !== 'object' || generated === null) return null;
  const workers = (generated as { workers?: unknown }).workers;
  return typeof workers === 'number' && Number.isInteger(workers) && workers >= 1
    ? { workers, legacy: false }
    : null;
}

/** W_b from the thresholds files (01-REQ-44): the api file, else the step file; null without. */
export function readBaselineWorkers(
  files: BaselineFiles,
  io: BaselineIo = nodeBaselineIo(),
): { workers: number; legacy: boolean } | null {
  const base = isAbsolute(files.dir) ? files.dir : resolve(configDirectory(io), files.dir);
  const kinds: Kind[] = [
    ...(files.api ? (['api'] as const) : []),
    ...(files.steps ? (['step'] as const) : []),
  ];
  for (const kind of kinds) {
    let text: string;
    try {
      text = io.readFile(resolve(base, thresholdsFileName(files.filePrefix, kind, files.env)));
    } catch {
      continue;
    }
    const workers = fileWorkers(text);
    if (workers !== null) return workers;
  }
  return null;
}
