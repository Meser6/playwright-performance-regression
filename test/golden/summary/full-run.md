<!-- pw-perf-summary:test:qa -->

## ❌ Performance: FAILED — 1 endpoint with failing responses

playwright-performance-regression 0.1.0 · mode: test · env: `qa` · 3 tests (3 passed, 0 failed) · `main@abc123`

**Next:** `POST /api/orders` returned failing responses: check the login and the test data of the tests that call it, or the endpoint itself; if the new responses are intended, derive thresholds again: `PW_PERF_MODE=thresholds npm run e2e:qa`

### What got slower (1)

| | Endpoint | What changed | Result |
|---|---|---|---|
| ❌ | `POST /api/orders` | 100% of responses were errors (5 × network error; 5 of 5; limit 1%) | fails the run |

<sub>[What "usually", "limit" and "confirmed" mean](https://github.com/Meser6/playwright-performance-regression/blob/v0.1.0/docs/performance-testing-101.md#glossary)</sub>

**Checked:** 2 endpoints: 1 checked against its limits only, 1 new with the default limit 2000 ms.

**Confirmation:** not needed: nothing was slower than usual in the main pass.

**Muted:** `GET /api/tickets/:id` until 2026-12-31 — "Known slow"

ℹ️ **Information (1):** [THRESHOLDS_MUTED](https://github.com/Meser6/playwright-performance-regression/blob/v0.1.0/docs/troubleshooting.md#thresholds_muted) — details in report.json.

<sub>Full report: report.json in the CI artifacts of [this run](https://github.com/o/r/actions/runs/1) · playwright-performance-regression 0.1.0</sub>
