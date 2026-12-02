// Writing summary.md and appending it to the GitHub Actions job summary (19-REQ-02, 19-REQ-10): one
// function for the reporter of pass 1 and the shard merge. A failure is a warning: the result of
// the run stays valid (19-REQ-13, 19-D-03).
import { SUMMARY_FILE } from '../core/report/index.ts';
import type { Issue } from '../core/types/index.ts';
import type { ReporterIo } from './types.ts';

/** GitHub shows no summary of a step above this size (19-REQ-10). */
export const MAX_JOB_SUMMARY_BYTES = 1_048_576;
export const JOB_SUMMARY_ENV = 'GITHUB_STEP_SUMMARY';

function failed(message: string, hint: string): Issue {
  return { code: 'REPORT_SUMMARY_WRITE_FAILED', message, hint };
}

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Appends `text` as its own block; returns why it was not appended, or null. */
async function appendJobSummary(
  io: Pick<ReporterIo, 'appendText' | 'fileSize' | 'readTextFile'>,
  path: string,
  text: string,
): Promise<string | null> {
  try {
    const size = await io.fileSize(path);
    if (size === null) return `${JOB_SUMMARY_ENV} points to a file that does not exist`;
    const tooLarge = 'the job summary of this step would exceed 1 MiB';
    const bytes = Buffer.byteLength(text);
    if (size + bytes > MAX_JOB_SUMMARY_BYTES) return tooLarge;
    const before = size === 0 ? '' : ((await io.readTextFile(path)) ?? '');
    // The heading of the summary must start a block of its own.
    const gap =
      before === '' || /\n\r?\n$/u.test(before) ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    if (size + gap.length + bytes > MAX_JOB_SUMMARY_BYTES) return tooLarge;
    await io.appendText(path, gap + text);
    return null;
  } catch (error) {
    return reason(error);
  }
}

/**
 * Writes `<dir>/summary.md` and appends the same text to `jobSummary`, the file of
 * GITHUB_STEP_SUMMARY (null: turned off or not set). Never throws; returns the warnings.
 */
export async function writeSummaryFile(
  io: Pick<
    ReporterIo,
    'appendText' | 'fileSize' | 'readTextFile' | 'resolvePath' | 'writeTextAtomic'
  >,
  build: () => string,
  dir: string,
  jobSummary: string | null,
): Promise<Issue[]> {
  let text: string;
  try {
    text = build();
  } catch (error) {
    return [
      failed(
        `${SUMMARY_FILE} could not be built: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        'This is a bug in the package; please report it with the message above. The other reports are complete.',
      ),
    ];
  }
  const issues: Issue[] = [];
  const path = io.resolvePath(dir, SUMMARY_FILE);
  try {
    await io.writeTextAtomic(path, text);
  } catch (error) {
    issues.push(
      failed(
        `${SUMMARY_FILE} could not be written to ${path}: ${reason(error)}`,
        'Check that report.dir is writable.',
      ),
    );
  }
  if (jobSummary !== null) {
    const why = await appendJobSummary(io, jobSummary, text);
    if (why !== null) {
      issues.push(
        failed(
          `The summary was not appended to the GitHub Actions job summary (${JOB_SUMMARY_ENV}): ${why}.`,
          'Run the measurement in its own workflow step, or set PW_PERF_JOB_SUMMARY=0 if the workflow writes its own summary.',
        ),
      );
    }
  }
  return issues;
}
