import { definePerfConfig } from '../../../../dist/config.js';

const pending = process.env.PENDING_TIMEOUT_MS;
const out = process.env.INTEGRATION_OUT ?? 'out';

export default definePerfConfig({
  run: { passes: { test: 1 }, keepReporters: ['./record-reporter.mjs'] },
  report: { dir: `${out}/reports/pw-perf` },
  measure: pending === undefined ? {} : { pendingTimeoutMs: Number(pending) },
  // The demo server delays some answers by seconds on purpose; from 2.0.0 maxMedian checks a key
  // from one sample (09-REQ-07), so the default limit must not fail these recordings.
  // percentile and p99 only keep the order of the 1.x limits until their options go (v6 item 7).
  checks: {
    time: {
      median: { limit: { api: 60_000 } },
      percentile: { limit: { api: 60_000 } },
      p99: { limit: { api: 60_000 } },
    },
  },
});
