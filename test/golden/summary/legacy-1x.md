<!-- pw-perf-summary:test:qa -->

## ✅ Performance: PASSED — nothing too slow or failing (6 endpoints checked); 1 endpoint slower than the approximate usual time from 1.x (information only)

> ⚠️ Thresholds from 1.x: compared with an approximate usual time for information only until you derive them again: `PW_PERF_MODE=thresholds npm run e2e:qa`

playwright-performance-regression 2.0.0 · mode: test · env: `qa` · 3 tests (3 passed, 0 failed) · `main@abc123`

**Next:** derive the thresholds again with the 2.0 method, so that slowdowns fail the run: `PW_PERF_MODE=thresholds npm run e2e:qa`

### What got slower (1)

| | Endpoint | What changed | Result |
|---|---|---|---|
| ℹ️ | `GET /api/orders?status` | median: usually ≈500 ms, limit 746 ms → 760 ms (×1.5; main pass only); called 3 times per pass instead of 15 | information only |

<sub>[What "usually", "limit" and "confirmed" mean](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/performance-testing-101.md#glossary)</sub>

### ⚠️ Requires action (2)

- **THRESHOLDS_METHOD_OUTDATED**: Version 2.0 learns the usual range of every endpoint and step and confirms slowdowns before it fails a run, which removes most false alarms. Your thresholds come from version 1.x (pw-perf-thresholds.json): until you derive them again, 4 endpoints are compared with an approximate usual time for information only (a slowdown there does not fail the run) and 1 with its old median limit; 1 had only limits that 2.0 no longer checks and uses the default limit.<br>
  Hint: Derive the thresholds again so that slowdowns fail the run: `PW_PERF_MODE=thresholds <your test command>` (on the CI machines, as before). What changed: [docs/upgrading.md](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/upgrading.md#from-1x-to-20)<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_method_outdated)
- **THRESHOLDS_SOURCE_MISMATCH**: Thresholds in pw-perf-thresholds.json come from a run with other conditions (thresholds / this run): host.cpuModel "AMD EPYC 7763 64-Core Processor" / "AMD EPYC 7763".<br>
  Hint: Another machine, browser or Playwright version changes the timings: derive thresholds on the same infrastructure as the evaluation.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_source_mismatch)

**Checked:** 6 endpoints: 4 compared with their usual time (4 approximate, from 1.x thresholds: information only), 2 checked against their limits only.

**Confirmation:** 1 endpoint was slower than usual in the main pass → 1 not checked again (approximate usual time from 1.x, information only).

**Environment:** not measured (fewer than 5 endpoints with a usual time).

**Muted:** `GET /api/invoices/:id` until 2026-12-31 — "Known slow, JIRA-7"

ℹ️ **Information (3):** [COLLECTOR_REQUESTS_PENDING](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#collector_requests_pending), [THRESHOLDS_WORKLOAD_SHIFT](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_workload_shift), [THRESHOLDS_MUTED](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_muted) — details in the HTML report.

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · playwright-performance-regression 2.0.0</sub>
