# CI

Ready recipes for four platforms are in [`examples/ci/`](../examples/ci). Copy the one for your
platform into the project: the guided setup (`npm init playwright-performance-regression`) does
not create CI jobs, it only points here at the end.

| Platform        | Recipe                                                      | Save as                                                                |
| --------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| GitHub Actions  | [`github-actions.yml`](../examples/ci/github-actions.yml)   | `.github/workflows/perf.yml`                                           |
| GitLab CI       | [`gitlab-ci.yml`](../examples/ci/gitlab-ci.yml)             | `.gitlab/perf.gitlab-ci.yml`, then `include:` it from `.gitlab-ci.yml` |
| Jenkins         | [`Jenkinsfile`](../examples/ci/Jenkinsfile)                 | `Jenkinsfile.perf`, as the script of its own pipeline job              |
| Azure Pipelines | [`azure-pipelines.yml`](../examples/ci/azure-pipelines.yml) | `azure-pipelines.perf.yml`, registered as its own pipeline             |

All recipes install dependencies with `npm ci` and run `npm run e2e`: replace it with your own test
command (e.g. `npm run e2e:qa`). The jobs run on Linux, so a command written for cmd or PowerShell
needs fixing there. In a pnpm or yarn project replace the install line (and `npx` with `pnpm exec`
or `yarn`).

## The recommended path

1. **Thresholds job, started by hand.** It runs your test command with `PW_PERF_MODE=thresholds`
   on the same runners that will measure (times from a laptop do not carry over) and uploads
   `reports/pw-perf/` as an artifact: the thresholds run copies the `pw-perf-thresholds*.json`
   files there, next to `thresholds-diff.md` (GitHub: Actions → Performance → Run workflow,
   mode `thresholds`; GitLab: the manual `perf-thresholds` job; Jenkins and Azure: the `MODE` /
   `mode` parameter).
2. **Commit the files.** Download the artifact (GitHub: `pw-perf-thresholds`; GitLab: the job
   artifacts; Jenkins: the archived `reports/pw-perf/`; Azure: `pw-perf-report`), review
   `thresholds-diff.md` and commit the thresholds files next to the Playwright config (or in
   `thresholds.dir`). Until they exist,
   measurement runs use the loose default thresholds.
3. **Measurement job, every week.** It runs with `PW_PERF_MODE=test` (cron `0 3 * * 1`; on GitLab
   create a weekly pipeline schedule) and can be started by hand. It fails on a regression.

Re-run the thresholds job after a deliberate change in performance or when the infrastructure
changes; review the diff before committing.

### Only the times, without thresholds

