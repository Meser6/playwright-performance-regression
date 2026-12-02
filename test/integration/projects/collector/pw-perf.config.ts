import { definePerfConfig } from '../../../../dist/config.js';

const pending = process.env.PENDING_TIMEOUT_MS;
const out = process.env.INTEGRATION_OUT ?? 'out';

export default definePerfConfig({
  run: { keepReporters: ['./record-reporter.mjs'] },
  report: { dir: `${out}/reports/pw-perf` },
  measure: pending === undefined ? {} : { pendingTimeoutMs: Number(pending) },
  // The demo server delays some answers by seconds on purpose; from 2.0.0 maxMedian checks a key
  // from one sample (09-REQ-07), so the default limit must not fail these recordings.
  checks: { time: { median: { limit: { api: 60_000 } } } },
});
