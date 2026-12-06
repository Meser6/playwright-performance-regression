<!-- pw-perf-summary:test:- -->

## ❌ Performance: FAILED — 1 endpoint too slow; 1 endpoint could not be confirmed

playwright-performance-regression 2.0.0 · mode: test · 48 tests (48 passed, 0 failed) · `main@3f2a91c`

**Next:** `GET /api/orders/:id` was slower than usual in all 3 passes, so the slowdown is probably real: look at what changed in it (the report shows the slowest tests); if this change is intended, derive thresholds again: `PW_PERF_MODE=thresholds npm run e2e:qa`

### What got slower (2)

| | Endpoint | What changed | Result |
|---|---|---|---|
| ❌ | `GET /api/orders/:id` | median: usually 200 ms, limit 250 ms → 900 ms (×4.5; 3 of 3 passes); called 8 times per pass instead of 20 | fails the run |
| ℹ️ | `GET /api/equipment/:id` | median: usually 200 ms, limit 250 ms → 700 ms (×3.5; 2 of 2 passes, could not be confirmed); called 6 times per pass instead of 20 | could not be confirmed |

<sub>[What "usually", "limit" and "confirmed" mean](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/performance-testing-101.md#glossary)</sub>

### ⚠️ Requires action (2)

- **TESTS_FAILED_IN_CONFIRMATION**: 1 test passed in the main pass but failed in confirmation pass 2 of 2; its samples are not used to confirm slowdowns: tests/equipment.spec.ts › equipment › check equipment.<br>
  Hint: If this test fails only sometimes, make it more reliable or set retries in the Playwright config. If it fails every time the test command runs again, run the measurement through the npm script that prepares the test data.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#tests_failed_in_confirmation)
- **EVAL_CONFIRMATION_INCOMPLETE**: 1 endpoint slower than usual in the main pass could not be confirmed: confirmation pass 2 of 2 had no samples of this endpoint, and 1 test that passed in the main pass failed in it: `GET /api/equipment/:id`. The run fails anyway; it may be slower too.<br>
  Hint: If this test fails only sometimes, make it more reliable or set retries in the Playwright config. If it fails every time the test command runs again, run the measurement through the npm script that prepares the test data. Then run the measurement again.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#eval_confirmation_incomplete)

**Checked:** 6 endpoints: 6 compared with their usual time.

**Confirmation:** 2 endpoints were slower than usual in the main pass → 1 confirmed in this run (3 of 3 passes), 1 could not be confirmed (confirmation pass 2 of 2 had no samples of this endpoint, and 1 test that passed in the main pass failed in it).

**Environment:** as fast as in the thresholds run (×1.00).

ℹ️ **Information (1):** [THRESHOLDS_WORKLOAD_SHIFT](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_workload_shift) — details in the HTML report.

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · playwright-performance-regression 2.0.0</sub>
