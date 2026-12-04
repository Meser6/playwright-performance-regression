# Thresholds diff

## pw-perf-thresholds.json (created)

4 added · 1 skipped

Usual noise between passes: frequent 0.2 (no keys), rare 0.2 (no keys)
Sensitivity: 4 of 4 endpoints detect only a slowdown of ×2 or more; 4 were seen in one pass only.

| | Key | Before | After |
|---|---|---|---|
| + | `GET /api/rare` |  | usually 200 ms (±22%) · errors 0.050 · nonSuccess 0.050 |
| + | `GET /api/search?q` |  | usually 95.5 ms (±22%) · errors 0.050 · nonSuccess 0.050 |
| + | `GET /api/tickets` |  | usually 180 ms (±22%) · errors 0.050 · nonSuccess 0.050 |
| + | `POST /api/orders` |  | usually 640 ms (±22%) · errors 0.075 · nonSuccess 0.157 |

Skipped (no entry derived):

- `GET /api/always-failing`: no successful responses (12 × 500)
