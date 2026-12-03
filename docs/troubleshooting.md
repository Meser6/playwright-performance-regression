# Troubleshooting

Every problem the package reports carries a code in capital letters, such as
`THRESHOLDS_FILE_MISSING`. This page has one section per code: what it means, what usually causes
it and how to fix it. Search the page for the code you see.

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

| Kind               | Effect                                                                                                                           |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Tool error         | The result cannot be trusted or the run could not be set up. The run ends with exit code **3**.                                  |
| Blocking violation | A key exceeded its thresholds in `test` mode. Exit code **2**. This is not an error code but a regression; see [faq.md](faq.md). |
| Warning            | Something to look at. The run continues and the exit code is not changed by it.                                                  |
| Info / diagnostic  | Recorded for context only; measurement works.                                                                                    |

The full exit code table is in [cli.md](cli.md#exit-codes). Options are described in
[configuration.md](configuration.md); thresholds in [thresholds.md](thresholds.md); setup in
existing projects in [adoption.md](adoption.md); CI in [ci.md](ci.md).

## Contents

- [Configuration and perf mode](#configuration-and-perf-mode)
- [Setup command](#setup-command)
- [init](#init)
- [Collector](#collector)
- [Endpoint keys](#endpoint-keys)
- [Step keys](#step-keys)
- [Statistics](#statistics)
- [Run and reporter](#run-and-reporter)
- [Shards and merge](#shards-and-merge)
- [Evaluation](#evaluation)
- [Thresholds derivation](#thresholds-derivation)
- [Files and schemas](#files-and-schemas)
- [HTML report](#html-report)

## Configuration and perf mode

Configuration errors are collected and reported together, each with the option path. Inside a
test run they stop Playwright while it loads the config, so no `outcome.json` is written; read the
list printed above Playwright's error.

### CONFIG_UNKNOWN_OPTION

**Error.** The package config has an option the package does not know, usually a typo or an
option at the wrong level. When a known name is close, the message suggests it ("Did you
mean ...?"). Rename or remove the option; [configuration.md](configuration.md) lists every
option. Options removed in 2.0 (the margins, `minSamples` and the rules p95, p99, Apdex and
Wilson, `gate.hardLimitFactor`, `run.passes.test`) get a hint about what replaced them instead;
see [upgrading.md](upgrading.md#removed-options-20).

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

### CONFIG_BASEURL_EMPTY

**Warning — requires action.** `use.baseURL` of a measured project is empty, or its host contains `undefined` or
`null` (for example `https://undefined.example.com`, the result of an unset environment
variable). The tests probably run against the wrong address. If `baseURL` comes from environment
variables, run the tests through the script that sets them, e.g. `PW_PERF_MODE=test npm run
e2e:qa` (`yarn e2e:qa`, `pnpm run e2e:qa`: the hint uses the package manager of the project).

### CONFIG_FILE_NOT_PASSED

**Warning — requires action.** A `pw-perf.config.*` file lies next to the Playwright config, but `withPerf()` was
called without a second argument, so the run uses the default settings. The package never loads
the file by itself: import it in `playwright.config.ts` and pass it,
`withPerf(defineConfig({ ... }), perfConfig)` (in a CommonJS config:
`withPerf(config, require('./pw-perf.config').default)`). To use the defaults on purpose, delete
the file or pass `{}`.

### CONFIG_PERCENTILE_IS_P99

**Removed in 2.0.0.** In 1.x: the evaluated percentile was set to 99 while the p99 rule was on, so
both checked the same value. Since 2.0.0 only the median fails a run.

### CONFIG_INVALID_REGEX

**Error.** A `{ "regex": ..., "flags": ... }` pattern in `measure.include`, `measure.exclude` or
the key options does not compile as a JavaScript regular expression. The message contains the
reason from the regex engine. Fix the expression or use a plain substring instead.

### CONFIG_INTERNAL_OPTION

**Warning — information, nothing to do.** The package config sets an internal option of the comparison method, such as
`thresholds.method.z` or `checks.errors.margin`. The value applies; the message shows it next to
the value of the preset (or the default). These options exist to calibrate the method: in everyday
work use `thresholds.preset` (`'strict'` catches smaller slowdowns, `'loose'` gives fewer false
alarms) and remove the option. See [Internals](configuration.md#internals).

### CONFIG_DUPLICATE_ORIGIN_LABEL

**Warning — requires action.** Two or more origins get the same label, so their requests end up in the same
endpoint keys. It comes from `keys.origins` entries with the same label, or from the `baseURL` of
several measured projects (each `baseURL` origin gets the empty label unless `keys.origins`
labels it). Give each origin its own label, unless merging their keys is what you want.

### CONFIG_RESOURCE_TYPE_LONG_LIVED

**Warning — requires action.** `measure.resourceTypes` includes `"eventsource"`. Server-sent event connections
normally stay open for the whole test and are recorded as `PENDING` samples, which adds wait time
at the end of each test. Remove `"eventsource"` unless those requests finish inside the test.

### CONFIG_NO_MEASURED_PROJECT

**Error.** No project is measured: the test command runs only setup or teardown projects
(projects named in `dependencies` or `teardown` of another project), for example
`--project setup`. Select the projects with the tests to measure instead; their setup projects
run with them. Without `--project` every project that is not a setup or teardown project is
measured.

### CONFIG_SLOW_MO

**Warning — information, nothing to do.** `use.launchOptions.slowMo` is greater than 0 in a project measured in this run
(projects outside the run and setup projects do not count). `slowMo` adds a fixed delay to every
browser action, so step timings are less sensitive to a slower application; endpoint timings are
not affected. The same `slowMo` in the thresholds run and the measurement gives no false alarms;
after changing it, derive the thresholds again. To leave it out, remove `slowMo` for perf-mode runs, or set
`run: { overrideSlowMo: true }` in the package config: perf mode then sets `slowMo` to 0 in every
measured project (setup projects keep it). `slowMo` set with `test.use()` in a test file is not
changed.

### CONFIG_CHANGED_IN_PROCESS

**Warning — requires action.** `withPerf()` was called more than once in the same process with a different package
config; the last call wins. This happens when several config files wrap themselves or a shared
base config is wrapped as well as the final one. Apply `withPerf()` once, to the config that is
actually run.

### NOT_WRAPPED_WITH_PERF

**Warning — requires action.** Perf mode is on, but `withPerf()` was not applied to the Playwright config, so the
default package config is used and every project is treated as measured. Wrap the config:
`export default withPerf(defineConfig({ ... }), perfConfig)` with `withPerf` from
`playwright-performance-regression/config`, or run `npm init playwright-performance-regression`.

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

## Setup command

The package has no commands or options of its own. `npm init playwright-performance-regression`
(or `npx pw-perf` in a project with the package installed) starts the guided setup; measurement
runs are your own test command with the `PW_PERF_*` variables (see [Running](cli.md)).

### CLI_UNKNOWN_COMMAND

**Error (exit code 3).** The `pw-perf` binary or the create package got arguments, e.g.
`npx pw-perf test` or `npm init playwright-performance-regression -- --yes`. They take none: run
your test command with `PW_PERF_MODE=test` (or `thresholds`, `check`), and control the setup with
`PW_PERF_LANG=<code>`, `PW_PERF_DRY_RUN=1` and `PW_PERF_NO_TUTORIAL=1` (see [Running](cli.md)).
The help is printed after the error.

### CLI_INTERNAL_ERROR

**Error (exit code 3).** An unexpected error in the setup command. This is a bug in the package;
please open an issue with the full message.

## init

### INIT_NO_PLAYWRIGHT_CONFIG

**Error (exit code 3).** The guided setup found no `playwright.config.*` in the current directory.
Run it in the directory of `playwright.config`; in a monorepo, in the package with the Playwright
tests.

### INIT_PLAYWRIGHT_TOO_OLD

**Error (exit code 3).** The project's `@playwright/test` is older than the lowest supported
version. Update it, then run `init` again.

### INIT_NO_TAGGED_TESTS

**Info.** No test is tagged `@perf` yet. The wizard measures all tests by default either way. To
measure a subset, tag tests with `test('title', { tag: '@perf' }, ...)` and choose `@perf`; see
[adoption.md](adoption.md).

### INIT_MANUAL_STEP

**Info.** The wizard left a file unchanged because it did not recognize its layout or the file
already exists with other content: a config with another wrapper, several test objects or
`mergeTests()`, an existing script or CI file, a GitLab main file that must include the new job,
or a project that uses pnpm or yarn instead of npm. The hint shows the exact change to make by
hand. [adoption.md](adoption.md) lists the layouts `init` changes by itself.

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

## Collector

Collector problems never change a test result. Diagnostics travel with the samples and appear as
warnings in the report.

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

### COLLECTOR_TIMING_FAILED

**Warning — information, nothing to do.** Reading the timing or response of a finished request failed, so its sample was
skipped. This is a bug in the package or in the browser protocol; please report it.

### COLLECTOR_SAMPLE_LIMIT_REACHED

**Warning — information, nothing to do.** A single test made more than 20 000 measured requests; the samples above the limit
were dropped (the message gives the number). Split the test, or skip requests that do not need
measuring with `measure.exclude`.

### COLLECTOR_ATTACH_FAILED

**Error line on stderr.** The samples attachment could not be added to the test result, so the
samples of that test are lost; the reporter then counts it in
[`TESTS_NOT_INSTRUMENTED`](#tests_not_instrumented). The test result itself is not changed.
Report it if it repeats.

### COLLECTOR_REQUESTS_PENDING

**Warning — information, nothing to do.** Requests were still in flight when a test ended, even after waiting up to
`measure.pendingTimeoutMs`; they are recorded as `PENDING` and the message lists the keys with
the most of them. Typical sources are long polling, streaming responses and server-sent events.
Exclude such URLs with `measure.exclude` (this also removes the wait at test end), or raise
`measure.pendingTimeoutMs` for slow but finite requests.

### COLLECTOR_REQUEST_CONTEXT_NOT_TRACKED

**Warning — requires action.** `trackRequestContext()` got an object that is not an `APIRequestContext`, so nothing
was measured for it. Pass the object returned by `playwright.request.newContext()`. The test result
is not affected.

### COLLECTOR_OPERATION_UNKNOWN

**Warning — requires action.** A request matched an entry of [`keys.operations`](configuration.md#operations), but
no operation name could be read, so its sample keeps the key without an operation (for example
`POST /graphql`); the message gives the method, the pattern of the entry and how often it
happened. Typical causes: a GraphQL body that is not JSON, has neither `operationName` nor a named
operation and is not a persisted query, an `operationName` that is not a valid GraphQL name, a
batch with one such operation, a body cut at 64 KB before `operationName`, or a tRPC path without
procedure names. If the matched endpoint is not GraphQL or tRPC (for example a GraphiQL page),
narrow the `match` of the entry. The test result is not affected.

## Endpoint keys

### NORMALIZE_KEY_BUILDER_THREW

**Warning — requires action.** Your `keys.keyBuilder` function threw an exception for a request; the built-in
normalization was used for it. Fix the function so it never throws; return `undefined` to use the
built-in rules.

### NORMALIZE_KEY_BUILDER_INVALID

**Warning — requires action.** `keys.keyBuilder` returned something other than a non-empty string or `undefined`;
the built-in normalization was used. Return the whole key as a string, or `undefined`.

### NORMALIZE_UNSUPPORTED_URL

**Warning — information, nothing to do.** A request URL could not be parsed or does not use `http`/`https`; the sample was
skipped. Usually harmless.

### NORMALIZE_KEY_TRUNCATED

**Warning — information, nothing to do.** An endpoint key was longer than 2000 characters, so it was shortened and ended with
a hash. Long keys usually contain ids or data that the built-in patterns do not recognize;
replace them with `keys.extraIdPatterns` or a `keys.keyBuilder` function.

### NORMALIZE_HIGH_CARDINALITY

**Warning — requires action.** Ten or more keys differ only in one path segment (for example `/users/alice`,
`/users/bob`, ...), which usually means test data in the URL. Each such key gets few samples and
cannot be evaluated well. Replace the segment with `keys.extraIdPatterns` or a `keys.keyBuilder`
function. See also [faq.md](faq.md).

### NORMALIZE_TOO_MANY_KEYS

**Warning — requires action.** The run has more than 1000 endpoint keys. Check the keys in the report for test data
and normalize it with `keys.extraIdPatterns`, `keys.dropQueryParams` or `keys.keyBuilder`.

## Step keys

See [steps.md](steps.md) for the step timings.

### No test.step blocks found

Not a warning: the measured tests gave no step sample, so there is no step thresholds file. When
your tests or page objects do use `test.step`, check that `measure.steps.include`, `exclude` and
`categories` do not filter out every step.

### STEPS_HIGH_CARDINALITY

**Warning — requires action.** Ten or more step keys differ only in one word, which usually means test data in the
step titles (for example `Open report alpha`, `Open report bravo`, ...). Keep the value out of
the title, add a pattern to `keys.extraIdPatterns` or exclude the step with
`measure.steps.exclude`. When the word is in quotes, `measure.steps.redactQuotedValues: true`
replaces quoted values with `:value`.

### STEPS_TOO_MANY_KEYS

**Warning — requires action.** The run has more than 1000 step keys. Keep `measure.steps.categories` at
`["test.step"]` or lower `measure.steps.maxDepth`.

### STEPS_SECRET_REDACTED

**Warning — requires action.** One or more step titles contained a URL or a secret (a JWT, an authentication scheme
such as `Bearer`, or a pair like `password=...`). The keys show placeholders, and the warning lists
the rules and up to five `file:line` locations, never the titles. The data still reaches
Playwright's own reports and traces, so remove it from the step title.

## Statistics

### STATS_SAMPLES_WITHOUT_BROWSER_TIMING

**Warning — information, nothing to do.** Some successful samples had no timing from the browser (time source `node`) and were
left out of the time statistics; they still count in the number of requests and the statuses.
Usually only a few requests are affected and no action is needed.

### STATS_SAMPLES_OUTSIDE_MEASURED_PROJECTS

**Warning — information, nothing to do.** Samples came from projects that are not measured (the message names them) and were
not aggregated. Projects that are only dependencies or teardowns of other projects (a usual
`setup` project with `storageState`) are left out without this warning; it is about other
projects that are not measured. Move the calls you want to measure into tests of a measured
project.

### STATS_MULTIPLE_BROWSERS

**Warning — requires action.** Request samples come from more than one browser, so timings of different engines are
mixed in the same keys. Measure one browser engine per run: select its projects with `--project`
in the measurement command, e.g. `--project chromium`.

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

## Run and reporter

### CHECK_RANDOM_HOST

**Warning, `check` only.** Some origins look generated per environment (a host label with three or
more digits, a random mix of letters and digits, a UUID). Their keys, or the normalization
fingerprint when it is the `baseURL` origin, would change on every CI instance. The hint contains a
ready `keys.origins` object with host patterns; see [dynamic-environments.md](dynamic-environments.md).
A wrong guess only costs this line.

### RUN_PROJECT_NO_REQUESTS

**Warning — requires action.** A measured project ran tests with the pw-perf fixtures, but no request was recorded
in it, neither from the browser nor from `request` calls. Check `use.baseURL`, that the tests
(also API tests) import the test object wrapped with `withPerfFixtures()`, and `measure.include` /
`measure.exclude`. API clients made with `request.newContext()` (for example a logged-in client in a
fixture or `beforeAll`) are measured only after `trackRequestContext(context)` from
`playwright-performance-regression/fixture`.

### RUN_REPORTER_FLAG

**Error in `PW_PERF_MODE=test` and `thresholds`, a warning on stderr in `check`.** The test
command has a `--reporter` option (also one written in an npm script) that does not include the
pw-perf reporter. `--reporter` replaces every reporter of the config, so nothing would be
evaluated and no report or thresholds would be written while the run still ended green. A test or
thresholds run therefore stops before the tests with exit code 1 ("--reporter replaces the
pw-perf reporter: nothing would be measured, evaluated or written"). Remove
`--reporter` from the measurement command, or add the reporter to it:
`--reporter=line,playwright-performance-regression/reporter`.

### RUN_UNSUPPORTED_FLAG

**Warning — requires action.** The test command has `--ui`, `--ui-host`, `--ui-port` or `--debug`. Interactive runs
are not measured reliably. Use a separate script without these options for the measurement.

### RUN_PRUNE_SKIPPED

**Warning — information, nothing to do.** `PW_PERF_PRUNE=1` was set in a thresholds run that selects only some tests (`--grep`,
`--project`, file filters and similar). Removing the entries not seen in the run would delete the
thresholds of the other tests, so the files were written without removing anything. Prune in a
run of all tests.

### RUN_INCOMPLETE

**Tool error (exit code 3).** The run did not execute all tests: it timed out, was interrupted,
or stopped after `maxFailures` failures. The evaluation covers only the samples collected, and a
thresholds run writes no files. Measure a smaller subset of tests, or make sure no timeout or
failure limit stops the run (perf mode sets Playwright's own `globalTimeout` and `maxFailures` to
0; a CI job time limit can still stop it).

### RUN_SHARDED

**Withdrawn in 1.1.0.** Up to 1.0.x a perf-mode run with `--shard` ended with this tool error.
Since 1.1.0 each shard writes a shard file and a separate merge job evaluates them together; see
[Sharded runs](ci.md#sharded-runs).

### RUN_CONDITIONS_CHANGED

**Warning — requires action.** The run did not use the conditions perf mode sets: a `repeatEach` other than 1, or
trace/video recorded. Common causes are `--repeat-each` on the command line, another config
wrapper applied after `withPerf()`, and `test.use({ trace, video })` in test files, which override
the config. Remove them for perf runs; a thresholds run sets its number of passes with
`run.passes.thresholds` or `PW_PERF_PASSES`. Workers are no run condition since 2.0: see
[`EVAL_WORKERS_DIFFER`](#eval_workers_differ). Retries are no deviation: the
`retries` of your config apply and every attempt is measured. See [adoption.md](adoption.md).

### RUN_PASS_FAILED

**Warning — requires action.** A pass after the first one ended without writing its `reports/pw-perf/pass-<k>.json`,
or wrote one of another run. The usual cause is a step of the test script before Playwright that
failed in that pass (seeding data, starting a service); the output of that pass is above the
warning. The other passes are evaluated; the report shows the pass under "Passes". See
[cli.md](cli.md#passes).

### RUN_PASS_INTERRUPTED

**Tool error (exit code 3).** The process of a pass ended by a signal (or with exit code 130 or
143), so the following passes did not start. The evaluation of the completed passes is in the
report, but the result is incomplete. Run the measurement again.

### RUN_PASS_SPAWN_FAILED

**Tool error (exit code 3).** The next pass could not be started, for example because the package
manager of the script is no longer on the path. The message shows the command. Check that the test
command runs on its own, or turn the confirmation passes off (`PW_PERF_CONFIRM=0`).

### TESTS_FAILED_IN_CONFIRMATION

**Warning — requires action.** Tests passed in the main pass but failed when the test command ran again for a
confirmation pass. Their samples from that pass are left out of the confirmation, and the run
keeps the test results of the main pass, so these failures alone do not fail the run. The usual
cause is test data that the tests change and nothing prepares again: run the measurement through
the npm script that prepares the data, so every pass starts from the same state. For flaky tests,
set `retries` in the Playwright config. See [cli.md](cli.md#passes).

### RUN_REPORT_DIR_NOT_CLEANED

**Warning — requires action.** Every `test` and `thresholds` run empties `report.dir` (default `reports/pw-perf/`)
when its first test starts, so old reports never mix with new ones. The folder was left as it is
because it does not look like a results folder: it is the project directory, the directory of
`playwright.config`, the home directory, the filesystem root, `thresholds.dir` or a folder that
contains one of them, or it holds a thresholds file, `package.json`, `playwright.config.*`, `.git`
or more than 10000 entries. Set `report.dir` to a folder used only for the results, e.g.
`reports/pw-perf`. The same warning with the error text means a file could not be removed;
check that the folder is writable. The run itself is not affected.

### TESTS_FAILED

**Warning — information, nothing to do.** Some test executions failed, but no more than `gate.maxFailedTestShare` (10% by
default). Their samples are counted, including those recorded before a test failed, and the
performance result decides the exit code. A test that fails early records fewer samples, so fix
the failing tests in your regular test run; a test that fails only in perf mode
may be affected by the repetitions (for example tests that create the same data).

### TESTS_FAILED_TOO_MANY

**Tool error (exit code 3).** More test executions failed than `gate.maxFailedTestShare` allows,
so samples of a large part of the tests are missing and the result is not trustworthy. The
summary ends with `✖ ERROR  too many failed tests (F of N executions)` and `outcome.json` has
`exitCode` 3. Fix the
failing tests (run them without perf mode first), or raise `gate.maxFailedTestShare` if the
failures are expected.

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

### ATTACHMENT_DUPLICATE

**Warning — requires action.** A test result had more than one samples attachment; all of them were processed. This
happens when two separately wrapped test objects are merged, or the fixtures are added twice in
another way. Apply `withPerfFixtures()` once, to the final test object.

### REPORT_WRITE_FAILED

**Tool error (exit code 3).** `report.json` could not be written to `report.dir`. Check that the
directory is writable and the disk is not full.

### REPORT_SUMMARY_WRITE_FAILED

**Warning — requires action.** The [Markdown summary](ci.md#markdown-summary) could not be written.
The other files, the result and the exit code of the run are not affected. The message says which
place failed:

- `summary.md` in `report.dir`: check that the directory is writable.
- The GitHub Actions job summary: the file of `GITHUB_STEP_SUMMARY` does not exist (e.g. the run is in
  a container that does not see it) or would grow above 1 MiB, the limit of GitHub for one step. Run
  the measurement in its own workflow step, or set `PW_PERF_JOB_SUMMARY=0` if the workflow writes its
  own summary.
- `summary.md could not be built` is a bug in the package; please report it with the message.

### REPORT_JUNIT_WRITE_FAILED

**Tool error (exit code 3).** `junit.xml` could not be built or written to `report.dir`;
`report.json` is kept and records the error. Check that the directory is writable, then run
again. A build error is a bug in the package; please report it with the message. To skip the
file, set `report.junit` to `false`.

### OUTCOME_WRITE_FAILED

**Error line on stderr.** The reporter could not write the outcome file (`outcome.json` in
`report.dir`), so the exact result is missing. Check that the directory is writable.

### REPORTER_INTERNAL_ERROR

**Tool error (exit code 3).** An unexpected error in the package reporter. This is a bug in the
package; please open an issue with the full message.

## Shards and merge

A perf-mode run with `--shard=i/n` writes `reports/pw-perf/shard-<i>-of-<n>.json` and does not
evaluate; `PW_PERF_MODE=merge npx pw-perf` in a merge job reads all shard files from
`reports/pw-perf/` and evaluates them as one run. See [Sharded runs](ci.md#sharded-runs).

### SHARD_WRITE_FAILED

**Tool error of the shard (exit code 3).** The shard file could not be written to `report.dir`,
for example because the folder is not writable or the disk is full. The merge then misses this
shard (`MERGE_SHARD_MISSING`). Check that `report.dir` is writable and run the shard again.

### MERGE_NO_SHARD_FILES

**Tool error (exit code 3).** The merge found no `shard-<i>-of-<n>.json` file in
`reports/pw-perf/` of the working directory; no report and no `outcome.json` are written. Download
the shard files of all shard jobs to `reports/pw-perf/` (in GitHub Actions: `download-artifact`
with `merge-multiple: true`) and run the merge from the root of the checkout. With a custom
`report.dir` the shards write their files there; copy them to `reports/pw-perf/` of the merge job.

### MERGE_SHARD_INVALID

**Tool error (exit code 3).** A shard file is no valid JSON, has another format version or lacks
fields, e.g. after a truncated upload or a manual edit. The file is skipped and its shard counts as
missing. Use the shard files exactly as the shard jobs wrote them.

### MERGE_SHARD_MISMATCH

**Tool error (exit code 3).** The shard files differ in a field that must be the same on every
machine: package version, Playwright version, mode, environment label, number of shards, package
config, normalization or paths. The message names the field and the files. Nothing is evaluated.
Common causes: shard files of two runs in one folder, a different `--shard=i/n` total in one job,
or a different lock file on one machine. Merge the files of one pipeline run.

### MERGE_SHARD_DUPLICATE

**Tool error (exit code 3).** Two files belong to the same shard number, usually a file of an
earlier run left in `reports/pw-perf/`. Nothing is evaluated. Keep one file per shard; start the
merge job from a clean checkout.

### MERGE_SHARD_MISSING

**Tool error (exit code 3).** Some shard numbers from 1 to n have no file, e.g. a shard job hit its
time limit or did not upload its artifact. The report covers the other shards for diagnosis, but no
thresholds files are written. Check the shard jobs; every shard must upload
`reports/pw-perf/shard-*.json`, also when it failed (`if: always()`).

### MERGE_WRONG_DIRECTORY

**Tool error (exit code 3).** The Playwright config the shards ran with is not found below the
working directory of the merge, so the thresholds files could not be located. Run the merge from
the directory where the shards ran the test command (in CI: the root of the checkout).

### MERGE_SHARDS_DIFFERENT_COMMIT

**Warning — requires action.** The shards ran on different commits, so they measured different code. The merge goes
on. Merge the shard files of one pipeline run; re-run all shards after a new commit.

### MERGE_SHARDS_DIFFERENT_HOSTS

**Warning — information, nothing to do.** The shards ran on machines with different CPU, core count or system. Different
machines add noise to the statistics; the summary shows a table of the shards. Run all shards on
the same machine type, and derive the thresholds with the same number of shards and machine type
as the measurement.

### MERGE_ENV_IGNORED

**Warning — information, nothing to do.** `PW_PERF_ENV`, `PW_PERF_PRUNE` or `PW_PERF_PASSES` was set in the merge job with a
value other than the one in the shard files. These variables belong to the test command: the merge
uses the values of the shard files. Set them in the shard jobs.

### MERGE_INTERNAL_ERROR

**Tool error (exit code 3).** An unexpected error in the merge. This is a bug in the package;
please open an issue with the full message.

## Evaluation

### EVAL_NO_SAMPLES

**Warning — requires action.** The run recorded no samples, so nothing was evaluated. Tests must use the fixtures of
a test object wrapped with `withPerfFixtures()`, and the `measure` options (`include`, `exclude`,
`resourceTypes`) must not filter out every request. See also
[`TESTS_NOT_INSTRUMENTED`](#tests_not_instrumented).

### EVAL_PERCENTILE_MISMATCH

**Removed in 2.0.0.** In 1.x: the thresholds file was derived for another percentile than the one the
run evaluated. Since 2.0.0 percentiles are shown in the report but not compared with limits.

### EVAL_ENVIRONMENT_SLOW

**Warning — requires action, or information when another warning explains it.** Most endpoints (or steps) of this run are slower than in the thresholds run by the
ratio in the message (`×1.35`), measured as the median over the keys that have a usual time. Each
key is compared with limits adjusted by it, so a slower runner or environment does not fail every key at once.
Check the load of the test environment and run again. The warning is only information when
`EVAL_WORKERS_DIFFER` already explains it or the thresholds file comes from 1.x. A slowdown of the whole application looks
the same and is not reported per key. The warning does not fail the run.

### EVAL_WORKERS_DIFFER

**Warning — requires action, or information when another warning explains it.** This measurement run uses another number of workers than the thresholds run it
compares with (`generated.workers` of the thresholds file): the load on the backend differs, so
timings are noisier and false alarms are more likely. A measurement run takes the number of
workers of the thresholds run (see [Workers](cli.md#workers)), so the hint names the cause:
`--workers` in the command (remove it, or derive the thresholds again with that number), fewer
CPU cores than the thresholds run had (measure on a similar machine, or derive the thresholds on
this one), endpoints and steps files from different thresholds runs (derive both in one run), or
something that changes `workers` after `withPerf()` in the Playwright config. It also appears
when the measurement is split into another number of shards than the thresholds run
(`generated.shards`): 4 shards with 3 workers each load the backend like 12 workers, so derive the
thresholds with the same `--shard` split ([Sharded runs](ci.md#sharded-runs)). With a thresholds
file from 1.x the warning is only information: `THRESHOLDS_METHOD_OUTDATED` already asks for new
thresholds. The warning does not fail the run.

### EVAL_NOT_CONFIRMED

**Warning — information, nothing to do.** An endpoint (or step) was slower than usual in the main pass but not when the
test command ran again: the slowdown was not confirmed and is probably chance. It does not fail
the run. A real slowdown repeats in every pass; if the same key shows up in the next runs, look at
it in the report.

### EVAL_CONFIRMATION_OFF

**Warning — information, nothing to do.** Confirmation passes are off (`run.confirm: false` or `PW_PERF_CONFIRM=0`), so a
slowdown seen in the main pass is reported as a warning and does not fail the run. Absolute
limits (`maxMedian`), errors and non-success responses still fail it. Turn confirmation on again
unless the tests must not run twice: a single pass gives a false alarm in almost every run.

### EVAL_CONFIRMATION_INCOMPLETE

**Tool error (exit code 3).** A key was slower than usual in the main pass, but a confirmation
pass gave no value for it: the pass produced no results (for example a setup step of the test
script failed), was interrupted, could not be started, or had no samples of that key (for example
every test that calls it failed in that pass). The slowdown is neither confirmed nor dismissed, so
the result is not trustworthy. Fix the cause in the output of that pass and run the measurement
again; see also `RUN_PASS_FAILED` and `TESTS_FAILED_IN_CONFIRMATION`.

### THRESHOLDS_LOW_SENSITIVITY

**Warning — requires action.** More than half of the keys of a kind detect only a large slowdown (×2 or more): their
pass medians varied widely in the thresholds run, typically because they are called once per pass
or the environment was noisy. Derive the thresholds with more passes (`run.passes.thresholds`):
more passes narrow the usual range of rarely called keys.

### THRESHOLDS_FILE_MISSING

**Warning — requires action.** The thresholds file for a kind (endpoints) and the current environment label was not
found, so those keys are evaluated with the default limits from `checks.*.limit`. It is reported
only in test mode and only for a kind that has keys in the run; the thresholds run that writes
the file does not report it. Derive thresholds with `PW_PERF_MODE=thresholds npm run e2e` and commit the file. When an
environment label is set, a file without the label is not used for it; the hint says so when such
a file exists. See [thresholds.md](thresholds.md).

### THRESHOLDS_FILE_EMPTY

**Warning — requires action.** The thresholds file for a kind (endpoints or steps) exists but has no entries, so
those keys are evaluated with the default limits from `checks.*.limit`. The guided setup creates
such empty files; a thresholds run fills them. It is reported only in test mode and only for a
kind that has keys in the run. Derive thresholds with `PW_PERF_MODE=thresholds npm run e2e` and
commit the file. See [thresholds.md](thresholds.md).

### THRESHOLDS_KEYS_ON_DEFAULTS

**Warning — requires action.** The thresholds file of a kind (endpoints or steps) has entries, but some keys of this
run have none, so they were evaluated with the default limits from `checks.*.limit`. These are
usually new endpoints or steps, or keys renamed by a code or normalization change. The message
gives the number of keys and up to three of them; the console lists them in a table (at most 10
rows) and the report shows them with the source `default`. It is reported
only in test mode; keys with too few samples to be evaluated are not counted. Derive thresholds
again with `PW_PERF_MODE=thresholds npm run e2e` to add entries (locked entries are kept) and
commit the file. See [thresholds.md](thresholds.md#keys-without-an-entry).

### THRESHOLDS_FILE_OUTDATED

**Warning — requires action.** The thresholds file has an older format version and was migrated while reading. The
next thresholds run (`PW_PERF_MODE=thresholds`) writes it in the current format and keeps locked entries.
Files of 1.x give `THRESHOLDS_METHOD_OUTDATED` instead.

### THRESHOLDS_METHOD_OUTDATED

**Warning — requires action.** The thresholds files come from version 1.x. Version 2.0 learns the usual range of every
endpoint and step and confirms slowdowns before it fails a run; until you derive the thresholds
again, keys are compared with an approximate usual time reconstructed from the old median limit,
and locked or hand-written entries keep their old median limit. The warning repeats in every
measurement run and does not change the result. Derive the thresholds again on the CI machines
(`PW_PERF_MODE=thresholds npm run e2e`), review `thresholds-diff.md` and commit the files: see
[From 1.x to 2.0](upgrading.md#from-1x-to-20). When a version 4 file still has approximate entries
(keys the last thresholds run did not call), derive the thresholds with the tests that call them,
or remove the entries with `PW_PERF_PRUNE=1 PW_PERF_MODE=thresholds npm run e2e`.

### THRESHOLDS_UNSEEN_ENTRIES

**Warning — information, nothing to do.** Entries in a thresholds file belong to keys that did not appear in this run. Either
the run covered only part of the tests (a filter), or the endpoints are gone. Run the full
measurement set, or remove stale entries with `PW_PERF_PRUNE=1 PW_PERF_MODE=thresholds npm run e2e`.

### THRESHOLDS_ENTRIES_NOT_EVALUATED

**Warning — information, nothing to do.** Keys with an entry in the thresholds file had fewer samples than the rules need
(`minSamples`), so they were not evaluated. Call the endpoint more often in the measured tests,
or accept that it is called rarely. See the sample arithmetic in
[adoption.md](adoption.md).

### THRESHOLDS_ENV_MISMATCH

**Warning — requires action.** The environment label recorded in a thresholds file does not match the label of the
run. When evaluating, the file was probably copied or renamed by hand; when deriving (thresholds
mode), the source report was recorded for another environment than the files are
written for. Check `PW_PERF_ENV` and `run.env`, and derive thresholds for each environment separately.

### THRESHOLDS_SOURCE_MISMATCH

**Warning — requires action.** A thresholds file was derived under other conditions than the current run (or the
source report): another browser, Playwright version (major.minor), machine or normalization
rules, or another `measure.coldSamples` (files written before 1.1.0 do not record it and are not
compared on it). Timings from another machine or browser are not comparable: derive thresholds on
the same infrastructure that runs the gate, usually CI (see [thresholds.md](thresholds.md)). After a
change of normalization or of `measure.coldSamples`, derive again so the keys and samples match;
after a change of normalization (`keys.*` options such as `keys.operations`, or the `baseURL`
origins) add `PW_PERF_PRUNE=1` to the thresholds run, so the entries of the old keys are removed.

### THRESHOLDS_ENTRY_NOT_TIMED

**Warning — requires action.** Keys with an entry in the thresholds file were called often enough
(at least 5 times), but too few of their responses were successful
(`measure.successStatuses`), so their time limits could not be checked. The message names up to
three keys with their statuses, e.g. `GET /api/me (20 × 401)`. Typical causes are an expired login,
missing test data or a changed backend that now answers 401, 403, 404 or 5xx quickly. Check the
login and the test data of the tests that call these keys. The `nonSuccess` rule fails such a key
when its entry has `maxNonSuccessRate`, which thresholds runs of version 1.1.0 or later write; see
[thresholds.md](thresholds.md).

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

### THRESHOLDS_MUTED

**Warning — information, nothing to do.** Some keys are muted in the thresholds file (`gate: "warn"` with `until`), so their
violations are reported but do not block. Remove `gate` and `until` from the entry once the cause
is fixed.

### THRESHOLDS_MUTE_EXPIRING

**Warning — requires action.** The muting of some keys ends within 7 days. Fix the cause before the end date, or
extend `until` on purpose.

### THRESHOLDS_MUTE_EXPIRED

**Warning — requires action.** The `until` date of a muting has passed, so the key blocks again. Remove `gate` and
`until` from the entry, or extend `until` on purpose.

## Thresholds derivation

These codes come from thresholds runs (`PW_PERF_MODE=thresholds`). A refusal is a tool
error (exit code 3) and writes no thresholds file.

### THRESHOLDS_SOURCE_INCOMPLETE

**Tool error (exit code 3).** The source run was interrupted or timed out, or it has tool errors
(the message lists their codes), so it is not a trustworthy base; no file was written. Fix the
cause and derive again from a complete run.

### THRESHOLDS_EMPTY_REPORT

**Tool error (exit code 3).** The source report has no samples at all; no file was written. The
tests are probably not measured: check the integration as for
[`EVAL_NO_SAMPLES`](#eval_no_samples).

### THRESHOLDS_NOTHING_TO_DERIVE

**Tool error (exit code 3).** No key has enough successful samples for an entry; no file was
written. Run more passes
(`run.passes.thresholds` or `PW_PERF_PASSES`).

### THRESHOLDS_KIND_SKIPPED

**Warning — information, nothing to do.** One kind of keys has no key with enough samples, so its file was not written; the
files of the other kinds were. Run more repetitions if you need that file.

### THRESHOLDS_MANUAL_FILE

**Warning — requires action.** An existing thresholds file was written by hand (`generated: null`). Its complete
entries that are not locked are recomputed. Mark entries you want to keep as they are with
`"locked": true`.

### THRESHOLDS_SOURCE_TESTS_FAILED

**Warning — requires action.** The source report has failed test executions; their samples may raise the
thresholds. Review the diff before committing, or fix the tests and derive again.

### THRESHOLDS_SOURCE_TEST_MODE

**Warning — requires action.** The source report comes from a `test` run, which usually has fewer passes than a
`thresholds` run. Prefer a thresholds run (`PW_PERF_MODE=thresholds`) as the source.

### THRESHOLDS_LOOSENED_MUCH

**Warning — requires action.** Some time limits grew by more than `thresholds.loosenWarnRelative` (50% by default)
in this derivation; these entries are marked with `!` in the diff. Check that the new limits do
not accept a regression before you commit them.

### THRESHOLDS_WRITE_FAILED

**Tool error (exit code 3).** A thresholds file could not be written in a thresholds run. Check
that `thresholds.dir` is writable, then derive again.

### THRESHOLDS_COPY_FAILED

**Warning — requires action.** The thresholds files were written to `thresholds.dir`, but a copy could not be written
to `report.dir` (a thresholds run copies them there for the CI artifact). The exit code does not
change. Check that `report.dir` is writable, or commit the files from `thresholds.dir`.

### THRESHOLDS_DIFF_WRITE_FAILED

**Warning — requires action.** The thresholds files were written, but `thresholds-diff.md` could not be written to
`report.dir`. Check that the directory is writable; the diff is also printed in the console.

## Files and schemas

These codes describe a file the package reads: a thresholds file, a run report, a samples
attachment or the outcome file. An invalid thresholds file is a tool error (exit code 3); the
keys of its kind are not evaluated and never fall back to default limits. An unreadable samples
attachment is skipped with a tool error.

### SCHEMA_INVALID_JSON

**Error.** The file is not valid JSON, or cannot be read at all (the message gives the reason).
Fix the JSON syntax (for example after a merge conflict), or delete a generated file and let the
package write it again.

### SCHEMA_VERSION_MISSING

**Error.** The file has no `schemaVersion`. Add it at the top level, or let the package write the
file again.

### SCHEMA_VERSION_TOO_NEW

**Error.** The file was written by a newer version of the package than the one installed. Update
the package (all machines and CI should use the same version).

### SCHEMA_VERSION_MISMATCH

**Error.** A samples attachment has another format version than the reporter expects, so the
fixtures and the reporter come from different package versions. Make sure the project uses one
version of the package.

### SCHEMA_VALIDATION_FAILED

**Error.** The file is valid JSON but does not match its format; the message lists up to five
fields with the problem. Fix the listed fields; the JSON Schemas in the package's `schemas/`
directory describe each format. Hand edits of thresholds files are the usual cause.

### THRESHOLDS_KIND_MISMATCH

**Error.** A thresholds file has a `kind` that does not match its file name: endpoint limits live
in `pw-perf-thresholds[.steps][.<env>].json`. Move the entries to the right file or fix `kind`.

## HTML report

### HTML_RENDER_FAILED

**Tool error (exit code 3).** The HTML report could not be rendered. `report.json` is complete
and records the error. This is a bug in the package; please report it with the message.

### HTML_WRITE_FAILED

**Tool error (exit code 3).** `report.html` could not be written to `report.dir`; `report.json`
is kept. Check that the directory is writable, then run again.
