// EVAL_WORKERS_DIFFER (09-REQ-45, D-61, D-75): a measurement run with another number of workers
// than the thresholds run. The run takes the number from the baseline (04-REQ-77, 01-REQ-44) and
// the thresholds run writes the number the package forces, so a difference has a cause (another
// machine, another shard split, a wrapper after withPerf()), which the hint names. It does not
// block (09-D-30).
import type { Issue, Kind } from '../types/index.ts';
import { KINDS } from '../types/index.ts';
import type { LoadedThresholds } from './types.ts';

/**
 * What the reporter knows about the workers of the run (01-REQ-44). Since D-75 --workers with
 * another number stops the run before the tests (04-REQ-80), so it is no cause here.
 */
export interface WorkersCause {
  /** CPU cores of the machine (R of 01-REQ-44); null when not known. */
  cores: number | null;
}

const KIND_WORDS: Record<Kind, string> = { api: 'endpoints', step: 'steps' };

function workersText(n: number): string {
  return `${String(n)} ${n === 1 ? 'worker' : 'workers'}`;
}

/** One side of a run split into shards: "split into 4 shards with 3 workers each (12 in parallel)". */
function splitText(shards: number, workers: number, past: boolean): string {
  if (shards <= 1) return `${past ? 'was' : 'is'} not split (${workersText(workers)})`;
  return `${past ? 'was' : 'is'} split into ${String(shards)} shards with ${workersText(workers)} each (${String(shards * workers)} in parallel)`;
}

const SHARDS_HINT =
  'Derive the thresholds with the same --shard split as the measurement (docs/ci.md#sharded-runs).';

/**
 * One EVAL_WORKERS_DIFFER when generated.workers of a loaded thresholds file differs from the
 * workers of the run, or generated.shards from the shards of the run (17-REQ-30, 09-D-37), with
 * the numbers of both files when they differ; null otherwise. A file without generated.workers
 * (manual) gives nothing, and one without generated.shards or from 1.x nothing about shards.
 */
export function workersDifferWarning(
  thresholds: LoadedThresholds,
  workers: number,
  cause: WorkersCause,
  shards = 1,
): Issue | null {
  const byKind = KINDS.flatMap((kind) => {
    const loaded = thresholds[kind];
    const generated = loaded.status === 'loaded' ? loaded.file.generated : undefined;
    const baseline = generated?.workers;
    // A 1.x file does not record shards (10-REQ-31), so they are not compared (D-86).
    const legacy = loaded.status === 'loaded' && loaded.legacy !== undefined;
    return baseline === undefined || baseline === null
      ? []
      : [{ kind, baseline, shards: legacy ? null : (generated?.shards ?? null) }];
  });
  const workersDiffer = byKind.some((b) => b.baseline !== workers);
  const baseShards = byKind.find((b) => b.shards !== null)?.shards ?? null;
  const shardsDiffer = baseShards !== null && baseShards !== shards;
  if (!workersDiffer && !shardsDiffer) return null;
  const numbers = new Set(byKind.map((b) => b.baseline));
  const used =
    numbers.size === 1
      ? String(byKind[0]?.baseline)
      : byKind.map((b) => `${String(b.baseline)} (${KIND_WORDS[b.kind]})`).join(' and ');
  const first = byKind[0]?.baseline ?? workers;
  let hint: string;
  if (!workersDiffer) {
    hint = '';
  } else if (numbers.size > 1) {
    hint = 'Derive the thresholds of endpoints and steps in one thresholds run.';
  } else if (cause.cores !== null && workers === cause.cores && cause.cores < first) {
    hint = `This machine has ${String(cause.cores)} CPU ${cause.cores === 1 ? 'core' : 'cores'}. Run the measurement on a machine like the one of the thresholds run, or derive the thresholds on this one.`;
  } else {
    hint =
      'Check what changes workers after withPerf() in the Playwright config or in the test command.';
  }
  const effect =
    'the backend load differs, so timings are noisier and false alarms are more likely.';
  if (shardsDiffer) {
    return {
      code: 'EVAL_WORKERS_DIFFER',
      message: `This run ${splitText(shards, workers, false)}; the thresholds run ${splitText(baseShards, first, true)}: ${effect}`,
      hint: hint === '' ? SHARDS_HINT : `${hint} ${SHARDS_HINT}`,
    };
  }
  return {
    code: 'EVAL_WORKERS_DIFFER',
    message: `This run uses ${workersText(workers)}, the thresholds run used ${used}: ${effect}`,
    hint,
  };
}
