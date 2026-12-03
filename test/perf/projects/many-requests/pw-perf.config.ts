import { definePerfConfig } from '../../../../dist/config.js';

const out = process.env.INTEGRATION_OUT ?? 'out';

export default definePerfConfig({
  run: { keepReporters: ['./probe-reporter.mjs'] },
  report: { dir: `${out}/reports/pw-perf` },
  thresholds: { dir: out },
});
