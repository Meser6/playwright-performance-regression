<!-- pw-perf-summary:test:- -->

## ✅ Performance: PASSED — nothing too slow or failing (3 endpoints checked)

playwright-performance-regression 0.1.0 · mode: test · merged from 2 shards · 4 tests (4 passed, 0 failed) · `main@abc123`

**Next:** nothing to do: `GET /api/shard2` was slower than usual only in the main pass, not in the confirmation passes (probably chance)

### What got slower (1)

| | Endpoint | What changed | Result |
|---|---|---|---|
| ℹ️ | `GET /api/shard2` | median: usually 100 ms, limit 150 ms → 191 ms (×1.9; 1 of 2 passes, not confirmed) | not confirmed (probably chance) |

<sub>[What "usually", "limit" and "confirmed" mean](https://github.com/Meser6/playwright-performance-regression/blob/v0.1.0/docs/performance-testing-101.md#glossary)</sub>

**Checked:** 3 endpoints: 3 compared with their usual time.

**Confirmation:** 1 endpoint was slower than usual in the main pass → 1 not confirmed (probably chance).

**Environment:** not measured (fewer than 5 endpoints with a usual time in each shard).

ℹ️ **Information (2):** [STATS_COLD_SLOW](https://github.com/Meser6/playwright-performance-regression/blob/v0.1.0/docs/troubleshooting.md#stats_cold_slow), [EVAL_NOT_CONFIRMED](https://github.com/Meser6/playwright-performance-regression/blob/v0.1.0/docs/troubleshooting.md#eval_not_confirmed) — details in the HTML report.

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/o/r/actions/runs/1) · playwright-performance-regression 0.1.0</sub>
