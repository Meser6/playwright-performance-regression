# Troubleshooting

Start with what you see: find it under [Symptoms](#symptoms). Each symptom says why it happens,
what to check and which codes belong to it. If the console, `summary.md` or the HTML report showed
a code with a `Docs` link, that link leads straight to the section of the code under
[Codes](#codes). Words such as "usual time", "limit" and "confirmed" are explained in the
[glossary](performance-testing-101.md#glossary).

## Symptoms

- [The run is red (exit code 2)](#the-run-is-red-exit-code-2)
- [The run ended with an error (exit code 3)](#the-run-ended-with-an-error-exit-code-3)
- [Confirmation could not finish (exit code 3)](#confirmation-could-not-finish-exit-code-3)
- [A slowdown was not confirmed](#a-slowdown-was-not-confirmed)
- [Everything got slower](#everything-got-slower)
- [An endpoint detects only big slowdowns](#an-endpoint-detects-only-big-slowdowns)
- [The run takes 3 passes](#the-run-takes-3-passes)
- [Tests fail only in a confirmation pass](#tests-fail-only-in-a-confirmation-pass)
- [A warning about thresholds from 1.x after upgrading](#a-warning-about-thresholds-from-1x-after-upgrading)
- [All endpoints are new after a URL change](#all-endpoints-are-new-after-a-url-change)
- [Nothing was measured](#nothing-was-measured)
- [Nothing was measured because a setup test failed (exit code 3)](#nothing-was-measured-because-a-setup-test-failed-exit-code-3)
- [The job summary or summary.md is missing](#the-job-summary-or-summarymd-is-missing)
- [The perf run takes much longer than a normal test run](#the-perf-run-takes-much-longer-than-a-normal-test-run)
- [A step failed but its endpoints did not get slower](#a-step-failed-but-its-endpoints-did-not-get-slower)
- [A mocked or never-ending endpoint is measured](#a-mocked-or-never-ending-endpoint-is-measured)
- [New steps show up in every run](#new-steps-show-up-in-every-run)

### The run is red (exit code 2)

**What you see**

```text
│ ❌ │ GET /api/orders/:id      │ median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes); │ fails the run │
❌  FAILED  1 endpoint too slow, 1 endpoint with failing responses
```

**Why it happens**

- An endpoint or a step was slower than usual in all 3 passes of the run. One slow pass is not
  enough: the package runs your tests again to confirm a slowdown, so this one repeated.
- An endpoint returned failing responses (such as 401 or 500) more often than its limit allows.
- An endpoint was slower than a limit someone wrote by hand (`maxMedian`), for example an agreed
  response time.
- A new endpoint has no entry in the thresholds file yet and was slower than the default limit.
- The muting of an endpoint has expired, so it fails the run again.

When the verdict ends with `; 1 endpoint could not be confirmed`, the slowdown above is still
certain: another endpoint was slower in the main pass, but a confirmation pass gave no time for it.
The warning [`EVAL_CONFIRMATION_INCOMPLETE`](#eval_confirmation_incomplete) under "Requires action"
says why; fix that too, because a slowdown of that endpoint is not checked until then.

**What to check**

1. Read the `Next:` line and the table with "what changed": each row says what was usual, the limit
   and what this run measured.
2. In the HTML report, open the endpoint. "How this was decided" shows every pass with its median
   and its limit.
3. The slowdown is intended (a new feature does more work): derive the thresholds again
   (`PW_PERF_MODE=thresholds <your test command>` in CI) and commit the new files in the same pull
   request.
4. The slowdown is not intended: report it to the team that owns the endpoint, with the HTML report.
5. The endpoint is known to be unstable and someone is fixing it: mute it until a date
   ([Muting](thresholds.md#muting-a-flaky-key)).

Step by step: [What to do when the run fails](performance-testing-101.md#what-to-do-when-the-run-fails).

**Codes:** [`THRESHOLDS_KEYS_ON_DEFAULTS`](#thresholds_keys_on_defaults),
[`THRESHOLDS_MUTE_EXPIRED`](#thresholds_mute_expired)

### The run ended with an error (exit code 3)

**What you see**

```text
❌ Errors (1)
  ❌ TESTS_FAILED_TOO_MANY: 30 of 101 test executions failed (29.7%, more than gate.maxFailedTestShare 10%); …
❌  ERROR  too many failed tests (30 of 101 executions); the performance result is not trustworthy
```

**Why it happens**

Exit code 3 is not a slowdown. The measurement itself did not work, so its result cannot be
trusted. The most common causes:

- Too many tests failed, so the samples of a large part of the tests are missing.
- The run stopped before all tests ran: a timeout, Ctrl+C, or the time limit of the CI job.
- A confirmation pass could not finish: see
  [Confirmation could not finish](#confirmation-could-not-finish-exit-code-3).
- The package config has an error, for example an option that does not exist.
- A thresholds file was written by a newer version of the package than the one installed, or is
  not valid JSON (for example after a merge conflict).

Errors in the package config and in a thresholds file stop the run while Playwright loads its
config, before the first test:

```text
playwright-performance-regression: invalid thresholds file (1 problem); no test was run
  - pw-perf-thresholds.json: …
```

Playwright then exits with code 1 and writes no `reports/pw-perf/outcome.json`; the CI recipes in
[ci.md](ci.md) read a missing file as exit code 3.

**What to check**

1. Read `❌ Errors` in the console or in `summary.md`. Each error has a code and a `Docs` link.
   An error before the first test is the first lines of the output instead.
2. `reports/pw-perf/outcome.json` has `exitCode` 3; the report lists the same errors. Without
   the file, the run stopped before the first test.
3. Fix the cause and run the measurement again. A run with exit code 3 says nothing about the speed
   of your application.

**Codes:** [`TESTS_FAILED_TOO_MANY`](#tests_failed_too_many), [`RUN_INCOMPLETE`](#run_incomplete),
[`EVAL_CONFIRMATION_INCOMPLETE`](#eval_confirmation_incomplete),
[`CONFIG_UNKNOWN_OPTION`](#config_unknown_option),
[`SCHEMA_VERSION_TOO_NEW`](#schema_version_too_new), [`TESTS_NOT_RUN`](#tests_not_run)

### Confirmation could not finish (exit code 3)

**What you see**

```text
❌ EVAL_CONFIRMATION_INCOMPLETE: 2 endpoints slower than usual in the main pass could not be confirmed:
  confirmation pass 1 of 2 produced no results (exit code 1): GET /api/orders/:id and GET /api/search?q.
```

**Why it happens**

An endpoint was slower than usual in the main pass, so the package ran your tests again to confirm
it. That confirmation pass gave no time for the endpoint:

- A test that passed in the main pass failed in that pass, often a flaky test ("had no samples of
  these endpoints, and 2 tests that passed in the main pass failed in it").
- The tests did not call the endpoint in that pass, usually because the test data changed ("the
  tests did not call them in this pass").
- A step of your test script before Playwright failed in that pass, for example seeding test data.
  The pass then "produced no results".
- The pass was stopped ("was interrupted"), for example by Ctrl+C, a hung step or a CI job that ran
  out of time.
- The pass "could not be started", for example because the package manager is no longer on the path.
- A setup project failed in that pass ("did not run the tests that depend on the setup project").

Why an error and not a green or red run: the slowdown was neither confirmed nor ruled out. A green
run could hide a real slowdown. A red run (exit code 2) would blame the application for a broken
test environment. When another endpoint is confirmed slower (or returns failing responses), the run
is red anyway (exit code 2) and `EVAL_CONFIRMATION_INCOMPLETE` is a warning under "Requires action":
the missing passes could only add slowdowns, so the red result is certain.

**What to check**

1. Find the confirmation pass in the log. It starts with a line like
   `Running confirmation 1 of 2 to rule out chance: npm run e2e`; the output of that pass is below it.
2. The hint of `EVAL_CONFIRMATION_INCOMPLETE` depends on the cause: the table in
   [its section](#eval_confirmation_incomplete) says what to do for each.
3. A test that failed only in the confirmation pass: if it fails only sometimes, make it more
   reliable or set `retries`; if it fails every time the tests run again, run the measurement
   through the npm script that prepares your test data, so every pass starts from the same state
   ([why](performance-testing-101.md#why-every-pass-repeats-your-whole-test-script)).
4. Look for the warnings `TESTS_FAILED_IN_CONFIRMATION` and `RUN_PASS_FAILED` in the same run: they
   name the tests or the pass that failed.
5. Run the measurement again.

**Codes:** [`EVAL_CONFIRMATION_INCOMPLETE`](#eval_confirmation_incomplete),
[`TESTS_FAILED_IN_CONFIRMATION`](#tests_failed_in_confirmation),
[`RUN_PASS_FAILED`](#run_pass_failed), [`RUN_PASS_INTERRUPTED`](#run_pass_interrupted),
[`RUN_PASS_SPAWN_FAILED`](#run_pass_spawn_failed)

### A slowdown was not confirmed

**What you see**

```text
Confirmation: 1 endpoint was slower than usual in the main pass → 1 not confirmed (probably chance).
```

In `summary.md` and the HTML report the endpoint is in "What got slower" with ℹ and the result
"not confirmed (probably chance)".

**Why it happens**

The endpoint was slower than usual in the main pass, but back to usual when the tests ran again.
With hundreds of endpoints, almost every run has one that is slow once for no reason: a busy
database, another job on the same server. A real slowdown repeats in every pass, so this one does
not fail the run.

**What to check**

1. Nothing, for a single run.
2. To see what happened, open the endpoint in the HTML report and read "How this was decided"
   (the [decision trail](performance-testing-101.md#decision-trail)). It shows each pass with its
   median and its limit, and the pass where the endpoint was back to usual.
3. The same endpoint is "not confirmed" in many runs in a row: report it to the team that owns it.
   If many endpoints do this on a shared, noisy environment, try
   [`thresholds.preset`](configuration.md#thresholdspreset) `'loose'`.

**Codes:** [`EVAL_NOT_CONFIRMED`](#eval_not_confirmed)

### Everything got slower

**What you see**

```text
Environment: other endpoints ×1.4 compared with the thresholds run (limits adjusted).
⚠ EVAL_ENVIRONMENT_SLOW: The other endpoints are ×1.4 slower than in the thresholds run (median of 40 endpoints): …
```

**Why it happens**

Most endpoints are slower than in the thresholds run, so the cause is usually not one endpoint:

- The test environment is busier, for example a shared QA environment used by other pipelines.
- The run used another or a slower CI machine.
- The run used another number of workers or shards than the thresholds run.

The package raises every limit by this factor before it checks an endpoint. So an endpoint that
fails anyway got slower than the rest. In the HTML report, "How this was decided" (the
[decision trail](performance-testing-101.md#decision-trail)) shows the factor of each pass, for
example `(other endpoints ×1.04)`.

**What to check**

1. The load of the test environment at the time of the run.
2. The workers in the start frame of the run, compared with the thresholds run.
3. Run the measurement again later.

A change that slows down the whole application looks the same as a slow environment
([Known limits](performance-testing-101.md#known-limits)). From ×1.25 the run shows the banner
"Everything is slower than in the thresholds run" under the verdict, also when it passed: if
everything is still slower after a second run, look for a change of the whole application
([`EVAL_ENVIRONMENT_SLOW`](#eval_environment_slow)).

**Codes:** [`EVAL_ENVIRONMENT_SLOW`](#eval_environment_slow),
[`EVAL_WORKERS_DIFFER`](#eval_workers_differ)

### An endpoint detects only big slowdowns

**What you see**

```text
Checked: 10 endpoints: 7 compared with their usual time (2 detect only a slowdown of ×2 or more), …
```

In the HTML report, "Usual time" of the endpoint says "detects a slowdown of ×2.08 or more".

**Why it happens**

The endpoint has a wide usual range: its time varied a lot in the thresholds run. This happens when
it is called only once or twice per pass, or when the environment was noisy. A smaller slowdown is
lost in that noise. With the default preset, an endpoint called 1–2 times per pass is watched only
from about ×2.4–×3 ([details](performance-testing-101.md#why-some-endpoints-detect-only-big-slowdowns)).

**What to check**

1. Call the endpoint more often in the measured tests.
2. With API-only tests on several workers (`run.apiOnly`), lower `workers` in the Playwright config;
   browser tests already run on 1 worker, so derive the thresholds on a quieter environment.
3. Give the thresholds run more passes (`run.passes.thresholds`, for example 7): this helps
   endpoints called once or twice per pass.
4. Use `thresholds.preset: 'strict'` only in a stable environment used only by your tests.

**Codes:** [`THRESHOLDS_LOW_SENSITIVITY`](#thresholds_low_sensitivity)

### The run takes 3 passes

**What you see**

```text
1 endpoint was slower than usual in the main pass (GET /api/cart). Running confirmation 1 of 2 to rule out chance: npm run e2e
confirmation 1 of 2: 1 endpoint still slower than usual (GET /api/cart). Running confirmation 2 of 2: npm run e2e
```

**Why it happens**

This is the confirmation. When something is slower than usual in the main pass, the package runs
your whole test command again, up to 2 more times, to rule out chance. A run then has 2 or 3
passes. When nothing is slower than usual, the run has 1 pass.

**What to check**

1. Measure a smaller set of tests, for example only tests tagged `@perf`
   ([`run.grep`](configuration.md#rungrep)).
2. Turn the confirmation off (`run.confirm: false` or `PW_PERF_CONFIRM=0`) only for tests that must
   not run twice. A slowdown then only warns, and almost every run has a false warning.

More: [Why does the run take so long?](faq.md#why-does-the-run-take-so-long)

**Codes:** [`EVAL_CONFIRMATION_OFF`](#eval_confirmation_off)

### Tests fail only in a confirmation pass

**What you see**

```text
⚠ TESTS_FAILED_IN_CONFIRMATION: 2 tests passed in the main pass but failed in confirmation pass 1 of 2; …
```

**Why it happens**

Every pass repeats your whole test command, not single tests. The most common cause is a flaky
test: it fails now and then in any pass, and a confirmation pass is just another chance to fail. A
test that creates data without preparing it first (a user that must not exist yet, an order with a
fixed number) can also pass the first time and fail every time after.

**What to check**

1. A test that fails only sometimes: make it more reliable, or set `retries` in the Playwright
   config.
2. A test that fails every time the tests run again: run the measurement through the npm script that
   prepares the test data, so every pass starts from the same state
   ([why](performance-testing-101.md#why-every-pass-repeats-your-whole-test-script)).
3. Make such tests create unique data or clean up after themselves.

The run keeps the test results of the main pass, so this warning alone does not fail it. When an
endpoint is left without a time to confirm, the run ends with
[exit code 3](#confirmation-could-not-finish-exit-code-3), or with exit code 2 when another
endpoint is confirmed slower.

**Codes:** [`TESTS_FAILED_IN_CONFIRMATION`](#tests_failed_in_confirmation)

### A warning about thresholds from 1.x after upgrading

**What you see**

```text
⚠ THRESHOLDS_METHOD_OUTDATED: Version 2.0 learns the usual range of every endpoint and step and confirms slowdowns …
⚠ Thresholds from 1.x: compared with an approximate usual time for information only until you derive them again
```

**Why it happens**

Your thresholds files come from version 1.x. They have no usual range, so the run works with an
approximate usual time (`usually ≈500 ms`) until you derive the thresholds again. A slowdown
against it is for information only: rows marked `ℹ` with "information only", and the run does not
fail because of them. Old median limits, new endpoints and failing responses still fail the run.
The warning repeats in every run. `SCHEMA_VERSION_TOO_NEW` is the other way round: a machine with an older
version of the package reads a file written by 2.0.

**What to check**

1. Run one thresholds run in CI (`PW_PERF_MODE=thresholds <your test command>`), review
   `thresholds-diff.md` and commit the files.
2. Use the same version of the package on every machine and in CI.

More: [From 1.x to 2.0](upgrading.md#from-1x-to-20).

**Codes:** [`THRESHOLDS_METHOD_OUTDATED`](#thresholds_method_outdated),
[`SCHEMA_VERSION_TOO_NEW`](#schema_version_too_new)

### All endpoints are new after a URL change

**What you see**

```text
⚠ THRESHOLDS_KEYS_ON_DEFAULTS: 25 endpoints have no entry in pw-perf-thresholds.qa.json and are checked with the default limit: …
```

The console and the report list them under "New endpoints".

**Why it happens**

An endpoint key is the method and the path, with numbers and IDs replaced
([endpoint key](performance-testing-101.md#endpoint-key)). When the paths, the host or the
`keys.*` options change, the keys change too. The new keys have no usual time and get the default
limit. The old entries are not seen in the run any more.

**What to check**

1. Run a thresholds run of all tests with `PW_PERF_PRUNE=1`: it adds the new keys and removes the
   old ones.
2. Review `thresholds-diff.md` and commit the files.

**Codes:** [`THRESHOLDS_KEYS_ON_DEFAULTS`](#thresholds_keys_on_defaults),
[`THRESHOLDS_UNSEEN_ENTRIES`](#thresholds_unseen_entries)

### Nothing was measured

**What you see**

```text
⚠ EVAL_NO_SAMPLES: The run recorded no samples, so nothing was checked.
```

**Why it happens**

- The tests import `test` straight from `@playwright/test` instead of the wrapped test object
  (`TESTS_NOT_INSTRUMENTED` names the files).
- The tests make no requests to the backend, or `use.baseURL` points elsewhere.
- The test command has `--reporter`, which replaces the reporter of the package.
- `measure.include`, `measure.exclude` or `keys.origins` filter out every request.
- No step was measured: the tests have no `test.step` blocks, or `measure.steps.include`,
  `exclude` or `categories` filter out every step. Then there is no steps thresholds file, and that
  is not a warning.
- Tests failed before they made a request. Then the hint and `Next:` say to fix the failed tests
  first. When a setup project failed and the tests that depend on it did not run at all, see
  [Nothing was measured because a setup test failed](#nothing-was-measured-because-a-setup-test-failed-exit-code-3).

**What to check**

1. Run `PW_PERF_MODE=check <your test command>`. It runs a few tests and shows the measured
   projects, the reporters, the requests and the top keys.
2. Remove `--reporter` from the measurement command.
3. See [adoption.md](adoption.md) for wrapping the test object.

**Codes:** [`EVAL_NO_SAMPLES`](#eval_no_samples), [`RUN_PROJECT_NO_REQUESTS`](#run_project_no_requests),
[`RUN_REPORTER_FLAG`](#run_reporter_flag)

### Nothing was measured because a setup test failed (exit code 3)

**What you see**

```text
❌ Errors (1)
  ❌ TESTS_NOT_RUN: Nothing was measured: the setup project "setup" failed, so the 3 tests that depend on it did not
    run.
    Hint: Fix the failing setup test (see the Playwright output above), then run the measurement again.
```

**Why it happens**

A test of a project that other projects name in `dependencies` (a login or a data setup) failed in
all its attempts. Playwright then does not run the tests that depend on that project, so the
package has nothing to measure for them. Until 2.0 such a run passed with "nothing was checked".

- Measurement run: when nothing was measured, the run ends with the error `TESTS_NOT_RUN` (exit
  code 3) and no confirmation pass. When only some measured projects depend on the failed setup,
  `TESTS_NOT_RUN` is a warning under "Requires action": the tests that ran are checked as usual
  (exit code 0 or 2; Playwright exits with 1 because of the failed setup test), and the endpoints of
  the tests that did not run are listed as thresholds entries not seen in this run. Do not remove
  those entries.
- Thresholds run: the pass is left out with `RUN_PASS_NOT_MEASURED`, and the thresholds come from
  the other passes. With fewer than 3 measured passes no thresholds file is written
  (`THRESHOLDS_SOURCE_INCOMPLETE`).

**What to check**

1. The Playwright output above the summary: the first failed setup test.
2. Whether it fails only sometimes, for example a login that times out: make it more reliable or
   give it `retries` in the Playwright config.
3. Run the measurement again.

**Codes:** [`TESTS_NOT_RUN`](#tests_not_run), [`RUN_PASS_NOT_MEASURED`](#run_pass_not_measured),
[`THRESHOLDS_SOURCE_INCOMPLETE`](#thresholds_source_incomplete), [`TESTS_FAILED`](#tests_failed)

### The job summary or summary.md is missing

**What you see**

No "Performance" section in the summary of the CI job, or no `reports/pw-perf/summary.md`.

**Why it happens**

- `PW_PERF_MODE=check` writes no `summary.md`.
- A shard run writes none: the merge job writes it.
- The job summary is off: `report.jobSummary: false` or `PW_PERF_JOB_SUMMARY=0`.
- Writing failed: `report.dir` is not writable, or the run cannot see the file of
  `GITHUB_STEP_SUMMARY` (for example inside a container).

**What to check**

1. Look for the warning `REPORT_SUMMARY_WRITE_FAILED` in the console: it says which file failed.
2. Check the recipes in [Markdown summary](ci.md#markdown-summary).

**Codes:** [`REPORT_SUMMARY_WRITE_FAILED`](#report_summary_write_failed)

### The perf run takes much longer than a normal test run

**What you see**

```text
│ Workers  │ 1 (browser tests, forced for measurement)                     │
│ Estimate │ ≈ 15 min, up to ≈ 45 min with confirmation (from the last run on 5 workers, adjusted to 1) │
```

A measurement or thresholds run that takes several times longer than `npm run e2e`.

**Why it happens**

- Perf runs use 1 worker for browser tests and up to the CPU core count for API-only tests
  (run.apiOnly); measurement runs use the number of the thresholds run. On a shared test
  environment parallel browsers drown smaller slowdowns in noise, so browser tests always run on
  1 worker; such a run takes about 3 times longer than on 5 workers.
- A measurement run has 1–3 passes of your test command, a thresholds run 5
  ([Why a slowdown must repeat in 3 passes](performance-testing-101.md#why-a-slowdown-must-repeat-in-3-passes)).
- `--workers` is not the way out: a perf run with another number of workers stops before the
  tests.

**What to check**

1. If the measured tests never open a browser (API tests only, the `request` fixture), set
   `run: { apiOnly: true }` first: they then run on the workers of your Playwright config, at most
   the CPU cores, instead of 1. The warning `RUN_NO_BROWSER_TESTS` suggests it.
2. Measure a subset: `run: { grep: '@perf' }` in the perf config, or `--grep @perf` in the
   command. `PW_PERF_MODE=check` shows the estimate first.
3. Only when that is not enough, split the run across machines with `--shard`
   ([Sharded runs](ci.md#sharded-runs)).

**Codes:** [`RUN_WORKERS_FLAG`](#run_workers_flag), [`RUN_NO_BROWSER_TESTS`](#run_no_browser_tests),
[`RUN_BROWSER_TESTS_PARALLEL`](#run_browser_tests_parallel)

### A step failed but its endpoints did not get slower

**What you see**

```text
⚠ EVAL_STEP_OUTSIDE_REQUESTS: Step "Create order" got slower (usually 4920 ms → 12900 ms), but none of the 12 endpoints called by its tests got slower: the extra time is outside requests (waiting in the test, a different path for the test data, or the page itself).
```

A step confirmed slower in 3 of 3 passes fails the run, while every endpoint of its tests is as
usual.

**Why it happens**

- The step's time depends on the test data or on waiting in the test: a step done only "if
  needed", a retry after 1 s, a different path for the data. The data are the same in all passes
  of a run, so confirmation does not filter it out.
- The page itself got slower (rendering, scripts): that is also time outside requests.
- An endpoint slowed down below its own smallest detectable slowdown also looks as usual.

**What to check**

1. In the HTML report open the step: "Usual time" says when the thresholds run saw two times, and
   the decision trail shows each pass.
2. Look at what the test waits for in this step and whether it depends on the data.
3. Make the step take the same path in every run, exclude it with `measure.steps.exclude`, or give
   it a fixed limit ([Steps with more than one usual time](steps.md#steps-with-more-than-one-usual-time)).

**Codes:** [`EVAL_STEP_OUTSIDE_REQUESTS`](#eval_step_outside_requests),
[`THRESHOLDS_MULTIMODAL`](#thresholds_multimodal)

### A mocked or never-ending endpoint is measured

**What you see**

```text
⚠ COLLECTOR_RESPONSES_MOCKED: 25 responses in 1 endpoint came from page.route() mocks (route.fulfill, routeFromHAR), not from the backend: GET /api/recommendations (25 of 25).
⚠ COLLECTOR_LONG_POLLING: 1 endpoint did not finish before the end of the test in at least half of its calls (long polling or streaming?): GET /api/poll (10 of 15 pending).
```

An endpoint with a usual time of about 1 ms, an entry with `maxErrorRate` 1 in the thresholds file,
or an endpoint that fails its error limit in every run.

**Why it happens**

- A test answers the request with `page.route()`: `route.fulfill()`, `routeFromHAR` or
  `route.fetch()` followed by `route.fulfill()`. The browser still reports the request, so it is
  measured. A HAR replay in one test and real calls in other tests end up in the same endpoint and
  mix their times.
- The endpoint is long polling or a streamed response: its requests are still open when the test
  ends and are recorded as `PENDING`, which counts as an error. An endpoint with only `PENDING`
  gets no entry in a thresholds run and is checked with the default error limit in every run.

**What to check**

1. Run `PW_PERF_MODE=check <your test command>`: both warnings name the endpoints.
2. Add their URLs to `measure.exclude`, keeping the defaults:
   `exclude: [...perfDefaults.measure.exclude, '/api/recommendations', '/api/poll']` (see
   [Mocked routes](adoption.md#mocked-routes) and
   [Long polling](adoption.md#long-polling-streaming-and-server-sent-events)).
3. Remove their old entries with a thresholds run with `PW_PERF_PRUNE=1`.

In Firefox mocked responses have no browser timing, so they are not named here; they are left
out of the time statistics anyway (`STATS_SAMPLES_WITHOUT_BROWSER_TIMING`).

**Codes:** [`COLLECTOR_RESPONSES_MOCKED`](#collector_responses_mocked),
[`COLLECTOR_LONG_POLLING`](#collector_long_polling),
[`COLLECTOR_REQUESTS_PENDING`](#collector_requests_pending)

### New steps show up in every run

**What you see**

```text
⚠ STEPS_HIGH_CARDINALITY: 12 new steps differ from entries in pw-perf-thresholds.steps.json only by the text in quotes, for example: Create milestone ":value", Open project ":value". The quoted text is probably test data, so every run adds new steps.
⚠ THRESHOLDS_KEYS_ON_DEFAULTS: 12 steps have no entry in pw-perf-thresholds.steps.json and are checked with the default limit: Create milestone "vapulus", Create milestone "zeta" and 10 others.
```

Every test run adds new steps on the default limit, and entries with the values of earlier runs
are not seen (`THRESHOLDS_UNSEEN_ENTRIES`). A thresholds run does not help: the next run has new
values again.

**Why it happens**

- Step titles hold test data, such as names from a data generator: `Create milestone "vapulus"`
  in one run, `Create milestone "zeta"` in the next. Each value gives its own step.
- In a thresholds run the same steps show up as steps measured in only one pass.
- A one-time change of labels in a page object also gives new steps once; that is not this
  symptom.

**What to check**

1. When the values are in quotes, set `measure.steps: { redactQuotedValues: true }`: the text in
   quotes becomes `:value` and each step keeps one key. The step keys change, so derive the step
   thresholds again with `PW_PERF_MODE=thresholds <your test command>`; until then the run shows
   `THRESHOLDS_SOURCE_MISMATCH` and new steps on the default limit.
2. Do not turn the option on when the quotes hold fixed labels: `Click "Save"` and
   `Click "Cancel"` would become one step.
3. When the values are not in quotes, keep them out of the title, add a pattern to
   `keys.extraIdPatterns` or exclude the step with `measure.steps.exclude` (see
   [steps.md](steps.md)).

**Codes:** [`STEPS_HIGH_CARDINALITY`](#steps_high_cardinality),
[`THRESHOLDS_KEYS_ON_DEFAULTS`](#thresholds_keys_on_defaults),
[`THRESHOLDS_UNSEEN_ENTRIES`](#thresholds_unseen_entries)

## Where codes appear

- **Console summary** at the end of a perf-mode run (after a separator line): tool errors under
  `❌ Errors`, then warnings that need a decision under `⚠ Requires action` (at most 10), each as
  `CODE: message` with a `Hint:` line and a `Docs:` link to its section on this page. Warnings that
  need nothing from you are one line of codes, `ℹ Information`; the report has their full text. The
  same warning repeated with other details is one entry, `CODE ×10, e.g.: message`.
- **`reports/pw-perf/report.json`**: the arrays `toolErrors` and `warnings` hold every issue of the
  run with its code, message and hint.
- **`reports/pw-perf/report.html`**: the Warnings tab with the same groups, every message and a link
  to its section.
- **Setup output (stderr)**: errors of the guided setup (`INIT_*`) and of the `pw-perf` binary
  that starts it (`CLI_*`).
- **Playwright output**: an invalid package config stops Playwright while it loads
  `playwright.config` with a list of `CONFIG_*` problems; a few rare collector and reporter
  failures are printed as a single line on stderr.

## Severity and exit codes

| Kind               | Effect                                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tool error         | The result cannot be trusted or the run could not be set up. The run ends with exit code **3**. See [The run ended with an error](#the-run-ended-with-an-error-exit-code-3). |
| Blocking violation | A key exceeded its thresholds in `test` mode. Exit code **2**. This is not an error code but a regression; see [The run is red](#the-run-is-red-exit-code-2).                |
| Warning            | Something to look at. The run continues and the exit code is not changed by it.                                                                                              |
| Info / diagnostic  | Recorded for context only; measurement works.                                                                                                                                |

The full exit code table is in [cli.md](cli.md#exit-codes). Options are described in
[configuration.md](configuration.md); thresholds in [thresholds.md](thresholds.md); setup in
existing projects in [adoption.md](adoption.md); CI in [ci.md](ci.md).

## Codes

One section per code, in alphabetical order. The first line says what kind of problem it is. A
code that belongs to a symptom links back to it on its `Symptom:` line. Notes that apply to a whole
group of codes:

- `CONFIG_*`: configuration errors are collected and reported together, each with the option path.
  Inside a test run they stop Playwright while it loads the config, so no `outcome.json` is
  written; read the list printed above Playwright's error.
- `CLI_*` and `INIT_*`: the package has no commands or options of its own.
  `npm init playwright-performance-regression` (or `npx pw-perf` in a project with the package
  installed) starts the guided setup; measurement runs are your own test command with the
  `PW_PERF_*` variables (see [Running](cli.md)).
- `COLLECTOR_*`: collector problems never change a test result. Diagnostics travel with the samples
  and appear as warnings in the report.
- `STEPS_*`: see [steps.md](steps.md) for the step timings.
- `MERGE_*` and `SHARD_*`: a perf-mode run with `--shard=i/n` writes
  `reports/pw-perf/shard-<i>-of-<n>.json` (in a measurement run after confirming a slowdown of its
  own endpoints and steps); `PW_PERF_MODE=merge npx pw-perf` in a merge job reads all shard files
  from `reports/pw-perf/` and evaluates them as one run. See
  [Sharded runs](ci.md#sharded-runs).
- Codes of thresholds runs (`PW_PERF_MODE=thresholds`): a refusal is a tool error (exit code 3)
  and writes no thresholds file.
- `SCHEMA_*` and `THRESHOLDS_KIND_MISMATCH` describe a file the package reads: a thresholds file, a
  run report, a samples attachment or the outcome file. An invalid thresholds file is a tool error
  (exit code 3); the keys of its kind are not evaluated and never fall back to default limits. An
  unreadable samples attachment is skipped with a tool error.

### ATTACHMENT_DUPLICATE

**Warning — requires action.** A test result had more than one samples attachment; all of them were processed. This
happens when two separately wrapped test objects are merged, or the fixtures are added twice in
another way. Apply `withPerfFixtures()` once, to the final test object.

### CHECK_RANDOM_HOST

**Warning, `check` only.** Some origins look generated per environment (a host label with three or
more digits, a random mix of letters and digits, a UUID). Their keys, or the normalization
fingerprint when it is the `baseURL` origin, would change on every CI instance. The hint contains a
ready `keys.origins` object with host patterns; see [dynamic-environments.md](dynamic-environments.md).
A wrong guess only costs this line.

### CLI_INTERNAL_ERROR

**Error (exit code 3).** An unexpected error in the setup command. This is a bug in the package;
please open an issue with the full message.

### CLI_UNKNOWN_COMMAND

**Error (exit code 3).** The `pw-perf` binary or the create package got arguments, e.g.
`npx pw-perf test` or `npm init playwright-performance-regression -- --yes`. They take none: run
your test command with `PW_PERF_MODE=test` (or `thresholds`, `check`), and control the setup with
`PW_PERF_LANG=<code>`, `PW_PERF_DRY_RUN=1` and `PW_PERF_NO_TUTORIAL=1` (see [Running](cli.md)).
The help is printed after the error.

### COLLECTOR_ATTACH_FAILED

**Error line on stderr.** The samples attachment could not be added to the test result, so the
samples of that test are lost; the reporter then counts it in
[`TESTS_NOT_INSTRUMENTED`](#tests_not_instrumented). The test result itself is not changed.
Report it if it repeats.

### COLLECTOR_CONTEXT_AUTO_TRACKED

**Warning — information, nothing to do.** The browser context of the `page` fixture was not created through the package's
`context` fixture (for example a custom `context` or `page` fixture built on
`browser.newContext()`, or a `context` override applied after `withPerfFixtures()`), so the
`page` override started tracking it. Measurement works. To track it directly, apply
`withPerfFixtures()` last in the `extend` chain and build custom `context` fixtures on the base
`context`; see [adoption.md](adoption.md).

### COLLECTOR_LISTENER_ERROR

**Warning — information, nothing to do.** An internal handler of the collector failed (attaching to a context, handling a
request event, or draining a context at test end); the event or context was skipped. This is a
bug in the package; please report it with the message.

### COLLECTOR_LONG_POLLING

**Warning — requires action.** At least half of the calls of these endpoints were still open when
the test ended (`PENDING`), even after waiting up to `measure.pendingTimeoutMs`: long polling or a
streamed response. Such a request has no time to watch, counts as an error and makes every test
wait at its end. Exclude these URLs with `measure.exclude`. The message lists up to 5 endpoints
with the number of their pending calls. It appears in the result of `PW_PERF_MODE=check` and in
test and thresholds runs; it does not change the result.

Symptom: [A mocked or never-ending endpoint is measured](#a-mocked-or-never-ending-endpoint-is-measured).

### COLLECTOR_OPERATION_UNKNOWN

**Warning — requires action.** A request matched an entry of [`keys.operations`](configuration.md#operations), but
no operation name could be read, so its sample keeps the key without an operation (for example
`POST /graphql`); the message gives the method, the pattern of the entry and how often it
happened. Typical causes: a GraphQL body that is not JSON, has neither `operationName` nor a named
operation and is not a persisted query, an `operationName` that is not a valid GraphQL name, a
batch with one such operation, a body cut at 64 KB before `operationName`, or a tRPC path without
procedure names. If the matched endpoint is not GraphQL or tRPC (for example a GraphiQL page),
narrow the `match` of the entry. The test result is not affected.

### COLLECTOR_REQUESTS_PENDING

**Warning — information, nothing to do.** Requests were still in flight when a test ended, even after waiting up to
`measure.pendingTimeoutMs`; they are recorded as `PENDING` and the message lists the keys with
the most of them. Typical sources are long polling, streaming responses and server-sent events.
Exclude such URLs with `measure.exclude` (this also removes the wait at test end), or raise
`measure.pendingTimeoutMs` for slow but finite requests. An endpoint pending in at least half of
its calls also gets [`COLLECTOR_LONG_POLLING`](#collector_long_polling).

Symptom: [A mocked or never-ending endpoint is measured](#a-mocked-or-never-ending-endpoint-is-measured).

### COLLECTOR_REQUEST_CONTEXT_NOT_TRACKED

**Warning — requires action.** `trackRequestContext()` got an object that is not an `APIRequestContext`, so nothing
was measured for it. Pass the object returned by `playwright.request.newContext()`. The test result
is not affected.

### COLLECTOR_RESPONSES_MOCKED

**Warning — requires action.** Responses of these endpoints came from `page.route()` in your tests
(`route.fulfill()`, `routeFromHAR`, or `route.fetch()` followed by `route.fulfill()`), not from your
backend, so their times say nothing about it; an endpoint with both mocked and real responses (for
example a HAR replay in one test) mixes the two. The message lists up to 5 endpoints with the number
of mocked responses out of all their responses. Exclude the mocked URLs with `measure.exclude`, or
keep the tests that mock them out of the measured run. The package recognises a mocked response by
its browser timing (no request was sent), in Chromium and WebKit. It appears in the result of
`PW_PERF_MODE=check` and in test and thresholds runs; it does not change the result.

Symptom: [A mocked or never-ending endpoint is measured](#a-mocked-or-never-ending-endpoint-is-measured).

### COLLECTOR_SAMPLE_LIMIT_REACHED

**Warning — information, nothing to do.** A single test made more than 20 000 measured requests; the samples above the limit
were dropped (the message gives the number). Split the test, or skip requests that do not need
measuring with `measure.exclude`.

### COLLECTOR_TIMING_FAILED

**Warning — information, nothing to do.** Reading the timing or response of a finished request failed, so its sample was
skipped. This is a bug in the package or in the browser protocol; please report it.

### CONFIG_BASEURL_EMPTY

**Warning — requires action.** `use.baseURL` of a measured project is empty, or its host contains `undefined` or
`null` (for example `https://undefined.example.com`, the result of an unset environment
variable). The tests probably run against the wrong address. If `baseURL` comes from environment
variables, run the tests through the script that sets them, e.g. `PW_PERF_MODE=test npm run
e2e:qa` (`yarn e2e:qa`, `pnpm run e2e:qa`: the hint uses the package manager of the project).

### CONFIG_CHANGED_IN_PROCESS

**Warning — requires action.** `withPerf()` was called more than once in the same process with a different package
config; the last call wins. This happens when several config files wrap themselves or a shared
base config is wrapped as well as the final one. Apply `withPerf()` once, to the config that is
actually run.

### CONFIG_DUPLICATE_ORIGIN_LABEL

**Warning — requires action.** Two or more origins get the same label, so their requests end up in the same
endpoint keys. It comes from `keys.origins` entries with the same label, or from the `baseURL` of
several measured projects (each `baseURL` origin gets the empty label unless `keys.origins`
labels it). Give each origin its own label, unless merging their keys is what you want.

### CONFIG_FILE_NOT_PASSED

**Warning — requires action.** A `pw-perf.config.*` file lies next to the Playwright config, but `withPerf()` was
called without a second argument, so the run uses the default settings. The package never loads
the file by itself: import it in `playwright.config.ts` and pass it,
`withPerf(defineConfig({ ... }), perfConfig)` (in a CommonJS config:
`withPerf(config, require('./pw-perf.config').default)`). To use the defaults on purpose, delete
the file or pass `{}`.

### CONFIG_INTERNAL_OPTION

**Warning — information, nothing to do.** The package config sets an internal option of the comparison method, such as
`thresholds.method.z` or `checks.errors.margin`. The value applies; the message shows it next to
the value of the preset (or the default). These options exist to calibrate the method: in everyday
work use `thresholds.preset` (`'strict'` catches smaller slowdowns, `'loose'` gives fewer false
alarms) and remove the option. See [Internals](configuration.md#internals).

### CONFIG_INVALID_REGEX

**Error.** A `{ "regex": ..., "flags": ... }` pattern in `measure.include`, `measure.exclude` or
the key options does not compile as a JavaScript regular expression. The message contains the
reason from the regex engine. Fix the expression or use a plain substring instead.

### CONFIG_INVALID_TYPE

**Error.** An option has the wrong type, for example a string where a number is expected. Also
reported for `keys.keyBuilder` when it is not a function, when it is used in a `.json` config
file (functions cannot be written in JSON; move the config to a `.ts` or `.js` file) or when a
config snapshot in a report was edited. Fix the value as shown in the hint.

### CONFIG_INVALID_VALUE

**Error.** An option has the right type but an invalid value: out of range, not one of the
allowed values, or inconsistent with another option. Examples: a lower bound above its upper
bound, a percentile level below `p50`, every rule disabled, a
`thresholds.preset` other than `strict`, `normal` or `loose`, a `PW_PERF_ENV` or `PW_PERF_PASSES` value out of
range, or the environment label `steps` or `requests`, which are parts of the thresholds file
names (`pw-perf-thresholds.steps.json`). The message names the option and the value received.

### CONFIG_NO_MEASURED_PROJECT

**Error.** No project is measured: the test command runs only setup or teardown projects
(projects named in `dependencies` or `teardown` of another project), for example
`--project setup`. Select the projects with the tests to measure instead; their setup projects
run with them. Without `--project` every project that is not a setup or teardown project is
measured.

### CONFIG_PERCENTILE_IS_P99

**Removed in 2.0.0.** In 1.x: the evaluated percentile was set to 99 while the p99 rule was on, so
both checked the same value. Since 2.0.0 only the median fails a run.

### CONFIG_RESOURCE_TYPE_LONG_LIVED

**Warning — requires action.** `measure.resourceTypes` includes `"eventsource"`. Server-sent event connections
normally stay open for the whole test and are recorded as `PENDING` samples, which adds wait time
at the end of each test. Remove `"eventsource"` unless those requests finish inside the test.

### CONFIG_SLOW_MO

**Warning — information, nothing to do.** `use.launchOptions.slowMo` is greater than 0 in a project measured in this run
(projects outside the run and setup projects do not count). `slowMo` adds a fixed delay to every
browser action of a step; endpoint timings are not affected. It does not make steps less sensitive:
the fixed part also makes their timings steadier between passes. The same `slowMo` in the thresholds run and the measurement gives no false alarms;
after changing it, derive the thresholds again. To leave it out, remove `slowMo` for perf-mode runs, or set
`run: { overrideSlowMo: true }` in the package config: perf mode then sets `slowMo` to 0 in every
measured project (setup projects keep it). `slowMo` set with `test.use()` in a test file is not
changed.

### CONFIG_UNKNOWN_OPTION

**Error.** The package config has an option the package does not know, usually a typo or an
option at the wrong level. When a known name is close, the message suggests it ("Did you
mean ...?"). Rename or remove the option; [configuration.md](configuration.md) lists every
option. Options removed in 2.0 (the margins, `minSamples` and the rules p95, p99, Apdex and
Wilson, `gate.hardLimitFactor`, `run.passes.test`) get a hint about what replaced them instead;
see [upgrading.md](upgrading.md#removed-options-20).

Symptom: [The run ended with an error (exit code 3)](#the-run-ended-with-an-error-exit-code-3).

### EVAL_CONFIRMATION_INCOMPLETE

**Error — the result is not trustworthy (exit code 3) when nothing else fails the run. Warning —
requires action, when the run already fails because of a confirmed slowdown or failing responses
(exit code 2).** An endpoint (or step) was slower than usual in the main pass, but a confirmation
pass gave no time for it. The message says which pass and why, for example:

```text
2 endpoints slower than usual in the main pass could not be confirmed: confirmation pass 1 of 2 produced no results (exit code 1): GET /api/orders/:id and GET /api/search?q.
```

The exit code depends on the rest of the run. When another endpoint is confirmed slower in all 3
passes, or returns failing responses, the run is red (exit code 2) and this entry is a warning that
ends with "The run fails anyway; they may be slower too.": the missing passes could only add
slowdowns, so the red result is certain. Otherwise the slowdown was neither confirmed nor ruled out
and the result is not trustworthy (exit code 3): a green run would let a real slowdown pass
unnoticed, and exit code 2 would report a broken test environment as a slowdown of the application.
A pass that was interrupted or could not be started follows the same rule, also in a sharded run
where another shard confirmed a slowdown.

The end of the message names the cause; each cause has its own hint:

| End of the message                                                                         | What to check and do                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `had no samples of these endpoints, and 2 tests that passed in the main pass failed in it` | A test failed only in this pass (`TESTS_FAILED_IN_CONFIRMATION` names it). If it fails only sometimes, make it more reliable or set `retries` in the Playwright config; if it fails every time the tests run again, run the measurement through the npm script that prepares the test data. |
| `had no samples of these endpoints (the tests did not call them in this pass)`             | The tests called the endpoints in the main pass but not in this pass, usually because the path depends on the test data. Run the measurement through the npm script that prepares the test data.                                                                                            |
| `produced no results (exit code 1)`                                                        | The test command ended before the tests produced results, usually because a step before them failed (for example seeding test data). Read the output of that pass in the log; `RUN_PASS_FAILED` names it too.                                                                               |
| `was interrupted`                                                                          | The pass was stopped by a signal. If nobody stopped it, a step probably hung or the CI job ran out of time. Run the measurement again.                                                                                                                                                      |
| `could not be started`                                                                     | The command of the pass did not start, for example because the package manager is no longer on the path. Check that the test command runs on its own.                                                                                                                                       |
| `did not run the tests that depend on the setup project "E2E-Setup", which failed`         | A setup project failed in that pass, so the pass was not measured (`RUN_PASS_NOT_MEASURED`). Fix the setup test; give it `retries` if it fails only sometimes.                                                                                                                              |
| `did not run 12 of 60 measured tests`                                                      | Tests did not run in that pass without a failed setup project: look for a crashed worker or a failing global setup in the output of that pass.                                                                                                                                              |
| `had no samples`                                                                           | The pass recorded nothing: look for failed tests or an error before the tests in the output of that pass.                                                                                                                                                                                   |

Fix the cause, then run the measurement again.

Symptom: [Confirmation could not finish (exit code 3)](#confirmation-could-not-finish-exit-code-3), [The run ended with an error (exit code 3)](#the-run-ended-with-an-error-exit-code-3).

### EVAL_CONFIRMATION_OFF

**Warning — information, nothing to do.** Confirmation passes are off (`run.confirm: false` or `PW_PERF_CONFIRM=0`), so a
slowdown seen in the main pass is reported as a warning and does not fail the run. Absolute
limits (`maxMedian`), errors and non-success responses still fail it. Turn confirmation on again
unless the tests must not run twice: a single pass gives a false alarm in almost every run.

Symptom: [The run takes 3 passes](#the-run-takes-3-passes).

### EVAL_ENVIRONMENT_SLOW

**Warning — requires action, or information when another warning explains it.** From ×1.25
(`thresholds.method.environmentWarnFactor`, an internal option) the warning is shown under the
verdict as a banner, also when the run passed: in the console, `summary.md`, the HTML report and
`junit.xml`, with the headline "Everything is slower than in the thresholds run: endpoints ×1.38".
Endpoint limits are adjusted to the other endpoints, so a slowdown of every endpoint does not fail
the run because of endpoints and no single endpoint is reported. Step limits are adjusted only to
the other steps (in an E2E suite mostly the time of the page), so steps that wait for many requests
can still be reported as slower and fail the run; with the banner, a slowdown of the whole
application is then more likely than chance. In our tests, every endpoint ×1.5 slower gave
"endpoints ×1.38" and a green run without any slower endpoint; every endpoint ×1.3 slower gave the
banner "endpoints ×1.29" and a red run because of steps that depend on requests. What to do, in
this order:

1. Check the load of the test environment and run again.
2. If everything is still slower, look for a change that affects every request: a backend upgrade,
   new middleware, logging, another configuration of the environment. Compare with a run from before
   the change (the ratio on the line `Environment:` and in the Environment table of Run & config in
   the HTML report).

Most endpoints (or steps) of this run are slower than in the thresholds run by the ratio in the
message (`×1.35`), measured as the median over the keys that have a usual time. Each key is compared
with limits adjusted by it, so a slower runner or environment does not fail every key at once. The
warning is only information, without the banner, when `EVAL_WORKERS_DIFFER` already explains it or
the thresholds file comes from 1.x: the known cause is the action. A smaller slowdown of everything
(a ratio below ×1.25) gives no banner. The warning does not fail the run.

Symptom: [Everything got slower](#everything-got-slower).

### EVAL_NOT_CONFIRMED

**Warning — information, nothing to do.** An endpoint (or step) was slower than usual in the main pass but not when the
test command ran again: the slowdown was not confirmed and is probably chance. It does not fail
the run. A real slowdown repeats in every pass; if the same key shows up in the next runs, look at
it in the report.

Symptom: [A slowdown was not confirmed](#a-slowdown-was-not-confirmed).

### EVAL_NO_SAMPLES

**Warning — requires action.** The run recorded no samples, so nothing was evaluated. Tests must use the fixtures of
a test object wrapped with `withPerfFixtures()`, and the `measure` options (`include`, `exclude`,
`resourceTypes`) must not filter out every request. See also
[`TESTS_NOT_INSTRUMENTED`](#tests_not_instrumented). When tests failed, the hint says to fix them
first: a test that fails before its requests records nothing. A failed setup project whose
dependent tests did not run gives [`TESTS_NOT_RUN`](#tests_not_run) instead.

Symptom: [Nothing was measured](#nothing-was-measured).

### EVAL_PERCENTILE_MISMATCH

**Removed in 2.0.0.** In 1.x: the thresholds file was derived for another percentile than the one the
run evaluated. Since 2.0.0 percentiles are shown in the report but not compared with limits.

### EVAL_STEP_OUTSIDE_REQUESTS

**Warning — requires action.** A step fails the run, but none of the endpoints called by its tests
got slower, so the extra time is outside requests: waiting in the test, a different path for the
test data, or the page itself. Example: `Step "Create order" got slower (usually 4920 ms → 12900 ms),
but none of the 12 endpoints called by its tests got slower: …`. If the step's time depends on test
data or on waiting in the test, make it take the same path in every run, exclude it
(`measure.steps.exclude`) or give it a fixed limit
([Steps with more than one usual time](steps.md#steps-with-more-than-one-usual-time)); otherwise
look at what the step waits for. The step still fails the run.

The rule is simple, so read it with care: it looks at all endpoints of the step's tests, not only
those called during the step (an endpoint slowed down in another step of the same test holds the
warning back); an endpoint slowed down less than it can detect counts as not slower; and traffic
that is not measured (other resource types, `measure.exclude`, WebSocket) counts as outside
requests.

Symptom: [A step failed but its endpoints did not get slower](#a-step-failed-but-its-endpoints-did-not-get-slower).

### EVAL_WORKERS_DIFFER

**Warning — requires action, or information when another warning explains it.** This measurement run uses another number of workers than the thresholds run it
compares with (`generated.workers` of the thresholds file): the load on the backend differs, so
timings are noisier and false alarms are more likely. A measurement run takes the number of
workers of the thresholds run (see [Workers](cli.md#workers)), so the hint names the cause:
fewer CPU cores than the thresholds run had (measure on a similar machine, or derive the
thresholds on this one), endpoints and steps files from different thresholds runs (derive both in
one run), or something that changes `workers` after `withPerf()` in the Playwright config or in the
test command (`--workers` itself stops a perf run before the tests:
[`RUN_WORKERS_FLAG`](#run_workers_flag)). It also appears
when the measurement is split into another number of shards than the thresholds run
(`generated.shards`): 4 shards with 3 workers each load the backend like 12 workers, so derive the
thresholds with the same `--shard` split ([Sharded runs](ci.md#sharded-runs)). With a thresholds
file from 1.x the warning is only information: `THRESHOLDS_METHOD_OUTDATED` already asks for new
thresholds. The warning does not fail the run.

Symptom: [Everything got slower](#everything-got-slower).

### HTML_RENDER_FAILED

**Error — the result is not trustworthy (exit code 3).** The HTML report could not be rendered. `report.json` is complete
and records the error. This is a bug in the package; please report it with the message.

### HTML_WRITE_FAILED

**Error — the result is not trustworthy (exit code 3).** `report.html` could not be written to `report.dir`; `report.json`
is kept. Check that the directory is writable, then run again.

### INIT_MANUAL_STEP

**Info.** The wizard left a file unchanged because it did not recognize its layout or the file
already exists with other content: a config with another wrapper, several test objects or
`mergeTests()`, an existing script or CI file, a GitLab main file that must include the new job,
or a project that uses pnpm or yarn instead of npm. The hint shows the exact change to make by
hand. [adoption.md](adoption.md) lists the layouts `init` changes by itself.

### INIT_NO_PLAYWRIGHT_CONFIG

**Error (exit code 3).** The guided setup found no `playwright.config.*` in the current directory.
Run it in the directory of `playwright.config`; in a monorepo, in the package with the Playwright
tests.

### INIT_NO_TAGGED_TESTS

**Info.** No test is tagged `@perf` yet. The wizard measures all tests by default either way. To
measure a subset, tag tests with `test('title', { tag: '@perf' }, ...)` and choose `@perf`; see
[adoption.md](adoption.md).

### INIT_PLAYWRIGHT_TOO_OLD

**Error (exit code 3).** The project's `@playwright/test` is older than the lowest supported
version. Update it, then run `init` again.

### INIT_TEST_OBJECT_MANUAL

**Warning.** Nothing is measured yet: the wizard found no fixtures module it could wrap without
touching your test files, so it changed none and showed a red box with the code to paste. Either
wrap the `test` exported by your fixtures file — `export const test =
withPerfFixtures(base.extend({ ... }))` with `withPerfFixtures` from
`playwright-performance-regression/fixture` — or import `test` and `expect` from
`playwright-performance-regression/test` instead of `@playwright/test` in your test files.
[adoption.md](adoption.md) covers `mergeTests`, several test objects and playwright-bdd.

### INIT_WRITE_FAILED

**Error (exit code 3).** A file could not be written while applying the changes. Check the
permissions of the file and its directory, then run `init` again.

### MERGE_ENV_IGNORED

**Warning — information, nothing to do.** `PW_PERF_ENV`, `PW_PERF_PRUNE` or `PW_PERF_PASSES` was set in the merge job with a
value other than the one in the shard files. These variables belong to the test command: the merge
uses the values of the shard files. Set them in the shard jobs.

### MERGE_INTERNAL_ERROR

**Error — the result is not trustworthy (exit code 3).** An unexpected error in the merge. This is a bug in the package;
please open an issue with the full message.

### MERGE_NO_SHARD_FILES

**Error — the result is not trustworthy (exit code 3).** The merge found no `shard-<i>-of-<n>.json` file in
`reports/pw-perf/` of the working directory; no report and no `outcome.json` are written. Download
the shard files of all shard jobs to `reports/pw-perf/` (in GitHub Actions: `download-artifact`
with `merge-multiple: true`) and run the merge from the root of the checkout. With a custom
`report.dir` the shards write their files there; copy them to `reports/pw-perf/` of the merge job.
A shard job that stopped before its tests writes no shard file: when every shard job failed with
exit code 1, look at its log, e.g. for an [invalid thresholds file](#schema_validation_failed).

### MERGE_SHARDS_DIFFERENT_COMMIT

**Warning — requires action.** The shards ran on different commits, so they measured different code. The merge goes
on. Merge the shard files of one pipeline run; re-run all shards after a new commit.

### MERGE_SHARDS_DIFFERENT_HOSTS

**Warning — information, nothing to do.** The shards ran on machines with different CPU, core count or system. Different
machines add noise to the statistics; the summary shows a table of the shards. Run all shards on
the same machine type, and derive the thresholds with the same number of shards and machine type
as the measurement.

### MERGE_SHARD_DUPLICATE

**Error — the result is not trustworthy (exit code 3).** Two files belong to the same shard number, usually a file of an
earlier run left in `reports/pw-perf/`. Nothing is evaluated. Keep one file per shard; start the
merge job from a clean checkout.

### MERGE_SHARD_INVALID

**Error — the result is not trustworthy (exit code 3).** A shard file is no valid JSON, has another format version or lacks
fields, e.g. after a truncated upload or a manual edit. The file is skipped and its shard counts as
missing. Use the shard files exactly as the shard jobs wrote them.

### MERGE_SHARD_MISMATCH

**Error — the result is not trustworthy (exit code 3).** The shard files differ in a field that must be the same on every
machine: package version, Playwright version, mode, environment label, number of shards, package
config, normalization or paths. The message names the field and the files. Nothing is evaluated.
Common causes: shard files of two runs in one folder, a different `--shard=i/n` total in one job,
or a different lock file on one machine. Merge the files of one pipeline run.

### MERGE_SHARD_MISSING

**Error — the result is not trustworthy (exit code 3).** Some shard numbers from 1 to n have no file, e.g. a shard job hit its
time limit or did not upload its artifact. The report covers the other shards for diagnosis, but no
thresholds files are written. Warnings that only the missing data causes are left out of the
report: `THRESHOLDS_UNSEEN_ENTRIES` (keys called only by the tests of the missing shard),
`THRESHOLDS_WORKLOAD_SHIFT` and `THRESHOLDS_ENTRIES_NOT_EVALUATED` (keys called also in the missing
shard have fewer samples); the counts in the `Checked:` line and the key data stay. Check the shard
jobs; every shard must upload `reports/pw-perf/shard-*.json`, also when it failed (`if: always()`).
A shard job that stopped before its tests (a config error such as an invalid thresholds file, exit
code 1) writes no shard file: see its log.

### MERGE_WRONG_DIRECTORY

**Error — the result is not trustworthy (exit code 3).** The Playwright config the shards ran with is not found below the
working directory of the merge, so the thresholds files could not be located. Run the merge from
the directory where the shards ran the test command (in CI: the root of the checkout).

### MODE_INVALID_VALUE

**Error.** A `PW_PERF_*` environment variable has an invalid value: `PW_PERF_MODE` other than
`test`, `thresholds` or `check`, `PW_PERF_PASSES` that is not an integer from 3 to 1000 in a
thresholds run or that is set in a measurement run (it has 1 pass and up to 2 confirmation passes
since 2.0; `PW_PERF_CONFIRM=0` turns them off), `PW_PERF_PASS`
that is not `k/N` with 2 ≤ k ≤ N (the package sets it for passes 2 to N), `PW_PERF_ENV` that is
not a valid environment label, `PW_PERF_MAX_TESTS` outside 1–1000, `PW_PERF_PRUNE`
other than `1`, or, in the guided setup, `PW_PERF_DRY_RUN` or `PW_PERF_NO_TUTORIAL`
other than `1` and `PW_PERF_LANG` that is not one of `en`, `es`, `fr`, `pl`, `it`, `uk`, `ru`
(the setup then stops with exit code 3 before its first question). `PW_PERF_REPEAT` was renamed to `PW_PERF_PASSES`: a set
`PW_PERF_REPEAT` is an error with that hint. An invalid value never silently turns perf mode off. Fix or unset the variable,
e.g. `PW_PERF_MODE=test npm run e2e` (see [cli.md](cli.md)).

### NORMALIZE_HIGH_CARDINALITY

**Warning — requires action.** Ten or more keys differ only in one path segment (for example `/users/alice`,
`/users/bob`, ...), which usually means test data in the URL. Each such key gets few samples and
cannot be evaluated well. Replace the segment with `keys.extraIdPatterns` or a `keys.keyBuilder`
function. See also [faq.md](faq.md).

Page navigations (requests of type `document`) that differ only in a route name (`/assets`,
`/buildings`, ...) do not count, so a single-page app with many routes gets no warning. A page path
counts when the differing segment has a digit, a dot or another character other than a letter,
`-` and `_`, or is longer than 32 characters (`/reports/2026-11-18`, `/users/jan.kowalski`). API
requests (`xhr`, `fetch`) count as before.

### NORMALIZE_KEY_BUILDER_INVALID

**Warning — requires action.** `keys.keyBuilder` returned something other than a non-empty string or `undefined`;
the built-in normalization was used. Return the whole key as a string, or `undefined`.

### NORMALIZE_KEY_BUILDER_THREW

**Warning — requires action.** Your `keys.keyBuilder` function threw an exception for a request; the built-in
normalization was used for it. Fix the function so it never throws; return `undefined` to use the
built-in rules.

### NORMALIZE_KEY_TRUNCATED

**Warning — information, nothing to do.** An endpoint key was longer than 2000 characters, so it was shortened and ended with
a hash. Long keys usually contain ids or data that the built-in patterns do not recognize;
replace them with `keys.extraIdPatterns` or a `keys.keyBuilder` function.

### NORMALIZE_TOO_MANY_KEYS

**Warning — requires action.** The run has more than 1000 endpoint keys. Check the keys in the report for test data
and normalize it with `keys.extraIdPatterns`, `keys.dropQueryParams` or `keys.keyBuilder`.

### NORMALIZE_UNSUPPORTED_URL

**Warning — information, nothing to do.** A request URL could not be parsed or does not use `http`/`https`; the sample was
skipped. Usually harmless.

### NOT_WRAPPED_WITH_PERF

**Warning — requires action.** Perf mode is on, but `withPerf()` was not applied to the Playwright config, so the
default package config is used and every project is treated as measured. Wrap the config:
`export default withPerf(defineConfig({ ... }), perfConfig)` with `withPerf` from
`playwright-performance-regression/config`, or run `npm init playwright-performance-regression`.

### OUTCOME_WRITE_FAILED

**Error line on stderr.** The reporter could not write the outcome file (`outcome.json` in
`report.dir`), so the exact result is missing. Check that the directory is writable.

### REPORTER_INTERNAL_ERROR

**Error — the result is not trustworthy (exit code 3).** An unexpected error in the package reporter. This is a bug in the
package; please open an issue with the full message.

### REPORT_JUNIT_WRITE_FAILED

**Error — the result is not trustworthy (exit code 3).** `junit.xml` could not be built or written to `report.dir`;
`report.json` is kept and records the error. Check that the directory is writable, then run
again. A build error is a bug in the package; please report it with the message. To skip the
file, set `report.junit` to `false`.

### REPORT_SUMMARY_WRITE_FAILED

**Warning — requires action.** The [Markdown summary](ci.md#markdown-summary) could not be written.
The result of the measurement, the exit code and the other reports (`report.json`, `report.html`,
`junit.xml`) are valid. The message says which place failed:

- `summary.md` in `report.dir`: check that the directory is writable.
- The GitHub Actions job summary (`GITHUB_STEP_SUMMARY`): the file does not exist (e.g. the run is
  in a container that does not see it) or would grow above 1 MiB, the limit of GitHub for one step.
  Run the measurement in its own workflow step, or set `PW_PERF_JOB_SUMMARY=0` if the workflow
  writes its own summary.
- `summary.md could not be built` is a bug in the package; please report it with the message.

Symptom: [The job summary or summary.md is missing](#the-job-summary-or-summarymd-is-missing).

### REPORT_WRITE_FAILED

**Error — the result is not trustworthy (exit code 3).** `report.json` could not be written to `report.dir`. Check that the
directory is writable and the disk is not full.

### RUN_BROWSER_TESTS_PARALLEL

**Warning — requires action.** Tests opened a browser, but the run used more than 1 worker
("3 tests opened a browser, but the run used 4 workers: …"). Parallel browsers load the test
environment and the machine, so timings are noisier and smaller slowdowns go undetected; perf runs
measure browser tests on 1 worker. The hint names the cause:

- `run.apiOnly: true` in the perf config, but the tests open a browser: remove `run.apiOnly` and
  derive the thresholds again;
- a measurement run takes the number of a thresholds run made with `run.apiOnly` or by an earlier
  pre-release version: derive the thresholds again;
- something changes `workers` after `withPerf()` in the Playwright config or in the test command.

A test that opens a browser without the package tracking its context is not counted. The warning
does not change the result or the thresholds files.

Symptom: [The perf run takes much longer than a normal test run](#the-perf-run-takes-much-longer-than-a-normal-test-run).

### RUN_CONDITIONS_CHANGED

**Warning — requires action.** The run did not use the conditions perf mode sets: a `repeatEach` other than 1, or
trace/video recorded. Common causes are `--repeat-each` on the command line, another config
wrapper applied after `withPerf()`, and `test.use({ trace, video })` in test files, which override
the config. Remove them for perf runs; a thresholds run sets its number of passes with
`run.passes.thresholds` or `PW_PERF_PASSES`. Workers are set by the package since 2.0: see
[Workers](cli.md#workers), [`RUN_WORKERS_FLAG`](#run_workers_flag) and
[`EVAL_WORKERS_DIFFER`](#eval_workers_differ). Retries are no deviation: the
`retries` of your config apply and every attempt is measured. See [adoption.md](adoption.md).

### RUN_INCOMPLETE

**Error — the result is not trustworthy (exit code 3).** The run did not execute all tests: it timed out, was interrupted,
or stopped after `maxFailures` failures. The evaluation covers only the samples collected, and a
thresholds run writes no files. Measure a smaller subset of tests, or make sure no timeout or
failure limit stops the run (perf mode sets Playwright's own `globalTimeout` and `maxFailures` to
0; a CI job time limit can still stop it).

Symptom: [The run ended with an error (exit code 3)](#the-run-ended-with-an-error-exit-code-3).

### RUN_NO_BROWSER_TESTS

**Warning — requires action, when run.apiOnly: true would run the tests on more than 1 worker.
Warning — information, nothing to do, when it would still be 1 worker.** A thresholds run or a
check ran on the 1 worker that perf runs use for browser tests, but no measured test opened a
browser: the tests only called the `request` fixture or other `APIRequestContext` clients. The
measurement is valid. If these tests never open a browser, set `run: { apiOnly: true }` in the perf
config: API-only tests run on the workers of your Playwright config, at most the CPU cores of the
machine, so with more than 1 worker there perf runs take less time. Then derive the thresholds
again.

With `workers: 8` in the Playwright config on a machine with 10 CPU cores (requires action):

```text
⚠ RUN_NO_BROWSER_TESTS: No measured test opened a browser, yet this run used 1 worker: perf runs measure browser tests on 1 worker unless run.apiOnly is true.
  Hint: If these tests never open a browser, set run.apiOnly: true in the perf config: they then run on up to 8 workers (workers in the Playwright config, at most the CPU cores of this machine), so perf runs take less time. Then derive the thresholds again.
```

With `workers: 1` or on 1 CPU core (information):

```text
ℹ RUN_NO_BROWSER_TESTS: No measured test opened a browser, yet perf runs use 1 worker for browser tests.
  Hint: If these tests never open a browser, set run.apiOnly: true in the perf config: API-only tests are measured on the workers in the Playwright config, at most the CPU cores of this machine; with more than 1 worker there, perf runs take less time. Then derive the thresholds again.
```

A check runs only the first test of each file, so it may miss browser tests in other tests of a
file; such a test gives [`RUN_BROWSER_TESTS_PARALLEL`](#run_browser_tests_parallel) in the first
run with `run.apiOnly: true`.

Symptom: [The perf run takes much longer than a normal test run](#the-perf-run-takes-much-longer-than-a-normal-test-run).

### RUN_PASS_FAILED

**Warning — requires action.** A pass after the first one ended without writing its `reports/pw-perf/pass-<k>.json`,
or wrote one of another run. The usual cause is a step of the test script before Playwright that
failed in that pass (seeding data, starting a service); the output of that pass is above the
warning. The other passes are evaluated; the report shows the pass under "Passes". See
[cli.md](cli.md#passes).

Symptom: [Confirmation could not finish (exit code 3)](#confirmation-could-not-finish-exit-code-3).

### RUN_PASS_INTERRUPTED

**Error — the result is not trustworthy (exit code 3) when nothing else fails the run. Warning —
requires action, when a confirmation pass stopped and the run already fails because of a confirmed
slowdown (exit code 2).** The process of a pass ended by a signal (or with exit code 130 or
143), so the following passes did not start. The evaluation of the completed passes is in the
report, but the result is incomplete. Run the measurement again. In a measurement run every pass
after the main one is a confirmation pass: when the run fails anyway (a slowdown confirmed, for
example in another shard, or failing responses), the entry is a warning that ends with "The run
fails anyway." and the run ends with exit code 2. An interrupted pass of a thresholds run is always
an error.

Symptom: [Confirmation could not finish (exit code 3)](#confirmation-could-not-finish-exit-code-3).

### RUN_PASS_NOT_MEASURED

**Warning — requires action.** A pass ran but measured nothing, or some measured tests did not run
in it, usually because a setup project failed in that pass:

```text
Pass 1 of 8 measured nothing: the setup project "E2E-Setup" failed, so the 52 tests that depend on it did not run. The thresholds use the 7 measured passes.
```

- Thresholds run: the pass is left out of the data, also when only some tests did not run, and the
  thresholds come from the measured passes. With fewer than 3 measured passes no file is written
  (`THRESHOLDS_SOURCE_INCOMPLETE`).
- Confirmation pass of a measurement run: the slowdowns that needed this pass stay unresolved
  ([`EVAL_CONFIRMATION_INCOMPLETE`](#eval_confirmation_incomplete)).

The most common cause is a setup test that fails only sometimes, for example a login that times
out: make it more reliable or give it `retries`. Without a known cause, read the Playwright output
of that pass.

Symptom: [Nothing was measured because a setup test failed (exit code 3)](#nothing-was-measured-because-a-setup-test-failed-exit-code-3).

### RUN_PASS_SPAWN_FAILED

**Error — the result is not trustworthy (exit code 3) when nothing else fails the run. Warning —
requires action, when a confirmation pass stopped and the run already fails because of a confirmed
slowdown (exit code 2).** The next pass could not be started, for example because the package
manager of the script is no longer on the path. The message shows the command. Check that the test
command runs on its own, or turn the confirmation passes off (`PW_PERF_CONFIRM=0`). As with
[`RUN_PASS_INTERRUPTED`](#run_pass_interrupted), a confirmation pass that could not be started is a
warning with exit code 2 when the run fails anyway.

Symptom: [Confirmation could not finish (exit code 3)](#confirmation-could-not-finish-exit-code-3).

### RUN_PROJECT_NO_REQUESTS

**Warning — requires action.** A measured project ran tests with the pw-perf fixtures, but no request was recorded
in it, neither from the browser nor from `request` calls. Check `use.baseURL`, that the tests
(also API tests) import the test object wrapped with `withPerfFixtures()`, and `measure.include` /
`measure.exclude`. API clients made with `request.newContext()` (for example a logged-in client in a
fixture or `beforeAll`) are measured only after `trackRequestContext(context)` from
`playwright-performance-regression/fixture`.

Symptom: [Nothing was measured](#nothing-was-measured).

### RUN_PRUNE_SKIPPED

**Warning — information, nothing to do.** `PW_PERF_PRUNE=1` was set in a thresholds run that selects only some tests (`--grep`,
`--project`, file filters and similar). Removing the entries not seen in the run would delete the
thresholds of the other tests, so the files were written without removing anything. Prune in a
run of all tests.

### RUN_REPORTER_FLAG

**Error in `PW_PERF_MODE=test` and `thresholds`, a warning on stderr in `check`.** The test
command has a `--reporter` option (also one written in an npm script) that does not include the
pw-perf reporter. `--reporter` replaces every reporter of the config, so nothing would be
evaluated and no report or thresholds would be written while the run still ended green. A test or
thresholds run therefore stops before the tests with exit code 1 ("--reporter replaces the
pw-perf reporter: nothing would be measured, evaluated or written"). Remove
`--reporter` from the measurement command, or add the reporter to it:
`--reporter=line,playwright-performance-regression/reporter`.

Symptom: [Nothing was measured](#nothing-was-measured).

### RUN_REPORT_DIR_NOT_CLEANED

**Warning — requires action.** Every `test` and `thresholds` run empties `report.dir` (default `reports/pw-perf/`)
when its first test starts, so old reports never mix with new ones. The folder was left as it is
because it does not look like a results folder: it is the project directory, the directory of
`playwright.config`, the home directory, the filesystem root, `thresholds.dir` or a folder that
contains one of them, or it holds a thresholds file, `package.json`, `playwright.config.*`, `.git`
or more than 10000 entries. Set `report.dir` to a folder used only for the results, e.g.
`reports/pw-perf`. The same warning with the error text means a file could not be removed;
check that the folder is writable. The run itself is not affected.

### RUN_SHARDED

**Withdrawn in 1.1.0.** Up to 1.0.x a perf-mode run with `--shard` ended with this tool error.
Since 1.1.0 each shard writes a shard file and a separate merge job evaluates them together; see
[Sharded runs](ci.md#sharded-runs).

### RUN_UNSUPPORTED_FLAG

**Warning — requires action.** The test command has `--ui`, `--ui-host`, `--ui-port` or `--debug`. Interactive runs
are not measured reliably. Use a separate script without these options for the measurement.

### RUN_WORKERS_FLAG

**Error — the run did not start (Playwright exit code 1).** The test command (also one written in an
npm script) has `--workers` or `-j` with another number than the package sets, for example:

```text
playwright-performance-regression: --workers=4 is not used in perf runs: this run measures on 1 worker (browser tests, forced for measurement); no test was run
```

Perf runs use 1 worker for browser tests and up to the CPU core count for API-only tests
(run.apiOnly); measurement runs use the number of the thresholds run. Remove `--workers` (`-j`)
from the perf command, or add a separate npm script for perf runs when your usual script sets it
([CI](ci.md#what-every-recipe-does)). No report and no `outcome.json` are written; a CI recipe
treats the missing file like exit code 3. `--workers` with the same number (for example
`--workers=1` for browser tests) is accepted. In `PW_PERF_MODE=check` it is a warning under
`Requires action`: the check runs with the flag and estimates the perf runs with the number the
package sets.

Symptom: [The perf run takes much longer than a normal test run](#the-perf-run-takes-much-longer-than-a-normal-test-run).

### SCHEMA_INVALID_JSON

**Error.** The file is not valid JSON, or cannot be read at all (the message gives the reason).
Fix the JSON syntax (for example after a merge conflict), or delete a generated file and let the
package write it again.

In a measurement or thresholds run an invalid thresholds file stops the run before the first test;
in `PW_PERF_MODE=check` and in the merge of shards it is listed with the other errors.

### SCHEMA_VALIDATION_FAILED

**Error.** The file is valid JSON but does not match its format; the message lists up to five
fields with the problem. Fix the listed fields; the JSON Schemas in the package's `schemas/`
directory describe each format. Hand edits of thresholds files are the usual cause.

In a measurement or thresholds run an invalid thresholds file stops the run before the first test;
in `PW_PERF_MODE=check` and in the merge of shards it is listed with the other errors.

### SCHEMA_VERSION_MISMATCH

**Error.** A samples attachment has another format version than the reporter expects, so the
fixtures and the reporter come from different package versions. Make sure the project uses one
version of the package.

### SCHEMA_VERSION_MISSING

**Error.** The file has no `schemaVersion`. Add it at the top level, or let the package write the
file again.

In a measurement or thresholds run an invalid thresholds file stops the run before the first test;
in `PW_PERF_MODE=check` and in the merge of shards it is listed with the other errors.

### SCHEMA_VERSION_TOO_NEW

**Error.** The file was written by a newer version of the package than the one installed. Update
the package (all machines and CI should use the same version).

In a measurement or thresholds run an invalid thresholds file stops the run before the first test;
in `PW_PERF_MODE=check` and in the merge of shards it is listed with the other errors.

Symptom: [The run ended with an error (exit code 3)](#the-run-ended-with-an-error-exit-code-3), [A warning about thresholds from 1.x after upgrading](#a-warning-about-thresholds-from-1x-after-upgrading).

### SHARD_WRITE_FAILED

**Tool error of the shard (exit code 3).** The shard file could not be written to `report.dir`,
for example because the folder is not writable or the disk is full. The merge then misses this
shard (`MERGE_SHARD_MISSING`). Check that `report.dir` is writable and run the shard again.

### STATS_COLD_SLOW

**Warning — information, nothing to do.** The first call of some keys in the run was much slower than their usual (warm)
median: at least three times slower and at least 100 ms more, typically right after the
application or its container started (JIT, connection pools, caches). The message names up to
three keys with the slowest first call, the warm p50 and the ratio. The first `measure.coldSamples`
timed samples of a key in each pass (1 by default) are cold, as every pass starts Playwright and,
with `webServer`, the application again: when at least 5 warm samples of the key remain in that
pass, they stay out of the evaluated statistics, so this warning does not change the result. The HTML report shows them under "Cold vs warm" and ranks the
keys under "Slowest first calls". To measure first calls too, warm the application up before the
tests or set `measure.coldSamples` to `0`.

### STATS_MULTIPLE_BROWSERS

**Warning — requires action.** Request samples come from more than one browser, so timings of different engines are
mixed in the same keys. Measure one browser engine per run: select its projects with `--project`
in the measurement command, e.g. `--project chromium`.

### STATS_SAMPLES_OUTSIDE_MEASURED_PROJECTS

**Warning — information, nothing to do.** Samples came from projects that are not measured (the message names them) and were
not aggregated. Projects that are only dependencies or teardowns of other projects (a usual
`setup` project with `storageState`) are left out without this warning; it is about other
projects that are not measured. Move the calls you want to measure into tests of a measured
project.

### STATS_SAMPLES_WITHOUT_BROWSER_TIMING

**Warning — information, nothing to do.** Some successful samples had no timing from the browser (time source `node`) and were
left out of the time statistics; they still count in the number of requests and the statuses.
Usually only a few requests are affected and no action is needed.

### STEPS_HIGH_CARDINALITY

**Warning — requires action.** Step titles hold test data. The warning has two variants:

- **Many keys of one template in a run.** Ten or more step keys differ only in one word (for
  example `Open report alpha`, `Open report bravo`, ...). Keep the value out of the title, add a
  pattern to `keys.extraIdPatterns` or exclude the step with `measure.steps.exclude`. When the
  word is in quotes, `measure.steps.redactQuotedValues: true` replaces quoted values with
  `:value`.
- **Text in quotes that changes between runs or passes.** In a test run, at least three new steps
  differ from entries of the steps thresholds file that this run did not see only by the text in
  quotes; in a thresholds run, at least three steps measured in only one pass differ from each
  other only by the text in quotes. Each step has fewer than ten variants in one run, so the
  first variant does not fire. For example:

  ```text
  12 new steps differ from entries in pw-perf-thresholds.steps.json only by the text in quotes, for example: Create milestone ":value", Open project ":value". The quoted text is probably test data, so every run adds new steps.
  95 steps were measured in only one pass and differ from each other only by the text in quotes, for example: Create milestone ":value", Open project ":value". The quoted text is probably test data, so these steps get a new key in every run.
  ```

  Set `measure.steps: { redactQuotedValues: true }` and derive the thresholds again with
  `PW_PERF_MODE=thresholds <your test command>`. The step keys change with the option, so until
  that thresholds run the test run shows `THRESHOLDS_SOURCE_MISMATCH` and new steps on the
  default limit. Leave the option off when the quotes hold fixed labels: `Click "Save"` and
  `Click "Cancel"` would become one step. This variant is not reported when the option is on,
  with `normalizeTitles: false`, in a check, or without a steps thresholds file with entries.

Symptom: [New steps show up in every run](#new-steps-show-up-in-every-run).

### STEPS_SECRET_REDACTED

**Warning — requires action.** One or more step titles contained a URL or a secret (a JWT, an authentication scheme
such as `Bearer`, or a pair like `password=...`). The keys show placeholders, and the warning lists
the rules and up to five `file:line` locations, never the titles. The data still reaches
Playwright's own reports and traces, so remove it from the step title.

### STEPS_TOO_MANY_KEYS

**Warning — requires action.** The run has more than 1000 step keys. Keep `measure.steps.categories` at
`["test.step"]` or lower `measure.steps.maxDepth`.

### TESTS_FAILED

**Warning — information, nothing to do.** Some test executions failed, but no more than `gate.maxFailedTestShare` (10% by
default). Their samples are counted, including those recorded before a test failed, and the
performance result decides the exit code. A test that fails early records fewer samples, so fix
the failing tests in your regular test run; a test that fails only in perf mode
may be affected by the repetitions (for example tests that create the same data).

Symptom: [Nothing was measured because a setup test failed (exit code 3)](#nothing-was-measured-because-a-setup-test-failed-exit-code-3).

### TESTS_FAILED_IN_CONFIRMATION

**Warning — requires action.** Tests passed in the main pass but failed when the test command ran again for a
confirmation pass. Their samples from that pass are left out of the confirmation, and the run
keeps the test results of the main pass, so these failures alone do not fail the run. The most
common cause is a flaky test: if it fails only sometimes, make it more reliable or set `retries` in
the Playwright config. A test that fails every time the tests run again usually changes test data
that nothing prepares again: run the measurement through the npm script that prepares the data, so
every pass starts from the same state. See [cli.md](cli.md#passes).

Symptom: [Confirmation could not finish (exit code 3)](#confirmation-could-not-finish-exit-code-3), [Tests fail only in a confirmation pass](#tests-fail-only-in-a-confirmation-pass).

### TESTS_FAILED_TOO_MANY

**Error — the result is not trustworthy (exit code 3).** More test executions failed than `gate.maxFailedTestShare` allows,
so samples of a large part of the tests are missing and the result is not trustworthy. The
summary ends with `✖ ERROR  too many failed tests (F of N executions)` and `outcome.json` has
`exitCode` 3. Fix the
failing tests (run them without perf mode first), or raise `gate.maxFailedTestShare` if the
failures are expected.

Symptom: [The run ended with an error (exit code 3)](#the-run-ended-with-an-error-exit-code-3).

### TESTS_NOT_INSTRUMENTED

**Warning — requires action.** Tests of measured projects finished without the samples attachment, so they were
not measured. The message counts tests (not repetitions) and names up to three files, e.g.
`2 tests in tests/api.spec.ts import test without withPerfFixtures() (e.g. straight from
@playwright/test), so they were not measured.` Import `test` from a wrapped test object or from
`playwright-performance-regression/test`, also in API tests that use the `request` fixture (its
calls are measured only through the wrapped test object); see [adoption.md](adoption.md). To measure only `test.step`
durations, set `measure.api: false`: the warning is then not reported. When a worker process
crashed, the message also says which tests lost their measurement that way. The warning is shown in
every mode, also when deriving thresholds: these tests get no thresholds.

### TESTS_NOT_RUN

**Error — the result is not trustworthy (exit code 3) when nothing was measured. Warning — requires
action, when only some measured tests did not run: the tests that ran are checked as usual (exit
code 0 or 2).** Playwright does not run the tests of a project whose project in `dependencies` has
a failed test, so the package does not measure them either. The message has one of these forms:

- `Nothing was measured: the setup project "E2E-Setup" failed, so the 52 tests that depend on it did not run.`
  Fix the failed setup test (the Playwright output above the summary) and run again.
- `12 of 60 measured tests did not run: the setup project "CRC-Setup" failed. Endpoints and steps called only by these tests were not checked, so their thresholds entries show up as not seen in this run.`
  The endpoints and steps of those tests were not checked and are listed by
  [`THRESHOLDS_UNSEEN_ENTRIES`](#thresholds_unseen_entries): do not remove them with
  `PW_PERF_PRUNE=1` before the setup is fixed.
- `Nothing was measured: 52 measured tests did not run.` (no failed setup project): look for a
  crashed worker or a failing global setup in the Playwright output.

Why not a green run: until 2.0 a failed setup gave "PASSED nothing was checked", and a slowdown in
the tests that did not run went unnoticed. In a sharded run the error is reported for a shard that
measured nothing; a shard with some measured tests gives the warning.

Symptom: [Nothing was measured because a setup test failed (exit code 3)](#nothing-was-measured-because-a-setup-test-failed-exit-code-3), [The run ended with an error (exit code 3)](#the-run-ended-with-an-error-exit-code-3).

### THRESHOLDS_COPY_FAILED

**Warning — requires action.** The thresholds files were written to `thresholds.dir`, but a copy could not be written
to `report.dir` (a thresholds run copies them there for the CI artifact). The exit code does not
change. Check that `report.dir` is writable, or commit the files from `thresholds.dir`.

### THRESHOLDS_DIFF_WRITE_FAILED

**Warning — requires action.** The thresholds files were written, but `thresholds-diff.md` could not be written to
`report.dir`. Check that the directory is writable; the diff is also printed in the console.

### THRESHOLDS_EMPTY_REPORT

**Error — the result is not trustworthy (exit code 3).** The source report has no samples at all; no file was written. The
tests are probably not measured: check the integration as for
[`EVAL_NO_SAMPLES`](#eval_no_samples).

### THRESHOLDS_ENTRIES_NOT_EVALUATED

**Warning — information, nothing to do.** Keys with an entry in the thresholds file had fewer samples than the rules need
(`minSamples`), so they were not evaluated. Call the endpoint more often in the measured tests,
or accept that it is called rarely. See the sample arithmetic in
[adoption.md](adoption.md).

### THRESHOLDS_ENTRY_NOT_TIMED

**Warning — requires action.** Keys with an entry in the thresholds file were called often enough
(at least 5 times), but too few of their responses were successful
(`measure.successStatuses`), so their time limits could not be checked. The message names up to
three keys with their statuses, e.g. `GET /api/me (20 × 401)`. Typical causes are an expired login,
missing test data or a changed backend that now answers 401, 403, 404 or 5xx quickly. Check the
login and the test data of the tests that call these keys. The `nonSuccess` rule fails such a key
when its entry has `maxNonSuccessRate`, which thresholds runs of version 1.1.0 or later write; see
[thresholds.md](thresholds.md).

### THRESHOLDS_ENV_MISMATCH

**Warning — requires action.** The environment label recorded in a thresholds file does not match the label of the
run. When evaluating, the file was probably copied or renamed by hand; when deriving (thresholds
mode), the source report was recorded for another environment than the files are
written for. Check `PW_PERF_ENV` and `run.env`, and derive thresholds for each environment separately.

### THRESHOLDS_FILE_EMPTY

**Warning — requires action.** The thresholds file for a kind (endpoints or steps) exists but has no entries, so
those keys are evaluated with the default limits from `checks.*.limit`. The guided setup creates
such empty files; a thresholds run fills them. It is reported only in test mode and only for a
kind that has keys in the run. Derive thresholds with `PW_PERF_MODE=thresholds npm run e2e` and
commit the file. See [thresholds.md](thresholds.md).

### THRESHOLDS_FILE_MISSING

**Warning — requires action.** The thresholds file for a kind (endpoints) and the current environment label was not
found, so those keys are evaluated with the default limits from `checks.*.limit`. It is reported
only in test mode and only for a kind that has keys in the run; the thresholds run that writes
the file does not report it. Derive thresholds with `PW_PERF_MODE=thresholds npm run e2e` and commit the file. When an
environment label is set, a file without the label is not used for it; the hint says so when such
a file exists. See [thresholds.md](thresholds.md).

### THRESHOLDS_FILE_OUTDATED

**Warning — requires action.** The thresholds file has an older format version and was migrated while reading. The
next thresholds run (`PW_PERF_MODE=thresholds`) writes it in the current format and keeps locked entries.
Files of 1.x give `THRESHOLDS_METHOD_OUTDATED` instead.

### THRESHOLDS_KEYS_ON_DEFAULTS

**Warning — requires action.** The thresholds file of a kind (endpoints or steps) has entries, but some keys of this
run have none, so they were evaluated with the default limits from `checks.*.limit`. These are
usually new endpoints or steps, or keys renamed by a code or normalization change. The message
gives the number of keys and up to three of them; the console lists them in a table (at most 10
rows) and the report shows them with the source `default`. It is reported
only in test mode; keys with too few samples to be evaluated are not counted. Derive thresholds
again with `PW_PERF_MODE=thresholds npm run e2e` to add entries (locked entries are kept) and
commit the file. See [thresholds.md](thresholds.md#keys-without-an-entry). When some of the steps
differ from older entries only by the text in quotes, the hint points to
[`STEPS_HIGH_CARDINALITY`](#steps_high_cardinality): set `measure.steps.redactQuotedValues` first,
or the next run adds new steps again.

Symptom: [The run is red (exit code 2)](#the-run-is-red-exit-code-2), [All endpoints are new after a URL change](#all-endpoints-are-new-after-a-url-change), [New steps show up in every run](#new-steps-show-up-in-every-run).

### THRESHOLDS_KIND_MISMATCH

**Error.** A thresholds file has a `kind` that does not match its file name: endpoint limits live
in `pw-perf-thresholds[.steps][.<env>].json`. Move the entries to the right file or fix `kind`.

In a measurement or thresholds run an invalid thresholds file stops the run before the first test;
in `PW_PERF_MODE=check` and in the merge of shards it is listed with the other errors.

### THRESHOLDS_KIND_SKIPPED

**Warning — information, nothing to do.** One kind of keys has no key with enough samples, so its file was not written; the
files of the other kinds were. Run more repetitions if you need that file.

### THRESHOLDS_LOOSENED_MUCH

**Warning — requires action.** Some time limits grew by more than `thresholds.loosenWarnRelative` (50% by default)
in this derivation; these entries are marked with `!` in the diff. Check that the new limits do
not accept a regression before you commit them.

### THRESHOLDS_LOW_SENSITIVITY

**Warning — requires action.** More than half of the keys of a kind detect only a large slowdown (×2 or more): their
pass medians varied widely in the thresholds run, typically because they are called once per pass
or the environment was noisy. The hint starts from the load of the environment: with several
workers (API-only tests) lower `workers` in the Playwright config and derive the thresholds again;
when the thresholds run already used 1 worker, derive them on a quieter environment (a dedicated
instance or a quieter time of day) or call the endpoints more often in the tests. More passes
(`run.passes.thresholds`) help only keys called once or twice per pass.

Symptom: [An endpoint detects only big slowdowns](#an-endpoint-detects-only-big-slowdowns).

### THRESHOLDS_MANUAL_FILE

**Warning — requires action.** An existing thresholds file was written by hand (`generated: null`). Its complete
entries that are not locked are recomputed. Mark entries you want to keep as they are with
`"locked": true`.

### THRESHOLDS_METHOD_OUTDATED

**Warning — requires action.** The thresholds files come from version 1.x. Version 2.0 learns the usual range of every
endpoint and step and confirms slowdowns before it fails a run; until you derive the thresholds
again, keys are compared with an approximate usual time reconstructed from the old median limit,
and locked or hand-written entries keep their old median limit. The warning repeats in every
measurement run and does not change the result. Example:

```text
⚠ THRESHOLDS_METHOD_OUTDATED: … until you derive them again, 4 endpoints are compared with an approximate usual time for information only (a slowdown there does not fail the run) and 1 with its old median limit; …
  Hint: Derive the thresholds again so that slowdowns fail the run: PW_PERF_MODE=thresholds npm run e2e (on the CI machines, as before).
```

Until you derive the thresholds again, slowdowns are only reported. A key slower than its
approximate usual time gets a row with "information only", no confirmation pass and no failed run,
because the approximate usual time gave false alarms. These still fail the run:

- the old median limit of locked and hand-written entries (`1.x limit`);
- the default limit of new endpoints;
- failing responses (`maxErrorRate`, `maxNonSuccessRate`);
- every check of a kind whose thresholds file was already derived with 2.0.
  Derive the thresholds again on the CI machines
  (`PW_PERF_MODE=thresholds npm run e2e`), review `thresholds-diff.md` and commit the files: see
  [From 1.x to 2.0](upgrading.md#from-1x-to-20). When a version 4 file still has approximate entries
  (keys the last thresholds run did not call), derive the thresholds with the tests that call them,
  or remove the entries with `PW_PERF_PRUNE=1 PW_PERF_MODE=thresholds npm run e2e`.

Symptom: [A warning about thresholds from 1.x after upgrading](#a-warning-about-thresholds-from-1x-after-upgrading).

### THRESHOLDS_MULTIMODAL

**Warning — requires action.** In the thresholds run some steps took clearly different times in
different passes, for example `"Check the list was refreshed" (about 875 ms or about 1879 ms)`. Their
limits cover the slower time, so they detect only big slowdowns, and a measurement run that hits a
time not seen here can still fail. The full list is in `thresholds-diff.md` ("Steps with several
usual times"). If a step's time depends on test data or on waiting in the test, make it take the
same path in every run, exclude it (`measure.steps.exclude`) or give it a fixed limit
([Steps with more than one usual time](steps.md#steps-with-more-than-one-usual-time)). A `locked`
entry is not reported again.

Symptom: [A step failed but its endpoints did not get slower](#a-step-failed-but-its-endpoints-did-not-get-slower).

### THRESHOLDS_MUTED

**Warning — information, nothing to do.** Some keys are muted in the thresholds file (`gate: "warn"` with `until`), so their
violations are reported but do not block. Remove `gate` and `until` from the entry once the cause
is fixed.

### THRESHOLDS_MUTE_EXPIRED

**Warning — requires action.** The `until` date of a muting has passed, so the key blocks again. Remove `gate` and
`until` from the entry, or extend `until` on purpose.

Symptom: [The run is red (exit code 2)](#the-run-is-red-exit-code-2).

### THRESHOLDS_MUTE_EXPIRING

**Warning — requires action.** The muting of some keys ends within 7 days. Fix the cause before the end date, or
extend `until` on purpose.

### THRESHOLDS_NOTHING_TO_DERIVE

**Error — the result is not trustworthy (exit code 3).** No key has enough successful samples for an entry; no file was
written. Run more passes
(`run.passes.thresholds` or `PW_PERF_PASSES`).

### THRESHOLDS_SOURCE_INCOMPLETE

**Error — the result is not trustworthy (exit code 3).** The source run was interrupted or timed out, or it has tool errors
(the message lists their codes), so it is not a trustworthy base; no file was written. Fix the
cause and derive again from a complete run. It is also reported when fewer than 3 passes were
measured (`Only 2 of 5 passes were measured (passes 1, 4 and 5 were not: see the warnings); …`):
the spread between passes cannot be learned from fewer. `RUN_PASS_NOT_MEASURED` and
`RUN_PASS_FAILED` give the cause of each pass.

Symptom: [Nothing was measured because a setup test failed (exit code 3)](#nothing-was-measured-because-a-setup-test-failed-exit-code-3).

### THRESHOLDS_SOURCE_MISMATCH

**Warning — requires action.** A thresholds file was derived under other conditions than the current run (or the
source report): another browser, Playwright version (major.minor), machine or normalization
rules, or another `measure.coldSamples` (files written before 1.1.0 do not record it and are not
compared on it). Timings from another machine or browser are not comparable: derive thresholds on
the same infrastructure that runs the gate, usually CI (see [thresholds.md](thresholds.md)). After a
change of normalization or of `measure.coldSamples`, derive again so the keys and samples match;
after a change of normalization (`keys.*` options such as `keys.operations`, or the `baseURL`
origins) add `PW_PERF_PRUNE=1` to the thresholds run, so the entries of the old keys are removed.

### THRESHOLDS_SOURCE_TESTS_FAILED

**Warning — requires action.** The source report has failed test executions; their samples may raise the
thresholds. Review the diff before committing, or fix the tests and derive again.

### THRESHOLDS_SOURCE_TEST_MODE

**Warning — requires action.** The source report comes from a `test` run, which usually has fewer passes than a
`thresholds` run. Prefer a thresholds run (`PW_PERF_MODE=thresholds`) as the source.

### THRESHOLDS_UNSEEN_ENTRIES

**Warning — information, nothing to do.** Entries in a thresholds file belong to keys that did not appear in this run. Either
the run covered only part of the tests (a filter), or the endpoints are gone. Run the full
measurement set, or remove stale entries with `PW_PERF_PRUNE=1 PW_PERF_MODE=thresholds npm run e2e`.
With [`TESTS_NOT_RUN`](#tests_not_run) the entries usually belong to the tests that did not run:
fix the setup first and do not remove them.

Symptom: [All endpoints are new after a URL change](#all-endpoints-are-new-after-a-url-change), [New steps show up in every run](#new-steps-show-up-in-every-run).

### THRESHOLDS_WORKLOAD_SHIFT

**Warning — information, nothing to do.** Some keys got a different number of samples per pass than in the thresholds run, by
`thresholds.workloadShift.factor` (2 by default) or more in either direction, e.g. after a change
of the tests, fixtures or test data. Percentiles of fewer or more samples are not comparable, so a
change of the result may come from the tests, not from the application. The message names up to
three keys with the largest change (`4.0 → 0.8 samples per pass (×0.20)`); the HTML report has a "Compared with the
thresholds run" block. Retries of failed tests add samples too: when shifted keys have samples
from failed tests, the hint says so first, and the shift usually goes away once the tests pass. The
warning does not change the result. After an intended change of the
tests, derive thresholds again with `PW_PERF_MODE=thresholds npm run e2e`; set
`thresholds.workloadShift.factor` to `null` to turn the warning off.

### THRESHOLDS_WRITE_FAILED

**Error — the result is not trustworthy (exit code 3).** A thresholds file could not be written in a thresholds run. Check
that `thresholds.dir` is writable, then derive again.
