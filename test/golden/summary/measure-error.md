<!-- pw-perf-summary:measure:- -->

## ❌ Performance: ERROR — too many failed tests (0 of 48 executions); the performance result is not trustworthy

playwright-performance-regression 2.0.0 · mode: measure · 48 tests (48 passed, 0 failed) · `main@3f2a91c`

### ❌ Errors (1)

- **TESTS_FAILED_TOO_MANY**: 12 of 48 tests failed (25%); the limit is 10% (gate.maxFailedTestShare).<br>
  Hint: Fix the failing tests first.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#tests_failed_too_many)

### Slowest endpoints

| Endpoint | Median | p95 | Calls | Failed |
|---|---|---|---|---|
| `GET /api/orders/:id` | 900 ms | 900 ms | 11 | 3 |
| `GET /api/list-09` | 190 ms | 190 ms | 8 | 0 |
| `GET /api/list-08` | 180 ms | 180 ms | 8 | 0 |
| `GET /api/list-07` | 170 ms | 170 ms | 8 | 0 |
| `GET /api/list-06` | 160 ms | 160 ms | 8 | 0 |
| `GET /api/list-05` | 150 ms | 150 ms | 8 | 0 |
| `GET /api/list-04` | 140 ms | 140 ms | 8 | 0 |
| `GET /api/list-03` | 130 ms | 130 ms | 8 | 0 |
| `GET /api/list-02` | 120 ms | 120 ms | 8 | 0 |
| `GET /api/list-01` | 110 ms | 110 ms | 8 | 0 |

… and 1 more in the report

### Slowest steps

| Step | Median | p95 | Calls |
|---|---|---|---|
| `Pay` | 1210 ms | 1210 ms | 8 |
| `Open the cart` | 640 ms | 640 ms | 8 |

**Measured:** 12 endpoints (94 calls) · 2 steps (16 calls).

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · playwright-performance-regression 2.0.0</sub>
