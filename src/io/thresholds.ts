// Locating and reading the thresholds files of a run (09-REQ-01 – 09-REQ-03; 02, chapter 8.1).
// The reporter reads them (10, chapter 3); since 2.0.0 withPerf() reads them before the tests with
// the same logic (01-REQ-45).
import type { LoadedThresholds, LoadedThresholdsFile } from '../core/evaluate/index.ts';
import { parseThresholdsFile } from '../core/schema/index.ts';
import { thresholdsFileName } from '../core/thresholds/index.ts';
import { KINDS } from '../core/types/index.ts';
import type { Kind } from '../core/types/index.ts';
import {
  fileExists,
  fileExistsSync,
  readExistingTextFileSync,
  readTextFile,
  relativeSlashPath,
  resolvePath,
} from './files.ts';

export interface ThresholdsLocation {
  /** Absolute directory of the Playwright config file; base of thresholds.dir (01-REQ-21). */
  configDir: string;
  /** thresholds.dir of the config. */
  dir: string;
  /** thresholds.filePrefix of the config. */
  filePrefix: string;
  /** Environment label of the run, or null. */
  env: string | null;
  /** measure.steps.enabled: the step file is read only when steps are measured (09-REQ-31). */
  steps: boolean;
  /** measure.api (default true): the api file is read only when requests are measured (09-REQ-35). */
  api?: boolean;
}

export { thresholdsFileName };

/** Absolute paths of the thresholds files of every kind for the label of the run. */
export function thresholdsFilePaths(location: ThresholdsLocation): Record<Kind, string> {
  const dir = resolvePath(location.configDir, location.dir);
  const path = (kind: Kind): string =>
    resolvePath(dir, thresholdsFileName(location.filePrefix, kind, location.env));
  return Object.fromEntries(KINDS.map((kind) => [kind, path(kind)])) as Record<Kind, string>;
}

function kindOff(location: ThresholdsLocation, kind: Kind): boolean {
  return kind === 'step' ? !location.steps : location.api === false;
}

/** Absolute path of the file of `kind` without the environment label, or null without a label. */
function envlessPath(location: ThresholdsLocation, kind: Kind): string | null {
  if (location.env === null) return null;
  return resolvePath(
    resolvePath(location.configDir, location.dir),
    thresholdsFileName(location.filePrefix, kind, null),
  );
}

/**
 * The state of one thresholds file from what reading it gave (09-REQ-02): the one logic of the
 * reporter and of withPerf(), so both always agree (01-REQ-45).
 */