To collect reports before you decide on thresholds, run the measurement job with
`PW_PERF_MODE=measure` ([Measure only](cli.md#measure-only)): it needs no thresholds files and never
fails on a slow endpoint. `exitCode` is 0, or 3 when the measurement cannot be trusted. It writes no
`junit.xml`, so leave out the step that publishes it. Shards and the merge job work the same way.

## What every recipe does

- **Sets `PW_PERF_MODE`** in the job environment and runs your usual test command, so its setup
  steps, variables and flags work as they are.
- **Installs Chromium** with its system libraries (`npx playwright install --with-deps chromium`).
  The measured projects are the ones your test command selects: if your config also has Firefox or
  WebKit projects, add `--project <name>` for the Chromium projects to the measurement command.
- **Reads the exit code from `reports/pw-perf/outcome.json`**: Playwright itself exits with 0 or 1,
  so the run step removes the file first, runs the command and exits with `exitCode` from the
  file (3 when it is missing: the measurement did not run). Exit code 3 while Playwright exits with 1 may
  mean a failed setup project: its dependent tests did not run
  ([troubleshooting](troubleshooting.md#nothing-was-measured-because-a-setup-test-failed-exit-code-3)).
  When the setup of only some projects failed, the result is 0 or 2 with a warning, and the job is
  red anyway through the failed setup test.
- **Uploads `reports/pw-perf/` always**, also when the run fails, because that is when you need the
  report: GitHub `if: always()`, GitLab `artifacts: when: always`, Jenkins `post { always { ... } }`,
  Azure `condition: always()`. In the thresholds job this folder also holds the copies of the
  thresholds files, so no other path is uploaded.
- **Has a time limit** (60 minutes for measuring, 120 for thresholds, which use more passes).
- **Passes no `--workers`.** Perf runs use 1 worker for browser tests and up to the CPU core count
  for API-only tests (run.apiOnly); measurement runs use the number of the thresholds run. A perf
  run with `--workers` (or `-j`) stops before the tests with
  [`RUN_WORKERS_FLAG`](troubleshooting.md#run_workers_flag); if your usual npm script sets
  `--workers`, add a separate script for perf runs, e.g. `"e2e:perf": "playwright test"` next to
  `"e2e": "playwright test --workers=4"`, and use it in the perf jobs. On 1 worker a run of browser
  tests takes several times longer than your normal run (about 3 times longer than on 5 workers):
  run `PW_PERF_MODE=check` once to see the estimate and measure a subset (`--grep @perf`) if it
  does not fit the time limit.

## Not ready to block builds?

Set `continue-on-error: true` on the measurement job (GitLab: `allow_failure: true`, Jenkins:
`catchError(buildResult: 'SUCCESS')`, Azure: `continueOnError: true`). Violations still appear in
the log, the report and `outcome.json`. The package itself has no trial mode (`gate.warnOnly` was
removed); `gate.tolerance` and `gate.defaultThresholds: 'warn'` soften the gate permanently.

## Exit codes

| Code | Meaning                                       | Recipe behaviour                                                                                                                                           |
| ---- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | no blocking violation                         | job passes                                                                                                                                                 |
| 2    | performance regression                        | GitHub: job fails. GitLab: `allow_failure: exit_codes: 2` (warning). Jenkins: build `UNSTABLE`. Azure: the bash step turns 2 into "succeeded with issues". |
| 3    | tool or config error, or an untrustworthy run | job fails on every platform                                                                                                                                |

A confirmation that could not finish gives code 3 only when nothing else fails the run; beside a
confirmed slowdown the run ends with code 2 and a warning, so the regression is not hidden.

On Azure, `continueOnError` is not used on purpose: it would also soften code 3, which means the
measurement did not work. See [exit codes](cli.md#exit-codes) for all codes.

## Reading the result

- The job log contains the summary: what was checked, the table of what got slower or fails,
  the slowest sample of the first endpoints that fail the run, and the verdict.
- `reports/pw-perf/summary.md` is the same result in Markdown: on GitHub Actions it is the job
  summary, elsewhere see [Markdown summary](#markdown-summary).
- `reports/pw-perf/report.html` is a self-contained page: download the artifact and open it.
- `reports/pw-perf/report.json` is the machine-readable report.
- `reports/pw-perf/junit.xml` is the result in JUnit XML (see below).

Platform notes on the HTML report:

- **Jenkins:** `publishHTML` serves pages with a strict default Content Security Policy that also
  blocks the report's script and styles. The page still shows all data without them, but without
  layout, sorting and filters. Download the archived file instead, or relax the CSP for that
  page if your Jenkins administrators allow it.
- **Azure Pipelines** does not display HTML artifacts in the browser. Download the
  `pw-perf-report` artifact and open `report.html` locally.
- **GitHub Actions** and **GitLab CI** offer the artifact as a download.

## Test results in the CI (JUnit)

A measurement run (`PW_PERF_MODE=test`) also writes `reports/pw-perf/junit.xml`, and the recipes
publish it, so the result shows up next to your functional tests:

| Platform        | Where                                                                 | Recipe step                                                 |
| --------------- | --------------------------------------------------------------------- | ----------------------------------------------------------- |
| GitLab CI       | the pipeline's **Tests** tab and the merge request widget             | `artifacts: reports: junit:` in the `perf` job              |
| Jenkins         | **Test Result** of the build, and the JUnit trend chart               | `junit` in `post { always { ... } }`                        |
| Azure Pipelines | the **Tests** tab of the run                                          | `PublishTestResults@2`, in mode `test` only                 |
| GitHub Actions  | no test view of its own: the file is in the `pw-perf-report` artifact | an optional test report action, commented out in the recipe |

How to read it:

- There is one test per endpoint and step key, named exactly like its entry in the thresholds
  file, plus one test `measurement run` for the run as a whole.
- **A failed test means what exit code 2 or 3 means.** A key fails only on a blocking violation;
  `measurement run` has an error when the run had a tool error (exit code 3). The message is
  the sentence of the console, e.g.
  `median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes)`.
- Violations that do not block (within `gate.tolerance`, default thresholds with
  `gate.defaultThresholds: 'warn'`) are passed tests with the violation in their output. Muted
  keys and keys with too few samples are skipped, with the reason.
- The test time of a key is its median.
- The job status still comes from `outcome.json` only: the recipes publish the file without
  letting it fail or mark the job (Jenkins `skipMarkingBuildUnstable: true`, Azure
  `failTaskOnFailedTests: false`).
- The property `pw-perf.passes` is the planned passes (`1/1` in a measurement run);
  `pw-perf.confirmationPasses` is the number of passes that repeated the tests because something
  was slower than usual.
- Thresholds runs and checks write no `junit.xml`; Jenkins allows empty results for
  `MODE=thresholds`, and Azure publishes only in mode `test`.

With your own [`report.dir`](configuration.md#reportdir), change the path in the recipe step. To
turn the file off, set [`report.junit`](configuration.md#reportjunit) to `false` (and remove the
step, or leave it: GitLab only warns about a missing file, Jenkins and Azure accept it).

## Markdown summary

Every `test` and `thresholds` run also writes `reports/pw-perf/summary.md`: the verdict, what to do
next, what got slower (in a thresholds run: what changed in the thresholds files), the warnings that
need action and where the full report is. It is made to be shown by the CI itself, so most people
never have to download the report. It has at most 60,000 characters, so it fits a pull request
comment. A check and the single shards write none; with shards the merge job writes it.

The file contains endpoint and step keys (`GET /api/orders/:id`), not raw addresses, query values or
test titles.

### GitHub Actions: job summary

Nothing to set up: the run appends the summary to the job summary, the page you see when you open
the run. With shards the merge job does. To turn it off, set `PW_PERF_JOB_SUMMARY: 0` in the `env` of
the job or [`report.jobSummary`](configuration.md#reportjobsummary) to `false`; `summary.md` is
written anyway.

In a public repository everyone can read the job summary, as they can read the log.

### GitHub Actions: pull request comment

One comment per pull request, updated by every run. Copy these parts into a job that runs on
`pull_request`:

<!-- recipe: github-comment -->

```yaml
permissions:
  contents: read
  pull-requests: write # to write the comment
steps:
  # ... checkout, install and the performance run, as in the recipe
  - uses: actions/upload-artifact@v7
    id: upload
    if: always()
    with:
      name: pw-perf-report
      path: reports/pw-perf/
  - uses: actions/github-script@v8
    if: always() && github.event_name == 'pull_request'
    continue-on-error: true # the result of the job comes from the performance run only
    env:
      ARTIFACT_URL: ${{ steps.upload.outputs.artifact-url }}
    with:
      script: |
        const fs = require('node:fs');
        const file = 'reports/pw-perf/summary.md';
        if (!fs.existsSync(file)) return;
        const summary = fs.readFileSync(file, 'utf8');
        // The first line is an invisible marker with the mode and the environment.
        const marker = summary.split('\n', 1)[0];
        const url = process.env.ARTIFACT_URL;
        const body = url ? `${summary}\n[Download the HTML report](${url})\n` : summary;
        const { owner, repo } = context.repo;
        const issue_number = context.issue.number;
        const comments = await github.paginate(github.rest.issues.listComments, {
          owner, repo, issue_number, per_page: 100,
        });
        const old = comments.find((comment) => comment.body?.startsWith(marker));
        if (old) {
          await github.rest.issues.updateComment({ owner, repo, comment_id: old.id, body });
        } else {
          await github.rest.issues.createComment({ owner, repo, issue_number, body });
        }
```

- **Pull requests from forks** have a read-only token, so the comment is not written; the job summary
  still is. Do not switch to `pull_request_target` for it: that would run the code of the fork with
  your secrets.
- **A measurement on every push is expensive** and needs a test environment that is free at that
  moment. Consider running it only on a label, by hand or for a small `--grep`.

### GitLab CI: merge request note

GitLab has no job summary. This job writes one note per merge request and updates it. Create a
project access token with the scope `api` and save it as the masked CI variable
`PW_PERF_GITLAB_TOKEN` (`CI_JOB_TOKEN` cannot write notes). The job needs `curl` and `jq`:

<!-- recipe: gitlab-note -->

```yaml
perf-mr:
  extends: perf # the measurement job of the recipe
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  # after_script runs also after a failure and never changes the result of the job.
  after_script:
    - |
      file=reports/pw-perf/summary.md
      if [ ! -f "$file" ] || [ -z "$PW_PERF_GITLAB_TOKEN" ]; then exit 0; fi
      command -v jq >/dev/null || { apt-get update -qq && apt-get install -y -qq jq; }
      notes="$CI_API_V4_URL/projects/$CI_PROJECT_ID/merge_requests/$CI_MERGE_REQUEST_IID/notes"
      auth="PRIVATE-TOKEN: $PW_PERF_GITLAB_TOKEN"
      # The first line is an invisible marker with the mode and the environment.
      marker=$(head -n 1 "$file")
      id=""
      page=1
      while [ -z "$id" ]; do
        list=$(curl -sSf -H "$auth" "$notes?per_page=100&page=$page") || exit 0
        [ "$(echo "$list" | jq length)" -gt 0 ] || break
        id=$(echo "$list" | jq -r --arg m "$marker" '[.[] | select(.body | startswith($m))][0].id // empty')
        page=$((page + 1))
      done
      {
        cat "$file"
        printf '\n[Open the report files](%s/artifacts/browse/reports/pw-perf/)\n' "$CI_JOB_URL"
      } | jq -Rs '{body: .}' > note.json
      if [ -n "$id" ]; then method=PUT; url="$notes/$id"; else method=POST; url="$notes"; fi
      curl -sSf -o /dev/null -X "$method" -H "$auth" -H 'Content-Type: application/json' \
        --data @note.json "$url"
```

### Azure Pipelines: summary tab

The recipe has a step that shows the file on the **Extensions** tab of the run:

```yaml
- bash: |
    file="$(System.DefaultWorkingDirectory)/reports/pw-perf/summary.md"
    if [ -f "$file" ]; then echo "##vso[task.uploadsummary]$file"; fi
  condition: always()
  displayName: Show the summary
```

### Jenkins

Jenkins has no view for Markdown. `summary.md` is in the archived `reports/pw-perf/` folder; if your
Jenkins has a plugin that renders Markdown, point it at that file.

## Sharded runs

A thresholds run repeats the tests in passes and a measurement run may repeat them to confirm a
slowdown, so a large suite can take hours. When it no longer fits the time limit of a job (or the night), split it across machines
with Playwright's `--shard=i/n`, as you would a regular run, and add a merge job:

1. **Shard jobs** run your usual test command with `PW_PERF_MODE` and `--shard=i/n`. Each shard
   measures its part of the tests in all passes (in a measurement run it also confirms a slowdown
   of its endpoints and steps with its own confirmation passes) and writes
   `reports/pw-perf/shard-<i>-of-<n>.json` and `outcome.json` (0, or 3 when its data are
   incomplete). The console ends with `Next: when all n shards are done, run PW_PERF_MODE=merge
npx pw-perf in the merge job`.
2. **The merge job** downloads the shard files of all shards to `reports/pw-perf/` and runs
   `PW_PERF_MODE=merge npx pw-perf`. It needs no browsers, only the checkout (with the thresholds
   files) and `npm ci`. It evaluates all samples as one run and writes one `report.json`,
   `report.html`, `junit.xml`, `summary.md` and `outcome.json`; in mode `thresholds` it writes one complete set of
   thresholds files (copied to `reports/pw-perf/` for the artifact). It exits with 0, 2 or 3 like
   a run without shards; the summary says `merged from 4 shards`.

| Platform        | Recipe                                                                      |
| --------------- | --------------------------------------------------------------------------- |
| GitHub Actions  | [`sharded/github-actions.yml`](../examples/ci/sharded/github-actions.yml)   |
| GitLab CI       | [`sharded/gitlab-ci.yml`](../examples/ci/sharded/gitlab-ci.yml)             |
| Jenkins         | [`sharded/Jenkinsfile`](../examples/ci/sharded/Jenkinsfile)                 |
| Azure Pipelines | [`sharded/azure-pipelines.yml`](../examples/ci/sharded/azure-pipelines.yml) |

Each recipe has a shard job with a matrix of 4 machines, uploads only the `shard-*.json` files
(`outcome.json` and `pass-*.json` have the same names on every machine), keeps them for 7 days and
starts the merge job also when a shard failed, so that a missing shard is reported instead of
silently evaluating part of the keys. On GitLab the mode comes from the pipeline variable
`PERF_MODE`: a variable given when a pipeline is started overrides the job variables, so passing
`PW_PERF_MODE=thresholds` directly would also override `merge` in the merge job.

Rules for sharded runs:

- **The number of shards is in two places**: the matrix (or `parallel:`) and `--shard=i/n`. Keep
  them equal; shard files with different totals are rejected (`MERGE_SHARD_MISMATCH`).
- **Shards are the last resort.** Narrow the tests first (`--grep @perf`); split only when the
  estimate with confirmation (`up to … with confirmation`) exceeds the job limit. Each shard runs
  its own confirmation passes, so a shard job takes up to 3 passes.
- **Each shard measures browser tests on 1 worker**, like a run without shards (API-only tests
  with `run.apiOnly` on up to the CPU cores of the shard machine); `--workers` stops a shard run
  too. 4 shards are 4 browsers at a time, which the thresholds file records as the number of
  shards.
- **Same machines and the same split.** Run all shards on the same machine type: differences
  between machines add noise (`MERGE_SHARDS_DIFFERENT_HOSTS`, with a table of the shards in the
  summary). Derive the thresholds with the same `--shard` split and machine type as the
  measurement: 4 machines with 3 workers load the backend like 12 workers. The thresholds file
  records the number of shards, and a measurement with another split gets `EVAL_WORKERS_DIFFER`.
- **Keys called in several shards** are judged by the merge on the merged main pass (all shards
  together, as in the thresholds run); a shard confirms them on its own data.
- **Run the merge from the root of the checkout**, the directory where the shards ran the test
  command: it finds the Playwright config and the thresholds files from there
  (`MERGE_WRONG_DIRECTORY` otherwise). Use the same package version on every machine
  (`npm ci` from one lock file).
- **Every shard must upload its file, also when it failed.** A missing file is
  `MERGE_SHARD_MISSING` (exit code 3): the report covers the other shards, no thresholds files are
  written, and warnings that only the missing data causes (entries not seen, a changed share of the
  traffic, too few samples) are left out. A shard job that stopped before its tests, e.g. on an
  invalid thresholds file, writes no shard file: see its log.
- `PW_PERF_ENV`, `PW_PERF_PRUNE` and `PW_PERF_PASSES` belong to the shard jobs; the merge uses the
  values of the shard files (`MERGE_ENV_IGNORED` when the merge job sets others).
- **With your own [`report.dir`](configuration.md#reportdir)** the shards write their files there,
  but the merge always reads and writes `reports/pw-perf/` of the working directory: download the
  shard files there.
- **Testing the merge locally:** run the shards one after another in separate copies of the
  project (a shard run empties `reports/pw-perf/` of its directory first), copy their
  `shard-*.json` files into `reports/pw-perf/` of one checkout and run
  `PW_PERF_MODE=merge npx pw-perf` there.

`PW_PERF_MODE=check` with `--shard` checks only the tests of that shard and writes no shard file.

## Isolation of the environment and the runner

Response times reflect everything that runs at the same time. Shared runners or a shared QA
environment loaded by other pipelines cause false alarms. Prefer:

- the same runner type for the thresholds run and the gate (derive thresholds there, see
  [Thresholds](thresholds.md#deriving-thresholds-the-recommended-flow));
- a dedicated or at least lightly loaded test environment;
- no other heavy jobs on the same machine during the run.

The reporter warns with `THRESHOLDS_SOURCE_MISMATCH` when the machine, browser or Playwright
version differs from the run the thresholds came from.
