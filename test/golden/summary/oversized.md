<!-- pw-perf-summary:test:qa -->

## ❌ Performance: FAILED — 1000 endpoints too slow

playwright-performance-regression 2.0.0 · mode: test · env: `qa` · 48 tests (48 passed, 0 failed) · `main@3f2a91c`

**Next:** 1000 endpoints were slower than usual in all 3 passes, so the slowdown is probably real: look at what changed in them (the report shows the slowest tests); if this change is intended, derive thresholds again: `PW_PERF_MODE=thresholds npm run e2e:qa`

### What got slower (1000)

| | Endpoint | What changed | Result |
|---|---|---|---|
| ❌ | ```GET /0000/a\|b\\\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg``` | median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes); other endpoints ×1.07 | fails the run |
| ❌ | ```GET /0001/a\|b\\\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg``` | median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes); other endpoints ×1.07 | fails the run |
| ❌ | ```GET /0002/a\|b\\\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg``` | median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes); other endpoints ×1.07 | fails the run |
| ❌ | ```GET /0003/a\|b\\\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg``` | median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes); other endpoints ×1.07 | fails the run |
| ❌ | ```GET /0004/a\|b\\\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg``` | median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes); other endpoints ×1.07 | fails the run |

… and 995 more (see the HTML report)

<sub>[What "usually", "limit" and "confirmed" mean](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/performance-testing-101.md#glossary)</sub>

### ⚠️ Requires action (12)

- **TESTS_NOT_INSTRUMENTED**: Case 0: ```GET /0000/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```, ```GET /0001/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```, ```GET /0002/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg``` and more. A long text. A long text. A long te…<br>
  Hint: Ask `@team,` see `https://example.com/0` or ```GET /0000/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#tests_not_instrumented)
- **TESTS_NOT_INSTRUMENTED**: Case 1: ```GET /0001/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```, ```GET /0002/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```, ```GET /0003/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg``` and more. A long text. A long text. A long te…<br>
  Hint: Ask `@team,` see `https://example.com/1` or ```GET /0001/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#tests_not_instrumented)
- **TESTS_NOT_INSTRUMENTED**: Case 2: ```GET /0002/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```, ```GET /0003/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```, ```GET /0004/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg``` and more. A long text. A long text. A long te…<br>
  Hint: Ask `@team,` see `https://example.com/2` or ```GET /0002/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#tests_not_instrumented)
- **TESTS_NOT_INSTRUMENTED**: Case 3: ```GET /0003/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```, ```GET /0004/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```, ```GET /0005/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg``` and more. A long text. A long text. A long te…<br>
  Hint: Ask `@team,` see `https://example.com/3` or ```GET /0003/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#tests_not_instrumented)
- **TESTS_NOT_INSTRUMENTED**: Case 4: ```GET /0004/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```, ```GET /0005/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```, ```GET /0006/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg``` and more. A long text. A long text. A long te…<br>
  Hint: Ask `@team,` see `https://example.com/4` or ```GET /0004/a|b\|c/`x``y/@team/<img src=x>…ent/segment/segment/segment/segment/seg```.<br>
  [Docs](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#tests_not_instrumented)
- … and 7 more (see the HTML report)

**Checked:** 10 endpoints: 7 compared with their usual time (2 detect only a slowdown of ×2 or more), 1 checked against its limits only, 1 new with the default limit 2000 ms, 1 not checked (too few responses).

**Confirmation:** 1000 endpoints were slower than usual in the main pass → 1000 confirmed in this run (3 of 3 passes).

**Environment:** other endpoints ×1.07 compared with the thresholds run (limits adjusted).

<sub>Full report: report.html in the CI artifacts of [this run](https://github.com/acme/shop/actions/runs/123456789) · playwright-performance-regression 2.0.0</sub>
