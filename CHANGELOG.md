# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Work towards 2.0.0 (new comparison method); not released yet.

### Added

- **Per-key tolerance (groundwork).** The statistics core computes, per key and pass, the median
  of the evaluated samples, and from the passes of a thresholds run a baseline per key: the center,
  the spread of pass medians, the typical spread of frequent and rare keys, the tolerance and the
  smallest slowdown each key can detect. A test run compares the median of a pass with this
  baseline after an environment factor (the median slowdown of all keys, never below ×1), with the
  new warnings `EVAL_ENVIRONMENT_SLOW` and `THRESHOLDS_LOW_SENSITIVITY`. Logarithms and
  exponentials use the package's own implementation, so results are byte-identical on every
  platform. The evaluation switches to this method together with the new thresholds file format.
- **Baseline in the thresholds file (format 4).** A thresholds run writes per key a `baseline`
  (center, pass medians, passes seen, samples, class, spread) and per file the `typicalSpread` of
  frequent and rare keys; an entry without a baseline may set an absolute `maxMedian`. A test run
  compares the median of its main pass with the baseline (the `median` check with its tolerance)
  and reports the baseline of each key, the environment factor and the number of keys with a
  baseline and with low sensitivity (run report format 6). The diff of a thresholds run shows the
  usual time and range of each key. Files are kept unchanged when the new baseline lies within
  the hysteresis of the old one.
- **Confirmation in this run.** When a measurement run finds an endpoint or
  step slower than usual, it runs the whole test command again (at most twice, with the same npm
  script and its setup steps) and fails only on a slowdown seen in all 3 passes. Every time check
  in the report has a `confirmation` (status, passes, observations) and the evaluation a summary
  of the confirmation passes; the console names the confirmation pass that runs and its result.
  New option `run.confirm` and variable `PW_PERF_CONFIRM=0|1` (off: one pass, a slowdown is a
  warning); new codes `EVAL_NOT_CONFIRMED`, `EVAL_CONFIRMATION_OFF`,
  `EVAL_CONFIRMATION_INCOMPLETE` (exit code 3) and `TESTS_FAILED_IN_CONFIRMATION`. In a sharded
  run each shard confirms its own keys and the merge combines the results. A thresholds run shows
  the same confirmation from its passes 2 and 3 for information.
- **Workers from the baseline.** Perf mode no longer forces one worker. A measurement run and a
  check use the number of workers of the thresholds run (`generated.workers` of the endpoints
  file, else the steps file), capped at the CPU cores of the machine; without thresholds files the
  workers of the Playwright config. Thresholds from 1.x give 1 worker. The start banner has a
  `Workers` row that names where the number comes from, and the estimates divide by the workers.
  New warning `EVAL_WORKERS_DIFFER` when a measurement run uses another number of workers than the
  thresholds run, with a hint on the cause (`--workers`, fewer CPU cores, endpoints and steps
  files from different runs, a change after `withPerf()`). The thresholds diff shows
  `Workers: 3 → 6` when a thresholds run changes the number.
- **Workers set by the package.** Perf runs use 1 worker for browser tests and up to the CPU core
  count for API-only tests; measurement runs use the number of the thresholds run. A thresholds
  run, and a measurement run or check without thresholds files, now forces 1 worker unless the new
  option `run.apiOnly: true` declares that the measured tests never open a browser (then the
  workers of the Playwright config, capped at the CPU cores). `--workers` or `-j` with another
  number stops a measurement or thresholds run before the tests with the new error
  `RUN_WORKERS_FLAG` (a warning in `PW_PERF_MODE=check`). After the run the new warnings
  `RUN_BROWSER_TESTS_PARALLEL` (a test opened a browser on more than 1 worker) and
  `RUN_NO_BROWSER_TESTS` (a run on 1 worker without browser tests; suggests `run.apiOnly`) check
  the declaration. The `Workers` row of the start banner names the source of the number, the
  estimate says when it was scaled from a run on other workers, the hint of
  `THRESHOLDS_LOW_SENSITIVITY` starts from the workers, and `EVAL_WORKERS_DIFFER` no longer
  names `--workers` as a cause. Reason: on a shared test environment parallel browsers hid typical
  slowdowns (smallest detectable slowdown ×2.6 on 5 workers, ×1.3 on 1); a run of browser tests
  takes about 3 times longer than on 5 workers.
