# Performance testing 101 for QA

This page is for you if you test web applications but have never done performance testing. It
explains, in plain words, what this package checks, where its numbers come from and what to do when
a run fails. Words in the console, the HTML report and `summary.md` such as "usually", "limit" and
"confirmed" are explained in the [Glossary](#glossary) at the end.

- [What this package checks](#what-this-package-checks)
- [The usual time of an endpoint](#the-usual-time-of-an-endpoint)
- [Why a slowdown must repeat in 3 passes](#why-a-slowdown-must-repeat-in-3-passes)
- [Why a run can pass with a suspicious endpoint](#why-a-run-can-pass-with-a-suspicious-endpoint)
- [Why some endpoints detect only big slowdowns](#why-some-endpoints-detect-only-big-slowdowns)
- [When everything got slower](#when-everything-got-slower)
- [What an endpoint key is](#what-an-endpoint-key-is)
- [Why thresholds come from CI, not your laptop](#why-thresholds-come-from-ci-not-your-laptop)
- [Why every pass repeats your whole test script](#why-every-pass-repeats-your-whole-test-script)
- [How to read the result](#how-to-read-the-result)
- [What to do when the run fails](#what-to-do-when-the-run-fails)
- [Known limits](#known-limits)
- [Glossary](#glossary)

## What this package checks

Your e2e tests already call your backend: the page loads products, the cart, prices. The package
measures how long each of those calls takes while your normal tests run. It also measures your
`test.step` blocks. Nothing in the tests changes.

One call takes a different time every time. So the package does not look at single calls. For each
endpoint it takes the **median** of all its calls in a run: the "typical time". Half of the calls
were faster than the median, half were slower. One slow call does not move the median much.

The report also shows **p95**: the time that 95 % of the calls did not exceed. It tells you how slow
the slowest calls are. In version 2.0 p95 is only information; it never fails a run.

A run fails for two reasons only:

- the median of an endpoint is clearly above its usual time, in every pass of the run;
- too many responses of an endpoint failed, for example with 401 or 500.

This is not a load test. The package does not send extra traffic and says nothing about many users
at once. It tells you when a change made your backend slower for the tests you already have.

## The usual time of an endpoint

A single measurement (`PW_PERF_MODE=measure <your test command>`) tells you what is slow, but not what
got slower: for that you need something to compare with.

To say "slower than usual", the package must know what is usual. It learns it in a **thresholds
run**: your test command started with `PW_PERF_MODE=thresholds`. A thresholds run repeats your test
command several times (5 passes by default). Each repetition is a **pass**. For every endpoint the
package takes the median of each pass. The middle value of those medians is the **usual time**. How
far the medians are from each other is the **noise** of the endpoint. Both go into the thresholds
file, which you commit like code.

An example with two endpoints after a thresholds run of 5 passes:

| Endpoint               | Calls per pass | Medians of the 5 passes      | Result                                                     |
| ---------------------- | -------------- | ---------------------------- | ---------------------------------------------------------- |
| `GET /api/orders/:id`  | 4              | 200, 209.5, 195, 205, 190 ms | usually 200 ms, ±3 %, detects a slowdown of ×1.16 or more  |
| `GET /api/reports/:id` | 1              | 820, 1010, 760, 905, 1340 ms | usually 905 ms, ±18 %, detects a slowdown of ×2.08 or more |

The orders endpoint is called often and its medians are close together. A slowdown of 16 % already
stands out. The reports endpoint is called once per pass and its times jump around. Only a slowdown
of about ×2 stands out from that noise. Each endpoint gets a **limit** that fits its own noise, not
one margin for all.

## Why a slowdown must repeat in 3 passes

Your tests call hundreds of endpoints. Each of them sometimes takes twice as long for no reason: a
busy database, a garbage collection, another job on the same server. With hundreds of endpoints,
almost every run has one such jump somewhere. In the campaign before the release, every single run
had at least one endpoint over its limit in the first pass, although nothing in the code had
changed.

A jump like that does not repeat. A real slowdown in the code does. So when an endpoint is slower
than usual in the first pass (the **main pass**), the package runs your whole test command again, up
to twice more. These are the **confirmation passes**. The run fails only when the endpoint is slower
than usual in all 3 passes: "confirmed in this run (3 of 3 passes)". In the same campaign this left
an alarm in 2–9 % of runs without any change, against 32–75 % with version 1.x.

When nothing is slower than usual in the main pass, there are no confirmation passes and the run
takes as long as your normal test command.

Sometimes a confirmation pass gives no time for an endpoint, for example because a flaky test failed
in it. That endpoint "could not be confirmed". When another endpoint is confirmed slower in all 3
passes, the run still fails: the endpoint that could not be confirmed does not stop the red result,
and a warning says why it was left open. See also
[The run takes 3 passes](troubleshooting.md#the-run-takes-3-passes).

## Why a run can pass with a suspicious endpoint

Sometimes an endpoint is slower than usual in the main pass and back to usual in a confirmation
pass. The result says "not confirmed (probably chance)". This was most likely one of the jumps
described above, so the run does not fail. The console lists it under `Confirmation:`, and
`summary.md` and the HTML report show it in "What got slower" with ℹ.

You do not need to do anything. If the same endpoint is "not confirmed" in many runs in a row,
something may be wrong with it: report it to the team that owns the endpoint. See also
[A slowdown was not confirmed](troubleshooting.md#a-slowdown-was-not-confirmed).

## Why some endpoints detect only big slowdowns

An endpoint that is called rarely, or whose time varies a lot, has a wide usual range. A smaller
slowdown is lost in that noise. The package tells you how big a slowdown it can see for each
endpoint ("detects a slowdown of ×2.08 or more") and counts the endpoints that see only big ones:

```text
Checked: 10 endpoints: 7 compared with their usual time (2 detect only a slowdown of ×2 or more), …
```

What this means in practice, with the default preset `normal` (numbers from the campaign before
the release):

- an endpoint called 1–2 times per pass is watched only from about ×2.4–×3; a slowdown of ×2 was
  caught in about 1 of 4 tries;
- an endpoint called often, and a `test.step` block, caught a slowdown of ×2 in about 4 of 5 tries.

To make an endpoint more sensitive:

- call it more often in the measured tests;
- give the thresholds run more passes (`run.passes.thresholds`, for example 7);
- in a stable environment used only by your tests, use `thresholds.preset: 'strict'`.

Fast endpoints are a separate case. A slowdown must also add at least 50 ms, so an endpoint that
usually takes 10 ms is reported only from 60 ms, a slowdown of ×6. Its usual time says so
("detects a slowdown of +50 ms (×6) or more"), and the line above counts it apart: "(9 detect only
a slowdown of ×2 or more, 9 of them because they take 50 ms or less)". This is on purpose and
needs no action; such endpoints do not count towards `THRESHOLDS_LOW_SENSITIVITY`.

See also [An endpoint detects only big slowdowns](troubleshooting.md#an-endpoint-detects-only-big-slowdowns).

## When everything got slower

Sometimes the whole environment is slower: a busier CI machine, a slower day of the test
environment. Then almost every endpoint is a bit slower, and that is not the fault of your code. The
package compares all endpoints with their usual time and takes the typical change, for example
"other endpoints ×1.07". It raises every limit by that factor before it compares a single endpoint.
The console shows it on the line `Environment:`.

The factor needs at least 5 endpoints with a usual time (20 steps for the factor of the steps, so a
few long steps of an API suite do not count as the environment) and is never below ×1.00. From
×1.25 the run
warns with [`EVAL_ENVIRONMENT_SLOW`](troubleshooting.md#eval_environment_slow), shown as a banner
under the verdict, also when the run passed: the results of such a run say less, and the whole
application may have become slower. For example, every endpoint ×1.5 slower gave "endpoints ×1.38"
and a green run.

Endpoint limits are adjusted to the other endpoints, and step limits only to the other steps (in an
E2E suite a step is mostly the time of the page). So steps that wait for many requests can still be
reported as slower when every endpoint got slower: every endpoint ×1.3 slower gave the banner
"endpoints ×1.29" and a red run because of such steps. With the banner, a slowdown of the whole
application is then more likely than chance.

A limit of this method: when a change slows down the whole application, it looks the same as a slow
environment. See [Known limits](#known-limits). What to check:
[Everything got slower](troubleshooting.md#everything-got-slower).

## What an endpoint key is

The package groups calls into **endpoint keys**: the HTTP method and the path, with identifiers
replaced by placeholders. `GET /api/orders/123` and `GET /api/orders/456` both count as
`GET /api/orders/:id`; UUIDs become `:uuid`. Calls to another host get the host in the key, for
example `GET api/api/prices` with a label from `keys.origins`. GraphQL and tRPC calls can get one key
per operation with `keys.operations`. A `test.step` block is a **step** key named after its title,
for example `login › submit`.

When the URLs of your application change, the keys change too. The new keys have no usual time yet:
they are checked with the default limit until the next thresholds run
([All endpoints are new after a URL change](troubleshooting.md#all-endpoints-are-new-after-a-url-change)).

## Why thresholds come from CI, not your laptop

A laptop and a CI machine differ: processor, network, other programs, the number of Playwright
workers. The usual time measured on your laptop says nothing about the CI machine. Run the
thresholds run in CI, on the same machines and against the same environment as the measurement
runs, then commit the files from its artifacts. A measurement run uses the number of workers of
the thresholds run, so both put the same load on the backend.

**How many workers.** Perf runs use 1 worker for browser tests and up to the CPU core count for
API-only tests (run.apiOnly); measurement runs use the number of the thresholds run. Browser tests
always run on 1 worker: on a shared test environment, with 5 parallel browsers the package
typically detected only a slowdown of about ×2.6, with 1 worker one of about ×1.3. The price is
time: such a run takes about 3 times longer than on 5 workers, so measure a subset of tests. Tests
that never open a browser can declare `run: { apiOnly: true }` and run on the `workers` of your
Playwright config, at most as many as the machine has CPU cores. The thresholds file stores the
number, and the measurement run takes it from there.

## Why every pass repeats your whole test script

A pass is your whole test command, for example `npm run e2e:qa`, including the steps that prepare
data. The package does not repeat single tests. So a test that creates data without preparing it
first (a user that must not exist yet, an order with a fixed number) can fail in a confirmation pass
although it passed in the main pass. The run then warns with
[`TESTS_FAILED_IN_CONFIRMATION`](troubleshooting.md#tests_failed_in_confirmation). Make such tests
create unique data or clean up after themselves, or put the setup into the command that runs in
every pass. What to check:
[Tests fail only in a confirmation pass](troubleshooting.md#tests-fail-only-in-a-confirmation-pass)
and [Confirmation could not finish](troubleshooting.md#confirmation-could-not-finish-exit-code-3).

## How to read the result

The console summary at the end of a measurement run looks like this (a failed run):

```text
Checked: 10 endpoints: 7 compared with their usual time (2 detect only a slowdown of ×2 or more), 1 checked against its
  limits only, 1 new with the default limit 2000 ms, 1 not checked (too few responses).
Confirmation: 4 endpoints were slower than usual in the main pass → 2 confirmed in this run (3 of 3 passes), 2 not
  confirmed (probably chance).
Environment: other endpoints ×1.07 compared with the thresholds run (limits adjusted).

┌────┬──────────────────────────┬──────────────────────────────────────────────────────────────────────┬───────────────┐
│    │ endpoint                 │ what changed                                                         │ result        │
├────┼──────────────────────────┼──────────────────────────────────────────────────────────────────────┼───────────────┤
│ ❌ │ POST /api/orders         │ 80% of responses were 401 (16 of 20; was 0%, limit 5%)               │ fails the run │
│ ❌ │ GET /api/orders/:id      │ median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes); │ fails the run │
│    │                          │ other endpoints ×1.07                                                │               │
│ ⚠  │ POST /api/reports/export │ median: limit 2000 ms (manual) → 2150 ms (3 of 3 passes)             │ muted         │
└────┴──────────────────────────┴──────────────────────────────────────────────────────────────────────┴───────────────┘
  slowest: GET /api/orders/:id — 1240 ms in "orders › open order" (tests/orders.spec.ts:42)
Glossary: https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/performance-testing-101.md#glossary

╭────────────────────────────────────────────────────────────────────╮
│ ❌  FAILED  1 endpoint too slow, 1 endpoint with failing responses │
╰────────────────────────────────────────────────────────────────────╯
```

What each part says:

- **The verdict box**: `PASSED`, `PASSED WITH WARNINGS`, `FAILED` (exit code 2) or `ERROR` (exit
  code 3: the measurement itself did not work), with the reason.
- **`Checked:`** how many endpoints were compared with their usual time, how many only with a fixed
  limit, how many are new and how many had too few responses to check.
- **`Confirmation:`** how many endpoints were slower than usual in the main pass and what the
  confirmation passes decided.
- **`Environment:`** how much slower the whole environment was than in the thresholds run.
- **The table "what changed"**: one row per endpoint with a problem. Take this row apart:
  `median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes); other endpoints ×1.07`
  - `usually 200 ms`: the usual time from the thresholds run;
  - `limit 268 ms`: the highest median that still counts as usual in this run, with the
    environment factor already applied;
  - `→ 900 ms`: the median in this run;
  - `×4.5`: this run was 4.5 times the usual time;
  - `3 of 3 passes`: slower than usual in the main pass and in both confirmation passes;
  - `other endpoints ×1.07`: the environment factor of this run.
- **`slowest:`** the slowest single call of a failing endpoint and the test that made it.
- **`Next:`** under the box: what to do next, in one sentence.

In CI the same result is in `reports/pw-perf/summary.md`, which also goes to the GitHub job summary
(see [CI](ci.md#markdown-summary)).

The HTML report `reports/pw-perf/report.html` starts with the same verdict, the next step and the
lines `Checked:`, `Confirmation:` and `Environment:`. Below is the table "What got slower". This is
the `slow-endpoint` report of the [demo](https://meser6.github.io/playwright-performance-regression/slow-endpoint.html):
`GET /api/products` got slower in all 3 passes and fails the run, `GET /api/cart` was slower only in
the main pass and is not confirmed (probably chance):

![The verdict card of a failed run and the table "What got slower" with a confirmed and a not-confirmed row](img/report.png)

Click an endpoint to see its details:

- **How this was decided**: one line per pass and the result, for example
  `Main pass: median 900 ms, limit 268 ms (other endpoints ×1.07) → slower than usual`, then
  `Confirmation pass 1 of 2: …`, then `Result: confirmed in this run (3 of 3 passes)`;
- **Usual time**: the usual time, the noise and the smallest slowdown it detects;
- **Measurements** (collapsed): all numbers of the run, the slowest calls and the tests that made
  them.

The decision trail of the confirmed slowdown, slower than usual in every pass:

![How this was decided for GET /api/products: slower than usual in the main pass and in both confirmation passes, confirmed in this run (3 of 3 passes)](img/decision-trail-confirmed.png)

And of the one that was chance, back to usual in the first confirmation pass:

![How this was decided for GET /api/cart: slower than usual in the main pass, back to usual in confirmation pass 1 of 2, not confirmed (probably chance)](img/decision-trail-not-confirmed.png)

## What to do when the run fails

1. Read `Next:` at the end of the console or at the top of the report.
2. The slowdown is intended, for example a new feature does more work: derive the thresholds again
   (`PW_PERF_MODE=thresholds <your test command>` in CI) and commit the new files in the same pull
   request, so the reviewers see the change.
3. The slowdown is not intended: report it to the team that owns the endpoint, with a link to the
   HTML report. The run stays red until the code is fixed.
4. One endpoint is known to be unstable and someone is working on it: mute it in the thresholds file
   until a date. It is still measured, but it only warns:

   ```json
   "GET /api/search?q": {
     "baseline": { "...": "..." },
     "gate": "warn",
     "until": "2026-12-31",
     "note": "Search index rebuild, JIRA-1234"
   }
   ```

5. An endpoint has an agreed limit, for example an SLA of 800 ms: write it as `maxMedian` and lock
   the entry, so a thresholds run never changes it:

   ```json
   "POST /api/payments": {
     "locked": true,
     "maxMedian": 800,
     "note": "SLA from the payment provider"
   }
   ```

There are no commands to lock or mute: you edit the thresholds file and commit it like code. More in
[Thresholds](thresholds.md#muting-a-flaky-key), in
[The run is red](troubleshooting.md#the-run-is-red-exit-code-2) and, for every code, in
[Troubleshooting](troubleshooting.md#codes).

## Known limits

- A change that slows down the whole application looks the same as a slow environment: the
  environment factor raises every limit. The factor is shown on `Environment:`; from ×1.25 the
  package shows a warning under the verdict, but does not fail the run because of endpoints; steps
  that wait for many requests can still fail it
  ([`EVAL_ENVIRONMENT_SLOW`](troubleshooting.md#eval_environment_slow)).
- A slowdown smaller than the smallest detectable slowdown of an endpoint is not caught. Endpoints
  called 1–2 times per pass are watched only from about ×2.4–×3
  ([details](#why-some-endpoints-detect-only-big-slowdowns)).
- A problem in one part of the environment that lasts longer than the 3 passes of a run looks like a
  regression. That is why the result says "confirmed in this run", not "confirmed".
- An endpoint whose time varies a lot has a low sensitivity.
- A step whose time depends on the test data or on waiting in the test can fail with a confirmed
  slowdown although no endpoint got slower: the data are the same in every pass of a run
  ([Steps with more than one usual time](steps.md#steps-with-more-than-one-usual-time)).
- For an endpoint called 2–5 times per pass the first (cold) call stays in the median, because too
  few calls would be left without it.
- An E2E suite measured on 1 worker (browser tests) can give false alarms without any change of the
  application. A problem in one module, where endpoints or steps of one part of the application
  stay slower for longer than 3 passes, looks like a regression ("confirmed in this run (3 of 3
  passes)"). A single step can also be slower in the whole run than in the thresholds run (for
  example about ×1.3) without slower endpoints, and is then confirmed; the warning
  [`EVAL_STEP_OUTSIDE_REQUESTS`](troubleshooting.md#eval_step_outside_requests) and
  [Steps with more than one usual time](steps.md#steps-with-more-than-one-usual-time) help there. In
  our runs without any slowdown, a large E2E suite on 1 worker had an alarm on an untouched key in
  about 1 of 7 to 2 of 7 runs; an API suite had none. So the package does not promise a fixed
  share of false alarms for such a suite. Run it again; when the same endpoint or step comes back
  in the next runs, report it.

## Glossary

### Endpoint key

The name under which calls are grouped: the method and the path with identifiers replaced, for
example `GET /api/orders/:id`. The console calls it `endpoint`; a `test.step` block is a `step`.
See [What an endpoint key is](#what-an-endpoint-key-is).

### Usual time

"usually 200 ms": the middle of the pass medians of an endpoint in the thresholds run. The package
compares the median of each pass with it. See
[The usual time of an endpoint](#the-usual-time-of-an-endpoint).

### Noise

How much the median of an endpoint changes from pass to pass without any change in the code, shown
as "±3 %". More noise means a higher limit. See
[The usual time of an endpoint](#the-usual-time-of-an-endpoint).

### Limit

"limit 268 ms": the highest median at which an endpoint still counts as usual in this run. It comes
from the usual time, the noise and the environment factor. "×4.5" is the median of this run as a
multiple of the usual time.

### Smallest detectable slowdown

"detects a slowdown of ×1.16 or more": how much slower an endpoint must get before the package can
tell it from noise. "2 detect only a slowdown of ×2 or more" counts the endpoints that see only big
slowdowns. See [Why some endpoints detect only big slowdowns](#why-some-endpoints-detect-only-big-slowdowns).

### Other endpoints (environment)

"other endpoints ×1.07" on the line `Environment:`: the typical change of all endpoints compared
with the thresholds run. Every limit is raised by it. See
[When everything got slower](#when-everything-got-slower).

### Pass

One run of your whole test command. A measurement run has a main pass and up to 2 confirmation
passes ("main pass + 2 confirmation passes"); a thresholds run has 5 passes by default. See
[Why every pass repeats your whole test script](#why-every-pass-repeats-your-whole-test-script).

### Confirmation

Running the test command again when an endpoint was slower than usual in the main pass. "confirmed
in this run (3 of 3 passes)" means it was slower in every pass. The line `Confirmation:` sums it up.
See [Why a slowdown must repeat in 3 passes](#why-a-slowdown-must-repeat-in-3-passes).

### Not confirmed (probably chance)

Slower than usual in the main pass, "back to usual" in a confirmation pass. The run does not fail.
See [Why a run can pass with a suspicious endpoint](#why-a-run-can-pass-with-a-suspicious-endpoint).

### Could not be confirmed

A confirmation pass did not finish, so the package cannot say whether the slowdown repeats. The run
ends with the error [`EVAL_CONFIRMATION_INCOMPLETE`](troubleshooting.md#eval_confirmation_incomplete)
(exit code 3), or, when another endpoint is confirmed slower, fails with exit code 2 and this as a
warning.

### Decision trail

"How this was decided" in the details of an endpoint in the HTML report: one line per pass
(`Main pass: …`, `Confirmation pass 1 of 2: …`) and the line `Result: …`. See
[How to read the result](#how-to-read-the-result).

### Median and p95

The median is the typical time: half of the calls were faster, half slower. Only the median can make
the run fail. p95 is the time that 95 % of the calls did not exceed; the report shows it as
information. See [What this package checks](#what-this-package-checks).

### Sample and cold sample

A sample is one measured call, a "response" in the console. An endpoint with "too few responses" is
not checked. The first call of an endpoint in each pass is cold (the application has just started)
and is left out when at least 5 other calls remain. See [Known limits](#known-limits).

### Failing responses

"80% of responses were 401 (16 of 20; was 0%, limit 5%)": responses that are errors (5xx, failed
requests) or not successful (such as 401, 403, 404). The run fails only when the share is clearly
above the limit, not by chance. See [What this package checks](#what-this-package-checks).

### Preset

`thresholds.preset`: how sensitive the comparison is. `strict` catches smaller slowdowns but alarms
more often without a reason, `normal` is the default, `loose` gives the fewest false alarms. See
[Why some endpoints detect only big slowdowns](#why-some-endpoints-detect-only-big-slowdowns).

### Default limit

A new endpoint has no usual time yet, so it is checked with a fixed limit: "default limit 2000 ms"
for endpoints, 10 seconds for steps. The next thresholds run gives it a usual time. See
[What an endpoint key is](#what-an-endpoint-key-is).

### Manual limit and locked entry

"limit 2000 ms (manual)": a limit you wrote yourself as `maxMedian` in the thresholds file, for
example from an SLA. `locked` keeps a thresholds run from changing the entry. See
[What to do when the run fails](#what-to-do-when-the-run-fails).

### Muted entry

"muted": an entry with `gate`, `until` and `note`. Until that date the endpoint only warns. See
[What to do when the run fails](#what-to-do-when-the-run-fails).

### Workload context

"called 1 time per pass instead of 3": the tests called the endpoint much more or much less often
than in the thresholds run, so its times are harder to compare. Check whether the tests or the page
changed. See [Troubleshooting](troubleshooting.md#thresholds_workload_shift).

### Approximate usual time

"usually ≈500 ms": the thresholds file comes from version 1.x, which did not store the usual time.
The package estimates it from the old limit until you derive the thresholds again. Until then it
is for information only: an endpoint slower than its approximate usual time gets a row with
"information only", but the run does not fail because of it. See
[Upgrading](upgrading.md#from-1x-to-20).

### Thresholds run and measurement run

A thresholds run (`PW_PERF_MODE=thresholds <your test command>`) learns the usual time of every
endpoint and writes the thresholds files. A measurement run (`PW_PERF_MODE=test <your test command>`)
compares this run with them and can fail. See
[The usual time of an endpoint](#the-usual-time-of-an-endpoint).
