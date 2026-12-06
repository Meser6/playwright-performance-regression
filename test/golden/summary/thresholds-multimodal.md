<!-- pw-perf-summary:thresholds:- -->

## ✅ Performance thresholds derived

playwright-performance-regression 2.0.0 · mode: thresholds · 10 tests (10 passed, 0 failed) · `main@3f2a91c`

**Next:** commit `pw-perf-thresholds.steps.json` (3 keys)

### Thresholds file `pw-perf-thresholds.json` (not written)

no entries — nothing to commit.

### Thresholds file `pw-perf-thresholds.steps.json` (new)

3 steps with their usual time — commit it.

Sensitivity: 3 of 3 steps detect only a slowdown of ×2 or more.

### ⚠️ Requires action (2)

- **THRESHOLDS_LOW_SENSITIVITY**: 3 of 3 steps detect only a slowdown of ×2 or more: their usual range in the thresholds run is wide (steps called once per pass, or a noisy environment).<br>
  Hint: The thresholds run already used 1 worker, so the test environment itself is noisy or the steps are called rarely. Derive the thresholds on a quieter environment (a dedicated instance or a quieter time of day), or call these steps more often in the tests; more passes (run.passes.thresholds, now 5) help only steps called once or twice per pass.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_low_sensitivity)
- **THRESHOLDS_MULTIMODAL**: 1 step took clearly different times in different passes of this run: "A" (about 870 ms or about 1878 ms). Its limit covers the slower time, so it detects only big slowdowns, and a measurement run that hits a time not seen here can still fail.<br>
  Hint: If a step's time depends on test data or on waiting in the test (for example a step done only "if needed"), make it take the same path in every run, exclude it (measure.steps.exclude), or give it a fixed limit: replace its entry in the thresholds file with "maxMedian" (ms), "locked": true and a "note".<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_multimodal)

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · diff: thresholds-diff.md · playwright-performance-regression 2.0.0</sub>
