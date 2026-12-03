<!-- pw-perf-summary:test:qa -->

## ❌ Performance: FAILED — 1 endpoint too slow, 1 endpoint with failing responses

playwright-performance-regression 2.0.0 · mode: test · env: `qa` · 48 tests (48 passed, 0 failed) · `main@3f2a91c`

**Next:** `GET /api/orders/:id` was slower than usual in all 3 passes and `POST /api/orders` returned failing responses: open the report; if this change is intended, derive thresholds again: `PW_PERF_MODE=thresholds npm run e2e:qa`

### What got slower (5)

| | Endpoint | What changed | Result |
|---|---|---|---|
| ❌ | `POST /api/orders` | 80% of responses were 401 (16 of 20; was 0%, limit 5%) | fails the run |
| ❌ | `GET /api/orders/:id` | median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes); other endpoints ×1.07 | fails the run |
| ⚠️ | `POST /api/reports/export` | median: limit 2000 ms (manual) → 2150 ms (3 of 3 passes) | muted |
| ℹ️ | `GET /api/search?q` | median: usually 300 ms, limit 700 ms → 900 ms (×3; 1 of 2 passes, not confirmed); other endpoints ×1.07 | not confirmed (probably chance) |
| ℹ️ | `GET /api/reports/:id` | median: usually 800 ms, limit 1868 ms → 2400 ms (×3; 1 of 2 passes, not confirmed); other endpoints ×1.07 | not confirmed (probably chance) |

<sub>[What "usually", "limit" and "confirmed" mean](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/performance-testing-101.md#glossary)</sub>

### New endpoints (1)

No entry in the thresholds file: checked with the default limit.

| | Endpoint | Median | Limit | Result |
|---|---|---|---|---|
| ✅ | `GET /api/users/:id` | 90 ms | 2000 ms | within the limit |

### ⚠️ Requires action (1)

- **THRESHOLDS_KEYS_ON_DEFAULTS**: 1 endpoint has no entry in pw-perf-thresholds.qa.json and is checked with the default limit: `GET /api/users/:id`.<br>
  Hint: New endpoints or steps, or keys renamed by a code or normalization change, get the default limit. Add entries with `PW_PERF_MODE=thresholds <your test command>` (environment "qa"); locked entries are kept.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_keys_on_defaults)

**Checked:** 10 endpoints: 7 compared with their usual time (2 detect only a slowdown of ×2 or more), 1 checked against its limits only, 1 new with the default limit 2000 ms, 1 not checked (too few responses).

**Confirmation:** 4 endpoints were slower than usual in the main pass → 2 confirmed in this run (3 of 3 passes), 2 not confirmed (probably chance).

**Environment:** other endpoints ×1.07 compared with the thresholds run (limits adjusted).

**Muted:** `POST /api/reports/export` until 2026-12-31 — "Depends on report service, tracked in backlog"

ℹ️ **Information (3):** [COLLECTOR_REQUESTS_PENDING](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#collector_requests_pending) ×10, [EVAL_NOT_CONFIRMED](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#eval_not_confirmed), [THRESHOLDS_MUTED](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_muted) — details in the HTML report.

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · playwright-performance-regression 2.0.0</sub>
