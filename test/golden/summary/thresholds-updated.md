<!-- pw-perf-summary:thresholds:- -->

## ✅ Performance thresholds derived

playwright-performance-regression 2.0.0 · mode: thresholds · 10 tests (10 passed, 0 failed) · `main@3f2a91c`

**Next:** commit `pw-perf-thresholds.api.json` (14 keys)

### Thresholds file `pw-perf-thresholds.api.json` (updated)

3 endpoints slower, 3 faster, 1 new, 1 unchanged, 3 locked, 2 not seen in this run, 2 not measured — review the diff before you commit.

Sensitivity: 0 of 10 endpoints detect only a slowdown of ×2 or more.

**Biggest changes:**

| | Endpoint | Change |
|---|---|---|
| ↑! | `GET /api/loosened-much` | usually 70 → 120 ms (×1.71), limit 120 → 170 ms |
| ↓ | `GET /api/muted-active` | usually 200 → 120 ms (×0.60), limit 250 → 170 ms (muted until 2026-12-01) |
| ↓ | `GET /api/muted-expired` | usually 200 → 120 ms (×0.60), limit 250 → 170 ms |
| ↓ | `GET /api/tightened` | usually 200 → 120 ms (×0.60), limit 250 → 170 ms |
| ↑ | `GET /api/loosened` | usually 100 → 120 ms (×1.20), limit 150 → 170 ms |
| ± | `GET /api/mixed` | usually 100 → 120 ms (×1.20), limit 150 → 170 ms; failing responses allowed up to 20% → 5% |
| + | `GET /api/new` | new: usually 120 ms, limit 170 ms |

### ⚠️ Requires action (1)

- **THRESHOLDS_LOOSENED_MUCH**: 1 entry has a usual time that grew by more than 50% in this derivation.<br>
  Hint: Check that the new thresholds do not accept a regression; the entries are marked with ! in the diff.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_loosened_much)

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · diff: thresholds-diff.md · playwright-performance-regression 2.0.0</sub>