function fileState(
  location: ThresholdsLocation,
  kind: Kind,
  read: { text: string } | { text: null; envlessFileExists: boolean } | { error: unknown },
): LoadedThresholdsFile {
  const path = relativeSlashPath(location.configDir, thresholdsFilePaths(location)[kind]);
  if ('error' in read) {
    // The file is there but cannot be read: never fall back to default thresholds (09-REQ-02).
    // Node's own text without its ", <syscall> '<path>'" tail: the asynchronous and synchronous
    // reads word it differently on some platforms (Node 26 on Linux adds the path to one only), and
    // the path of the file already starts the message (01-AC-10).
    const raw = read.error instanceof Error ? read.error.message : String(read.error);
    const reason = raw.replace(/, [a-z]+(?: '[^']*')?$/, '');
    return {
      status: 'invalid',
      kind,
      path,
      issues: [
        {
          code: 'SCHEMA_INVALID_JSON',
          source: path,
          message: `${path}: the file cannot be read (${reason})`,
          problems: [],
        },
      ],
    };
  }
  if (read.text === null) {
    // Only the file for the label of the run is used (09-REQ-03); the one without the label is
    // mentioned in the hint.
    return { status: 'missing', kind, path, envlessFileExists: read.envlessFileExists };
  }
  const parsed = parseThresholdsFile(read.text, path, kind);
  if (!parsed.ok) return { status: 'invalid', kind, path, issues: parsed.issues };
  const { file, migratedFrom, legacy, rows } = parsed.value;
  return {
    status: 'loaded',
    kind,
    path,
    file,
    ...(migratedFrom === null ? {} : { migratedFrom }),
    ...(legacy === null ? {} : { legacy }),
    ...(rows === null ? {} : { rows }),
  };
}

/** A file of a kind that is off: not read at all, even when it exists (09-REQ-31, 09-REQ-35). */
function offState(location: ThresholdsLocation, kind: Kind): LoadedThresholdsFile {
  const path = relativeSlashPath(location.configDir, thresholdsFilePaths(location)[kind]);
  return { status: 'missing', kind, path, envlessFileExists: false };
}

async function loadFile(location: ThresholdsLocation, kind: Kind): Promise<LoadedThresholdsFile> {
  if (kindOff(location, kind)) return offState(location, kind);
  let text: string | null;
  try {
    text = await readTextFile(thresholdsFilePaths(location)[kind]);
  } catch (error) {
    return fileState(location, kind, { error });
  }
  if (text !== null) return fileState(location, kind, { text });
  const envless = envlessPath(location, kind);
  return fileState(location, kind, {
    text: null,
    envlessFileExists: envless !== null && (await fileExists(envless)),
  });
}

/** Synchronous file reading for withPerf() (01-REQ-45); `readText` returns null for no file. */
export interface SyncThresholdsIo {
  readText: (path: string) => string | null;
  exists: (path: string) => boolean;
}

const NODE_SYNC_IO: SyncThresholdsIo = {
  readText: readExistingTextFileSync,
  exists: fileExistsSync,
};

/**
 * Synchronous reading that keeps the text of every file read, so withPerf() reads each
 * thresholds file once for the check and for the workers of the baseline (01-REQ-45, 01-REQ-44).
 */
export function cachedThresholdsIo(io: SyncThresholdsIo = NODE_SYNC_IO): SyncThresholdsIo {
  const texts = new Map<string, string | null>();
  return {
    readText: (path) => {
      if (!texts.has(path)) texts.set(path, io.readText(path));
      return texts.get(path) ?? null;
    },
    exists: io.exists,
  };
}

function loadFileSync(
  location: ThresholdsLocation,
  kind: Kind,
  io: SyncThresholdsIo,
): LoadedThresholdsFile {
  if (kindOff(location, kind)) return offState(location, kind);
  let text: string | null;
  try {
    text = io.readText(thresholdsFilePaths(location)[kind]);
  } catch (error) {
    return fileState(location, kind, { error });
  }
  if (text !== null) return fileState(location, kind, { text });
  const envless = envlessPath(location, kind);
  return fileState(location, kind, {
    text: null,
    envlessFileExists: envless !== null && io.exists(envless),
  });
}

/**
 * loadThresholds for withPerf() before the tests (01-REQ-45): the same states, paths and issues,
 * read synchronously.
 */
export function loadThresholdsSync(
  location: ThresholdsLocation,
  io: SyncThresholdsIo = NODE_SYNC_IO,
): LoadedThresholds {
  return Object.fromEntries(
    KINDS.map((kind) => [kind, loadFileSync(location, kind, io)]),
  ) as Record<Kind, LoadedThresholdsFile>;
}

/**
 * Reads the thresholds files of every kind (09-REQ-01, 09-REQ-02): `loaded`, `missing` or
 * `invalid`. Paths in the result are relative to configDir with forward slashes. Files of
 * removed kinds (pw-perf-thresholds.custom…, D-32) and old names (pw-perf-thresholds.api…,
 * D-37) are not looked for.
 */
export async function loadThresholds(location: ThresholdsLocation): Promise<LoadedThresholds> {
  const files = await Promise.all(KINDS.map((kind) => loadFile(location, kind)));
  return Object.fromEntries(KINDS.map((kind, i) => [kind, files[i]])) as Record<
    Kind,
    LoadedThresholdsFile
  >;
}
