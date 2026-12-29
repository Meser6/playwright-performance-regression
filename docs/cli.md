# Running

The package has no commands or options of its own. You run the test command your project already
has, with environment variables in front of it. Playwright rejects unknown command line flags, so
every setting of a run is a `PW_PERF_*` variable:

| Goal              | Command (bash, zsh, Git Bash)                        |
| ----------------- | ---------------------------------------------------- |
| measure only      | `PW_PERF_MODE=measure npm run e2e`                   |
| measurement run   | `PW_PERF_MODE=test npm run e2e`                      |
| thresholds run    | `PW_PERF_MODE=thresholds npm run e2e`                |
| dry run (check)   | `PW_PERF_MODE=check npm run e2e`                     |
| without a script  | `PW_PERF_MODE=test npx playwright test --grep @perf` |
| environment label | `PW_PERF_MODE=test PW_PERF_ENV=qa npm run e2e:qa`    |
| one shard of four | `PW_PERF_MODE=test npm run e2e -- --shard=1/4`       |
| merge the shards  | `PW_PERF_MODE=merge npx pw-perf`                     |

Run the command from the directory you always run your tests from. Everything the script does
still happens: its variables, setup steps and Playwright flags. The variable reaches Playwright
through npm and the shell of the script. Without `PW_PERF_MODE` your tests run exactly as before.

