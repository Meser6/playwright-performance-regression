# playwright-performance-regression

Catch backend performance regressions from the Playwright tests you already have.

`playwright-performance-regression` is a Playwright Test reporter and fixture for **performance
regression testing in CI**. While your existing end-to-end (e2e) and API tests run, it measures
the **response time (latency) of every backend API endpoint** the browser calls, and the duration
of your `test.step` blocks. A thresholds run learns the **usual time of each endpoint and step**
and writes it to JSON files that you commit. A measurement run then fails in CI when the median of
an endpoint or step is clearly above its usual time and the slowdown repeats in 3 passes of the
same run, or when more of its responses fail. No new test scripts, no separate performance suite,
no network calls. It is not a load testing tool: it times the traffic your functional tests
already create.

> **Upgrading from 1.x?** 2.0 compares each endpoint with its own usual time instead of a fixed
> headroom. Thresholds files of 1.x keep working with a warning until one thresholds run derives
> them again; until then a slowdown against their approximate usual time is for information only
> and does not fail the run: [From 1.x to 2.0](docs/upgrading.md#from-1x-to-20).

![HTML report of a failed measurement run: the verdict, and the table "What got slower" with a slowdown confirmed in 3 of 3 passes and one not confirmed (probably chance)](docs/img/report.png)

Live demo reports of an example project: [a slow endpoint and a fast failure](https://meser6.github.io/playwright-performance-regression/).

## How it works

1. **Measures** the backend requests your browser makes (and the `request` calls of API tests)
   and your `test.step` blocks while your existing tests run, and groups the requests into
   endpoint keys such as `GET /api/orders/:id`. Browser tests are measured on 1 worker: parallel
   browsers drown slowdowns in the noise of a shared test environment.
2. **Learns the usual time**: a thresholds run (usually a CI job) runs your test command a few
   times and stores the usual time of every endpoint and step, and how much it varies, in JSON
   files that you review and commit like code.
3. **Compares**: a measurement run compares the median of every endpoint with its usual time,
   allowing for a whole environment that is slower than in the thresholds run.
4. **Confirms before it fails**: when something was slower than usual, your test command runs up
   to twice more, and the slowdown fails the run only when it repeats in all 3 passes, so a single
   spike is not a false alarm.

New to this? [Performance testing 101 for QA](docs/performance-testing-101.md) explains the method
in plain words.

## Quick start

Not installed yet? See [Install](#install) below. Then run your usual test command with
`PW_PERF_MODE` in front of it. `npm run e2e` stands for your own script, or `npx playwright test`:

```sh
PW_PERF_MODE=measure npm run e2e      # one run: a report with the time of every endpoint
PW_PERF_MODE=thresholds npm run e2e   # learn the usual times and write the thresholds files
git add pw-perf-thresholds*.json && git commit -m "test: add performance thresholds"
PW_PERF_MODE=test npm run e2e         # measure again and compare with the usual times
```

The first command needs no thresholds and compares nothing ([Measure only](docs/cli.md#measure-only)).
`PW_PERF_MODE=check npm run e2e` runs a few tests and shows what would be measured and how long a
full run takes ([Dry run](docs/cli.md#dry-run-check)).

On Windows: `npx cross-env PW_PERF_MODE=test npm run e2e` (PowerShell and cmd forms in
[docs/cli.md](docs/cli.md#windows)). Without the variable the tests run as before, with no measuring.

If your measured tests never open a browser (API tests only), set run.apiOnly: true in the perf
config: perf runs then use the workers of your Playwright config (at most the CPU cores) instead of
1 and take less time ([`run.apiOnly`](docs/configuration.md#runapionly)).

The exit code is Playwright's own; the cause of a failure (a regression, failed tests, a config
error) is in `reports/pw-perf/outcome.json`. The result is also printed in the terminal and written
to `reports/pw-perf/report.html`, `report.json` and `summary.md` (a test run also writes
`junit.xml`). Every run except a check empties `reports/pw-perf/` first, so it holds only
the last run. All variables are described in [Running](docs/cli.md).

Derive thresholds on the same infrastructure that runs the check, usually a thresholds job in your
CI whose files you then commit from its artifact (see [CI](#ci) below), not on a laptop. See
[Thresholds](docs/thresholds.md).

New to performance testing? Read [Performance testing 101 for QA](docs/performance-testing-101.md): what “usually”, “limit” and “confirmed” mean and what to do when a run fails.

## Install

```sh
npm init playwright-performance-regression
```

This installs the package as a dev dependency and starts a guided setup: it asks a few questions,
shows a diff of every change before writing it and ends with a short check run of your tests.
Details: [Guided setup](docs/cli.md#guided-setup) · [Manual setup](docs/cli.md#manual-setup) ·
projects with their own fixtures or reporters: [Adoption](docs/adoption.md).

## Features

- **API response time per endpoint**: requests are grouped into keys such as
  `GET /api/orders/:id` (ids, UUIDs and e-mails normalized); Playwright's `request` fixture is
  measured too ([Adoption](docs/adoption.md)).
- **`test.step` timings**: every step becomes a key like `login › submit`, with its own usual time
  ([Step timings](docs/steps.md)).
- **Usual time per endpoint learned from a thresholds run**: `pw-perf-thresholds*.json` with the
  usual time and the noise of every key, a diff to review, locking and muting of single keys, one
  sensitivity setting (`strict`, `normal`, `loose`) ([Thresholds](docs/thresholds.md)).
- **Confirmation in 3 passes**: a slowdown fails the run only when it repeats in the confirmation
  passes of the same run, for fewer false alarms, with exit code 2
  ([Confirmation passes](docs/cli.md#confirmation-passes)).
- **Slower-environment adjustment**: when almost everything got slower, the limits move with the
  rest of the endpoints ([When everything got slower](docs/performance-testing-101.md#when-everything-got-slower)).
- **Fast failures**: an endpoint that answers 401, 403, 404 or 5xx in a few milliseconds instead
  of 200 fails the `nonSuccess` rule instead of looking faster
  ([Fast failures](docs/thresholds.md#fast-failures-and-workload-changes)).
- **Cold start handling**: the first call of each endpoint per pass (cold cache, container
  spin-up) stays out of the statistics ([`measure.coldSamples`](docs/configuration.md#measurecoldsamples)).
- **Workload context**: each result is compared with the number of calls of the thresholds run,
  so a test that now calls an endpoint less often is flagged, not mistaken for a speed-up.
- **GraphQL and tRPC**: a key per GraphQL operation (`POST /graphql#GetTickets`) or tRPC procedure
  ([Operations](docs/configuration.md#operations)).
- **Sharding**: measure with Playwright's `--shard` on several CI machines and merge the shards
  into one report ([Sharded runs](docs/ci.md#sharded-runs)).
- **Reports**: console summary, self-contained HTML report with the **decision trail** of every
  slowdown (how each pass was judged), `report.json` and `junit.xml` for CI test views
  ([CI](docs/ci.md#test-results-in-the-ci-junit)); p95, p99 and Apdex are shown in the report for
  information.
- **Markdown summary for GitHub job summaries and PR comments**: `summary.md` of every run
  ([Markdown summary](docs/ci.md#markdown-summary)).
- **CI recipes** for GitHub Actions, GitLab CI, Jenkins and Azure Pipelines ([CI](docs/ci.md)).
- **Private by default**: no telemetry, no network requests, normalized URLs ([Privacy](#privacy)).

## When to use it

Use it when you want to know that a backend change made the API slower, and you already have
Playwright tests that exercise that API: it turns them into a performance check without writing a
second test suite.

Use something else for load or stress testing (many concurrent users), for frontend metrics such
as Core Web Vitals or Lighthouse scores, and for monitoring production traffic. See
[Is this a load test?](docs/faq.md#is-this-a-load-test)

## Step timings

Your existing `test.step` blocks are measured too, without changing the tests (on by default;
`measure: { steps: false }` in `pw-perf.config.ts` turns it off, `measure: { api: false }` measures
only the steps).

A step `submit` inside a step `login` becomes the key `login › submit`, with its own statistics,
checks and thresholds file `pw-perf-thresholds.steps.json`. Step titles are sanitized: ids,
e-mails, URLs and secrets never reach the keys or the reports, also inside quotes; numbers in
words become `:num` (`Transfer 1500 PLN` → `Transfer :num PLN`). See [Step timings](docs/steps.md).

## CI

The recommended path: (1) a CI job you start by hand runs with `PW_PERF_MODE=thresholds` and keeps
`reports/pw-perf/` as an artifact (the run copies the thresholds files there), (2) you commit the
thresholds files, (3) a weekly job runs with `PW_PERF_MODE=test` and fails on a regression. In
GitHub Actions, shortened:

```yaml
name: Performance
on:
  schedule:
    - cron: '0 3 * * 1'
  workflow_dispatch:
    inputs:
      mode: { type: choice, options: [test, thresholds], default: test }
jobs:
  thresholds:
    if: inputs.mode == 'thresholds'
    runs-on: ubuntu-latest
    env: { PW_PERF_MODE: thresholds }
    steps:
      - uses: actions/checkout@v7
      - run: npm ci && npx playwright install --with-deps chromium
      - run: npm run e2e
      - uses: actions/upload-artifact@v7
        if: always()
        with: { name: pw-perf-thresholds, path: reports/pw-perf/ }
  measure:
    if: github.event_name == 'schedule' || inputs.mode == 'test'
    runs-on: ubuntu-latest
    env: { PW_PERF_MODE: test }
    steps:
      - uses: actions/checkout@v7
      - run: npm ci && npx playwright install --with-deps chromium
      - run: npm run e2e
      - uses: actions/upload-artifact@v7
        if: always() # the report matters most when the run fails
        with: { name: pw-perf-report, path: reports/pw-perf/ }
```

Run the measure job on the same kind of runner as the thresholds job: the number of workers comes
from the thresholds files, and a typical run is 1–3 passes of your test command (the confirmation
passes run only when something was slower than usual). Perf runs use 1 worker for browser tests and up to the CPU core count for API-only tests (run.apiOnly); measurement runs use the number of the thresholds run. Do not pass
`--workers` to a perf run: it stops before the tests (`RUN_WORKERS_FLAG`).

Not ready to block builds yet? Set `continue-on-error: true` on the measure job. The full recipes
for GitHub Actions, GitLab CI, Jenkins and Azure Pipelines read the exact exit code (**0** ok,
**2** performance regression, **3** tool or config error) from `reports/pw-perf/outcome.json`:
[CI](docs/ci.md). On GitHub Actions the result is also the job summary of the run, and a
[copy-paste step](docs/ci.md#markdown-summary) keeps it as one comment in the pull request.

## Limitations

- Keys come from the method and the URL. GraphQL and tRPC endpoints get a key per operation or
  procedure only when you list them in `keys.operations`; otherwise every GraphQL query shares
  one key ([Operations](docs/configuration.md#operations)).
- Requests made by the browser and calls of Playwright's `request` fixture, `page.request` and
  `context.request` are measured (keys such as `request GET /api/orders/:id`, separate from the
  browser's); other HTTP clients (Node `fetch`, axios) are not. API tests are measured only when
  they import `test` from the wrapped test object, and contexts from `request.newContext()` only
  after `trackRequestContext(context)` ([Adoption](docs/adoption.md)).
- The projects your test command selects are measured (all without `--project`), except setup and
  teardown projects. Chromium is supported; Firefox and WebKit are best effort, so select one engine
  with `--project`.
- The perf runs are separate from your normal run and repeat your test command: a measurement
  runs it once plus up to 2 confirmation passes (usually 2–3 passes in all), a thresholds run 5
  times. Perf runs use 1 worker for browser tests and up to the CPU core count for API-only tests (run.apiOnly); measurement runs use the number of the thresholds run. Browser tests on 1 worker detect much smaller slowdowns on a
  shared environment, but the runs take several times longer than a normal run. Measure a
  subset (`run: { grep: '@perf' }`, `--project`); split it across machines with `--shard` only
  when that is not enough ([Sharded runs](docs/ci.md#sharded-runs)).
- The test command, with its setup steps, runs once per pass; tests that create data without such
  a step can collide in the next pass; make the data unique.
- A `--reporter` flag in the test command replaces the package reporter, so nothing is reported
  (a test or thresholds run stops with `RUN_REPORTER_FLAG`); keep reporters in
  `playwright.config` instead.

## Privacy

No telemetry. The package never makes network requests.

What ends up where:

- **Thresholds files and `report.json` / `report.html`** contain normalized endpoint keys: numbers,
  UUIDs, long hex strings, tokens, mixed-case ids, prefixed ids (`ORD-1000`, `inv_58`) and e-mail addresses in the path are replaced
  with `:id` or `:email`, and query values are dropped (only parameter names stay). Path segments
  that match none of these patterns, such as user names, stay in the key; add patterns with
  `keys.extraIdPatterns`. The report also contains test titles, file names, the operating system, CPU model
  and CI metadata (commit, branch, build URL).
- **Raw URLs** go into the report only when you set `report.rawUrls: true`.
- **Playwright's own report** gets one attachment per test with the full URLs of the measured
  requests.

**Before you share a report** outside your team, check the keys for personal data and remember
that Playwright's HTML report and traces contain the full URLs.

## Compatibility

|                   | Supported                                                                     |
| ----------------- | ----------------------------------------------------------------------------- |
| Node.js           | 22.18 or newer (22, 24, 26)                                                   |
| Playwright Test   | 1.57 or newer (`@playwright/test` is a peer dependency)                       |
| Operating systems | Linux, macOS, Windows                                                         |
| Browsers          | Chromium (including Chrome and Edge channels); Firefox and WebKit best effort |
| Module formats    | ESM and CommonJS configs; TypeScript configs loaded by Playwright             |

## Upgrading

Since `1.0.0`, a newer version reads and migrates the files of older versions, so upgrading
changes nothing you have to fix by hand. The other direction does not work: an older version refuses files written by
a newer one with `SCHEMA_VERSION_TOO_NEW` (for example, `1.x` refuses the thresholds files that
`2.0` writes). Upgrade every machine and CI job that reads the thresholds files at the same time,
before you commit new thresholds files. Thresholds files of `1.x` keep working with a warning until
they are derived again; until then a slowdown against their approximate usual time is for
information only: [From 1.x to 2.0](docs/upgrading.md#from-1x-to-20). Steps
per release: [Upgrading](docs/upgrading.md); all changes: [CHANGELOG](CHANGELOG.md).

## Documentation

- [Configuration](docs/configuration.md): every option with its default
- [Running](docs/cli.md): variables, the guided setup and exit codes
- [Adoption](docs/adoption.md): existing projects, choosing tests, sample counts
- [Thresholds](docs/thresholds.md): deriving, reviewing, locking and muting
- [Step timings](docs/steps.md): measuring `test.step` blocks, keys and title sanitization
- [Dynamic environments](docs/dynamic-environments.md): npm scripts with setup steps, random CI hosts and host patterns
- [CI](docs/ci.md): recipes for GitHub Actions, GitLab CI, Jenkins and Azure Pipelines
- [Performance testing 101 for QA](docs/performance-testing-101.md): the method in plain words and a glossary
- [Troubleshooting](docs/troubleshooting.md): symptoms, and every warning and error code
- [FAQ](docs/faq.md) · [Upgrading and uninstalling](docs/upgrading.md)
- [Examples](examples): a basic project and one with setup projects and own fixtures

## Security

Please report vulnerabilities privately through
[GitHub private vulnerability reporting](https://github.com/Meser6/playwright-performance-regression/security/advisories/new),
not in public issues.

## Contributing

Issues and pull requests are welcome. The project uses pnpm, Conventional Commits and squash
merges; `pnpm lint`, `pnpm typecheck` and `pnpm test` (after `pnpm build`) must pass. Releases
follow [RELEASING.md](RELEASING.md).

## License

[MIT](LICENSE)
