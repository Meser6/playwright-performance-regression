export default {
  run: { passes: { thresholds: 3 }, keepReporters: ['./record-reporter.mjs'] },
  keys: { origins: { 'https://api.example.com': 'mjs' } },
};
