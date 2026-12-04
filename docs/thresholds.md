# Thresholds

The thresholds files hold the usual time of every endpoint and step, measured in a thresholds run,
and the limits for errors and failing responses. They live in JSON files in your repository and are
reviewed and committed like code. A measurement run compares each key with its usual time; the
method is explained in [Performance testing 101](performance-testing-101.md#the-usual-time-of-an-endpoint).

- [Files](#files)
- [Deriving thresholds: the recommended flow](#deriving-thresholds-the-recommended-flow)
- [When to derive](#when-to-derive)
- [Reviewing the diff](#reviewing-the-diff)
- [New and removed endpoints](#new-and-removed-endpoints)
- [Locked entries](#locked-entries)
- [Muting a flaky key](#muting-a-flaky-key)
- [Environments](#environments)
- [Hand-written entries](#hand-written-entries)
- [Keys without an entry](#keys-without-an-entry)
- [Fast failures and workload changes](#fast-failures-and-workload-changes)

## Files

There is one file per kind and environment, in `thresholds.dir` (default: next to
`playwright.config`):

| File                                  | Contents                                                         |
| ------------------------------------- | ---------------------------------------------------------------- |
| `pw-perf-thresholds.json`             | backend requests, one entry per endpoint key and source          |
| `pw-perf-thresholds.<env>.json`       | the same for an environment label, e.g. `staging`                |
| `pw-perf-thresholds.steps.json`       | `test.step` keys, with `measure.steps` on ([steps.md](steps.md)) |
| `pw-perf-thresholds.steps.<env>.json` | the same for an environment label                                |

An entry looks like this:

```json
"GET /api/orders/:id": {
  "baseline": {
    "center": 200,
    "passMedians": [200, 209.5, 195, 205, 190],
    "seenInPasses": 5,
    "samples": 20,
    "class": "frequent",
    "spread": 0.0388
  },
  "maxErrorRate": 0.05,
  "maxNonSuccessRate": 0.05,
  "source": { "count": 20, "passes": 5, "share": 0.0412, "successCount": 20, "workers": 3 }
}
```

`baseline` is what the thresholds run learned about the key: `center` is its usual time in
milliseconds (the middle of the medians of the passes, listed in `passMedians`), `spread` its noise
between passes, `seenInPasses` and `samples` how often it was measured, and `class` whether it is
called often enough per pass (`frequent`) or rarely (`rare`). The limit of a measurement run is
computed from these values, the [preset](adoption.md#sensitivity) and the other endpoints of the run
(the environment), so the file does not store it; the console, `summary.md` and the HTML report show
it as "usually 200 ms, limit … ms". At the top of the file, `typicalSpread` is the usual noise of
the frequent and the rare keys, used for keys with few passes. `maxErrorRate` is the allowed share
of errors. The `generated` block at the top of the file records which run the values came from
(browser, Playwright version, machine, workers, passes, normalization, `measure.coldSamples`). The
reporter warns with `THRESHOLDS_SOURCE_MISMATCH` when the current run differs from it.

`maxNonSuccessRate` (endpoints only) is the allowed share of responses outside
`measure.successStatuses`, such as 401, 403, 404 or 5xx, derived from their share in the
thresholds run. The `nonSuccess` rule catches fast failures: an endpoint that used to answer 200 in
120 ms and now answers 401 in 8 ms has no successful samples to time, so the time rules cannot
fail it, but its non-success share jumps from 0 to 1 (a real run:
[Fast failures and workload changes](#fast-failures-and-workload-changes)). An endpoint that answers an expected 404 in
part of its calls gets a limit high enough for that. Keys without an entry are not checked by this
rule unless you set `checks.nonSuccess.limit.api`.

`source` records the samples of the key in the run the values come from: all samples, timed
samples, passes, workers and the key's share of all samples. When the current run has a very
different number of samples per pass (×2 by default), the reporter warns with
`THRESHOLDS_WORKLOAD_SHIFT`, because the usual time of a different workload is not comparable.
`source` does not take part in deciding whether an entry or the file changes.

Thresholds files of version 1.x (entries with `median`, `percentile`, `p99`, `t`) still work after
an upgrade: the usual time is estimated from them until the next thresholds run, which rewrites the
file in the new format. See [Upgrading](upgrading.md#from-1x-to-20).

The first timed sample of every key in each pass (`measure.coldSamples`, 1 by default) is cold:
each pass is a new Playwright process, and a `webServer` starts the application again in every
pass. When at least 5 warm samples of the key remain in that pass, the cold samples stay out
of the statistics that are evaluated and derived, so a slow first call after start-up does not
move the median or the usual time. A key called fewer times per pass keeps all its samples, in the
thresholds run and in the test run alike. The HTML report shows them under "Cold vs warm".

Calls of Playwright's `request` fixture, `page.request` and `context.request` have keys with the
prefix `request`, e.g. `request GET /api/orders/:id`. The same endpoint called by the page and by
`request` has two entries, each with a usual time from its own measurements: the two are timed
differently and are never compared with each other.

## Deriving thresholds: the recommended flow

Derive thresholds on the same infrastructure that runs the gate, usually your CI runners, not on a
laptop. A laptop is faster or slower than CI in ways that have nothing to do with your backend,
and the usual times would be wrong in both directions.

1. Run a thresholds run in CI, for example the manually triggered job of the
   [CI recipes](ci.md), which runs your test command with the variable:

   ```sh
   PW_PERF_MODE=thresholds npm run e2e
   ```

   It runs the measured tests (5 passes by default, at least 3), never fails on slowdowns, and
   writes the thresholds files, `reports/pw-perf/report.json` and
   `reports/pw-perf/thresholds-diff.md`. It records the number of workers in the file, and later
   measurement runs use the same number, so the load on the backend is comparable. It also copies
   the thresholds files into the report folder under the same names (for example
   `reports/pw-perf/pw-perf-thresholds.json` and `reports/pw-perf/pw-perf-thresholds.steps.json`,
   with the environment label when one is set): every file of the measured kinds, also the ones
   this run left unchanged, so the folder alone has everything to commit.

2. Download the artifact of that job: the recipes upload `reports/pw-perf/`, with the copies of
   the thresholds files and `thresholds-diff.md`. Copy the thresholds files into your repository
   (next to the Playwright config, or into `thresholds.dir`).
3. Review the diff and commit the thresholds files.

Locally you can still run `PW_PERF_MODE=thresholds npm run e2e` to try the setup, but do not
commit usual times measured on your machine.

Nothing is written when the run was interrupted, timed out, had tool errors or had too many
failed tests (`THRESHOLDS_SOURCE_INCOMPLETE`, `TESTS_FAILED_TOO_MANY`).

## When to derive

- On the main branch, after performance changes were merged, or on a schedule.
- In a pull request that changes performance on purpose (a new feature that is allowed to be
  slower, a faster query). The diff then shows the reviewers exactly which usual times moved.

Do not re-derive just to make a red run green: that hides the regression the gate found.

Re-deriving does not rewrite every value. An existing entry is kept as it is when its usual time
moved by less than 10%, its noise and class did not really change, and its error limits are about
the same, so files only change where performance really changed. With
`thresholds.update: "new-only"` only keys without an entry are added. A usual time that grows by
more than 50% in one derivation is flagged with `THRESHOLDS_LOOSENED_MUCH` and marked `!` in the
diff. The exact values are internal options ([Internals](configuration.md#internals)).

## Reviewing the diff

Every thresholds run prints one sentence per file (how many endpoints got slower, faster, are new or
unchanged) with the 10 biggest changes, and writes the whole diff as Markdown to
`reports/pw-perf/thresholds-diff.md`, ready to paste into the pull request description. Each key is
listed as added, removed, loosened, tightened, mixed, unchanged, locked, unseen or skipped, with
the old and new usual time and limit.

## New and removed endpoints

- A new endpoint gets an entry on the next derivation. Until then it is checked against the
  default limit (see [Keys without an entry](#keys-without-an-entry)).
- An endpoint that no longer appears keeps its entry, so a run that measured only a subset does
  not delete the rest. The test run warns with `THRESHOLDS_UNSEEN_ENTRIES`. To remove such
  entries, derive from a run of the full measured suite with `PW_PERF_PRUNE=1`:

  ```sh
  PW_PERF_MODE=thresholds PW_PERF_PRUNE=1 npm run e2e
  ```

  Pruning is skipped with a test filter (`--grep`, `--project`, file names, ...) and the run warns
  with `RUN_PRUNE_SKIPPED`, because a filtered run would remove the entries of every test it did
  not run.

## Locked entries

Set `"locked": true` on an entry to pin it: derivation never changes or removes it. Use it for
limits that come from an agreement (an SLA, a product requirement) rather than from measurements:
`maxMedian` is an absolute limit of the median in milliseconds, checked against the measured
median and confirmed like any slowdown (3 of 3 passes). Add a `note` explaining why.

```json
"POST /api/checkout": { "locked": true, "note": "SLA: 800 ms", "maxMedian": 800 }
```

`maxMedian` also works next to a `baseline` without `locked`: derivation then updates the usual time
and keeps your `maxMedian`.

## Muting a flaky key

When one key fails because of a known problem that someone is fixing, mute it instead of
re-deriving its usual time:

```json
"GET /api/search?q": {
  "gate": "warn",
  "note": "Search index rebuild, JIRA-1234",
  "until": "2026-12-31",
  "baseline": { "center": 400, "...": "..." },
  "...": "..."
}
```

`gate`, `note` and `until` are required together. Until the end of the `until` day (UTC) the key's
slowdowns do not fail the run, also above `maxMedian` (`THRESHOLDS_MUTED`). Seven days before
the end you get `THRESHOLDS_MUTE_EXPIRING`; after it the key blocks again and the run warns with
`THRESHOLDS_MUTE_EXPIRED`. Derivation keeps `gate`, `note` and `until` on recomputed entries.

Mute versus lock: a muted key keeps being measured and re-derived, and blocks again on a fixed
date; a locked entry keeps its values forever and still blocks.

## Environments

When the same tests run against several environments (staging, a pre-production cluster), each
needs its own usual times. Use an environment label:

```sh
PW_PERF_MODE=thresholds PW_PERF_ENV=staging npm run e2e
PW_PERF_MODE=test PW_PERF_ENV=staging npm run e2e
```

or `run.env` in the config. The label selects `pw-perf-thresholds.staging.json` (and
`pw-perf-thresholds.steps.staging.json`). A run with a label never falls back to the file without a
label; when the labelled file is missing it warns with `THRESHOLDS_FILE_MISSING` and uses the
default limit (see [Dynamic environments](dynamic-environments.md)).

## Hand-written entries

You can write entries by hand, for example only `maxMedian` for an SLA, only `maxErrorRate`, or only
muting. An entry without `baseline` is kept as it is by derivation, like a locked one; its key is not
compared with a usual time but with its `maxMedian`, or with the default limit when it has none. A
file without a `generated` block (`THRESHOLDS_MANUAL_FILE`) is fine.

## Keys without an entry

A key that has no entry has no usual time yet. It is checked against the default limit of its
median from the config (`checks.time.median.limit`: 2000 ms for requests and 10000 ms for steps by
default) and the default error limits. With `gate.defaultThresholds: "block"` (the default) these
slowdowns can fail the run; with `"warn"` they only warn. Without a thresholds file a test-mode run
warns with `THRESHOLDS_FILE_MISSING`, once for each kind that has keys in the run; the thresholds
run that creates the file does not. The guided setup creates both files empty (no entries); until a
thresholds run fills them, a test-mode run warns with `THRESHOLDS_FILE_EMPTY` in the same way, and
the thresholds run fills them without treating them as hand-written.

When the file has entries but some keys of the run do not (usually new endpoints or steps, or
keys renamed by a code or normalization change), a test-mode run warns with
`THRESHOLDS_KEYS_ON_DEFAULTS`, once per kind, and the console prints a table of those keys under
"New endpoints" (or steps): the key, its median, the default limit and the result. Derive
thresholds again (`PW_PERF_MODE=thresholds npm run e2e`) to add entries for them; locked entries
are kept.

## Fast failures and workload changes

A walk through one real run: the `fast-failure` report of the [demo](https://meser6.github.io/playwright-performance-regression/)
([`fast-failure.html`](https://meser6.github.io/playwright-performance-regression/fast-failure.html)).
`examples/with-setup` was measured against the demo server of this repository: a thresholds run
(5 passes), then a test run with three changes on the server. Every console excerpt and screenshot
below comes from that run (`node scripts/build-demo-report.mjs --docs`); numbers in your own runs
differ.

### 1. The scenario

`GET /api/products` answered **200 in about 120 ms** in the thresholds run. Then the login broke:
the same endpoint answers **401 in about 10 ms**. The tests call it 6 times per pass, so the main
pass of the test run has 6 × 401. In a chart of response times the endpoint just got more than ten
times faster.

The share of failing responses is judged on the main pass only and needs at least 5 responses of
the endpoint in it (`thresholds.method.minSamples`, see [Internals](configuration.md#internals)):
an endpoint called once or twice per pass is not checked for failing responses. Nothing was slower
than usual in the main pass, so the run had no confirmation passes.

### 2. Without the `nonSuccess` rule: the run passes

Timings are computed from successful responses only (`measure.successStatuses`, 2xx and 3xx by
default), so the key has no timed responses, no median and nothing to compare with its usual time.
The `errors` rule passes too: 401 is not in `checks.errors.statuses` (5xx and failed requests by
default), because many tests call 4xx on purpose. The same run with
`checks: { nonSuccess: { enabled: false } }`:

```text
╭──────────────────────────────────────────────────────────────────────────╮
│ ✅  PASSED  nothing too slow or failing (7 endpoints and 1 step checked) │
╰──────────────────────────────────────────────────────────────────────────╯
```

The endpoints table shows why, in the samples column:

![The endpoint row: within the limit, 0 / 6 samples, 6 × 401 (not timed)](img/fast-failure-rule-off.png)

The run at least warns, also with the rule turned off:

```text
  ⚠ THRESHOLDS_ENTRY_NOT_TIMED: 1 endpoint key with thresholds was not timed because its responses were not successful:
    GET /api/products (6 × 401).
    Hint: Check the login and the test data of the tests that call these keys. The nonSuccess rule fails such a key when
          its entry has maxNonSuccessRate (written by a thresholds run of version 1.1.0 or later).
    Docs: https://github.com/Meser6/playwright-performance-regression/blob/v1.1.1/docs/troubleshooting.md#thresholds_entry_not_timed
```

### 3. With the `nonSuccess` rule: the run fails

The thresholds run wrote `maxNonSuccessRate` for the entry (5% here; the share in the thresholds
run was 0). In the main pass of the test run all 6 responses were outside the success statuses.
The console says it in plain words: how many responses failed now, how many in the thresholds run,
and the limit.

```text
┌────┬───────────────────┬───────────────────────────────────────────────────────┬───────────────┐
│    │ endpoint          │ what changed                                          │ result        │
├────┼───────────────────┼───────────────────────────────────────────────────────┼───────────────┤
│ ❌ │ GET /api/products │ 100% of responses were 401 (6 of 6; was 0%, limit 5%) │ fails the run │
└────┴───────────────────┴───────────────────────────────────────────────────────┴───────────────┘
Glossary: https://github.com/Meser6/playwright-performance-regression/blob/v1.1.1/docs/performance-testing-101.md#glossary

╭───────────────────────────────────────────────╮
│ ❌  FAILED  1 endpoint with failing responses │
╰───────────────────────────────────────────────╯
```

The same row is in "What got slower" of the HTML report and in `summary.md`. In the key details,
under "Measurements", the checks table and the durations of the unsuccessful responses per status
(not part of the time statistics):

![Checks of GET /api/products: the error share passes, the non-success share of 100% is over the 5.0% limit and fails the run](img/fast-failure-checks.png)

![Unsuccessful responses of GET /api/products: 6 × 401 with p50 and p95](img/fast-failure-unsuccessful.png)

Fix the login or the test data, not the thresholds. Re-derive only when the new statuses are
intended (an endpoint that now answers 404 by design).

### 4. Workload context: the same tests, fewer calls

The second change of the run: the shop page stopped loading the cart, so `GET /api/cart` is called
once per pass instead of three times. Its median still passes, but a key whose share of the traffic
changes often hides a change of the tests or of the application. The run tells you without
blocking, in the line "Information":

```text
ℹ Information (2): STATS_COLD_SLOW, THRESHOLDS_WORKLOAD_SHIFT — details in the report (Warnings).
```

The warning `THRESHOLDS_WORKLOAD_SHIFT` says `GET /api/cart 3.0 → 1.0 samples per pass`, and the key
details compare the two runs (under "Measurements"):

![Compared with the thresholds run: GET /api/cart 3.0 → 1.0 samples per pass](img/fast-failure-workload.png)

Read it as a question: did the tests or the application change on purpose? If yes (a fixture
change, tests removed or added, a page that calls the endpoint less), derive thresholds again in
that pull request, so the usual times come from the new workload. If not, find out why the calls
disappeared before trusting the result.

### 5. Cold samples: the first call is set apart

The third change: the first call of `GET /api/prices` in every pass is about 400 ms slower, as
after a container start or a lazy service. The first call of every key in each pass
(`measure.coldSamples: 1`) is cold: when the key is called at least 6 times per pass, the cold call
stays out of the median, the usual time and the other statistics, so a slow start does not look
like a slowdown. The demo calls `GET /api/prices` 6 times per pass, so its first call is set apart.
A key called 2–5 times per pass keeps its first call in the median.

The warning is `STATS_COLD_SLOW` in the `ℹ Information` line above; the Warnings tab of the report
names the endpoint and both times, and the key details show them under "Measurements":

![Cold vs warm of GET api/api/prices: the first call 450 ms, warm p50 66 ms (×6.8), not evaluated](img/fast-failure-cold.png)

Set `measure.coldSamples: 0` to evaluate the first calls too, or warm the application up before the
tests.
