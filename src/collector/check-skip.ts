// Test selection of a check (04-REQ-49): the first test of each file of the measured projects
// runs, up to PW_PERF_MAX_TESTS tests; the others are skipped before their body. With several
// workers (D-61) the state is a directory in the temporary directory: a test takes its file and
// then a slot of the limit by creating marker files exclusively (flag wx), which is atomic
// between processes and survives a worker restart. Without a run id the state lives in the
// memory of the worker.
import { mkdirSync, openSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkStateDirName } from '../mode/index.ts';

const memory = { files: new Set<string>(), ran: 0 };

/** `<tmpdir>/playwright-performance-regression-<runId>.check/` (04-REQ-49). */
export function checkStateDir(runId: string): string {
  return join(tmpdir(), checkStateDirName(runId));
}

/** FNV-1a of the text as 8 hex digits: a file name for the marker of a test file. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Creates `path` only when it does not exist; true when this call created it. */
function claim(path: string): boolean {
  try {
    closeSync(openSync(path, 'wx'));
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === 'EEXIST') return false;
    throw error;
  }
}

/**
 * Whether the test runs in the check: the first one of its file, while fewer than `maxTests`
 * tests ran. Records the decision.
 */
export function checkRunsTest(
  runId: string | undefined,
  maxTests: number,
  project: string,
  file: string,
): boolean {
  const id = `${project}\u0000${file}`;
  if (runId === undefined) {
    if (memory.ran >= maxTests || memory.files.has(id)) return false;
    memory.files.add(id);
    memory.ran += 1;
    return true;
  }
  const dir = checkStateDir(runId);
  mkdirSync(dir, { recursive: true });
  // The length keeps two files with the same hash apart in practice; one more file would only
  // skip a test, never run one too many.
  if (!claim(join(dir, `file-${hash(id)}-${String(id.length)}`))) return false;
  for (let k = 1; k <= maxTests; k += 1) {
    if (claim(join(dir, `slot-${String(k)}`))) return true;
  }
  return false;
}
