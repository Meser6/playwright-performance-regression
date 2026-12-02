<!-- pw-perf-summary:test:qa -->

## ⚠️ Performance: PASSED WITH WARNINGS — 2 endpoints too slow; none fails the run (gate.tolerance: 2)

playwright-performance-regression 2.0.0 · mode: test · env: `qa` · 3 tests (3 passed, 0 failed) · `main@abc123`

### What got slower (2)

| | Endpoint | What changed | Result |
|---|---|---|---|
| ⚠️ | `POST /api/orders` | median: usually 1000 ms, limit 1100 ms → 1600 ms (×1.6; 3 of 3 passes) | within tolerance |
| ⚠️ | `GET /api/tickets` | median: usually 1000 ms, limit 1100 ms → 1500 ms (×1.5; 3 of 3 passes) | within tolerance |

<sub>[What "usually", "limit" and "confirmed" mean](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/performance-testing-101.md#glossary)</sub>

### New endpoints (38)

No entry in the thresholds file: checked with the default limit.

| | Endpoint | Median | Limit | Result |
|---|---|---|---|---|
| ✅ | `GET /api/filler-01` | 300 ms | 2000 ms | within the limit |
| ✅ | `GET /api/filler-02` | 300 ms | 2000 ms | within the limit |
| ✅ | `GET /api/filler-03` | 300 ms | 2000 ms | within the limit |
| ✅ | `GET /api/filler-04` | 300 ms | 2000 ms | within the limit |
| ✅ | `GET /api/filler-05` | 300 ms | 2000 ms | within the limit |
| ✅ | `GET /api/filler-06` | 300 ms | 2000 ms | within the limit |
| ✅ | `GET /api/filler-07` | 300 ms | 2000 ms | within the limit |
| ✅ | `GET /api/filler-08` | 300 ms | 2000 ms | within the limit |
| ✅ | `GET /api/filler-09` | 300 ms | 2000 ms | within the limit |
| ✅ | `GET /api/filler-10` | 300 ms | 2000 ms | within the limit |

… and 28 more (see the HTML report)

### ⚠️ Requires action (1)

- **THRESHOLDS_KEYS_ON_DEFAULTS**: 38 endpoints have no entry in pw-perf-thresholds.api.json and are checked with the default limit: `GET /api/filler-01`, `GET /api/filler-02`, `GET /api/filler-03` and 35 others.<br>
  Hint: New endpoints or steps, or keys renamed by a code or normalization change, get the default limit. Add entries with `PW_PERF_MODE=thresholds <your test command>`; locked entries are kept.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_keys_on_defaults)

**Checked:** 40 endpoints: 2 compared with their usual time, 38 new with the default limit 2000 ms.

**Confirmation:** 2 endpoints were slower than usual in the main pass → 2 confirmed in this run (3 of 3 passes).

**Environment:** not measured (fewer than 5 endpoints with a usual time).

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · playwright-performance-regression 2.0.0</sub>