To set the package up, run `npm init playwright-performance-regression` (see
[Guided setup](#guided-setup)).

## Variables

| Variable              | Meaning                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `PW_PERF_MODE`        | `measure`, `test`, `thresholds` or `check`; perf mode is off when it is unset or empty; `merge` only for `npx pw-perf`   |
| `PW_PERF_ENV`         | environment label: the run uses `pw-perf-thresholds[.steps].<label>.json`; overrides `run.env` of the config             |
| `PW_PERF_PASSES`      | in a thresholds run: passes of the test command (3 to 1000); overrides `run.passes.thresholds`                           |
| `PW_PERF_CONFIRM`     | `0` or `1` in a measurement run: turns the confirmation passes off or on; overrides `run.confirm`                        |
| `PW_PERF_JOB_SUMMARY` | `0` or `1`: turns the GitHub Actions job summary off or on ([CI](ci.md#markdown-summary)); overrides `report.jobSummary` |
| `PW_PERF_PRUNE`       | `1` in a thresholds run: remove unlocked entries of keys that were not seen in this run                                  |
| `PW_PERF_MAX_TESTS`   | in a check: measured tests to run, 1 to 1000 (default 10)                                                                |
| `PW_PERF_PASS`        | `k/N`, set by the package for passes 2 to N; do not set it yourself                                                      |
| `PW_PERF_RUN_ID`      | id of the run, set by the package; do not set it yourself                                                                |

An invalid value never turns perf mode off silently: the run stops with
[`MODE_INVALID_VALUE`](troubleshooting.md#mode_invalid_value). `PW_PERF_ENV` is a label of
lowercase letters, digits and `-` (at most 32 characters).

`PW_PERF_PRUNE=1` needs the whole measured suite: with `--grep`, `--grep-invert`, `--project`,
`--last-failed`, `--only-changed`, `--test-list`, `--test-list-invert` or test file paths in the
command, the entries of the tests left out would be removed too, so the files are written without
pruning and the run warns with [`RUN_PRUNE_SKIPPED`](troubleshooting.md#run_prune_skipped).

## Windows

On Windows use `npx cross-env PW_PERF_MODE=test npm run e2e` (cmd and PowerShell). Without
cross-env: PowerShell `$env:PW_PERF_MODE='test'; npm run e2e; Remove-Item Env:PW_PERF_MODE`, cmd
`set "PW_PERF_MODE=test" && npm run e2e && set "PW_PERF_MODE="`. A variable set with `$env:` or
`set` stays in the terminal session: remove it, or the next normal run is in perf mode too. In CI,
set `PW_PERF_MODE` in the `env` of the job.

`cross-env` sets the variable and starts the rest of the line as one command with its arguments,
so `npx cross-env PW_PERF_MODE=test npm run e2e -- --grep "@cart"` works as typed. In a chain
(`npx cross-env PW_PERF_MODE=test npm run seed && npm run e2e`) the shell runs the part after
`&&` without the variable; put the chain in a `package.json` script instead.

## Passes

A thresholds run has several passes (`run.passes.thresholds`, 5 by default and at least 3;
`PW_PERF_PASSES=8` for one run): the usual range of each endpoint is learned from the spread
between passes. A measurement run has 1 pass and, when something is slower than usual, up to 2
[confirmation passes](#confirmation-passes); it has no number of passes, and `PW_PERF_PASSES` in a
measurement run is [`MODE_INVALID_VALUE`](troubleshooting.md#mode_invalid_value). You start the
command once; when a pass ends, the package runs the same command again, one pass after the
other, and evaluates all passes together after the last one: one report, one result. Every test
runs once per pass, and so does everything the script does before Playwright (seeding data,
resetting accounts), so data created by a test is fresh in every pass.

- The command of the next pass is the npm, pnpm or yarn script that started Playwright (with the
  arguments you added after `--`), or the Playwright command line itself without a script. A
  script called from another script (`e2e:qa` runs `npm run e2e`) is repeated from the inner one:
  its variables are kept, the steps of the outer script before it do not run again.
- Each pass writes `reports/pw-perf/pass-<k>.json`; the first pass merges them. A pass that writes
  no file (for example its setup step failed) gives
  [`RUN_PASS_FAILED`](troubleshooting.md#run_pass_failed) and the other passes are evaluated.
- Ctrl+C stops the run: the following passes do not start and nothing is evaluated.
- Playwright's `retries` apply in perf mode too: every attempt is measured, and a test that passes
  on a retry counts as passed (flaky).

### Confirmation passes

With `run.confirm: true` (the default), a measurement run that finds an endpoint or step slower than usual runs the same command again, at most twice,
to rule out chance: a slowdown fails the run only when it repeats in all 3 passes ("confirmed in
this run"); one that does not repeat is reported as information
([`EVAL_NOT_CONFIRMED`](troubleshooting.md#eval_not_confirmed)). The console says which
confirmation pass is running and for how many endpoints. Test results and the exit code of
Playwright come from the main pass; a test that fails only in a confirmation pass gives
[`TESTS_FAILED_IN_CONFIRMATION`](troubleshooting.md#tests_failed_in_confirmation). Set
`PW_PERF_CONFIRM=0` (or `run.confirm: false`) for tests that must not run twice: then a slowdown
is a warning only. In a sharded run each shard confirms its own endpoints before it writes its
shard file.

## Workers

Perf runs use 1 worker for browser tests and up to the CPU core count for API-only tests
(run.apiOnly); measurement runs use the number of the thresholds run.

- **Thresholds run:** the package sets the number of workers. Every run counts as one with browser
  tests and gets 1 worker, because parallel browsers on a shared test environment drown smaller
  slowdowns in noise. If your measured tests never open a browser (only the `request` fixture and
  other `APIRequestContext` calls), set `run: { apiOnly: true }` in the perf config: the run then
  uses the `workers` of your Playwright config, at most the CPU cores of the machine. The number is
  written to `generated.workers` of the thresholds files; a thresholds run with another number than
  before says so in the thresholds diff (`Workers: 5 → 1`).
- **Measurement run and check:** the number of workers of the thresholds run they compare with,
  read from `generated.workers` of the endpoints thresholds file (else the steps file), capped at
  the CPU cores of the machine, so the load on the backend is the same as when the thresholds were
  derived. Without thresholds files they use the number the package sets for a thresholds run.
  Thresholds from 1.x were measured on 1 worker, so a run with them uses 1 worker until the next
  thresholds run. Another number than in the thresholds run (another machine, another `--shard`
  split) warns with [`EVAL_WORKERS_DIFFER`](troubleshooting.md#eval_workers_differ).
- **`--workers` / `-j`:** a measurement or thresholds run with another number stops before the
  tests with [`RUN_WORKERS_FLAG`](troubleshooting.md#run_workers_flag). If your usual npm script
  sets `--workers`, add a separate script for perf runs. `PW_PERF_MODE=check` runs with the flag,
  but warns and estimates the perf runs with the number the package sets.
- After the run the package checks the declaration:
  [`RUN_BROWSER_TESTS_PARALLEL`](troubleshooting.md#run_browser_tests_parallel) when a test opened a
  browser on more than 1 worker, [`RUN_NO_BROWSER_TESTS`](troubleshooting.md#run_no_browser_tests)
  when a thresholds run or a check on 1 worker had no browser test (then `run.apiOnly` makes the
  runs faster; it requires action when the Playwright config and the CPU cores allow more than 1
  worker).

Browser tests on 1 worker make a perf run several times longer than a normal run; measure a subset
(`run: { grep: '@perf' }`) and split it across machines with `--shard` only when that is not enough.

## Start banner

At the start the reporter shows a frame with the mode, the measured projects, tests × passes, the
workers and where their number comes from, an estimate of the run time (from the last `report.json`; before the first run it says `unknown`,
and `PW_PERF_MODE=check` gives an estimate) and where the report goes. The frame is information only: the run starts right away, in a terminal and in CI. To stop
a run, press Ctrl+C. The frame comes after `globalSetup` and the `webServer` start, because only
then the number of tests is known.

## Measure only

```sh
PW_PERF_MODE=measure npm run e2e
```

One run and a report with the time of every endpoint and step, without thresholds. Use it to see
your times on the first day, or to look at one environment, before you learn the usual times with a
thresholds run. The console and `summary.md` list the slowest endpoints and steps; `report.html`
has all of them.

- **Conditions.** The tests run once, on the workers of a thresholds run: 1 for browser tests, up to
  the CPU core count with [`run.apiOnly`](configuration.md#runapionly). There are no confirmation
  passes, and `PW_PERF_PASSES` is an error.
- **Nothing is compared.** Thresholds files are neither read nor written, so a broken or missing
  file does not matter. A slow endpoint or failing responses do not fail the run.
- **Files.** `report.json`, `report.html`, `summary.md` and `outcome.json`; no `junit.xml`, because
  there is no result per endpoint.
- **Result.** `exitCode` in `outcome.json` is 0, or 3 when the measurement cannot be trusted (for
  example too many failed tests), never 2; `evaluation.status` is `none`. A failed test still gives
  Playwright's exit code 1.

| Mode         | Runs the tests                    | Compares with the usual times | Writes thresholds files | Writes a report |
| ------------ | --------------------------------- | ----------------------------- | ----------------------- | --------------- |
| `check`      | a few tests, once                 | no                            | no                      | no              |
| `measure`    | once                              | no                            | no                      | yes             |
| `thresholds` | 5 times                           | no, it learns them            | yes                     | yes             |
| `test`       | once, again to confirm a slowdown | yes                           | no                      | yes             |

## Dry run (check)

```sh
PW_PERF_MODE=check npm run e2e
PW_PERF_MODE=check PW_PERF_MAX_TESTS=20 npm run e2e
```

A dry run before the first measurement. It runs the first test of each file of the measured
projects once, up to `PW_PERF_MAX_TESTS` tests (default 10; setup and teardown projects run in
full), and prints what would be measured: the projects with their `baseURL`, the reporters, the
origins with their labels and where each label comes from, the top keys, the state of the
thresholds files, warnings, and an estimate of the measurement and thresholds runs (an order of
magnitude: passes × (setup time + tests × the mean test time)). Nothing is evaluated and no file
is written.

When hosts look generated per CI instance, the check warns with
[`CHECK_RANDOM_HOST`](troubleshooting.md#check_random_host) and proposes host patterns for
`keys.origins` (see [Dynamic environments](dynamic-environments.md)).

The skipped tests are skipped by the pw-perf fixture before their body; `beforeAll` hooks of their
files may still run. A check has one pass and never prunes. Playwright's exit code applies and no
`outcome.json` is written.

## Exit code and result

The exit code is Playwright's: 1 when a test failed or the performance result is not 0, else 0.
The exact result is in `reports/pw-perf/outcome.json` (`exitCode` 0, 2 or 3, see
[Exit codes](#exit-codes)), written next to `report.json` and removed at the start of every run,
so a CI job never reads an old one. Read it with
`node -p "require('./reports/pw-perf/outcome.json').exitCode"` or `jq .exitCode`. The summary ends
with a line like `Outcome: Playwright exit code 1 · details: performance failed (code 2) in
…/outcome.json`.

A script that runs Playwright more than once overwrites the report and `outcome.json`; the last
run counts. Steps after Playwright in the script (`&& node upload.js`) run only when Playwright
exits with 0.

### Exit codes

| `exitCode` | Meaning                                                                                                                                                                                             |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0          | OK. Also with warnings, with tolerated violations, and with a few failed tests (they are reported as a warning).                                                                                    |
| 2          | Performance regression: at least one blocking violation (`test` only).                                                                                                                              |
| 3          | Tool or config error, or a result that cannot be trusted: an invalid variable or config, too many failed tests, an interrupted or timed-out run, a missing shard, a file that could not be written. |

A thresholds run and a measure-only run end with 0 or 3. When `outcome.json` is missing after the run, the reporter did
not run (for example `playwright.config` does not use `withPerf()` or no test matched the
filters): treat it as 3.

In CI, treat 2 as "performance regression" and 3 as "the measurement itself did not work"; the
[CI recipes](ci.md) map 2 to a soft failure where the platform supports it.

## Playwright flags in your command

Flags in your test command (also inside the npm script) are not refused, with one exception; the
package warns instead, before the tests start:

- [`RUN_REPORTER_FLAG`](troubleshooting.md#run_reporter_flag): a `--reporter` flag replaces all
  reporters of the config, including the one `withPerf()` adds, so nothing is evaluated. A test
  or thresholds run stops with this error before the tests (exit code 1); a check only warns.
  Remove it from the measurement command, or add `,playwright-performance-regression/reporter` to
  its value.
- [`RUN_UNSUPPORTED_FLAG`](troubleshooting.md#run_unsupported_flag): `--ui`, `--ui-host`,
  `--ui-port` and `--debug` are not measured reliably; use a separate command for them.
- [`RUN_PRUNE_SKIPPED`](troubleshooting.md#run_prune_skipped): `PW_PERF_PRUNE=1` with a test
  filter (see [Variables](#variables)).

With `--list` Playwright only lists the tests; nothing is measured or written.

## Sharded runs

`--shard=i/n` splits a perf-mode run across machines like a regular run. A shard measures its
tests in all passes; in a measurement run it also compares the medians of its endpoints and steps
with their usual time and runs its own [confirmation passes](#confirmation-passes) (with the same
`--shard=i/n`), because the merge job has no browser to repeat the tests. Then it writes
`reports/pw-perf/shard-<i>-of-<n>.json` and `outcome.json` (0, or 3 when its data are incomplete);
the start banner says `shard i/n`. The rest of the evaluation (errors and failing responses,
warnings, the verdict and the exit code 2) is left to the merge job, which evaluates all shards as
one run when they are done:

```sh
# the shard files of all shards in reports/pw-perf/, run from the root of the checkout
PW_PERF_MODE=merge npx pw-perf
```

The merge starts no browser and no Playwright. It takes the config, mode, environment label and
passes from the shard files, writes `report.json`, `report.html`, `summary.md`, `junit.xml` (mode `test`), the
thresholds files (mode `thresholds`) and `outcome.json` to `reports/pw-perf/`, and exits with the
exit code of the run (0, 2 or 3) itself. With an argument (`npx pw-perf merge`) it stops with
[`CLI_UNKNOWN_COMMAND`](troubleshooting.md#cli_unknown_command); `PW_PERF_MODE=merge` in front of
the test command is [`MODE_INVALID_VALUE`](troubleshooting.md#mode_invalid_value). A check with
`--shard` checks only the tests of that shard. CI recipes and rules:
[Sharded runs](ci.md#sharded-runs); problems: [`MERGE_*` and `SHARD_*` codes](troubleshooting.md#codes).

Without `--reporter`, the reporters of the config are used as `withPerf()` adjusted them (see
[`run.keepReporters`](configuration.md#runkeepreporters)): a measurement run has hundreds of test
executions, so the `list` reporter is replaced with `dot`, and `dot` is added when no console
reporter is left. `run.keepReporters: ['list']` keeps `list`.

## Colors

The run summary, the thresholds diff and the guided setup use the 16 ANSI colors when the output
is a terminal and `TERM` is not `dumb`. Green means success, red an error or a blocking result,
yellow a warning, magenta a result that is not trustworthy, cyan step headers and commands, dim
explanations, hints and default answers, bold headings. The run summary starts with a separator
line, then shows the errors, the warnings that require action (each with a hint and a link to its
documentation), one line of codes for the rest, what was checked (`Checked:`, `Confirmation:`,
`Environment:`) and a table of what got slower, with what changed and whether it fails the run. It
ends with the verdict in a box (`✅ PASSED`, `⚠ PASSED WITH WARNINGS`, `❌ FAILED`,
`❌ ERROR`, with a badge on a green, yellow, red or magenta background), the reason and one
`Report:` line with the absolute path of the HTML report. Every colored item also has an emoji or
a word, and the text is the same without colors.

| Variable        | Effect                                                       |
| --------------- | ------------------------------------------------------------ |
| `NO_COLOR=1`    | No colors, also in a terminal and with `FORCE_COLOR`.        |
| `FORCE_COLOR=1` | Colors also without a terminal (for example in CI logs).     |
| `FORCE_COLOR=0` | No colors.                                                   |
| `TERM=dumb`     | No colors, ASCII frames (`+`, `-`, `\|`), `✔ ! ✖` for emoji. |

## Guided setup

```sh
npm init playwright-performance-regression
# or: pnpm create playwright-performance-regression · yarn create playwright-performance-regression
```

It installs the package as a dev dependency when it is missing and sets it up in the current
project. Run it again at any time; in a project that is already set up it changes nothing. It
reads the project files as text (the Playwright config is never executed), asks a few questions
(all tests or only those tagged `@perf`, what to measure, the sensitivity preset `thresholds.preset`,
your test command), shows a diff of every change and applies the changes after you
confirm them. At the end it offers a check: your test command runs twice, first with
`PW_PERF_MODE=thresholds PW_PERF_PASSES=3`, then with `PW_PERF_MODE=test PW_PERF_CONFIRM=0`. The
thresholds of the check go to a temporary folder that is deleted afterwards, so your thresholds
files are never written or read by it. It ends with an **IMPORTANT** box of the next steps, with
the exact commands for your project: derive the thresholds on CI, on the environment where the
tests will run (`PW_PERF_MODE=thresholds npm run e2e:qa`; this can take several hours), download
the thresholds files from the CI artifacts (the report folder `reports/pw-perf`, see
[CI](ci.md)), commit them, and from then on run `PW_PERF_MODE=test npm run e2e:qa`. Without a
terminal or with `PW_PERF_DRY_RUN=1` nothing is written, so it prints the `Run:` command and asks
you to apply the changes instead.

The test command question suggests the command of your package manager (`npx playwright test`,
`pnpm exec playwright test` or `yarn playwright test`); press Enter to keep it, or type the
command you usually run, e.g. `npm run e2e:qa`, without `PW_PERF_` variables. Type `skip` to keep
the suggestion and skip the check. The wizard takes the command as typed and changes nothing in it: it
uses it only in the commands of the summary, with `PW_PERF_MODE=<mode> ` in front of it (on Windows
`npx cross-env PW_PERF_MODE=<mode> `), and for the check, which runs it through your shell (`$SHELL`, else `/bin/sh`; on Windows `%ComSpec%`, usually
cmd) with `PW_PERF_MODE` and `PW_PERF_PASSES` in its environment. A prefix only reaches the first command of a
chain (`a && b`), so the wizard warns about chains: put them in a `package.json` script and type
`npm run <script>`. It adds no CI jobs and no scripts: the [CI recipes](ci.md) are for you to
copy, with your test command in them. It does not ask for origin labels: requests to the
`baseURL` origin get no label in the endpoint keys and other hosts are labeled with their host;
set shorter labels in `keys.origins`. The default is to measure all tests, also when some are
tagged `@perf`; when no test is tagged, the wizard shows how to tag them
([`INIT_NO_TAGGED_TESTS`](troubleshooting.md#init_no_tagged_tests)). Choosing `@perf` writes
`run: { grep: '@perf' }` to `pw-perf.config.ts`; your commands stay the same.

What it can change:

- a new `pw-perf.config.ts` (in a JavaScript project `pw-perf.config.js`, an ES module or CommonJS
  like the Playwright config) with the 15 most important options, all set as code: your answers
  and the default value of every other option, each with a short comment, a comment above each
  section, and a link to [every option](configuration.md);
- `playwright.config`: the config wrapped in `withPerf()`;
- your fixtures module (one file that exports `test` created with `.extend()` and contains no
  tests): wrapped in `withPerfFixtures()`;
- test files, only without a fixtures module: an import of `test` from `@playwright/test`
  becomes `playwright-performance-regression/test` (`test` and `expect`; other names stay), one
  diff per file; setup files are left alone. In every other layout, or when you decline one of
  these diffs, the wizard shows a red box with the code to paste
  ([`INIT_TEST_OBJECT_MANUAL`](troubleshooting.md#init_test_object_manual));
- `.gitignore`: `reports/pw-perf/`, unless it is already ignored (also by `reports/` or a glob
  such as `reports/**/*`);
- empty thresholds files `pw-perf-thresholds.json` (endpoints) and `pw-perf-thresholds.steps.json`
  (steps), whatever you chose to measure: valid files without entries, next to the Playwright
  config, so you see where the thresholds will go. An existing thresholds file is never changed.
  Until a thresholds run fills them, a measurement run uses the default limits and warns with
  [`THRESHOLDS_FILE_EMPTY`](troubleshooting.md#thresholds_file_empty).

`package.json` is never changed. Scripts `perf:*` written by an earlier version of the wizard no
longer work (they call a runner that was removed); the summary lists them so you can remove them.

Layouts it does not recognize (another wrapper around the config, several test objects) are left
as they are, with an
instruction ([`INIT_MANUAL_STEP`](troubleshooting.md#init_manual_step)); see
[Adoption](adoption.md) for those cases. An existing `pw-perf.config.ts` is replaced only after
its own confirmation.

In a terminal, the wizard first asks whether to set the package up with a guided tutorial.
Answering no ends right away and changes no file: it prints the manual setup steps and a link to
[Adoption](adoption.md). Then it asks for the language of the wizard: `en`, `es`, `fr`, `pl`,
`it`, `uk` or `ru`. Only the wizard texts are translated: codes, file and option names, the
written files and the other commands stay in English, and the files written are the same in every
language.

Without a terminal the wizard prints the plan with the default answers in English and writes
nothing; run it again in a terminal to apply the changes. Nothing is written before the step that
applies the changes, so Ctrl+C before that step leaves the project untouched. In a project with
the package installed, `npx pw-perf` starts the same wizard.

The setup takes no arguments; these variables change it:

| Variable              | Meaning                                                                        |
| --------------------- | ------------------------------------------------------------------------------ |
| `PW_PERF_LANG`        | wizard language without the question: `en`, `es`, `fr`, `pl`, `it`, `uk`, `ru` |
| `PW_PERF_DRY_RUN`     | `1`: show the planned changes (diffs) only, also in a terminal; write nothing  |
| `PW_PERF_NO_TUTORIAL` | `1`: print the manual setup steps only and change nothing                      |

For example `PW_PERF_LANG=pl npm init playwright-performance-regression`. An invalid value stops
the setup with [`MODE_INVALID_VALUE`](troubleshooting.md#mode_invalid_value), and any argument
with [`CLI_UNKNOWN_COMMAND`](troubleshooting.md#cli_unknown_command).

## Manual setup

Without the guided setup:

```sh
npm install -D playwright-performance-regression
```

Wrap the Playwright config:

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';
import { withPerf } from 'playwright-performance-regression/config';

export default withPerf(defineConfig({/* your config, unchanged */}));
```

Then either wrap your own test object:

```ts
// fixtures.ts
import { test as base } from '@playwright/test';
import { withPerfFixtures } from 'playwright-performance-regression/fixture';

export const test = withPerfFixtures(base.extend({/* your fixtures */}));
export { expect } from '@playwright/test';
```

or, if your tests import `test` straight from `@playwright/test`, switch that import:

```ts
import { test, expect } from 'playwright-performance-regression/test';
```

Optionally add `pw-perf.config.ts` and pass it as the second argument of `withPerf()`; see
[Configuration](configuration.md). Remove `--reporter` from the command you measure with: it
replaces the package reporter, so a measurement run stops with
[`RUN_REPORTER_FLAG`](troubleshooting.md#run_reporter_flag). Projects with their own fixtures,
several test objects, `mergeTests`, playwright-bdd, config wrappers or custom reporters: see
[Adoption](adoption.md).

## Output files

| File                                      | Written by                                                |
| ----------------------------------------- | --------------------------------------------------------- |
| `reports/pw-perf/report.json`             | every run except a check (`report.dir`)                   |
| `reports/pw-perf/report.html`             | every run except a check, unless `report.html` is `false` |
| `reports/pw-perf/junit.xml`               | `test` runs unless `report.junit` is `false`              |
| `reports/pw-perf/summary.md`              | every run except a check ([CI](ci.md#markdown-summary))   |
| `reports/pw-perf/outcome.json`            | every run except a check                                  |
| `reports/pw-perf/thresholds-diff.md`      | thresholds runs                                           |
| `pw-perf-thresholds[.steps][.<env>].json` | thresholds runs (in `thresholds.dir`)                     |

Paths are relative to the directory of `playwright.config` and follow
[`report.dir`](configuration.md#reportdir), [`thresholds.dir`](configuration.md#thresholdsdir) and
[`thresholds.filePrefix`](configuration.md#thresholdsfileprefix). Commit the thresholds files;
keep `reports/pw-perf/` out of version control.

Every `test` and `thresholds` run empties `report.dir` when its first test starts, so it holds
only the files of the last run; keep nothing else in it. The folder is left alone when it is the
project directory, holds thresholds files or otherwise does not look like a results folder
([`RUN_REPORT_DIR_NOT_CLEANED`](troubleshooting.md#run_report_dir_not_cleaned)). A check
removes nothing.
