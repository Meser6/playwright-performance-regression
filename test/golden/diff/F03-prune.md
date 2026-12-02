# Thresholds diff

## pw-perf-thresholds.api.json (updated)

1 added · 1 removed · 2 loosened · 3 tightened · 1 mixed · 1 unchanged (1 within hysteresis, 1 +new fields) · 3 locked (2 incomplete entries) · 1 unseen · 2 skipped

Usual noise between passes: frequent 0.02 (kept), rare 0.2 (no keys) (kept)
Sensitivity: 0 of 10 endpoints detect only a slowdown of ×2 or more.

| | Key | Before | After |
|---|---|---|---|
| ↑ | `GET /api/loosened` | usually 100 ms | usually 120 ms |
| ↑! | `GET /api/loosened-much` | usually 70 ms | usually 120 ms |
| ± | `GET /api/mixed` | usually 100 ms · errors 0.200 | usually 120 ms · errors 0.050 |
| ↓ | `GET /api/muted-active` | usually 200 ms | usually 120 ms |
| ↓ | `GET /api/muted-expired` | usually 200 ms | usually 120 ms |
| + | `GET /api/new` |  | usually 120 ms (±2%) · errors 0.050 · nonSuccess 0.050 |
| ↓ | `GET /api/tightened` | usually 200 ms | usually 120 ms |
| - | `GET /api/unseen` | usually 220 ms (±2%) · errors 0.050 |  |

Skipped (no entry derived):

- `GET /api/new-small-n`: no successful responses (2 × 404)
- `GET /api/small-n`: no successful responses (3 × 500)

- `GET /api/muted-expired` muted (expired 2026-11-15)

Entries marked with ! have a usual time that grew by more than the warning step; check that they do not accept a regression.
