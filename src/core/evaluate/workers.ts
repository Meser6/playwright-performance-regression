// EVAL_WORKERS_DIFFER (09-REQ-45, D-61): a measurement run with another number of workers than
// the thresholds run. The run takes the number from the baseline (04-REQ-77, 01-REQ-44), so a
// difference has a cause, which the hint names. It does not block (09-D-30).
import type { Issue, Kind } from '../types/index.ts';
import { KINDS } from '../types/index.ts';
import type { LoadedThresholds } from './types.ts';

/** What the reporter knows about the workers of the run (01-REQ-44, 04-REQ-61). */
export interface WorkersCause {
  /** --workers or -j in the arguments of Playwright. */
  flag: boolean;
  /** CPU cores of the machine (R of 01-REQ-44); null when not known. */
  cores: number | null;
}

const KIND_WORDS: Record<Kind, string> = { api: 'endpoints', step: 'steps' };

function workersText(n: number): string {
  return `${String(n)} ${n === 1 ? 'worker' : 'workers'}`;
}

/**
 * One EVAL_WORKERS_DIFFER when generated.workers of a loaded thresholds file differs from the
 * workers of the run, with the numbers of both files when they differ; null otherwise. A file
 * without generated.workers (manual) gives nothing.
 */
export function workersDifferWarning(
  thresholds: LoadedThresholds,
  workers: number,
  cause: WorkersCause,
): Issue | null {
  const byKind = KINDS.flatMap((kind) => {
    const loaded = thresholds[kind];
    const baseline = loaded.status === 'loaded' ? loaded.file.generated?.workers : undefined;
    return baseline === undefined || baseline === null ? [] : [{ kind, baseline }];
  });
  if (!byKind.some((b) => b.baseline !== workers)) return null;
  const numbers = new Set(byKind.map((b) => b.baseline));
  const used =
    numbers.size === 1
      ? String(byKind[0]?.baseline)
      : byKind.map((b) => `${String(b.baseline)} (${KIND_WORDS[b.kind]})`).join(' and ');
  const first = byKind[0]?.baseline ?? workers;
  let hint: string;
  if (cause.flag) {
    hint =
      'Remove --workers from the measurement command, or derive the thresholds again with this number of workers.';
  } else if (numbers.size > 1) {
    hint = 'Derive the thresholds of endpoints and steps in one thresholds run.';
  } else if (cause.cores !== null && workers === cause.cores && cause.cores < first) {
    hint = `This machine has ${String(cause.cores)} CPU ${cause.cores === 1 ? 'core' : 'cores'}. Run the measurement on a machine like the one of the thresholds run, or derive the thresholds on this one.`;
  } else {
    hint = 'Check what changes workers after withPerf() in the Playwright config.';
  }
  return {
    code: 'EVAL_WORKERS_DIFFER',
    message: `This run uses ${workersText(workers)}, the thresholds run used ${used}: the backend load differs, so timings are noisier and false alarms are more likely.`,
    hint,
  };
}
