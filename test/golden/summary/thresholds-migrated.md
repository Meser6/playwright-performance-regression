<!-- pw-perf-summary:thresholds:- -->

## ✅ Performance thresholds derived

playwright-performance-regression 2.0.0 · mode: thresholds · 10 tests (10 passed, 0 failed) · `main@3f2a91c`

**Next:** commit `pw-perf-thresholds.json` (7 keys)

### Thresholds file `pw-perf-thresholds.json` (updated)

2 endpoints migrated from 1.x, 1 new, 2 locked, 2 not seen in this run — review the diff before you commit.

Migration from 1.x: 2 endpoints now have a measured usual time; 1 locked or hand-written entry keeps its 1.x median limit; 1 entry had only limits 2.0 no longer checks (default limit applies); 2 endpoints not seen in this run keep an approximate usual time (information only until a thresholds run calls them). Measurement runs will use 1 worker (1.x: 1).

Sensitivity: 0 of 3 endpoints detect only a slowdown of ×2 or more.

**Biggest changes:**

| | Endpoint | Change |
|---|---|---|
| + | `GET /api/users` | new: usually 90 ms, limit 140 ms |

### ⚠️ Requires action (1)

- **THRESHOLDS_SOURCE_MISMATCH**: Thresholds in pw-perf-thresholds.json were derived under other conditions than the source report (file / source report): host.cpuModel "AMD EPYC 7763 64-Core Processor" / "AMD EPYC 7763".<br>
  Hint: Deriving on another machine, browser or Playwright version shifts all limits at once: derive on the CI infrastructure that evaluates the runs (a thresholds run in CI, then commit the thresholds files it wrote).<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_source_mismatch)

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · diff: thresholds-diff.md · playwright-performance-regression 2.0.0</sub>
