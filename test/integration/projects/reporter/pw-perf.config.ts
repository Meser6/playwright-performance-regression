import { definePerfConfig } from '../../../../dist/config.js';

const out = process.env.INTEGRATION_OUT ?? 'out';

export default definePerfConfig({
  // API_ONLY=1: run.apiOnly, the workers of the config (D-75); the tests still open a browser.
  run: { passes: { thresholds: 5 }, apiOnly: process.env.API_ONLY === '1' },
  // FAILED_SHARE: gate.maxFailedTestShare of the run (09-REQ-24); one pass has only 4 tests.
  ...(process.env.FAILED_SHARE === undefined
    ? {}
    : { gate: { maxFailedTestShare: Number(process.env.FAILED_SHARE) } }),
  report: { dir: `${out}/reports/pw-perf` },
  thresholds: { dir: process.env.THRESHOLDS_DIR ?? out },
  // GATE_WARN_ONLY=1: violations only warn. Thresholds derived from a few milliseconds of a local
  // server leave little room, which one slow navigation on a loaded CI runner exceeds; tests that
  // are not about the verdict use it so the timing of the machine cannot fail them.
  ...(process.env.GATE_WARN_ONLY === '1' ? { gate: { tolerance: '100%' } } : {}),
});
