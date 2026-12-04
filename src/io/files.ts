// Reading files and file paths for the reporter and the wizard (01, chapter 4.7). The reporter may
// not import node:* itself (01, chapter 5), so the path helpers it needs live here too.
import {
  accessSync,
  constants,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { access, appendFile, readFile, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

/** Removes a directory of the temporary directory of the OS with its files (04-REQ-49). */
export function removeTempDirSync(name: string): void {
  rmSync(join(tmpdir(), name), { recursive: true, force: true });
}

/** Removes a file if it exists; synchronous, for Reporter.onBegin (04-REQ-62). */
export function removeFileSync(path: string): void {
  rmSync(path, { force: true });
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  );
}

/**
 * Text of a UTF-8 file, or null when the file does not exist. Other read errors (permissions,
 * a directory at the path) are thrown. A leading BOM is kept, so the parsers reject it as JSON.
 */
export async function readTextFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** Size of a file in bytes, or null when it does not exist (19-REQ-10). */
export async function fileSize(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** Appends UTF-8 text to an existing file; throws when there is none (19-REQ-10). */
export async function appendText(path: string, text: string): Promise<void> {
  await appendFile(path, text, { flag: constants.O_APPEND | constants.O_WRONLY });
}

/** Synchronous readTextFile for Reporter.onBegin (04-REQ-66): null when missing or unreadable. */
export function readTextFileSync(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Synchronous readTextFile: null when the file does not exist, throws when it exists but cannot
 * be read (01-REQ-45: withPerf() reads the thresholds files before the tests).
 */
export function readExistingTextFileSync(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** Synchronous fileExists. */
export function fileExistsSync(path: string): boolean {
  try {
    accessSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Names of the entries of a directory; empty when it does not exist (02-REQ-36). */
export function listDirSync(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Whether `path` is a directory (a link to one counts); false when missing (04-REQ-71). */
export function isDirectorySync(path: string): boolean {
  try {
    return lstatSync(realpathSync.native(path)).isDirectory();
  } catch {
    return false;
  }
}

/** `path` with symbolic links resolved; the normalized path when it cannot be resolved. */
export function realPathSync(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

/** Home directory of the user (04-REQ-71). */
export function homeDir(): string {
  return homedir();
}

/**
 * Paths of every entry under `dir`, relative with forward slashes, without following symbolic
 * links; null when there are more than `limit` entries (04-REQ-71).
 */
export function scanDirSync(dir: string, limit: number): string[] | null {
  const found: string[] = [];
  const pending: string[] = [''];
  while (pending.length > 0) {
    const rel = pending.pop() as string;
    let names: string[];
    try {
      names = readdirSync(rel === '' ? dir : join(dir, rel));
    } catch {
      continue;
    }
    for (const name of names) {
      const child = rel === '' ? name : `${rel}/${name}`;
      found.push(child);
      if (found.length > limit) return null;
      try {
        if (lstatSync(join(dir, child)).isDirectory()) pending.push(child);
      } catch {
        // Gone or unreadable: listed, not entered.
      }
    }
  }
  return found;
}

/**
 * Removes every entry of `dir` and keeps `dir` itself; symbolic links are removed as links
 * (04-REQ-71). Throws the first error after trying every entry.
 */
export function emptyDirSync(dir: string): void {
  let failure: unknown = null;
  for (const name of listDirSync(dir)) {
    try {
      rmSync(join(dir, name), { recursive: true, force: true });
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure !== null) throw failure;
}

/** Whether something exists at `path`. */
export async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** `path` resolved against the directory `base`; an absolute `path` is returned normalized. */
export function resolvePath(base: string, path: string): string {
  return resolve(base, path);
}

/** Directory part of `path`. */
export function directoryOf(path: string): string {
  return dirname(path);
}

/**
 * `path` relative to the directory `from`, with forward slashes on every system (02-REQ-05).
 * A path on another drive stays absolute.
 */
export function relativeSlashPath(from: string, path: string): string {
  const rel = relative(from, path);
  const shown = rel === '' ? '.' : isAbsolute(rel) ? path : rel;
  return shown.replaceAll('\\', '/');
}
