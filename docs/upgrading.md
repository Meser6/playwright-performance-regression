# Upgrading and uninstalling

## Upgrading

Update the package like any dev dependency and read the [CHANGELOG](../CHANGELOG.md) entry of the
new version first:

```sh
npm install -D playwright-performance-regression@latest
```

The project follows semantic versioning. Changes that affect your committed files are breaking
changes and are always listed with migration steps:

- **A new `schemaVersion` of the thresholds file.** Older files are still read and migrated in
  memory; a thresholds run writes the new format when it updates a file. A file written by a newer version
  of the package than the one installed is refused with `SCHEMA_VERSION_TOO_NEW`: upgrade the
  package on every machine and CI job that reads the file.
- **A change of the built-in URL normalization** (how URLs become endpoint keys). Keys in your
  thresholds files may then no longer match the keys of a run. The run warns with
  `THRESHOLDS_SOURCE_MISMATCH` (normalization) and `THRESHOLDS_UNSEEN_ENTRIES`. Re-derive the
  thresholds on CI ([Thresholds](thresholds.md#deriving-thresholds-the-recommended-flow)) and
  remove old keys with `PW_PERF_PRUNE=1` in a thresholds run of the full suite.

After upgrading, run the thresholds job in CI (`PW_PERF_MODE=thresholds` with your test command)
and review the diff before committing anything.

### From 1.x to 2.0

#### What changed

Version 2.0 learns the usual range of every endpoint and step from the thresholds run and
confirms a slowdown in 3 passes of your test command before it fails a run, instead of adding a
fixed +40 % margin to each limit. This removes most false alarms. In the test campaign on a shared
QA environment before the release, 1.1.1 failed 4 of 4 runs of an unchanged application (false
alarms of the p99, median and slow-share rules). 2.0, with browser tests on 1 worker, had a false
alarm in about 15 % of such runs, almost all on one part of the application whose times really
switched between ×1 and ×3–×5 from run to run (about 2 % without it); on a quieter test
application 34 of 34 unchanged runs passed. Only the median of each pass fails a run; p95, p99, Apdex and the share of slow responses are shown in the report but no
longer checked. Browser tests are still measured on 1 worker, as in 1.x; API-only tests that
declare `run: { apiOnly: true }` run on the workers of your Playwright config, at most the CPU
cores of the machine. Measurement runs have 1 pass and up to 2 confirmation passes when something
is slower than usual; a thresholds run has 5 passes.
[Performance testing 101 for QA](performance-testing-101.md) explains the method in plain words.

How long a run takes: a run without anything slower than usual has 1 pass; the confirmation
passes start only for a slowdown. In the campaign, a browser suite on 1 worker had measurement
runs of 17–29 minutes (1 to 3 passes, 2.3 on average) and a thresholds run of about 47 minutes
(5 passes), where a measurement run of 1.1.1 (5 passes) took 47–63 minutes.

Every `test` and `thresholds` run also writes `reports/pw-perf/summary.md`, the result in
Markdown for a pull request comment or the job summary (on GitHub Actions it is appended to the
job summary by itself; see [Markdown summary](ci.md#markdown-summary)).

The console output changed: the summary says in sentences what got slower and whether it fails
the run (`median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes)`), with one row per
endpoint or step instead of one per rule, the lines `Checked:`, `Confirmation:` and `Environment:`
instead of the counters table, and warnings in two groups (`Requires action` with a hint and a
`Docs:` link, `Information` as one line of codes). In `junit.xml`, `pw-perf.passes` counts the
planned passes and `pw-perf.confirmationPasses` the confirmation passes. If a script parses the
console output, read `reports/pw-perf/outcome.json` (`exitCode`) or `report.json` instead.

#### What to do

1. Update the package in every CI job and on every machine at once (see
   [the team updates together](#the-team-updates-together)).
2. Remove the options that 2.0 no longer has from the perf config. A config written by the setup
   wizard of 1.x sets `run.passes.test` and `gate.hardLimitFactor`, so the first run after the
   update stops before the tests with
   [`CONFIG_UNKNOWN_OPTION`](troubleshooting.md#config_unknown_option); its hint names the
   replacement, and [Removed options](#removed-options-20) lists them all. If your measured tests
   never open a browser (API tests only), also set `run: { apiOnly: true }`: without it every perf
   run uses 1 worker.
3. Run one thresholds run in CI with the same command as before:
   `PW_PERF_MODE=thresholds <your test command>`. It takes longer than a measurement run (5 passes;
   browser tests on 1 worker). If the npm script of your perf runs sets `--workers` or `-j`, remove
   it or add a separate script for perf runs: a perf run with another number of workers stops
   before the tests with [`RUN_WORKERS_FLAG`](troubleshooting.md#run_workers_flag).
4. Review `thresholds-diff.md`: instead of a list of changes it has one line,
   `Migration from 1.x: …`, and a collapsed table with the old median limit and the new usual
   time of every endpoint.
5. Commit the thresholds files it wrote.

The thresholds run migrates the files also with `thresholds.update: 'new-only'`: entries from 1.x
are measured like new endpoints, only thresholds derived by 2.0 are protected. Thresholds of 1.1.x
derived with `--shard` do not record the split, so derive them in 2.0 with the same `--shard` split
as before ([Sharded runs](ci.md#sharded-runs)).

#### Until you derive the thresholds again

A measurement run with thresholds files from 1.x does not fail because of the format. It warns
with `THRESHOLDS_METHOD_OUTDATED` in every run, at the top of the warnings and in the verdict, until
the files are derived again. Until then a slowdown against the usual time is reported for
**information only**: it does not fail the run.

- each endpoint or step of a complete 1.x entry is compared with an **approximate usual time**:
  its center is reconstructed from the old median limit (the +40 % margin taken back). A key
  clearly above it gets a row marked `ℹ` with "information only" in the console, `summary.md` and
  the HTML report, but the run does not fail and no confirmation pass starts for it;
- these still fail the run: locked and hand-written entries, which keep their old median limit as
  `maxMedian` (the raw median, confirmed in 3 of 3 passes), the default limit of new endpoints,
  failing responses (`maxErrorRate`, `maxNonSuccessRate`), and every check of a kind whose file
  was already derived with 2.0 (for example steps derived again while endpoints still come from
  1.x);
- limits of `percentile`, `p99`, Apdex and the share of slow responses stop working;
- the run uses 1 worker, as in 1.x, and usually has 1 pass: faster than 1.x.

Why: the approximate usual time gave false alarms. In the campaign before the release, 4 of 4
identical runs on a 1.x file failed, each with 2–13 endpoints and steps "confirmed" in 3 of 3
passes without any change in the application. So derive the thresholds right after the upgrade,
before you rely on the result: until then the package does not fail a run on a slowdown against
the usual time.

Until then a slower endpoint looks like this in the console:

```text
│ ℹ │ GET /api/orders?status │ median: usually ≈500 ms, limit 746 ms → 760 ms (×1.5; main pass      │ information only │
│   │                        │ only); called 3 times per pass instead of 15                         │                  │
```

and the verdict is green:

```text
│ ✅  PASSED  nothing too slow or failing (6 endpoints checked); 1 endpoint slower than the approximate usual time     │
│             from 1.x (information only)                                                                              │
```

With thresholds from 1.1.x, endpoints and steps called twice per pass (in the whole suite) whose
two calls take different times may show up in these rows until you derive the thresholds again:
1.1.x left the first call out of the usual time, 2.0 counts it in the median.

#### The team updates together

After the first thresholds run of 2.0 the files have format version 4. Versions 1.x refuse them
with `SCHEMA_VERSION_TOO_NEW` (exit code 3), so every CI job and every machine that runs the tests
must use 2.0. Version 1.x reads the thresholds files only after the whole run: a job still on 1.x
runs all its passes first and only then ends with this error, so a forgotten job loses a whole
run. A branch that still has 1.x files resolves the conflict by taking the version 4
file from `main`, and derives the thresholds again if the branch changes the performance.

#### Locked and hand-written entries

`locked` and `note` are kept. An old `median` limit stays as `maxMedian`, a manual limit of the
raw median. An entry with only a `percentile` limit (or other limits 2.0 no longer checks) loses
its limit: the key is evaluated with the default limit. If that limit was an SLA, add `maxMedian`
to the entry:

```json
"POST /api/payments": { "locked": true, "maxMedian": 800, "note": "SLA from the payment provider" }
```

#### Removed options (2.0)

These options of 1.x are removed. A config that still sets one fails with
`CONFIG_UNKNOWN_OPTION` and the hint in the table:

| Option (1.x)                                                                                                                                                                         | Instead                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checks.time.median.margin`, `checks.time.percentile.margin`, `checks.time.p99.margin`, `checks.slowShare.apdex.margin`, `checks.slowShare.wilson.margin`, `thresholds.smallSampleN` | Thresholds no longer add a fixed margin; the package learns the usual range of each key from the thresholds run. For fewer false alarms set `thresholds.preset: 'loose'`, for smaller slowdowns `'strict'`.                       |
| `checks.time.percentile.enabled`, `checks.time.percentile.minSamples`, `checks.time.percentile.limit`, `checks.time.p99`, `checks.slowShare.apdex`, `checks.slowShare.wilson`        | p95, p99, Apdex and the share of slow responses are shown in the report but no longer fail the run; only the median does (`checks.time.median`). `checks.time.percentile.level` still selects the percentile shown in the report. |
| `checks.time.median.minSamples`, `checks.errors.minSamples`, `checks.nonSuccess.minSamples`                                                                                          | The median of every pass is checked from 1 sample and a slowdown must repeat in 3 passes; the minimum number of samples for errors is set by `thresholds.preset`.                                                                 |
| `gate.hardLimitFactor`                                                                                                                                                               | A slowdown fails the run only when it repeats in 3 passes, without a hard limit. For an absolute limit of one key (e.g. an SLA) add `maxMedian` to its entry in the thresholds file.                                              |
| `run.passes.test`                                                                                                                                                                    | The measurement run has 1 pass and up to 2 confirmation passes; set `run.confirm: false` to turn the confirmation passes off.                                                                                                     |

Some options of 1.x stay but are now internal details of the method: the margins
`checks.errors.margin` and `checks.nonSuccess.margin`, `thresholds.hysteresis`,
`thresholds.loosenWarnRelative`, `thresholds.workloadShift`, `checks.slowShare.t` and
`advanced.*`. They work as before but give the warning `CONFIG_INTERNAL_OPTION`; set
`thresholds.preset` instead. There is no table from 1.x values to 2.0 values: the method cannot be
converted one to one.

#### Reports

A `report.json` of 1.x is still read (migrated in memory). Tools that read `report.json` should
look at the new fields `baseline` and `confirmation` of each key's evaluation.

### From 1.0.x to 1.1.0

`1.1.0` adds features and changes no option you already set, but it changes the file formats and
two defaults that move the statistics a little. Upgrade every machine and CI job that reads the
thresholds files at the same time, then derive thresholds once.

1. **Formats are migrated for you.** The run report is now `schemaVersion` 5, the thresholds files
   3, the per-pass sample files 4. Older files are read and migrated in memory (an old thresholds
   file warns with `THRESHOLDS_FILE_OUTDATED`); the next thresholds run writes them in the new
   format, also for entries whose limits it keeps. `1.0.x` refuses a version 3 thresholds file with
   `SCHEMA_VERSION_TOO_NEW`, so do not commit new files before every job runs `1.1.0`.
2. **Cold samples are on by default** (`measure.coldSamples: 1`): the first sample of every key in
   each pass stays out of the evaluated statistics and the derived thresholds when enough warm
   samples remain ([Thresholds](thresholds.md#fast-failures-and-workload-changes)). Percentiles without a
   slow first call are a bit lower, so the first thresholds run after the upgrade may lower some
   limits slightly; review the diff as usual. Thresholds files from `1.0.x` are compared without a
   `coldSamples` warning. To keep the `1.0.x` behaviour, set `measure: { coldSamples: 0 }`.
3. **The `nonSuccess` rule needs a new thresholds run.** It fails a key whose share of responses
   outside `measure.successStatuses` (fast 401s, 500s) grew, but only for entries with
   `maxNonSuccessRate`, which a thresholds run of `1.1.0` writes. Until then nothing changes for
   your keys (except with `checks.nonSuccess.limit.api`). The same run adds the `source` block
   that the workload context (`THRESHOLDS_WORKLOAD_SHIFT`, the `Workload:` line) compares with.
   New warnings you may see: `THRESHOLDS_ENTRY_NOT_TIMED`, `THRESHOLDS_WORKLOAD_SHIFT`,
   `STATS_COLD_SLOW` ([Troubleshooting](troubleshooting.md)).
4. **Keys per GraphQL operation or tRPC procedure are opt-in.** Without
   [`keys.operations`](configuration.md#keysoperations) every key stays as it was. When you add it,
   the matched endpoints get new keys (`POST /graphql#GetTickets`): derive thresholds again and
   remove the old shared key with `PW_PERF_PRUNE=1` in a thresholds run of the full suite.
5. **Sharded runs work.** `--shard` in a measurement run no longer stops with `RUN_SHARDED`: each
   shard writes a shard file and a merge job runs `PW_PERF_MODE=merge npx pw-perf`
   ([Sharded runs](ci.md#sharded-runs)). Runs without `--shard` are unchanged.

### From 0.1.0-next.x to 1.0.0

`1.0.0` is the first stable release, under the `latest` dist-tag. The `0.1.0-next.N` versions were
pre-releases under `next`; coming from `0.1.0-next.3` or earlier, also follow the sections below.
To upgrade from `0.1.0-next.4`:

1. Install the stable version: `npm install -D playwright-performance-regression@latest` (the
   range in `package.json` becomes `^1.0.0`, so later `1.x` releases are picked up as usual).
2. Requests under `/sockjs/`, `/sockjs-node/`, `/signalr/` and `/_blazor/` are no longer measured
   by default (like `/socket.io/` before). If your thresholds files have such keys, the run
   reports them with `THRESHOLDS_UNSEEN_ENTRIES`; remove them with a thresholds run of the full
   suite with `PW_PERF_PRUNE=1`. If `pw-perf.config.*` sets `measure.exclude` (an earlier guided
   setup wrote it), the new patterns are not added for you: add them, or write
   `exclude: [...perfDefaults.measure.exclude, '/your/path/']`.
3. The guided setup no longer writes CI jobs. Jobs it wrote earlier are left as they are and keep
   working. To pick up the current recipes from [CI](ci.md) (the thresholds job uploads only
   `reports/pw-perf/`, which now also holds copies of the thresholds files; the measurement job
   publishes `junit.xml`), update your jobs by hand.
4. Nothing else to migrate: thresholds files, normalization and run reports keep their formats. A
   measurement run now also writes `reports/pw-perf/junit.xml` (`report.junit: false` turns it
   off), and an empty thresholds file warns with `THRESHOLDS_FILE_EMPTY`.

### From 0.1.0-next.3: no commands, only variables

The `pw-perf` commands and their options are gone, and so is `run.projects`. To upgrade:

1. Replace every `pw-perf test|thresholds|check …` call with your test command and variables:
   `PW_PERF_MODE=test npx playwright test` (`--env` → `PW_PERF_ENV`, `--passes` →
   `PW_PERF_PASSES`, `--prune` → `PW_PERF_PRUNE=1`, `--max-tests` → `PW_PERF_MAX_TESTS`). Remove
   the `perf:*` scripts an earlier wizard wrote to `package.json`. Thresholds come from a
   `PW_PERF_MODE=thresholds` run (the CI thresholds job and its artifact) instead of
   `thresholds --from`, and every run writes the HTML report, so `pw-perf report` has no
   replacement. See [Running](cli.md).
2. The guided setup takes no options: `PW_PERF_LANG=<code>`, `PW_PERF_DRY_RUN=1` and
   `PW_PERF_NO_TUTORIAL=1` replace `--lang`, `--dry-run` and `--no-tutorial`.
3. Remove `run.projects` from `pw-perf.config.*` (it is now `CONFIG_UNKNOWN_OPTION`). The
   measured projects are the ones your test command selects; add `--project chromium` to measure
   one browser engine.
4. Remove `--reporter` from the command you measure with (also inside an npm script): a test or
   thresholds run with it now stops with [`RUN_REPORTER_FLAG`](troubleshooting.md#run_reporter_flag)
   instead of measuring nothing.
5. `request` calls (API tests, data setup in UI tests) are now measured as keys such as
   `request GET /api/orders`. Until the next thresholds run (below) they are checked against the
   default thresholds ([Keys without an entry](thresholds.md#keys-without-an-entry)).

### From 0.1.0-next.3: endpoint and step keys changed

The built-in normalization changed (rules version 2 for URLs and for step titles):

- URL segments with a prefixed id, such as `ORD-1000` or `inv_58`, become `:id`
  (`keys.idPatterns.prefixed`).
- In step titles, numbers shorter than 9 digits become `:num` instead of `:id`, e.g.
  `Open order 4711` → `Open order :num`.

Every thresholds file gives `THRESHOLDS_SOURCE_MISMATCH` (normalization) until it is derived
again, and keys that contained such values give `THRESHOLDS_UNSEEN_ENTRIES`. To upgrade:

1. Run the thresholds job on CI and commit the new files; add `PW_PERF_PRUNE=1` to a thresholds run
   of the full suite to remove the old keys.
2. Update `measure.steps.include` / `exclude` patterns written against the old step keys
   (`Open order :id` → `Open order :num`).
3. To keep the old URL keys, set `keys: { idPatterns: { prefixed: false } }`. The step rule has
   no switch.

### From 0.1.0-next.3: report folder moved to `reports/pw-perf/`

The default `report.dir` is now `reports/pw-perf/` instead of `pw-perf-results/`; the files in it
are the same. To upgrade:

1. In `.gitignore`, replace `pw-perf-results/` with `reports/pw-perf/` (or keep `reports/` ignored).
2. In your CI jobs, replace `pw-perf-results` with `reports/pw-perf` in the artifact path and in
   the `outcome.json` path. The recipes in [CI](ci.md) name the artifact `pw-perf-report`.
3. Delete the old `pw-perf-results/` folder.

To keep the old folder instead, set `report: { dir: 'pw-perf-results' }` in `pw-perf.config.*`.
Only `report.dir` itself is emptied when a run starts, never the `reports/` folder around it.

### From 0.1.0-next.1 to 0.1.0-next.3: custom measurements removed

Custom measurements are gone. To upgrade:

1. Remove the calls of `perf.measure()`, `perf.start()`, `perf.end()`, `perf.sampleStart()` and
   `perf.sampleEnd()` from your tests and fixtures. Only `perf.track(context)` is left on the
   `perf` fixture; the old calls no longer type-check, and in JavaScript they throw a `TypeError`.
   Keep the measured code and drop only the wrapper call. To time a user-visible step, wrap it in
   `test.step()`; steps are measured by default (`measure.steps`).
2. Delete `pw-perf-thresholds.custom.json` (and `pw-perf-thresholds.custom.<env>.json`). The
   package no longer reads or writes these files.
3. Remove `custom` from `checks.*.*.limit`, `checks.errors.limit` and `checks.slowShare.t` in
   `pw-perf.config.*`; the option now fails with `CONFIG_UNKNOWN_OPTION`.
4. Nothing to do for the other files: thresholds files of version 1 and run reports of versions 1
   and 2 are still read (custom keys in old reports are dropped). Sample attachments are written
   and read by the same run, so they need no migration.

## Uninstalling

1. If your test files import from `playwright-performance-regression/test`, import from
   `@playwright/test` again.
2. Remove `withPerfFixtures(...)` around your test objects and the `trackContext()` /
   `perf.track()` calls.
3. In `playwright.config` remove `withPerf(...)` around the config and the `pw-perf.config`
   import.
4. Delete `pw-perf.config.*`, the `pw-perf-thresholds*.json` files, any `perf:*` scripts from an
   earlier wizard, the CI jobs you added (or an earlier wizard wrote) and the `reports/pw-perf/` line in `.gitignore`.
5. `npm uninstall playwright-performance-regression`.
