# FAQ

## Why does the run take so long?

A thresholds run executes every measured test several times (5 passes by default), and a
measurement run repeats a slower one up to twice to confirm it; both use the same number of
workers, so the load on the backend and the timings are comparable. Browser tests run on 1 worker
in perf runs, because parallel browsers drown smaller slowdowns in noise
([Workers](cli.md#workers)). Why the passes are needed:
[Why a slowdown must repeat in 3 passes](performance-testing-101.md#why-a-slowdown-must-repeat-in-3-passes).
Measure a representative subset: tag tests with `@perf` and run
`PW_PERF_MODE=test npx playwright test --grep @perf`, or select projects with `--project`. See [Choosing the tests to measure](adoption.md#choosing-the-tests-to-measure)
and [The run takes 3 passes](troubleshooting.md#the-run-takes-3-passes).

## Where do false alarms come from?

With hundreds of endpoints, almost every run has one that is twice as slow for no reason in one
pass. Version 2.0 fails a run only when an endpoint is slower than usual in all 3 passes of the run,
so such jumps end as "not confirmed (probably chance)"; see
[Why a slowdown must repeat in 3 passes](performance-testing-101.md#why-a-slowdown-must-repeat-in-3-passes)
and [Why a run can pass with a suspicious endpoint](performance-testing-101.md#why-a-run-can-pass-with-a-suspicious-endpoint).
Alarms that remain usually come from thresholds derived on a different machine than the one running
the gate, or from an environment shared with other pipelines. Derive thresholds on the CI runners
([Thresholds](thresholds.md#deriving-thresholds-the-recommended-flow)), isolate the run
([CI](ci.md#isolation-of-the-environment-and-the-runner)), choose `thresholds: { preset: 'loose' }`
on a noisy environment, and keep the measurement job non-blocking (`continue-on-error`) for the
first weeks.

## Exit code 2: what now?

At least one endpoint key broke a limit in a way that blocks. Open
`reports/pw-perf/report.html` (or read the summary in the log): "What got slower" lists each
endpoint and step with its usual time, its limit and the time of this run. Click one: "How this was
decided" shows every pass, and "Measurements" the slowest samples and the tests that made the
requests. Then:

- a real regression: fix it, or, if the slowdown is accepted, re-derive the thresholds in that pull
  request so the reviewers see the change ([Thresholds](thresholds.md#when-to-derive));
- a known, temporary problem on one key: mute it with `gate`, `note` and `until`
  ([Muting](thresholds.md#muting-a-flaky-key));
- noise: see the previous question.

Step by step for someone new to this:
[What to do when the run fails](performance-testing-101.md#what-to-do-when-the-run-fails) and
[The run is red](troubleshooting.md#the-run-is-red-exit-code-2).

Exit code 3 is different: the measurement itself did not work. The summary lists the tool errors;
see [The run ended with an error](troubleshooting.md#the-run-ended-with-an-error-exit-code-3), and
each code is explained in [Troubleshooting](troubleshooting.md#codes).

## My endpoint got faster but the app is broken

Usually the endpoint now fails fast: a 401 or 500 in a few milliseconds instead of a 200 in
120 ms. Failed responses are not timed, so the time rules see nothing to compare. The `nonSuccess`
rule fails such a key when its thresholds entry has `maxNonSuccessRate` (every thresholds run since
1.1.0 writes it) and the main pass has at least 5 responses of the endpoint, and
`THRESHOLDS_ENTRY_NOT_TIMED` warns about it. A real run,
step by step: [Fast failures and workload changes](thresholds.md#fast-failures-and-workload-changes).

## Why does this endpoint detect only big slowdowns?

An endpoint called rarely, or one whose time varies a lot, has a wide usual range, and a smaller
slowdown is lost in that noise: an endpoint called 1–2 times per pass is watched only from about
×2.4–×3. The key details in the HTML report show "detects a slowdown of ×… or more" for each
endpoint. How to make it more sensitive:
[Why some endpoints detect only big slowdowns](performance-testing-101.md#why-some-endpoints-detect-only-big-slowdowns)
and [An endpoint detects only big slowdowns](troubleshooting.md#an-endpoint-detects-only-big-slowdowns).

## My mocked routes show up as endpoints

Requests answered with `page.route()` and `route.fulfill()` are still requests of the page, so they
are measured; the run names them with the warning `COLLECTOR_RESPONSES_MOCKED`. Exclude their URLs
with `measure.exclude`, or leave tests that rely on mocks out of the measured subset. See
[Mocked routes](adoption.md#mocked-routes).

## Can I measure Firefox or WebKit?

The measured projects are the ones your test command selects: all projects without `--project`,
except setup and teardown projects (dependencies and teardowns of other projects). So a Firefox or
WebKit project is measured when the command runs it, but the timing data those browsers report
differs and this is best effort, not tested on every release. Measure one browser engine per run,
e.g. `PW_PERF_MODE=test npx playwright test --project chromium`: samples of different engines go
into the same keys and give the warning `STATS_MULTIPLE_BROWSERS`.

## Is this a load test?

No. The package measures how long your backend takes to answer the requests of normal e2e tests,
one test at a time, and compares that with committed limits. It does not generate load and tells
you nothing about behaviour under many concurrent users. Use a load-testing tool for that.

## Are requests from the `request` fixture measured?

Yes, when the test imports `test` from the wrapped test object (`withPerfFixtures()` or
`playwright-performance-regression/test`). Calls of `request`, `page.request` and
`context.request` get their own keys with the prefix `request`, e.g. `request GET /api/orders/:id`,
next to `GET /api/orders/:id` for the same endpoint called by the page. Both live in
`pw-perf-thresholds.json`, and the Endpoints table of the report shows the source of each key.

They are separate keys on purpose: the browser times a request from sending it to the last byte,
while a `request` call is timed in the worker from the call to the response, with its own
connections, no CORS preflight and no browser cache. The difference is a few milliseconds and
constant, so each source gets limits from its own measurements and a slower backend shows in both,
but the numbers of the two sources must not be mixed.

A context made with `playwright.request.newContext()` is measured after
`trackRequestContext(context)` from `playwright-performance-regression/fixture` (in any fixture,
also a worker fixture) or `perf.trackRequestContext(context)` (in a test). In a fixture of the
object you pass to `withPerfFixtures()`, use the import: the `perf` fixture is typed only in tests
and in fixtures added after `withPerfFixtures()`, so `tsc` reports `perf` as missing there. Other HTTP clients (Node
`fetch`, axios) are not measured. To skip data setup calls, exclude their URLs with
`measure.exclude`.

## Does the package change my normal test runs?

No. Outside a measurement run `withPerf()` returns your config unchanged and `withPerfFixtures()`
only adds the `perf` fixture, whose methods do nothing there. Measurement runs are started by your test command with `PW_PERF_MODE=test` or
`PW_PERF_MODE=thresholds` in front of it.
