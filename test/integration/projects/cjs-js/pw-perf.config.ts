import { definePerfConfig } from '../../../../dist/config.cjs';

export default definePerfConfig({
  run: { passes: { thresholds: 3 }, keepReporters: ['./record-reporter.mjs'] },
  keys: { origins: { 'https://api.example.com': 'cjs' } },
});
