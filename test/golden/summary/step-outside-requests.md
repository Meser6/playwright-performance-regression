<!-- pw-perf-summary:test:- -->

## ❌ Performance: FAILED — 1 step too slow

playwright-performance-regression 2.0.0 · mode: test · 48 tests (48 passed, 0 failed) · `main@3f2a91c`

**Next:** `Add offer` was slower than usual in all 3 passes, so the slowdown is probably real: look at what changed in it (the report shows the slowest tests); if this change is intended, derive thresholds again: `PW_PERF_MODE=thresholds npm run e2e:qa`

### What got slower (2)

| | Endpoint / step | What changed | Result |
|---|---|---|---|
| ❌ | `Add offer` | median: usually 4920 ms, limit 5412 ms → 12900 ms (×2.6; 3 of 3 passes); endpoints of its tests as usual | fails the run |
| ℹ️ | `GET /api/offers/e02` | median: usually 110 ms, limit 160 ms → 400 ms (×3.6; 1 of 2 passes, not confirmed) | not confirmed (probably chance) |

<sub>[What "usually", "limit" and "confirmed" mean](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/performance-testing-101.md#glossary)</sub>

### ⚠️ Requires action (1)

- **EVAL_STEP_OUTSIDE_REQUESTS**: Step "`Add offer`" got slower (usually 4920 ms → 12900 ms), but none of the 12 endpoints called by its tests got slower: the extra time is outside requests (waiting in the test, a different path for the test data, or the page itself).<br>
  Hint: If the step's time depends on test data or on waiting in the test (for example a step done only "if needed"), make it take the same path in every run, exclude it (measure.steps.exclude), or give it a fixed limit: replace its entry in the thresholds file with "maxMedian" (ms), "locked": true and a "note". Otherwise look at what the step waits for.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#eval_step_outside_requests)

**Checked:** 12 endpoints: 12 compared with their usual time · 2 steps: 2 compared with their usual time (1 detects only a slowdown of ×2 or more).

**Confirmation:** 1 endpoint and 1 step were slower than usual in the main pass → 1 confirmed in this run (3 of 3 passes), 1 not confirmed (probably chance).

**Environment:** endpoints ×1.00 compared with the thresholds run; steps not measured (fewer than 20 steps with a usual time).

ℹ️ **Information (1):** [EVAL_NOT_CONFIRMED](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#eval_not_confirmed) — details in the HTML report.

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · playwright-performance-regression 2.0.0</sub>
