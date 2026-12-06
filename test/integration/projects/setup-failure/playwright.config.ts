// Integration project for measured tests that did not run (09-REQ-71, D-80): a setup project that
// fails with SETUP_FAIL=1, a project e2e that depends on it and a project api without
// dependencies; real Chromium against the demo server (DEMO_URL).
import { defineConfig } from '@playwright/test';
import { withPerf } from '../../../../dist/config.js';

const out = process.env.INTEGRATION_OUT ?? 'out';

export default withPerf(
  defineConfig({
    testDir: 'tests',
    outputDir: `${out}/test-results`,
    timeout: 20_000,
    reporter: [['list']],
    use: { baseURL: process.env.DEMO_URL },
    projects: [
      { name: 'setup', testMatch: /auth\.setup\.ts/ },
      { name: 'e2e', testMatch: /e2e\.spec\.ts/, dependencies: ['setup'] },
      { name: 'api', testMatch: /api\.spec\.ts/ },
    ],
  }),
  {
    report: { dir: `${out}/reports/pw-perf` },
    thresholds: { dir: out },
    // One setup test fails of very few executions.
    gate: { maxFailedTestShare: 1 },
  },
);
