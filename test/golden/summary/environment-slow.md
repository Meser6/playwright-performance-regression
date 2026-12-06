<!-- pw-perf-summary:test:- -->

## ✅ Performance: PASSED — nothing too slow or failing (7 endpoints checked)

> ⚠️ **Everything is slower than in the thresholds run: endpoints ×1.40**<br>
> This may be a regression of the whole application (for example a backend upgrade, new middleware or logging), not only a busier test environment. The package compares each endpoint and step with the others, so a slowdown of everything is not reported per endpoint or step. Check the load of the test environment and run again; if everything is still slower, look for a change that affects every request. [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#eval_environment_slow)

playwright-performance-regression 2.0.0 · mode: test · 48 tests (48 passed, 0 failed) · `main@3f2a91c`

**Checked:** 7 endpoints: 7 compared with their usual time (2 detect only a slowdown of ×2 or more, 1 of them because it takes 50 ms or less).

**Confirmation:** not needed: nothing was slower than usual in the main pass.

**Environment:** other endpoints ×1.40 compared with the thresholds run (limits adjusted).

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · playwright-performance-regression 2.0.0</sub>
