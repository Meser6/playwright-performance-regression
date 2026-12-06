<!-- pw-perf-summary:thresholds:qa -->

## ✅ Performance thresholds derived

playwright-performance-regression 2.0.0 · mode: thresholds · env: `qa` · 10 tests (10 passed, 0 failed) · `main@3f2a91c`

**Next:** commit `pw-perf-thresholds.json` (4 keys)

### Thresholds file `pw-perf-thresholds.json` (new)

4 endpoints with their usual time, 1 not measured — commit it.

Sensitivity: 4 of 4 endpoints detect only a slowdown of ×2 or more; 4 were seen in one pass only.

### ⚠️ Requires action (2)

- **THRESHOLDS_ENV_MISMATCH**: The source report was recorded for environment "qa", but the thresholds are written for environment none.<br>
  Hint: Check PW\_PERF\_ENV and run.env: the files are written for the current environment label.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_env_mismatch)
- **THRESHOLDS_LOW_SENSITIVITY**: 4 of 4 endpoints detect only a slowdown of ×2 or more: their usual range in the thresholds run is wide (endpoints called once per pass, or a noisy environment).<br>
  Hint: The thresholds run already used 1 worker, so the test environment itself is noisy or the endpoints are called rarely. Derive the thresholds on a quieter environment (a dedicated instance or a quieter time of day), or call these endpoints more often in the tests; more passes (run.passes.thresholds, now 10) help only endpoints called once or twice per pass.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_low_sensitivity)

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · diff: thresholds-diff.md · playwright-performance-regression 2.0.0</sub>