- **Thresholds from 1.x keep working until you derive them again.** A thresholds file of 1.x
  (format 1–3) is read and converted in memory: from the old median limit and its margin the
  package reconstructs an approximate usual time per endpoint, compared with a wider tolerance
  (about ×1.5 with the `normal` preset). A slowdown against it is for information only: a row
  marked `ℹ` with "information only", no confirmation pass and no failed run (`PASSED` with
  "…; 1 endpoint slower than the approximate usual time from 1.x (information only)"), because the
  approximate usual time gave false alarms; derive the thresholds right after the upgrade. Locked
  and hand-written entries keep their median limit as `maxMedian`, which still fails the run, as do
  the default limit of new endpoints and failing responses. Every measurement run shows the new warning `THRESHOLDS_METHOD_OUTDATED` first
  (console, last box, HTML verdict card, `junit.xml`) with the thresholds command and a link to
  [docs/upgrading.md](docs/upgrading.md#from-1x-to-20). The first thresholds run writes format 4
  and shows one `Migration from 1.x: …` line instead of a list of changes, with a collapsed table
  in `thresholds-diff.md`; endpoints it did not see keep their approximate usual time until
  `PW_PERF_PRUNE=1`. The run report has `thresholdFiles[].legacy`, `evaluation.counts.*.approximate`
  and approximate baselines. A check names a 1.x file (`N entries (from 1.x: derive them
again)`), and the setup wizard leaves 1.x files alone and adds a point about them to its
  IMPORTANT box.
- **Markdown summary for CI.** Every `test` and `thresholds` run writes `reports/pw-perf/summary.md`:
  the verdict, the next step, what got slower, new endpoints, warnings that need action and what was
  checked, with the sentences of the console; a thresholds run lists the changes of its files. On
  GitHub Actions the run appends it to the job summary by itself (off with `report.jobSummary: false`
  or `PW_PERF_JOB_SUMMARY=0`); with shards the merge job does. [CI](docs/ci.md#markdown-summary) has
  recipes for one updated comment in a GitHub pull request or GitLab merge request, and the Azure
  recipe shows it on the run page. A failed write is the warning `REPORT_SUMMARY_WRITE_FAILED`.
- **Performance testing 101 for QA.** A new page,
  [docs/performance-testing-101.md](docs/performance-testing-101.md), explains the method for
  someone new to performance testing: the usual time of an endpoint, why a slowdown must repeat in
  3 passes, why some endpoints detect only big slowdowns, the environment factor, how to read the
  result and what to do when a run fails, with a glossary of the words of the output. When something
  was slower than usual, the console prints a `Glossary:` link under the table, and `summary.md` and
  the HTML report (verdict card, "What got slower", the `Confirmation:` and `Environment:` labels)
  link to it; the key details of the report have "What is this?" links next to "Usual time", "How
  this was decided" and an approximate usual time. `docs/configuration.md` links each internal
  option to the section that explains it, and the FAQ points to the page.
- **Troubleshooting by symptom.** [docs/troubleshooting.md](docs/troubleshooting.md) starts with
  13 symptoms as a QA sees them ("The run is red (exit code 2)", "A slowdown was not confirmed",
  "Everything got slower", "Tests fail only in a confirmation pass", "Nothing was measured", …),
  each with what you see, why it happens, what to check and links to its codes. The code sections
  follow in alphabetical order, with a `Symptom:` link back; their anchors, used by the `Docs:`
  links, are unchanged. The FAQ and the 101 page link to the symptoms.
- **Warnings for mocked responses and long polling.** Responses answered by `page.route()`
  (`route.fulfill()`, `routeFromHAR`, `route.fetch()` followed by `route.fulfill()`) are recognised
  by their browser timing (no request was sent; Chromium and WebKit) and named with
  `COLLECTOR_RESPONSES_MOCKED`, with the number of mocked responses per endpoint, so a HAR replay
  that mixes with real calls of the same endpoint shows up. An endpoint pending at the end of the
  test in at least half of its calls gets `COLLECTOR_LONG_POLLING`. Both require action (exclude
  the URL with `measure.exclude`), appear in `PW_PERF_MODE=check`, test and thresholds runs, and
  change no result, entry or file format; troubleshooting has a new symptom "A mocked or
  never-ending endpoint is measured".

- **Steps with more than one usual time.** A thresholds run warns with `THRESHOLDS_MULTIMODAL`
  when the pass medians of a step fall into clearly separate groups (for example about 200 ms or
  about 470 ms for a step done only "if needed"); the limit of such a step covers the slowest pass
  and `thresholds-diff.md` lists these steps with their pass medians. A measurement run that fails
  on a step whose tests' endpoints did not get slower adds `EVAL_STEP_OUTSIDE_REQUESTS` and a note
  on the step (`endpoints of its tests as usual`): the extra time is outside requests. The run
  report has `baseline.modes` and the hint `HINT_STEP_OUTSIDE_REQUESTS`. See
  [Steps with more than one usual time](docs/steps.md#steps-with-more-than-one-usual-time).

- **Banner when everything got slower.** When a measurement run finds most endpoints or steps
  ×1.25 or more slower than in the thresholds run (`EVAL_ENVIRONMENT_SLOW`, before ×1.3), the
  console, `summary.md`, the HTML report and `junit.xml` show "Everything is slower than in the
  thresholds run: endpoints ×1.38" under the verdict, also when the run passed: a slowdown of the
  whole application does not fail the run. The banner replaces the entry in "Requires action"; it
  is not shown when another number of workers or a 1.x thresholds file explains the slowdown. The
  exit code does not change. See
  [EVAL_ENVIRONMENT_SLOW](docs/troubleshooting.md#eval_environment_slow).

### Changed

- **Calmer HTML report.** The verdict card uses the words of the console: the verdict, its reason, the
  next step, and what was checked, confirmed and muted. Overview starts with "What got slower" (the
  table of `summary.md`) and the new endpoints; rankings and the most expensive tests are collapsed
  under "More from this run". The details of an endpoint or step show first "How this was decided",
  every pass with its median and limit, and its usual time; numbers and charts are collapsed under
  "Measurements". Key tables have the columns Median, Usual and Limit, and labels for approximate
  usual times and limits from 1.x. Red now marks only what fails the run and orange only what
  requires action. The KPI strip, violation cards, the "Muted keys" section, "Limit used" meters and
  the "Closest to limit" ranking are gone. Run & config also shows the confirmation passes, the
  environment per pass and where the number of workers comes from.
- The run report stores only the hint `HINT_FAILED_TESTS` in `hints`; the other hints repeated what the
  checks and the new descriptions say. Reports of earlier versions still open.
- **BREAKING:** one mode of work. A measurement run has 1 pass and up to 2 confirmation passes;
  `run.passes.test` is removed (`CONFIG_UNKNOWN_OPTION` with a hint) and `PW_PERF_PASSES` in a
  measurement run is `MODE_INVALID_VALUE`. `run.passes.thresholds` defaults to 5 (was 10) and
  must be at least 3. Workers are no longer a run condition (`RUN_CONDITIONS_CHANGED`).
- The setup wizard no longer asks for the passes; its check runs a thresholds run with 3 passes and
  a measurement run without confirmation, without the internal `PW_PERF_MIN_SAMPLES` (removed).
- A check with several workers selects its tests through marker files in a temporary directory,
  so the limit of `PW_PERF_MAX_TESTS` holds across workers and worker restarts.
- **BREAKING:** the thresholds file format is 4: `median`, `percentile`, `p99`, `t`, `minApdex`
  and `maxWilson` of an entry are gone. The run report format is 6: the checks `percentile`,
  `p99`, `apdex` and `wilson`, the hard limit and its hint are gone; an older report is read and
  marked as legacy. Files of format 1–3 are converted when read (see above).
- `maxMedian` checks a key from one evaluated sample.
- A slowdown of the `median` rule seen in one pass only (`run.confirm: false`) no longer fails the
  run; `maxMedian` without confirmation needs `thresholds.method.minSamples` samples.
- **Cold samples with several workers.** The cold sample of a key is the one that started first in
  the pass, no longer the first result to arrive, and whether cold samples stay out of the
  statistics is decided in each pass for the aggregate too. A key called up to 5 times per pass
  keeps its first call in a thresholds run as in a measurement run, so both sides describe the
  same samples.
- A thresholds run leaves out of its baseline the samples that tests passing in pass 1 recorded in
  a later pass where they failed (usually data not prepared for a repeat);
  `THRESHOLDS_SOURCE_TESTS_FAILED` names these tests.
- Thresholds files record the number of shards of the thresholds run (`generated.shards`); a
  measurement split into another number of shards gets `EVAL_WORKERS_DIFFER`, and the thresholds
  diff shows `Workers: 3 → 3 × 4 shards`.
- **The console in plain language.** The summary of a measurement run says what changed instead of
  rule names and statistics: `median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes)`
  and `80% of responses were 401 (16 of 20; was 0%, limit 5%)`, whether it fails the run, and lines
  `Checked:`, `Confirmation:` and `Environment:` instead of the counters table. `Next:` names the
  endpoint and the likely cause, also when there is nothing to do. The HTML report (verdict card,
  violations, key details) and `junit.xml` use the same sentences. The thresholds diff is one
  sentence per file with the 10 biggest changes; `thresholds-diff.md` keeps every row.
- **Warnings in two groups.** `Requires action` shows each warning with its hint and a `Docs:` link
  to its section in `docs/troubleshooting.md` of the installed version; `Information` is one line
  of codes in the console, with the full text in the report. Repeated warnings are one entry
  (`COLLECTOR_REQUESTS_PENDING ×10, e.g.: …`). Configuration errors and the messages of the setup
  wizard have the same link. The HTML report no longer says `PASSED WITH WARNINGS` for a run that
  only has warnings: the verdict is the one of the console.
- `junit.xml`: the property `pw-perf.passes` counts the planned passes (`1/1`, was `3/1` with
  confirmation), and the new `pw-perf.confirmationPasses` the confirmation passes.
- The workload comparison of a run with confirmation passes no longer divides by them.
- `CONFIG_SLOW_MO` is information: the same `slowMo` in both runs gives no false alarms; it only
  makes step timings less sensitive.
- **BREAKING:** configuration options after the new method. The options of the removed rules and
  margins (`checks.time.p99`, `checks.slowShare.apdex`, `checks.slowShare.wilson`, the `margin`,
  `minSamples` and `enabled`/`limit` of `checks.time.percentile`, `thresholds.smallSampleN`,
  `gate.hardLimitFactor`) are `CONFIG_UNKNOWN_OPTION` with a hint to
  [docs/upgrading.md](docs/upgrading.md#removed-options-20); `CONFIG_PERCENTILE_IS_P99` is gone.
  A run report of format 5 drops them from its config snapshot when read.
- `thresholds.preset` sets the sensitivity: `strict`, `normal` and `loose` differ only in
  `thresholds.method.z` (3.5 / 4 / 5) and the factor of the errors and nonSuccess margins (1.25 /
  1.5 / 2). The values of the method are configurable internal options (`thresholds.method.*`,
  `thresholds.hysteresis.spread` and others); setting one gives `CONFIG_INTERNAL_OPTION`.
  `docs/configuration.md` lists them in an "Internals" appendix, and the generated config and the
  setup wizard no longer show them; step 5 of the wizard is "Sensitivity".
- The npm package no longer contains `CHANGELOG.md` (about 6% of the download). The whole file stays
  on [GitHub](https://github.com/Meser6/playwright-performance-regression/blob/main/CHANGELOG.md);
  the README links to it.
- `docs/configuration.md` starts with "Basics": the 11 options teams change, in four groups (what
  to measure, environments and endpoint names, sensitivity and confirmation, CI), each with an
  example. Every option is still described under "Advanced reference", with the same anchors as
  before, and the internal options stay in the "Internals" appendix. The schema marks the options of
  "Basics" with the annotation `x-basics`; no behaviour changes.
- README: "How it works" describes the new method in four steps (usual time from a thresholds run,
  comparison of the median, confirmation in 3 passes), Quick start comes right after it, and
  Install is four lines; the guided setup and the manual setup are described in
  [docs/cli.md](docs/cli.md#manual-setup). A note at the top links
  [From 1.x to 2.0](docs/upgrading.md#from-1x-to-20). The screenshot is the new report layout, taken
  by the demo script (`docs/img/report.png`).
- The demo reports come from runs of the new method: `slow-endpoint.html` has a slowdown confirmed
  in 3 of 3 passes and one not confirmed (probably chance), each with its decision trail; the demo
  server starts in every pass with the example's `webServer` and slows one endpoint only in the main
  pass. `examples/with-setup` calls `GET /api/products` and `GET api/api/prices` 6 times per pass.
  The "Fast failures and workload changes" section of `docs/thresholds.md` and the 101 page show
  these runs.
- `docs/thresholds.md`, `docs/adoption.md` and `docs/faq.md` describe 2.0: an entry with its
  `baseline` (usual time and noise) instead of limits with margins, `maxMedian` for locked and
  hand-written entries, the environment file names `pw-perf-thresholds.<env>.json`, and the number
  of calls per pass instead of the minimum samples of the removed rules. Golden test data has only
  texts of the current code (no `--prune`, `--repeat`, `run.repeat` or `pw-perf-thresholds.api.*`
  hints), so they cannot reach the documentation or the demo.
- **Thresholds files are checked before the tests.** A measurement or thresholds run (also a shard)
  reads and validates its thresholds files while Playwright loads the config; an invalid file or
  one written by a newer package version (`SCHEMA_VERSION_TOO_NEW`, `SCHEMA_*`,
  `THRESHOLDS_KIND_MISMATCH`) stops the run before the first test with `invalid thresholds file
…; no test was run`, Playwright exit code 1 and no `outcome.json` (like a config error), instead
  of after all passes with exit code 3. A missing file and a file from 1.x still run;
  `PW_PERF_MODE=check` and the merge of shards report the file as before. The reporter uses the
  files read before the tests, so each file is read once per run.
- **A merge with a missing shard leaves out the warnings that the missing data causes.**
  `THRESHOLDS_UNSEEN_ENTRIES`, `THRESHOLDS_WORKLOAD_SHIFT` and `THRESHOLDS_ENTRIES_NOT_EVALUATED`
  only repeated that a shard was missing; the run still ends with `MERGE_SHARD_MISSING` and exit
  code 3, whose message now says that these warnings are left out (the report data stays). The
  hints of `MERGE_SHARD_MISSING` and `MERGE_NO_SHARD_FILES` name a shard job that stopped before its
  tests, e.g. on an invalid thresholds file, as a cause of a missing shard file.
- **`STEPS_HIGH_CARDINALITY` suggests `redactQuotedValues` for test data in quotes.** Values in
  quotes that change between runs (`Create milestone "vapulus"`) gave new steps on the default
  limit in every run without a hint. The warning now also fires when at least three new steps of a
  test run differ from unseen entries of the steps thresholds file only by the text in quotes, or
  when at least three steps of a thresholds run measured in only one pass differ from each other
  that way. It suggests `measure.steps: { redactQuotedValues: true }` followed by a thresholds run,
  and the hint of `THRESHOLDS_KEYS_ON_DEFAULTS` for steps points to it. New symptom in
  `docs/troubleshooting.md`: "New steps show up in every run".

- **A confirmed slowdown wins over a confirmation that could not finish.** When an endpoint is
  confirmed slower in all 3 passes (or returns failing responses), a confirmation that did not finish
  for another endpoint no longer turns the run into exit code 3: the run fails with exit code 2,
  the verdict ends with `; 1 endpoint could not be confirmed`, and `EVAL_CONFIRMATION_INCOMPLETE`
  is a warning under "Requires action" (also after a merge of shards). The same applies to
  `RUN_PASS_INTERRUPTED` and `RUN_PASS_SPAWN_FAILED` of a confirmation pass. Without a confirmed
  slowdown these stay errors with exit code 3. `EVAL_CONFIRMATION_INCOMPLETE` has one entry per pass
  and cause with a hint by cause (a test that failed only in that pass comes first: a flaky test and
  `retries`, then the npm script that prepares the test data); the cause of each confirmation pass
  is in the report (`evaluation.confirmation.passes[].cause`) and in the "Why" column of the HTML
  report. `TESTS_FAILED_IN_CONFIRMATION` names a flaky test first.
- **Fixes after a check run on a QA environment.** `RUN_NO_BROWSER_TESTS` requires action when
  `run.apiOnly: true` would shorten the run (more than 1 worker from the Playwright config and the
  CPU cores) and stays information when it would still be 1 worker; README and the Basics of the
  configuration mention `run.apiOnly` for suites without a browser. The environment banner and the
  hint of `EVAL_ENVIRONMENT_SLOW` say that steps that wait for many requests can still be reported
  as slower. `THRESHOLDS_LOW_SENSITIVITY` needs at least 5 endpoints or 20 steps with a usual time
  of a kind (the lines `Checked:` and `Sensitivity:` are unchanged). The line `Environment:` with
  one kind without a ratio reads `endpoints ×1.02 compared with the thresholds run; steps not
measured (fewer than 20 steps with a usual time).`, and the first thresholds run says `over the
default limit` instead of `slower than usual`. "Known limits" of Performance testing 101 describes
  false alarms of an E2E suite on 1 worker.

### Fixed

- HTML report: a step key in the table "What got slower" no longer wraps after every letter.
- A failed setup project no longer gives a green run without a measurement: when nothing was
  measured, `TESTS_NOT_RUN` ends the run with exit code 3; when only some measured tests did not
  run, it is a warning and the measured part is checked as usual (a confirmed slowdown gives exit
  code 2). A pass of a thresholds run that measured nothing is reported (`RUN_PASS_NOT_MEASURED`)
  and left out, and fewer than 3 measured passes write no thresholds file.
- `NORMALIZE_HIGH_CARDINALITY` no longer warns about page navigations of a single-page app with
  route names (`GET /assets`, `GET /buildings`, ...). Keys loaded only as pages count when the
  differing path segment looks like a value (a digit, a dot or another character other than a
  letter, `-` and `_`, or more than 32 characters); API requests count as before.
- `pass-1.json` keeps the samples of the main pass when a test run needs a second confirmation
  pass; before, the file was written again with no samples.
- The smallest detectable slowdown of a key includes the minimum of 50 ms: an endpoint of 10 ms
  "detects a slowdown of +50 ms (×6) or more" instead of a factor it could not report. The
  summary and the thresholds diff count such keys apart ("9 of them because they take 50 ms or
  less", new report counter `lowSensitivityFast`), and `THRESHOLDS_LOW_SENSITIVITY` counts only
  keys with a wide usual range.
- A run that measured nothing because a setup project failed has one error: `TESTS_NOT_RUN` in a
  test run, "No pass of 5 was measured" in a thresholds run (checked before the tool errors of the
  source), with `TESTS_FAILED` as a warning instead of `TESTS_FAILED_TOO_MANY`.
- Texts: the environment banner no longer says the run does not fail; the `Environment:` line of
  a merge without a factor in any shard shows the factor of the endpoints called in several
  shards; the first thresholds run says it has nothing to compare with; "No test.step blocks
  found" appears only in a thresholds run that measured something; `TESTS_FAILED_IN_CONFIRMATION`
  and `THRESHOLDS_SOURCE_TESTS_FAILED` name the tests (file › title) with "its samples" for one
  test; `CONFIG_SLOW_MO` no longer claims that `slowMo` makes steps less sensitive.
- The environment factor of steps needs at least 20 steps with a usual time (endpoints still 5).
  A suite with a few long steps, such as an API suite, no longer gets the banner
  `EVAL_ENVIRONMENT_SLOW` or adjusted step limits from them.
- HTML report: rows marked `ℹ` (information only) in "What got slower" and the key tables are
  table rows again; a page-wide style of the "Information" line had turned them into flex boxes.
- With thresholds from 1.x: a thresholds run with `thresholds.update: 'new-only'` measures the
  entries from 1.x like new keys, so they fail the run again on a slowdown (before, they stayed
  approximate and the test run said the thresholds run did not call them). The migration line
  leaves out the workers when they do not change and is not shown when there is nothing to say.
  `EVAL_WORKERS_DIFFER` no longer compares the shard split with a 1.x file, which does not record
  it. The hint of `THRESHOLDS_METHOD_OUTDATED` names the project's command; a 1.x file with fixed
  limits only is no longer described as "information only".
- Errors of the file formats name the field as `entries["GET /api/notes"].median` instead of a JSON
  Pointer (`problems[].pointer` is unchanged).

## [1.1.1] - 2026-11-28

### Changed

- README: what the package is in plain words, a Features list, "When to use it" and an
  "Upgrading" section on backward compatibility (an older version refuses newer files with
  `SCHEMA_VERSION_TOO_NEW`); more npm `keywords`.

## [1.1.0] - 2026-11-28

### Added

- **Cold and warm samples.** The first timed sample of every key in each pass is cold
  (`measure.coldSamples`, 1 by default, 0 turns it off): a slow first call after the application
  or its container started no longer moves p95 on small sample counts. Each pass is a new
  Playwright process, and a `webServer` starts the application again in every pass, so the counter
  starts again in every pass (and every shard). Cold samples stay out of the evaluated statistics
  only when at least `checks.time.median.minSamples` warm samples remain (5 by default), so a key
  called once per pass is still evaluated by the median of all its samples. The report has a `cold` block per key, the HTML report a "Cold vs
  warm" block and a "Slowest first calls" ranking, and the new warning `STATS_COLD_SLOW` names keys
  whose first call is at least three times slower than their warm median.
- **Fast failures: the `nonSuccess` rule.** An endpoint that starts answering 401, 403, 404 or 5xx
  fast no longer passes silently because it has no successful samples to time. Thresholds runs
  write `maxNonSuccessRate` (the share of responses outside `measure.successStatuses` in the
  thresholds run, with the margin `checks.nonSuccess.margin`), and the rule compares the lower
  bound of the current share with it. Keys without an entry are not checked unless you set
  `checks.nonSuccess.limit.api`. Keys with an entry whose responses were not successful get the
  warning `THRESHOLDS_ENTRY_NOT_TIMED`. The report counts these responses per key
  (`nonSuccessCount`) and keeps their durations per status (`failedTimings`, shown under
  "Unsuccessful responses"); they never enter the time statistics.
- **Workload context.** Every new or replaced thresholds entry records the samples of its source
  run (`source`), and the file records `generated.coldSamples` and `generated.sourcePasses`. Each
  evaluated key gets `evaluation.workload` (samples, passes, workers and its share of the traffic,
  then and now); the console shows the samples as `now/base` in the violations table with a
  `Workload:` line, the HTML report a "Compared with the thresholds run" block, `junit.xml` a
  `workload:` line. The new warning `THRESHOLDS_WORKLOAD_SHIFT` names keys whose samples per pass
  changed by `thresholds.workloadShift.factor` (2 by default) or more.
- **Keys per GraphQL operation and tRPC procedure.** `keys.operations` (empty by default) gives
  endpoints that serve many operations under one URL a key per operation:
  `{ type: 'graphql', match: '/graphql' }` turns `POST /graphql` into `POST /graphql#GetTickets`,
  `POST /graphql#CreateOrder` and, for batches, `POST /graphql#GetTickets+GetUser`;
  `{ type: 'trpc', match: /^\/api\/trpc\// }` gives `GET /api/trpc#post.byId`. The request body is
  read only for `POST` requests matching a `graphql` entry (up to 64 KB, in the test worker) and
  only the operation names are kept. `keys.keyBuilder` gets them as `operation`. A request whose
  operation cannot be read keeps its old key and gives the warning `COLLECTOR_OPERATION_UNKNOWN`.
  The HTML report suggests the option for keys that look like GraphQL or tRPC. See
  [Operations](docs/configuration.md#operations) for migrating the thresholds files.
- **Sharded runs.** A perf-mode run with Playwright's `--shard=i/n` no longer stops with
  `RUN_SHARDED`: each shard measures its tests in all passes and writes
  `reports/pw-perf/shard-<i>-of-<n>.json` without evaluating, and `PW_PERF_MODE=merge npx pw-perf`
  in a merge job (no browsers needed) evaluates all shards as one run, with one report,
  `junit.xml`, `outcome.json` and, in a thresholds run, one complete set of thresholds files.
  Cold samples are counted per shard and pass. The run report has a `shards` field (`null` without shards),
  the console and the HTML report say `merged from 4 shards` and list the shards. A check with
  `--shard` checks the tests of that shard. New codes: `SHARD_WRITE_FAILED`, `MERGE_NO_SHARD_FILES`,
  `MERGE_SHARD_INVALID`, `MERGE_SHARD_MISMATCH`, `MERGE_SHARD_DUPLICATE`, `MERGE_SHARD_MISSING`,
  `MERGE_WRONG_DIRECTORY`, `MERGE_SHARDS_DIFFERENT_COMMIT`, `MERGE_SHARDS_DIFFERENT_HOSTS`,
  `MERGE_ENV_IGNORED` and `MERGE_INTERNAL_ERROR`. Recipes with a shard matrix and a merge job for
  GitHub Actions, GitLab CI, Jenkins and Azure Pipelines are in `examples/ci/sharded/`; see
  [Sharded runs](docs/ci.md#sharded-runs). The start banner of a run estimated above two hours
  suggests `--shard`.
- **Fast-failure example and demo.** [Thresholds](docs/thresholds.md#fast-failures-and-workload-changes)
  walks through a real run of `examples/with-setup` in which an endpoint answers 401 in a few
  milliseconds instead of 200 in 120 ms: what the time and error rules do, how the `nonSuccess`
  rule fails it, a workload shift and a cold first call, with console excerpts and screenshots.
  The demo on GitHub Pages has a landing page with two reports, `slow-endpoint.html` (formerly the
  only report, at `index.html`) and `fast-failure.html`; the README links it.
  [Upgrading](docs/upgrading.md#from-10x-to-110) has a section for 1.0.x → 1.1.0.

### Changed

- **Run report version 5, thresholds file version 3, sample batch version 4.** Older reports and
  thresholds files are migrated when read (a thresholds file gives `THRESHOLDS_FILE_OUTDATED` until the next thresholds
  run rewrites it). The next thresholds run adds `maxNonSuccessRate` and `source` also to entries
  it keeps by hysteresis, without changing their limits (`+new fields` in the diff).
- Thresholds derived with another `measure.coldSamples` give `THRESHOLDS_SOURCE_MISMATCH`.
- The run report gets `shards: null` when a report of version 4 is migrated.
- The package's own tests run with `@playwright/test` 1.65.1 (development dependency only; the
  supported Playwright range is unchanged).
- The package's own type checks use `@types/node` 26 (development dependency only; the supported
  Node.js versions are unchanged).
- README: GraphQL and tRPC are no longer listed as a limitation (`keys.operations`), and "How it
  works" names fast failures.

### Removed

- `RUN_SHARDED`: sharded perf-mode runs are supported (see "Sharded runs" above).

### Fixed

- `Next:` after a run failed only by the `nonSuccess` or `errors` rule talks about the new response
  statuses instead of a slowdown; after a shard merge it points to the thresholds run of the shard
  jobs instead of `npx playwright test`.
- `THRESHOLDS_WORKLOAD_SHIFT` says when shifted keys have samples from retries of failed tests;
  `THRESHOLDS_SOURCE_MISMATCH` after a change of normalization suggests `PW_PERF_PRUNE=1`.
- The HTML ranking of errors becomes "Highest failure rate" when keys have unsuccessful responses
  that are not errors (e.g. fast 401s), instead of "No errors in this run".
- The wizard imports `./pw-perf.config.ts` with its extension when `tsconfig.json` has
  `allowImportingTsExtensions` (`tsc` with `module: "nodenext"` refused the import without it).
- `check` shows an empty `baseURL` as `(empty)`; the `CONFIG_BASEURL_EMPTY` hint uses the package
  manager of the project.
- `THRESHOLDS_KEYS_ON_DEFAULTS` and the "On default thresholds" console table no longer list keys
  without successful samples (e.g. an endpoint a test calls on purpose for a 404): a thresholds
  run never writes an entry for them, so the advice to derive thresholds did not help.
- A shard without tests (e.g. `--shard=5/5` with a `--grep` that leaves fewer tests than shards)
  no longer reports `CONFIG_NO_MEASURED_PROJECT` and exits with code 0; it writes its empty shard
  file as before.

## [1.0.1] - 2026-11-25

A hotfix release.

### Fixed

- **Later passes repeat your script when it calls `npx playwright test`.** A script such as
  `"e2e:qa": "npm run prep && npx playwright test --grep …"` ran later passes as the bare
  `npx playwright test …` command, because `npx` hides the name of the outer script. The reporter
  now finds the `npm run e2e:qa` process above Playwright and runs `npm run e2e:qa` again, so the
  steps before Playwright run in every pass too. On Windows the behaviour is unchanged.

## [1.0.0] - 2026-11-23

The first stable release, published under the `latest` dist-tag: install with
`npm init playwright-performance-regression`. From now on the project follows semantic versioning
strictly (breaking changes only in a new major version). Upgrading from `0.1.0-next.4`: see
[Upgrading](docs/upgrading.md#from-010-nextx-to-100); in short, prune the thresholds entries of
the newly skipped realtime transports and keep or copy your CI jobs yourself.

### Breaking

- **More realtime transports skipped by default.** The default `measure.exclude` is now
  `['/socket.io/', '/sockjs/', '/sockjs-node/', '/signalr/', '/_blazor/']`: besides socket.io it
  skips the HTTP requests of SockJS (also Meteor and the webpack-dev-server 3 reload client),
  classic ASP.NET SignalR and Blazor Server. These are handshakes, long polling and streams, not
  backend endpoints, and gave long or `PENDING` samples. Keys under these paths no longer appear
  in the report; their entries in a thresholds file stay and are reported as not seen
  (`THRESHOLDS_UNSEEN_ENTRIES`). Other keys and the normalization fingerprint do not change, so
  thresholds files stay valid. Migration: run a thresholds run of the full suite with
  `PW_PERF_PRUNE=1` to remove the old entries. A config file that sets `measure.exclude` (an
  earlier guided setup wrote it) keeps its own list: add the new patterns there or use
  `[...perfDefaults.measure.exclude, ...]`. The guided setup now writes the longer default list.
- **The guided setup adds no CI jobs.** The CI step is gone (steps are now `[n/9]`) and the wizard
  no longer writes `.github/workflows/perf.yml`, `.gitlab/perf.gitlab-ci.yml`, `Jenkinsfile.perf`
  or `azure-pipelines.perf.yml`; it still adds no scripts. Your test command is only used in the
  commands printed at the end and for the check, and the step says so. Migration: CI files written
  by an earlier wizard are left as they are and keep working; copy the recipes from
  `examples/ci/` and [CI](docs/ci.md) for new projects or to pick up the changes below (thresholds
  artifact of `reports/pw-perf/` only, `junit.xml`).

### Added

- **Warning and table for keys on default thresholds.** When a thresholds file has entries but
  some endpoints or steps of a measurement run (`PW_PERF_MODE=test`) have none, the run warns
  with the new `THRESHOLDS_KEYS_ON_DEFAULTS` (one per kind, with the number of keys and up to
  three of them) and the console prints a table of those keys under the counters: samples,
  median, the evaluated percentile, the default limits applied and the result, keys with a
  violation first, at most 10 rows and a "… and N more" line. The warning also appears in
  `report.json`, the HTML report and `junit.xml`; its hint suggests a thresholds run to add the
  entries. Not in thresholds mode, and not for a missing or empty file (`THRESHOLDS_FILE_MISSING`
  and `THRESHOLDS_FILE_EMPTY` cover those). It does not change the evaluation or the exit code.
- **Thresholds files in the report folder.** A thresholds run (`PW_PERF_MODE=thresholds`) writes
  the thresholds files as before and also copies them, byte for byte and under the same names
  (with the environment label), into `report.dir` (`reports/pw-perf/pw-perf-thresholds.json`,
  `reports/pw-perf/pw-perf-thresholds.steps.json`): every file of the measured kinds, also when
  this run left it unchanged, so one CI artifact of `reports/pw-perf/` holds everything to commit
  next to `thresholds-diff.md`. No copies when writing a thresholds file failed or in the check of
  the guided setup. A failed copy is the warning `THRESHOLDS_COPY_FAILED` and does not change the
  exit code. The copies directly in `report.dir` no longer stop it from being emptied at the start
  of the next run. The CI recipes in `examples/ci/` now upload only `reports/pw-perf/` in the
  thresholds job (Azure: the `pw-perf-report` artifact in both modes).
- **JUnit XML report.** A measurement run (`PW_PERF_MODE=test`) writes `reports/pw-perf/junit.xml`
  next to `report.json`, so GitLab, Jenkins and Azure DevOps show the result in their test views:
  one test case per endpoint and step key, a failure only for a blocking violation (exit code 2),
  muted and not evaluated keys as skipped, tool errors as an error of the `measurement run` test
  case. Not written in thresholds mode or by a check. Turn it off with `report.junit: false`; a
  failed write is the tool error `REPORT_JUNIT_WRITE_FAILED` (exit code 3).
- **JUnit in the CI recipes.** The recipes in `examples/ci/` publish `junit.xml` without changing
  the job status: GitLab `artifacts: reports: junit`, Jenkins `junit` (empty results allowed,
  build not marked unstable by it), Azure `PublishTestResults@2` in mode `test` only, and an
  optional, commented-out test report step for GitHub Actions. `docs/ci.md` explains where the
  result shows up and how to read it.

### Changed

- **Tables in the thresholds diff and the start box.** The changes of a thresholds run are
  listed in a table with lines (marker, key, change), like the tables of the run summary, and the
  skipped keys in a second table with their reason; the start box of a perf-mode run is a table
  with the mode in its top edge, labels on the left and values on the right (long values are
  shortened in the middle). `NO_COLOR` only drops the colors; `TERM=dumb` draws the tables with
  `+`, `-` and `|`.
- **Clearer labels in the HTML report.** The checks table of a key shows Raw (the value measured
  in the run) and Bound (the 95% confidence bound that Apdex, slow share and error rate compare
  with the limit) instead of Actual and Observed, with a one-line legend; `report.json` keeps the
  field names `actual` and `observed`. The column Headroom is now Limit used (it shows how much of
  the limit is used). A line under the checks table gives T of Apdex and slow share and says when
  T is the lowest the thresholds allow, so a key can pass them while its percentiles fail. The
  Steps tile says how many steps are over their limit ("1 over limit · 0 near limit"). The Tests
  result and the tile without steps count test runs ("passed 50 test runs"), not tests. Hints of
  steps say "samples" instead of "responses". The key header in the details dialog shows the
  origin label as a token before the path (`api` and `/api/prices`, not `GET api/api/prices`),
  with the origin address in its tooltip. The note that the medians of the TTFB split can differ
  from p50 only appears when they differ.
- **Rounded multiples and percentages.** The hard-limit hint shows the multiple of the limit with
  two decimals, rounded ("2.67×", was "2.6×"), and never one that is not above the hard limit
  factor ("2.05×", was "2.0× … above the hard limit of 2×"). The excess of a failed check in the
  HTML report is the text of the console and `junit.xml` (rounded: "+105%", was "+106%" from
  rounding up), and every output shows at least "+1%" (the console could show "+0%"). The share of
  the limit used by a passing check is rounded ("56% of limit", was "55%"), but never shown as 90%
  or more below 0.9, where the near-limit hint and colour start.
- **Wording of the guided setup in es, fr, it, pl, uk and ru.** A review of every translated
  text: the question about passes now asks how many passes per measurement (es, fr, it); one word
  for a pass in Italian ("passata", no longer "passaggio", which also means a step) and for a
  measurement ("misurazione"); the wizard is the "procedura guidata" in Italian; the summary is
  "Récapitulatif" in French and "Сводка" in Russian; Ukrainian and Russian no longer say that a
  run "falls" on a regression but that it ends with an error, call step titles "names" and write
  "endpoint" in Cyrillic everywhere; plainer words for the cleaning of step titles (es, pl).
  Meaning and placeholders are unchanged.
- **The guided setup ends with an IMPORTANT box.** After it writes the setup, the wizard ends
  with a framed box (in the chosen language, at most 80 columns, ASCII with `TERM=dumb`) of the
  next steps with your exact commands: derive the thresholds on CI, on the environment where the
  tests will run (`PW_PERF_MODE=thresholds <your command>`; it can take several hours), download
  the thresholds files from the CI artifacts (the report folder `reports/pw-perf`), commit them,
  and from then on run `PW_PERF_MODE=test <your command>`. It replaces the `Run:` line and the
  "Next steps" list; when the check did not run, one line suggests `PW_PERF_MODE=check` first.
  Without a terminal or with `PW_PERF_DRY_RUN=1` the summary is as before.
- **The guided setup creates empty thresholds files.** It always adds `pw-perf-thresholds.json`
  and `pw-perf-thresholds.steps.json` next to the Playwright config, without entries and whatever
  you chose to measure, each with its own diff and confirmation; an existing thresholds file is
  never changed. A measurement run with an empty file warns with the new `THRESHOLDS_FILE_EMPTY`
  and suggests a thresholds run (as for a missing file), a check shows `0 entries` and the same
  next step, and the thresholds run fills the files without `THRESHOLDS_MANUAL_FILE`.
- **The config file of the guided setup lists every option as code.** `pw-perf.config.ts` (or
  `.js`) now sets all 15 listed options: your answers and the default value of every other
  option, so you edit a value instead of uncommenting lines and objects. Each section has a
  short comment above it, and the `report.dir` comment says the folder (with `junit.xml`) is not
  committed. Config files written by an earlier wizard keep working unchanged.

### Fixed

- **Violation cards show the rule that failed the run.** A card in the Overview of the HTML report
  showed the failed check with the highest share of its limit, e.g. slow share "+5 pp", while its
  hint explained a p95 above the hard limit. It now shows the deciding check: a blocking check
  above the hard limit first, then other blocking checks. The Limit used column of the key tables
  shows the same check for a failed key.
- **Step thresholds file no longer "differs".** Run & config compared the normalization
  fingerprint of the step thresholds file with the fingerprint of URL keys, so it always showed
  "differs: keys may not match". It now compares it with the step fingerprint of the run; a real
  difference also links to the `THRESHOLDS_SOURCE_MISMATCH` warning.
- **No limit for rules that were not evaluated.** A key with too few samples for p95 or p99 showed
  their limits (in red when above), although those rules decided nothing. The key table now shows
  "/ —" with a footnote, and the details say "p95 · not evaluated".
- **Start box closes on every line.** The title line of the start box used ⏱️ (a character with
  the emoji variation selector U+FE0F), whose width terminals count differently, so its right
  edge stood one column off in VS Code and Terminal.app. The title now uses ⏳, which every modern
  terminal shows in two columns, and no frame or table uses U+FE0F sequences. Text widths of
  frames and tables now follow the wcwidth conventions (variation selectors, joiners and combining
  marks take no column; an emoji sequence is never cut apart).

## [0.1.0-next.4] - 2026-11-23

Upgrading from `0.1.0-next.3`: see [Upgrading](docs/upgrading.md). In short, run your test
command with `PW_PERF_*` variables instead of `pw-perf` commands, move `pw-perf-results/` to
`reports/pw-perf/`, remove `run.projects` and `--reporter` from the measurement command, and
re-derive the thresholds files (the keys changed).

### Breaking

- **No commands or options, only variables.** The `pw-perf` commands and options are gone:
  `pw-perf test`, `thresholds`, `check`, `report`, `init`, `thresholds --from`, `--env`,
  `--passes`, `--prune`, `--max-tests`, `--config`, `--input`, `--output`, `--help` and
  `--version`. Run your test command with the variables instead, e.g.
  `PW_PERF_MODE=test PW_PERF_PASSES=3 npx playwright test`. Every run writes the HTML report, so
  there is no command to render it again; thresholds come from a `PW_PERF_MODE=thresholds` run (the
  CI thresholds job and its artifact). The runner codes (`CLI_INVALID_OPTION`,
  `CLI_OUTCOME_MISSING`, `CONFIG_FILE_LOAD_FAILED`, …) are removed. `perf:*` scripts written by an
  early wizard no longer work; remove them. Hints, the help, the `Next:` line, the wizard, the
  README and `docs/` show only `PW_PERF_*=… <your test command>`; `docs/cli.md` is now "Running".
- **The wizard takes no options.** `npx pw-perf` without arguments starts it in a project with the
  package installed, and `npm init playwright-performance-regression` takes no arguments either
  (any argument is `CLI_UNKNOWN_COMMAND` with the help). Use `PW_PERF_LANG=<code>` instead of
  `--lang`, `PW_PERF_DRY_RUN=1` instead of `--dry-run` and `PW_PERF_NO_TUTORIAL=1` instead of
  `--no-tutorial`. `--yes` has no replacement: the wizard writes changes only in a terminal (press
  Enter for each default); without one it shows the plan.
- **`run.projects` is gone.** The measured projects are the ones your test command selects
  (`--project`; all projects without it), except setup and teardown projects (named in
  `dependencies` or `teardown` of another project), which run once per pass and are not measured.
  `withPerf()` no longer removes projects from the run and the browser engine no longer decides:
  select one engine with `--project`, e.g. `PW_PERF_MODE=test npx playwright test --project
chromium` (samples of several engines give `STATS_MULTIPLE_BROWSERS`). `run.projects` in the
  config is `CONFIG_UNKNOWN_OPTION`; `CONFIG_UNKNOWN_PROJECT` and `CONFIG_MULTIPLE_ENGINES` are
  removed, and `CONFIG_NO_MEASURED_PROJECT` now comes from the reporter when the command runs only
  setup or teardown projects. Run reports have `schemaVersion` 4; version 3 reports are migrated
  (their `config.run.projects` is dropped).
- **Report folder `reports/pw-perf/`.** The default `report.dir` is now `reports/pw-perf/` (was
  `pw-perf-results/`); `report.html`, `report.json`, `outcome.json`, `pass-<k>.json` and
  `thresholds-diff.md` are written directly into it. Every `test` and `thresholds` run empties it
  when its first test starts, so reports of earlier runs never stay next to the new ones; the
  parent `reports/` folder and the reports of other tools in it are never touched. A guard keeps
  the folder when it is the project directory, the `playwright.config` directory, the home
  directory, the filesystem root, `thresholds.dir`, a folder containing one of them, or a folder
  with thresholds files, `package.json`, `playwright.config.*` or `.git`; the run then warns with
  `RUN_REPORT_DIR_NOT_CLEANED`. A check and a run without started tests remove nothing. To
  migrate: replace `pw-perf-results` with `reports/pw-perf` in `.gitignore` and in your CI jobs
  (the artifact path and the `outcome.json` path; the GitHub and Azure artifact is now named
  `pw-perf-report`), and delete the old `pw-perf-results/` folder, or set
  `report: { dir: 'pw-perf-results' }` to keep it.
- **Endpoint and step keys changed** (F2 findings). Prefixed ids in URLs are replaced with `:id` by
  the new built-in pattern `keys.idPatterns.prefixed`: 2–5 capital letters, `-` and at least 3
  digits (`/orders/ORD-1000` → `/orders/:id`), or 1–8 lowercase letters, `_` and at least 2 digits
  or 8–32 letters and digits with a digit (`/invoices/inv_58` → `/invoices/:id`); short names such
  as `api_v2`, `step_2fa` or `UTF-8` stay. In step titles, bare integers shorter than 9 digits
  become `:num` instead of `:id` (`Transfer 1500 PLN` → `Transfer :num PLN`, the same key as
  `Transfer 120.50 PLN`); number segments of paths in titles stay `:id`. Both fingerprints change,
  so existing thresholds files give `THRESHOLDS_SOURCE_MISMATCH` until re-derived; see
  [Upgrading](docs/upgrading.md#from-010-next3-endpoint-and-step-keys-changed).
- **`--reporter` stops a measurement run.** A `--reporter` option without the pw-perf reporter in
  the test command (also in an npm script) now stops a `PW_PERF_MODE=test` or `thresholds` run
  before the tests with exit code 1 (`RUN_REPORTER_FLAG`). It used to be a warning on stderr and
  the run ended with exit code 0 although nothing was measured. A check still only warns. Remove
  `--reporter` from the measurement command or add `,playwright-performance-regression/reporter`
  to its value.
- **`test.step` blocks are measured by default** (`measure.steps` is `true`): they give step keys,
  a `pw-perf-thresholds.steps.json` file and fail the run like endpoints, without any config. Set
  `measure: { steps: false }` to measure only backend requests. A run without any `test.step`
  prints one informational line instead of the `STEPS_NONE_FOUND` warning, which is removed.
- **No start question.** The `Continue? (Y/n)` question under the start banner is gone, and so is
  `PW_PERF_YES`: the banner only informs and the run starts right away in every mode (press Ctrl+C
  to stop it). A set `PW_PERF_YES` is ignored.

### Added

- **`request` calls are measured.** Calls of Playwright's `request` fixture, `page.request` and
  `context.request` (API tests and data setup in UI tests) are measured with `measure.api` on (the
  default). They get their own keys with the prefix `request`, e.g.
  `request GET /api/orders/:id`, next to the browser's `GET /api/orders/:id`: the two are timed
  differently (worker clock vs browser timing), so each gets its own entry in
  `pw-perf-thresholds.json` and its own limits. Contexts from `playwright.request.newContext()` are
  measured after `perf.trackRequestContext(context)` or `trackRequestContext(context)` from
  `playwright-performance-regression/fixture`. API tests must import `test` from the wrapped test
  object, otherwise `TESTS_NOT_INSTRUMENTED` names them. The sample batch attachment moves to
  schema version 3 (`apiRequests`); the run report and the thresholds files keep their versions.
  If you excluded API-only projects from the measurement command because of
  `RUN_PROJECT_NO_REQUESTS`, you can add them back.
- `measure.api` (default `true`): set it to `false` to measure only `test.step` durations. No
  request is recorded, the endpoint thresholds file is neither read nor written, and tests do not
  need to import `test` from a wrapped test object (no `TESTS_NOT_INSTRUMENTED`). Turning off both
  `measure.api` and `measure.steps` is `CONFIG_INVALID_VALUE`.
- `run.overrideSlowMo` (default `false`): when `true`, perf mode sets `use.launchOptions.slowMo`
  to 0 in every measured project and lists `slowMo` in the "perf mode overrides …" line. With
  `false`, the `CONFIG_SLOW_MO` warning stays and now points to the option.
- Wizard, new and changed steps (`[n/10]`):
  - right after the language question it checks for `playwright.config`; without one it lists the
    configs it finds in subfolders (up to 3 levels) with `cd <folder> && npx pw-perf` for each;
  - step 1 says what the package does, how to run it (`PW_PERF_MODE=thresholds <your test
command>`, commit the thresholds files, then `PW_PERF_MODE=test <your test command>` locally
    and in CI, with `--project <name>` to measure one browser), the other `PW_PERF_*` variables
    and which files to commit, instead of listing what it detected; the Playwright version shows
    up only as an error when it is too old;
  - step 4 asks "What to measure? [all/api/steps]" in every project, also without `test.step`
    calls: `all` (the default) keeps both kinds on, `api` writes `measure: { steps: false }` and
    `steps` writes `measure: { api: false }`; the `api` lesson says that it also covers `request`
    calls in API tests;
  - step 6 asks for your usual test command, with the plain Playwright command of your package
    manager as the default (Enter) and `skip` to skip the check; it suggests `npm run <script>`
    (or the pnpm/yarn form) when exactly one `package.json` script runs `playwright test`, and
    warns when the command or its script sets `--reporter` or runs other commands before
    `playwright test`, since they run in every pass. The typed command is used as typed in the
    summary commands, in the CI jobs (quoted for GitLab YAML and Jenkins Groovy) and for the
    check. The wizard no longer asks which test script runs your tests (`INIT_SCRIPT_FLAG` and
    `INIT_SCRIPT_LATER_STEPS` are removed);
  - when the tests take `test` straight from `@playwright/test` and there is no fixtures module,
    the changes step rewrites the imports of the test files: `test` and `expect` come from
    `playwright-performance-regression/test`, other names stay. Each file is a diff you confirm;
    setup files are left alone. The red box appears only when you decline one of them;
  - step 9, the check, runs your test command like the real runs: first with
    `PW_PERF_MODE=thresholds`, then with `PW_PERF_MODE=test`, both with `PW_PERF_PASSES=2`,
    through your shell. Its thresholds go to a temporary folder that is deleted afterwards (your
    thresholds files are not touched), a key needs only 2 successful samples, and the wizard shows
    the exit code of each run and the most likely cause of a failure from `outcome.json`. There is
    no check when the red "Action needed: nothing is measured yet" box is shown (with the answer
    `steps` there is no red box, because steps are measured without the `perf` fixture);
  - the wizard says that `globalSetup` and setup projects run once per pass, warns about
    `request.newContext()` contexts that are not passed to `trackRequestContext()`, warns about
    test files that still import `test` straight from `@playwright/test` after wrapping your
    fixtures module, and reminds you to format the changed files.
- The wizard writes `pw-perf.config.js` in a JavaScript project (a `playwright.config.js`,
  `.mjs` or `.cjs` without `tsconfig.json`): an ES module or CommonJS like the Playwright config,
  with `// @ts-check`. A CommonJS config requires it without `.default`. TypeScript projects keep
  `pw-perf.config.ts`.
- Warning `CONFIG_FILE_NOT_PASSED`: a `pw-perf.config.*` file next to the Playwright config is no
  longer ignored silently when `withPerf(config)` gets no second argument; the run still uses the
  defaults, and the hint shows how to pass the file.
- HTML report: a stopwatch logo in the header and as the page icon (an inline `data:` URI, no
  extra files); a Source column (`browser` / `request`) in the Endpoints table.
- The report names what it is about: the run report has an optional `suite` (the package name from
  `package.json` next to the Playwright config, else the config path from the repository root),
  shown in the HTML header, the page title and Run & config. A measured project with only
  `request` calls is marked `requestOnly` and reads "no browser" in Run & config and in the
  `PW_PERF_MODE=check` output.
- Docs: installing in a pnpm monorepo (`pnpm add -Dw` or in every importing package,
  `pnpm --filter <app> exec playwright test`, `--no-bail` for `pnpm -r`), `globalSetup` and setup
  projects running once per pass, `trackRequestContext()` in fixtures, several test objects in one
  chain (wrapping both is safe: an integration test shows every request is recorded once), an
  example of `keys.extraIdPatterns`, and the upgrade steps from `0.1.0-next.3`.

### Changed

- `pw-perf.config.ts` written by the wizard is short: the 15 most important options (including
  `measure.api`, `measure.steps` and `run.overrideSlowMo`), each with a short comment, and a link
  to the full option list in `docs/configuration.md`. The "Most important settings" block and the
  comments for every other option are gone.
- The wizard's commands and CI jobs use your test command from step 6, or the plain Playwright
  command of your package manager (`npx playwright test`, `pnpm exec playwright test`,
  `yarn playwright test`); it adds `reports/pw-perf/` to `.gitignore` unless `reports/` is
  ignored already.
- The wizard's red box lists the files with `.extend()` with the number of test files that import
  each, the most imported first, and names the one to wrap. A fixtures module of a workspace
  package is listed too, with a note to install the package in the workspace root. Nested git
  repositories (submodules) are no longer scanned unless your sources import from them.
- HTML report: the view switch (Overview, Endpoints, Steps, Tests, …) is a row of tabs. The
  selected tab has an accent underline and background, every tab is at least 44 px high, and on a
  narrow screen the bar scrolls to show the selected tab. The Endpoints and Steps tab counts are
  neutral with a red badge of keys with violations.
- HTML report details: a key without timed samples shows its other statuses under Samples and in
  its details, e.g. "5 × 404 (not timed)"; the thresholds file source is shortened to the version
  and the date (full text on hover); Top keys in the Tests tab put the time under each key; "Most
  expensive tests" names the project when more than one is measured; the TTFB column is hidden
  when no key has TTFB; a step without a location reads "boxed step (no location)".
- Violations are counted the same way in the console and the HTML report: failed checks with the
  number of keys (`8 blocking violations in 7 keys`); the Violations tile counts failed checks
  too. Apdex, slow share (wilson) and error rate over the limit read in percentage points
  (`+81 pp`) instead of a relative percent that showed `>999%`.
- `Next:` after a `test` or `check` run repeats the arguments you added (`PW_PERF_MODE=test npm
run e2e -- --project=desktop`); the thresholds command stays without them, so thresholds come
  from the whole suite. When the package manager was called from a parent directory (e.g. the
  root of a monorepo), the command starts with `cd <directory> && `.
- The start banner no longer guesses 30 s per test before the first run: the estimate says
  `unknown (run PW_PERF_MODE=check for an estimate)`. A time under a minute reads `< 1 min`
  without `≈`, and there is no `Tip` when `run.grep` is set.
- The line of a later pass shows your command (`pass 2/10: npx playwright test`,
  `pass 2/10: npm run e2e -- --grep cart`) instead of the full paths of the process.
- The `Outcome:` line starts with the exit code of the process: `Outcome: Playwright exit code 1 ·
details: performance failed (code 2) in …/outcome.json`.
- The thresholds diff lists the skipped keys with the reason (`no successful samples, 5 needed
(5 × 404)`): up to 5 in the console, all in `thresholds-diff.md`. The Apdex T limit reads
  `apdex T 500 ms` instead of `t 500`.
- Samples from a project that is only a dependency or teardown of other projects (a usual `setup`
  project) no longer give the `STATS_SAMPLES_OUTSIDE_MEASURED_PROJECTS` warning.
- `TESTS_NOT_INSTRUMENTED` counts tests instead of test results and names up to three files, e.g.
  `2 tests in tests/api.spec.ts import test without withPerfFixtures() …`; a crashed worker is
  mentioned only when a worker actually crashed.
- The examples run with `PW_PERF_MODE=… npm test` instead of `perf:*` scripts.

### Fixed

- Collector: with Playwright 1.57 (Chromium) a `fetch` answered with `204 No Content` was
  recorded as `ABORTED` with no time, so endpoints such as `DELETE /api/items/:id` were never
  measured. A 204, 205 or 304 response followed by `requestfailed` is now a sample with its status
  and time.
- Collector: a request whose response arrived but whose body was then aborted (typically a login
  or form `fetch` followed at once by `location.href = …`) was recorded as `ABORTED`, so
  successful logins were never measured and the key kept only the failed attempts. A response
  followed by an abort (`net::ERR_ABORTED`, `NS_BINDING_ABORTED`, …) is now a sample with its
  status and time (up to the end of the body, or to the headers when the body was cut off); other
  failures after a response stay `FAILED`.
- Types of `playwright-performance-regression/config`, `/fixture`, `/test` and `/reporter`
  resolve in TypeScript projects without `exports` support (`"module": "commonjs"` with no
  `moduleResolution`, i.e. `node10`): `tsc` no longer fails with `Cannot find module`, and a
  wrapped `test` keeps its fixture types instead of `any`.
- With `PW_PERF_PASSES` above 1, `PW_PERF_MODE=… npx playwright test` no longer starts pass 2 as
  `npm run npx` ("Missing script"): a package script runs again only when `package.json` has it.
  The `Next:` hint no longer suggests `npm run npx` either.
- `CONFIG_SLOW_MO` warns only about projects measured in the run. A run with `--project=api`
  warned about the `slowMo` of an e2e project that did not run (and of setup projects), in every
  run.
- A thresholds run that selects a subset of the tests (`--grep`, `--project`, file filters) no
  longer ends with "Run with PW_PERF_PRUNE=1 to remove them": pruning is ignored in such a run
  (`RUN_PRUNE_SKIPPED`). The line now says that the run selects a subset of the tests.
- A `PW_PERF_MODE=thresholds` run no longer warns with `THRESHOLDS_FILE_MISSING` about the
  thresholds file it is creating.
- `PW_PERF_MODE=check` uses the singular for one item (`1 sample · 1 test`, `5 requests in 1
test`, `1 of 1 test run`, `1 api key`) instead of `1 samples · 1 tests`.
- HTML report: long endpoint and step names no longer run into the next column. In the Endpoints
  and Steps tables the name wraps inside the Key cell; in the Overview cards it is cut with an
  ellipsis and the full name is shown on hover.
- HTML report: the key labels of a waterfall (Tests tab) are monospace with the method in its
  colour again; in Chromium they were unstyled and a long method such as `DELETE` overlapped the
  path.
- Setup wizard: project detection reads the whole project, not only `testDir`, so fixtures modules
  and page objects next to the test directory (e.g. `testDir: './tests/specs'` with
  `tests/fixtures/`) are found: a single fixtures module there is wrapped, and the "nothing is
  measured yet" box lists the files with `.extend(`. `.extend(` in application code (e.g. zod
  schemas) no longer counts as a fixtures module, and the box counts only test files that import
  `test` from `@playwright/test`, not page objects or fixtures modules.
- Setup wizard: the red box no longer says "nothing is measured yet" when you answer `all` and your
  tests use `test.step`: the step durations are measured, so the box says "Endpoints are not
  measured yet" (in all 7 languages), and the wizard offers the check.
- Setup wizard: the red box (`INIT_TEST_OBJECT_MANUAL`) is full width in a pseudo-terminal that
  reports 0 columns (e.g. `expect`, `docker -t`) instead of being cut to 40 columns, and counts
  the test files as `(files: 1)` instead of `(1 files)` (English, Spanish, French, Italian).
- Setup wizard: no `.gitignore` entry is added when the file already ignores the report folder
  with a glob such as `/reports/**/*` or `reports/*`.
- Setup wizard translations reviewed: the no-terminal note has its missing full stop in every
  language; one term per idea in each language (es "tests", it "passaggi" and "verifica", uk/ru
  "воркер" and endpoint keys); French uses a no-break space before `:` `;` `?` `!` and French and
  Italian use typographic apostrophes; the red box title fits 80 columns in every language (it
  was cut in es, fr, pl and it).

## [0.1.0-next.3] - 2026-11-21

`0.1.0-next.2` was tagged but not published (the release stopped on the performance tests).

### Added

- `thresholds.preset`: `strict`, `normal` (default, the previous margins) or `loose` sets the
  headroom of every derived threshold; fields in `checks.*.margin` still win.
- `run.grep`: only tests whose title or tags match run in perf mode (e.g. `'@perf'`), applied to
  the measured projects only, so setup projects run in full.
- `pw-perf.config.ts` written by `init` starts with a "Most important settings" block.

- Passes: a run now runs your test command several times in a row (`run.passes`: 5 for `test`,
  10 for `thresholds`; `PW_PERF_PASSES` or `--passes` for one run) instead of repeating each test
  inside one Playwright run. Setup steps of the script (seeding data) run before every pass. Each
  pass writes `pw-perf-results/pass-<k>.json` and the first pass evaluates all of them together:
  one report (with `passes` in `report.json` and a "Passes" tile) and one result. A pass without
  data gives `RUN_PASS_FAILED`; an interrupted pass `RUN_PASS_INTERRUPTED`. See `docs/cli.md`.
- A start banner with the mode, projects, tests × passes, a time estimate and the report path; in
  a terminal outside CI it asks `Continue? (Y/n)` (`PW_PERF_YES=1` skips it).

- `check`: a dry run before the first measurement (`PW_PERF_MODE=check npm run e2e`, or
  `npx pw-perf check`). It runs the first test of each file once (at most `--max-tests`,
  `PW_PERF_MAX_TESTS`, default 10) and shows the projects, origins with their labels, top keys,
  the thresholds files and an estimate of the full runs; it evaluates nothing and writes no files.
  `CHECK_RANDOM_HOST` proposes host patterns for generated CI hosts.

- Host patterns in `keys.origins`: `'https://*.ci.example.com': ''` labels random hosts of CI
  instances; `*` matches inside one host label, an exact entry wins, more literal characters win
  between patterns. `baseURL` origins covered by `keys.origins` no longer change the
  normalization fingerprint, so random `baseURL` hosts stop giving `THRESHOLDS_SOURCE_MISMATCH`.
  Thresholds files derived before with an exact entry for the `baseURL` origin give
  `THRESHOLDS_SOURCE_MISMATCH` once. See `docs/dynamic-environments.md`.

- After every run the last line is a `Next:` hint with the exact command of your project: derive
  thresholds (`PW_PERF_MODE=thresholds npm run e2e`), commit the written files, or run the check
  when nothing was measured. The command follows how the run was started (npm, pnpm or yarn
  script, plain `npx playwright test`, or `npx pw-perf`).
- Warnings `RUN_PROJECT_NO_REQUESTS` (a measured project with only API tests) and
  `CONFIG_BASEURL_EMPTY` (an empty `use.baseURL` or one built from an unset variable).

- Environment mode as the recommended way to run: `PW_PERF_MODE=test npm run e2e` (or `thresholds`)
  runs your own test command in perf mode. The reporter writes the exact result to
  `pw-perf-results/outcome.json` (exit code 0, 2 or 3; the old file is removed when the run starts)
  and prints an `Outcome:` line; Playwright keeps its own exit code. `withPerf()` gives the workers
  the run id and warns about `--reporter` (`RUN_REPORTER_FLAG`) and `--ui`/`--debug`
  (`RUN_UNSUPPORTED_FLAG`); `PW_PERF_PRUNE=1` with a test filter writes the files without pruning
  (`RUN_PRUNE_SKIPPED`). See the new section of `docs/cli.md`.

- Step timings: with `measure: { steps: true }` the durations of the existing `test.step` blocks
  become keys of kind `step` (for example `login › submit`), checked and derived like endpoints,
  with their own thresholds file `pw-perf-thresholds.steps.json`, a `Steps:` line in the console
  and a Steps tab in the HTML report. Step titles are sanitized: ids, e-mails, URLs and secrets
  never reach the keys or the reports, also inside quotes. Options `categories`, `maxDepth`,
  `include`, `exclude`, `groupBy`, `normalizeTitles` and `redactQuotedValues`; warnings
  `STEPS_NONE_FOUND`, `STEPS_HIGH_CARDINALITY`, `STEPS_TOO_MANY_KEYS` and
  `STEPS_SECRET_REDACTED`. `init` asks about it when the project has `test.step` calls. See
  `docs/steps.md`.

- The run report (`report.json`) holds more data for the HTML report: a
  histogram of the retained durations per key, the median time outside TTFB
  (`ttfb.otherP50`), the part of each limit a check uses (`usage`), up to three rule-based hints
  per key, and `testBreakdown`: the backend cost of the 500 most expensive tests and a request
  waterfall of the 5 slowest test runs.

### Changed

- The HTML report has a new look: an app bar with the run details, a verdict card with the three
  results (performance, tests, tool errors) and the exit code, a KPI strip, sticky tabs, violation
  cards with the first hint, rankings with bars and an Endpoints/Steps switch, endpoints shown with
  a colored method badge and highlighted path parameters, and failures in a clear red (light and
  dark theme). Key details open in a centered dialog (`Esc`, Close or a click outside closes it;
  full screen on phones). The details show p50, the evaluated percentile, p99 and max at a glance, the histogram bars above the limit in red and a headroom
  meter for every check. Times in the key tables are whole milliseconds without a unit (the table
  footer says “All times in ms”). Error rates in the checks are shown as percentages.
- The run summary and the `check` output are easier to scan: errors, warnings and the verdict
  are in framed boxes, the counters and the violations in tables with lines, and statuses carry
  emoji (✅ ⚠ ❌). Long warning messages wrap inside the box. `NO_COLOR` turns off only the
  colors; `TERM=dumb` also turns frames into ASCII and emoji into `✔ ! ✖`.
- The `TESTS_FAILED` warning now says that the samples of failed tests are counted.
- `pw-perf init` is rebuilt around your own test command: it detects the scripts that run
  `playwright test` and shows `Run: PW_PERF_MODE=test npm run <script>`, warns about flags that
  break a measurement run (`INIT_SCRIPT_FLAG`) and later steps of the script
  (`INIT_SCRIPT_LATER_STEPS`), asks which projects to measure, writes `@perf` as `run.grep`,
  asks for the headroom preset, no longer asks about a trial period or environments, and ends
  with a check. Steps 1 and 2 are one step with a short description of the package.
- When the wizard cannot wrap your fixtures module it changes no test file and shows a red box
  with the code to paste (`INIT_TEST_OBJECT_MANUAL`). Without `playwright.config` it stops before
  the first question.
- The CI recipes in `examples/ci/` (and the files `init` writes) have two jobs: a thresholds job
  you start by hand that keeps the thresholds files as an artifact, and a weekly measurement job;
  both set `PW_PERF_MODE` and run your test command, and read the exit code from
  `pw-perf-results/outcome.json`.
- `npx pw-perf` without arguments prints the help instead of an error, with a box pointing to
  `npx pw-perf init` in a project without config.

- **Breaking:** `run.repeat`, `PW_PERF_REPEAT` and `--repeat` are renamed to `run.passes`,
  `PW_PERF_PASSES` and `--passes`; the old names are errors with a hint. Every project runs with
  `repeatEach: 1`.
- Perf mode no longer forces `retries: 0`: the retries of your Playwright config apply, every
  attempt is measured and a test that passes on a retry counts as passed. Retries no longer give
  `RUN_CONDITIONS_CHANGED`.
- `pw-perf test` and `thresholds` print no mode line before the run; the start banner replaces it.
- `npx pw-perf --help` starts with the recommended form (`PW_PERF_MODE=test npm run e2e`, also
  `thresholds` and `check`, with the Windows line) and presents the commands as the advanced
  runner; it lists `--max-tests`. The README quick start uses the same form and says where the
  result is (`pw-perf-results/outcome.json`).
- The HTML report size limit for 500 keys, 500 tests and 5 waterfalls is 10 MB (was 5 MB).
- The HTML report is redesigned: a verdict banner and key figures on top, tabs (Overview,
  Endpoints, Tests, Warnings, Run & config), the details of a key with
  links to it (`#key=api:<key>`, `#tab=tests`), search and filter chips, rankings (slowest, most
  called, highest error rate, closest to the limit), a histogram per key, the split of TTFB and
  the rest of the time, hints that explain a violation, the headroom to every limit, the backend
  cost of each test and a waterfall of the 5 slowest test runs. It still is one offline file that
  works without JavaScript, prints and adapts to the dark theme and small screens.
- `report.json` files written by `0.1.0-next.1` or earlier are migrated when read (`thresholds
--from`, `report`); the new fields are empty in them.
- Breaking: new format versions. The sample attachment is version 2 (without `custom`), the
  thresholds file version 2 (`kind` is `api`) and `report.json` version 3 (without `custom` and
  `evaluation.counts.custom`). Thresholds files of version 1 and run reports of versions 1 and 2
  are migrated when read; the package writes the new versions. A thresholds file of kind
  `custom` is rejected with `SCHEMA_VALIDATION_FAILED`.

- Breaking: the endpoint thresholds file has no kind in its name: `pw-perf-thresholds.json`
  (`pw-perf-thresholds.<env>.json` with an environment label), was `pw-perf-thresholds.api.json`.
  Rename the file with `git mv pw-perf-thresholds.api.json pw-perf-thresholds.json`; the old name
  is not read. The environment labels `steps` and `requests` are reserved.
- Breaking: every file and directory the package creates now starts with `pw-perf`. The default
  thresholds files are `pw-perf-thresholds.<kind>[.<env>].json` (`thresholds.filePrefix`, was
  `perf-thresholds`) and the default output directory is `pw-perf-results/` (`report.dir`, was
  `perf-results`); the files inside keep their names. The samples attachment of each test is
  `pw-perf-samples` (was `playwright-performance-regression-samples`). Old names are not read: rename existing
  thresholds files and the `.gitignore` entry, or set the old values in the config.
- `init` no longer asks for the label of the `baseURL` origin: labels are automatic (no label for
  the `baseURL` origin, the host for other hosts), and the summary points to `keys.origins` for
  shorter labels. The steps are numbered 1 to 10.
- `init` measures all tests by default, also when some tests are tagged `@perf` and with `--yes`.
  `INIT_NO_TAGGED_TESTS` is now information shown in the wizard, not a warning.
- The `pw-perf.config.ts` written by `init` lists every option: the answers that differ from the
  defaults as code, all other options as comments with their default value and a one-line
  description, grouped by section. The comments are generated from the config schema.
- Measurement runs replace the `list` reporter with `dot` and add `dot` (also locally) when no
  console reporter is left, so hundreds of executions no longer flood the terminal. Keep `list`
  with `--reporter=list` or `run.keepReporters: ['list']`. The info line at the start says
  `reporter list replaced with dot`.
- The run summary is easier to spot and read: a separator line and a bold header, bold section
  headings, red error codes, yellow warning codes, dim hints, red blocking and yellow
  non-blocking rows, and the verdict as a colored badge (`✔ PASSED`, `! PASSED WITH WARNINGS`,
  `✖ FAILED`, `✖ ERROR`). Without colors the text keeps the same words and markers.
- The summary ends with one `Report:` line with the absolute path of `report.html` (or
  `report.json` without HTML), and the thresholds diff with an absolute `Diff:` path; the CLI no
  longer prints the `report:` and `thresholds diff:` lines after them.
- The counters line omits zero counts and says what it counts, e.g. `19 keys · 19 from file ·
8 checked by median only (few samples) · 2 file entries not seen`.
- `THRESHOLDS_FILE_MISSING` is reported only for a kind that has keys in the run.

### Removed

- **Breaking:** `gate.warnOnly` (the trial mode). The option is now `CONFIG_UNKNOWN_OPTION` with a
  hint; to keep a CI job green on a regression, set `continue-on-error` on the job, or use
  `gate.tolerance` / `gate.defaultThresholds: 'warn'`.
- **Breaking:** `pw-perf init` no longer writes `perf:*` scripts to `package.json` and no longer
  changes test files (no import swap). Scripts written by an earlier wizard keep working.
- Breaking: custom measurements. `perf.measure()`, `perf.start()`, `perf.end()`,
  `perf.sampleStart()` and `perf.sampleEnd()` are removed; the `perf` fixture keeps only
  `perf.track(context)`, so old calls no longer type-check and throw a `TypeError` in JavaScript.
  The kind `custom` is gone with its thresholds file `pw-perf-thresholds.custom[.<env>].json`
  (no longer read or written; delete it by hand), the options `checks.*.*.limit.custom`,
  `checks.errors.limit.custom` and `checks.slowShare.t.custom` (now `CONFIG_UNKNOWN_OPTION` with
  a hint), the `CUSTOM_*` warnings, the `Custom:` line of the summary, the Custom tab of the HTML
  report and the migration notes for `playwright-performance`. Time user-visible steps with
  `test.step()` and `measure.steps: true` instead. See
  [Upgrading](docs/upgrading.md#from-010-next1-to-010-next3-custom-measurements-removed).

### Fixed

- A run with too many failed tests (`TESTS_FAILED_TOO_MANY`) or another run problem no longer
  reports "1 tool error" and "performance failed": the verdict names the cause (`too many failed
tests (30 of 101 executions); the performance result is not trustworthy`) and the CLI says
  `performance result not trustworthy`. The exit code stays 3.

## [0.1.0-next.1] - 2026-11-19

### Added

- `init` asks first whether to set the package up with a guided tutorial; no (or
  `--no-tutorial`) prints the manual setup steps and changes nothing.
- `init` speaks English, Spanish, French, Polish, Italian, Ukrainian and Russian: chosen in the
  first step or with `--lang <code>`. Codes, file names and the written files stay English.
- Colors in the terminal for `init` (step headers, questions, diffs, summary) and the CLI
  messages, run summary and thresholds diff, with `NO_COLOR`, `FORCE_COLOR` and `TERM=dumb`.

### Fixed

- The `init` hint and the docs show Playwright's tag option `{ tag: '@perf' }` for tagging tests.
- `bin` paths in both packages no longer start with `./`, so npm stops warning that it
  corrected them when publishing.
- README: `yarn create` with a version (such as `@next`) needs Yarn 2 or later.

## [0.1.0-next.0] - 2026-11-19

### Added

- Package manifest with the entry points `playwright-performance-regression`, `/config`,
  `/fixture`, `/test`, `/reporter` and the `playwright-performance-regression` and `pw-perf`
  commands.
- JSON Schemas for the configuration and all file formats, published under `schemas/`.
- Reading of the sample batch, run report, thresholds and outcome files with `schemaVersion`
  checks, migrations and error codes `SCHEMA_INVALID_JSON`, `SCHEMA_VERSION_MISSING`,
  `SCHEMA_VERSION_TOO_NEW`, `SCHEMA_VERSION_MISMATCH`, `SCHEMA_VALIDATION_FAILED` and
  `THRESHOLDS_KIND_MISMATCH`; a muting `until` date must exist in the calendar.
- Stable JSON output for every file the package writes: sorted keys, 2-space indent, final
  newline, atomic write.
- Run report assembly with rounding, fixed array order and raw URLs only with `report.rawUrls`;
  CI metadata for GitHub Actions, GitLab CI, Jenkins and Azure Pipelines.
- `definePerfConfig()` and `perfDefaults` in the package entry point. `perfDefaults` holds the
  resolved default config (frozen), for extending a default list such as
  `measure.exclude: [...perfDefaults.measure.exclude, 'intercom.io']`.
- Package config resolution: defaults from the `default` keywords of
  `schemas/config.schema.json`, objects merged and arrays replaced, `RegExp` or
  `{ regex, flags }` URL patterns (compiled without the `g` and `y` flags, so a pattern matches
  the same way on every call), environment overrides of `run.env` and `run.repeat`, and a
  JSON snapshot of the effective config for the run report.
- Config validation that reports all problems at once, with the option path, the value received,
  the expected format and, for a mistyped option, the closest known name: error codes
  `CONFIG_UNKNOWN_OPTION`, `CONFIG_INVALID_TYPE`, `CONFIG_INVALID_VALUE` and
  `CONFIG_INVALID_REGEX`; warnings `CONFIG_DUPLICATE_ORIGIN_LABEL`,
  `CONFIG_RESOURCE_TYPE_LONG_LIVED` and `CONFIG_PERCENTILE_IS_P99`.
- Endpoint keys from request URLs: origin labels, id patterns for numbers, UUIDs, hex strings,
  tokens, mixed-case ids and e-mail addresses (`:id`, `:email`), sorted query parameter names
  with optional kept values, deterministic truncation of long keys and a custom `keyBuilder`
  with fallback warnings `NORMALIZE_KEY_BUILDER_INVALID` and `NORMALIZE_KEY_BUILDER_THREW`.
- Normalization fingerprint of the key rules and warnings `NORMALIZE_HIGH_CARDINALITY` and
  `NORMALIZE_TOO_MANY_KEYS` for key explosion.
- Statistics per endpoint key and custom measurement: sample, success, error and per-status
  counts (cancelled requests are labeled `ABORTED` and are not errors by default), time sources,
  test counts, samples from failed tests, exact minimum, maximum and average, percentiles p50,
  p90, p95, p99 and the evaluated percentile (linear interpolation, as in spreadsheets and
  NumPy), TTFB, the 3 slowest samples with their start time and the 5 tests with the most
  samples. Above `advanced.maxSamplesPerKey` successful samples a seeded uniform sample is kept;
  the result does not depend on the order of the samples.
- Only samples of measured projects are aggregated; warnings
  `STATS_SAMPLES_OUTSIDE_MEASURED_PROJECTS`, `STATS_SAMPLES_WITHOUT_BROWSER_TIMING` and
  `STATS_MULTIPLE_BROWSERS`.
- Apdex and Wilson score interval functions used by the evaluation and thresholds.
- Evaluation of every endpoint key and custom measurement against the thresholds files: limits
  from the file entry, completed from the config for hand-written entries, or default
  thresholds; rules `median`, `percentile`, `p99`, `apdex` (upper bound of the 95% interval),
  `wilson` and `errors` (lower bound), each with its own minimum sample count; hard limit,
  tolerance in keys or percent, `gate.warnOnly` and `gate.defaultThresholds`; evaluation status
  `passed`, `warned`, `failed` or `error` and per-kind counters. An invalid thresholds file
  stops the evaluation of its kind only and never falls back to default thresholds.
- Muting of a key in the thresholds file (`gate: "warn"` with `note` and `until`): its
  violations never block until the end date; warnings `THRESHOLDS_MUTED`,
  `THRESHOLDS_MUTE_EXPIRING` (7 days before) and `THRESHOLDS_MUTE_EXPIRED`.
- Thresholds file warnings `THRESHOLDS_FILE_MISSING` (also naming a file without the
  environment label), `THRESHOLDS_FILE_OUTDATED`, `THRESHOLDS_UNSEEN_ENTRIES`,
  `THRESHOLDS_ENTRIES_NOT_EVALUATED`, `EVAL_PERCENTILE_MISMATCH`, `THRESHOLDS_ENV_MISMATCH`,
  `THRESHOLDS_SOURCE_MISMATCH` (other browser, Playwright minor version, machine or
  normalization) and `EVAL_NO_SAMPLES`.
- Exit code of a perf-mode run in the outcome file: 3 for tool errors, 2 for blocking
  violations in `test` mode, otherwise 0 (also with warnings and in `thresholds` mode). Failed
  tests are a warning `TESTS_FAILED` up to `gate.maxFailedTestShare` and a tool error
  `TESTS_FAILED_TOO_MANY` above it; a timed-out, interrupted or `maxFailures`-stopped run is
  `RUN_INCOMPLETE`, a sharded run `RUN_SHARDED`.
- Console summary of a run report: header with mode, environment, tests and CI commit; tool
  errors and up to 10 warnings with hints; counters per kind and muted keys; a table of
  violations (blocking first, by relative exceedance, at most 20 rows, keys shortened in the
  middle to fit the terminal width) with the `over` percentage and `HARD` and `MUTED` flags;
  the slowest sample of the first blocking keys; the result line and the report paths.
- Derivation of thresholds files from a run report: per key `t`, `median`, the evaluated
  percentile, `p99`, `minApdex`, `maxWilson` and `maxErrorRate` from the margins in
  `checks.*.margin`, `checks.slowShare.t.<kind>` and `thresholds.smallSampleN`, rounded towards
  the looser limit. A derived entry always passes the run it was derived from, and its limits
  keep `median ≤ percentile < p99`. Keys whose median is above `checks.slowShare.t.<kind>.max`
  get no `apdex` and `wilson` limits; keys with fewer successful samples than
  `checks.time.median.minSamples` get no entry.
- Existing thresholds files are updated, not replaced: `locked` and hand-written partial entries
  stay byte for byte, `note`, `gate` and `until` are kept on every recomputed entry, entries of
  keys not seen in the run stay unless `--prune` is given, and `thresholds.update: "new-only"`
  only adds new keys. An entry whose new limits are within `thresholds.hysteresis` and that
  still passes the source run stays as it is, so a repeated derivation does not rewrite the
  file. A file is written only when its entries, the derivation settings, the environment, the
  evaluated percentile or the run conditions (browsers, machine, normalization, Playwright
  major.minor) changed; its `generated` block describes the source run.
- Derivation refusals `THRESHOLDS_SOURCE_INCOMPLETE` (interrupted or timed-out run, tool
  errors), `THRESHOLDS_EMPTY_REPORT`, `THRESHOLDS_NOTHING_TO_DERIVE` and an invalid existing
  thresholds file; warnings `THRESHOLDS_KIND_SKIPPED`, `THRESHOLDS_MANUAL_FILE`,
  `THRESHOLDS_SOURCE_TESTS_FAILED`, `THRESHOLDS_SOURCE_TEST_MODE`, `THRESHOLDS_ENV_MISMATCH`,
  `THRESHOLDS_SOURCE_MISMATCH` and `THRESHOLDS_LOOSENED_MUCH` (a time limit grew by more than
  `thresholds.loosenWarnRelative`).
- Thresholds diff per file: every key as added, removed, loosened, tightened, mixed, unchanged
  (also within hysteresis), locked, unseen or skipped, with the limit values before and after;
  large loosenings are marked `!` and expired mutings are listed on their own line. Console
  output (at most 30 rows per file, keys shortened to the terminal width) and Markdown for
  `thresholds-diff.md` (every change, for a PR description).
- `withPerf()` and `definePerfConfig()` in `playwright-performance-regression/config`. Outside
  perf mode `withPerf()` returns the Playwright config object as it is and does nothing else. In
  perf mode (`PW_PERF_MODE=test` or `thresholds`, with `PW_PERF_REPEAT`, `PW_PERF_ENV`,
  `PW_PERF_RUN_ID`, `PW_PERF_OUTCOME_FILE` and `PW_PERF_PRUNE`) it resolves the package config
  and returns a copy of the Playwright config with one worker, no retries, `maxFailures` and
  `globalTimeout` 0, trace, video and screenshots off, and `repeatEach` set to the number of
  repetitions for measured projects only (their dependencies and teardowns run once). Measured
  projects follow `run.projects` (`"auto"`: Chromium projects that are not a dependency or
  teardown of another project); other projects are removed from the run. Only the console
  reporters (`list`, `line`, `dot`, `github`), `run.keepReporters` (a kept `html` reporter never
  opens) and the package reporter stay; a console reporter is added when none is left.
- Errors that stop a perf-mode run before any test: `MODE_INVALID_VALUE` (an invalid `PW_PERF_*`
  value never turns perf mode off silently), `CONFIG_UNKNOWN_PROJECT` and
  `CONFIG_NO_MEASURED_PROJECT`; warnings `CONFIG_MULTIPLE_ENGINES`, `CONFIG_SLOW_MO`,
  `CONFIG_CHANGED_IN_PROCESS` and `NOT_WRAPPED_WITH_PERF`, kept for the reporter.
- `withPerfFixtures()` and `trackContext()` in `playwright-performance-regression/fixture`, and a
  ready `test` and `expect` in `playwright-performance-regression/test`. Outside perf mode
  `withPerfFixtures()` only adds the `perf` fixture; Playwright's `context` and `page` are not
  overridden. Wrapping a test object again changes nothing.
- Request measurement in perf mode for the tests of measured projects: every request of the
  `context` fixture, of the `page` fixture's context (also a page built on its own context,
  with the informational diagnostic `COLLECTOR_CONTEXT_AUTO_TRACKED`), of contexts passed to
  `perf.track()` and of worker-scoped contexts registered with `trackContext()`, including
  popups, new tabs, frames and workers. Filters from `measure.*` (scheme, resource type, file
  extension at the end of the path, `include`, `exclude`) and a built-in list of 30 analytics,
  tag manager, monitoring and chat hosts (`measure.excludeKnownThirdParty`). Requests started by
  a service worker are skipped; responses generated by one are flagged `fromServiceWorker`.
  Each redirect step is its own sample.
- Sample timing from the browser: `duration` from request start to the last byte (including
  queueing, connection setup and a CORS preflight), `requestStart` and `ttfb`, rounded to
  0.1 ms; the worker clock (`timeSource: "node"`) when the browser gives no end time.
- End of test: requests in flight are awaited once per test, before Playwright closes the
  context, for at most `measure.pendingTimeoutMs` and never past the teardown time limit (the
  test timeout minus 1 s for other teardowns). Requests still running after that become
  `PENDING` samples; a response whose body was never read keeps its HTTP status without a
  duration. Requests of a page or context closed by the test fail at once with the text
  `pw-perf: context closed`, without waiting.
- Every test of a measured project gets the attachment `playwright-performance-regression-samples`
  (also an empty one); projects that are not measured, such as a login setup project, are not
  measured. At most 20 000 request samples per test (`COLLECTOR_SAMPLE_LIMIT_REACHED`).
  Collector errors never change a test result: they become the diagnostics
  `COLLECTOR_LISTENER_ERROR` and `COLLECTOR_TIMING_FAILED`, or `COLLECTOR_ATTACH_FAILED` on
  stderr.
- Custom measurements with the `perf` fixture: `perf.measure(name, fn)`, `perf.start(name)` and
  `perf.end(name)` (returns the duration in ms, also outside perf mode), the aliases
  `sampleStart`/`sampleEnd`, outcomes `ok`, `error` and `unfinished`, name validation
  (`TypeError` with `CUSTOM_INVALID_NAME`) and the diagnostics `CUSTOM_ALREADY_STARTED`,
  `CUSTOM_END_WITHOUT_START` and `CUSTOM_UNFINISHED`.
- The package reporter (`playwright-performance-regression/reporter`), added by `withPerf()` in
  perf mode. It aggregates the sample attachments of the measured projects, evaluates them
  against the thresholds files of the run's environment label
  (`<thresholds.dir>/<thresholds.filePrefix>.<kind>[.<env>].json`, never the file without the
  label), writes
  `<report.dir>/report.json`, prints the summary (colors only in a terminal without
  `NO_COLOR`, tables fitted to the terminal width) and writes the outcome file to
  `PW_PERF_OUTCOME_FILE`. In `thresholds` mode it also writes the changed thresholds files and
  `<report.dir>/thresholds-diff.md` and prints the diff after the summary; nothing is written
  for an incomplete or untrustworthy run, and `PW_PERF_PRUNE=1` removes entries not seen in the
  run. Playwright's status becomes `failed` when the exit code of the run is not 0. At the start
  of the run it prints the settings perf mode changed and the number of test executions. A run
  that starts no test (`--list`, a filter that selects nothing) writes and prints nothing.
- HTML report `<report.dir>/report.html` next to `report.json` (unless `report.html` is
  `false`): one self-contained file without network requests, readable without JavaScript, with
  the verdict, counters, muted keys, warnings, endpoint and custom measurement tables (violations
  first, details per key with checks, a percentile bar, statuses, slowest samples and top tests),
  thresholds files, run conditions and the config snapshot. JavaScript adds sorting, filters and
  a download of the embedded data (aggregates without raw samples). Light and dark theme, print
  styles and a Content-Security-Policy without inline exceptions. Tool errors
  `HTML_RENDER_FAILED` and `HTML_WRITE_FAILED` keep `report.json` and end with exit code 3.
- Reporter warnings `RUN_CONDITIONS_CHANGED` (other workers, retries or repetitions than perf
  mode sets, retried results or trace and video attachments set in test files),
  `TESTS_NOT_INSTRUMENTED`, `ATTACHMENT_DUPLICATE`, `COLLECTOR_REQUESTS_PENDING` (with the keys
  that have the most pending requests), `CONFIG_DUPLICATE_ORIGIN_LABEL` for `use.baseURL` of
  measured projects, `NOT_WRAPPED_WITH_PERF` and `THRESHOLDS_DIFF_WRITE_FAILED`; tool errors
  `RUN_SHARDED`, `REPORT_WRITE_FAILED`, `THRESHOLDS_WRITE_FAILED` and
  `REPORTER_INTERNAL_ERROR`; `OUTCOME_WRITE_FAILED` on stderr. A sample attachment that cannot
  be read is skipped with a tool error.
- The `pw-perf` command (also `playwright-performance-regression`): `pw-perf test` and
  `pw-perf thresholds` run `playwright test` in perf mode. Own options `--env`, `--repeat` and
  (thresholds) `--prune` are read anywhere before `--`; every other argument goes to Playwright
  unchanged, and `--config`/`-c` belongs to Playwright. `--repeat` and `--env` are checked like
  `PW_PERF_REPEAT` and `PW_PERF_ENV`. Playwright is found in the project (from the directory of
  `-c` when given, so a monorepo can run `pw-perf test -c apps/web/playwright.config.ts` from its
  root) and started with Node, without a shell. With `--reporter` the package reporter is added to
  the last `--reporter` value. The CLI sets the `PW_PERF_*` variables, prints the mode line and a
  tip to measure a subset, forwards SIGINT and SIGTERM to Playwright (a second Ctrl+C within 5 s
  stops it at once) and ends with the exit code of the outcome file: 0, 2 or 3, 130 or 143 after a
  signal, Playwright's own code with `--list`. Without an outcome file the result is 3 with
  `CLI_OUTCOME_MISSING` and its usual causes (no `withPerf()`, a config error, no matching test).
  After the run it prints one result line and the report path.
- CLI errors `CLI_UNKNOWN_COMMAND`, `CLI_INVALID_OPTION`, `CLI_MISSING_ARGUMENT`,
  `CLI_UNSUPPORTED_PLAYWRIGHT_OPTION` (`--ui`, `--ui-host`, `--ui-port`, `--debug`, `--shard`),
  `CLI_PRUNE_WITH_FILTER` (`--prune` with `--grep`, `--grep-invert`, `--project`,
  `--last-failed`, `--only-changed`, `--test-list` or file paths), `CLI_FROM_WITH_PLAYWRIGHT_ARGS`,
  `CLI_PLAYWRIGHT_NOT_FOUND`, `CLI_REPORTER_PATH_UNSUPPORTED`, `CLI_SPAWN_FAILED`,
  `CLI_OUTCOME_INVALID`, `CLI_REPORT_NOT_FOUND`, `CLI_WRITE_FAILED` and `CLI_INTERNAL_ERROR`;
  warnings `CLI_MODE_ALREADY_SET` and `CLI_PLAYWRIGHT_UNSUPPORTED_VERSION`.
- `pw-perf thresholds --from <report.json>` derives the thresholds files from a run report without
  running tests, with the same functions as a thresholds run (identical files), and writes
  `thresholds-diff.md`. The environment label is `--env` or the label of the report;
  `CLI_REPORT_TESTS_FAILED` warns about a report with failed tests. It needs no Playwright.
- Package config in the commands without tests: `--config <file>`, else `pw-perf.config.*`
  (`.ts`, `.mts`, `.js`, `.mjs`, `.cjs`, `.json`) in the current directory or in the config
  directory of the report, else the config snapshot of the report. TypeScript files are loaded by
  Node itself; a file that cannot be loaded gives `CONFIG_FILE_LOAD_FAILED` with a fix hint for
  imports without extension, `tsconfig` path aliases and enums (an error with `--config`, a
  warning and the snapshot otherwise), and Node's type-stripping warnings become one `note:` line.
  `CONFIG_FILE_NOT_FOUND` for a missing `--config` file, `CONFIG_SNAPSHOT_DIFFERS` when the file
  differs from the snapshot in options that change the result. The CLI prints the config source
  and the base directory of relative paths (`CLI_CONFIG_DIR_MISSING` when it falls back to the
  current directory).
- `pw-perf report [--input] [--output] [--config]` renders the HTML report again from a run
  report (`CLI_REPORT_NOT_FOUND` when it is missing), also with `report.html: false`; the page is
  identical to the one written by the run. It needs no Playwright. `HTML_RENDER_FAILED` and
  `CLI_WRITE_FAILED` end it with exit code 3. `--help` (also per command, with the
  note on repeated tests and data conflicts) and `--version`.
- `pw-perf init [--yes] [--dry-run]`: guided setup in eleven steps, each with a short explanation.
  It reads the project as text (playwright.config is never imported), asks for the label of the
  `baseURL` origin, which tests to measure (all or `@perf`, with `INIT_NO_TAGGED_TESTS` when no
  test has the tag), the repetitions, a warn-only start, environments and a CI job, and shows a
  diff of every change before it asks to apply it: a new `pw-perf.config.ts` with only the values
  that differ from the defaults, `withPerf()` around `export default defineConfig({...})`,
  `export default {...}` or `module.exports = ...`, `withPerfFixtures()` around
  `export const test = base.extend(...)` (or `exports.test = ...`), or imports of `test` from
  `@playwright/test` switched to `playwright-performance-regression/test`, `perf-results/` in
  `.gitignore`, `perf:test` and `perf:thresholds` scripts (with `--grep @perf` and one pair per
  environment with `--env`), and a CI job file from `examples/ci/` for GitHub Actions, GitLab CI,
  Jenkins or Azure Pipelines. Other layouts (config wrappers, several test objects, `mergeTests`)
  and existing scripts or CI files are left as they are, with an `INIT_MANUAL_STEP` instruction.
  A second run changes nothing; an existing `pw-perf.config.ts` is replaced only after its own
  confirmation (never with `--yes`). Without a terminal and without `--yes` it only shows the
  plan. Exit codes: 0 done, 3 `INIT_NO_PLAYWRIGHT_CONFIG`, `INIT_PLAYWRIGHT_TOO_OLD` or
  `INIT_WRITE_FAILED`, 130 interrupted (nothing is written before the changes step).
- `create-playwright-performance-regression` for `npm init playwright-performance-regression`
  (also `pnpm create` and `yarn create`): installs the package of the same version as a dev
  dependency with the package manager of the project's lockfile, without a shell, then runs
  `pw-perf init` with the given arguments.
- CI recipes in `examples/ci/` (`github-actions.yml`, `gitlab-ci.yml`, `Jenkinsfile`,
  `azure-pipelines.yml`): pull request and nightly triggers, the report uploaded always, exit
  code 2 as a soft failure on GitLab, Jenkins and Azure Pipelines, and a time limit.
- User documentation: a README with installation, quick start, CI, limitations, privacy and
  compatibility, and `docs/` with configuration (generated from
  `schemas/config.schema.json`), CLI, adoption in existing projects, thresholds, CI,
  troubleshooting for every warning and error code, FAQ, and upgrading.
- Example projects `examples/basic` and `examples/with-setup`, runnable against the demo app of
  the repository.
- Both packages are published from GitHub Actions with npm provenance (trusted publishing), in
  the same version, with pre-releases under the `next` dist-tag; a demo HTML report with a
  blocking violation is published on GitHub Pages.

### Changed

- `schemas/samples.schema.json`: field descriptions now say that `duration` is `null` also for
  a response that never finished, that `requestStart` and `ttfb` never include a CORS preflight,
  and that `failureText` can be the collector's context-closed text. The structure is unchanged.
- File validation messages describe the expected format of an environment label or percentile
  name (e.g. `a percentile name like "p95"`) instead of printing the regular expression.
- Smaller package: the entry points share code chunks instead of each bundling its own copy
  (about 820 kB unpacked instead of 1.3 MB). Every entry point keeps its ESM and CommonJS build.
- The descriptions in the published `schemas/*.json` use the real names
  (`pw-perf.config.json`, `PW_PERF_ENV`, `PW_PERF_REPEAT`, `PW_PERF_OUTCOME_FILE`, the
  `playwright-performance-regression-samples` attachment) instead of placeholders.
