# Example: with setup

A project closer to a real suite:

- a `setup` project that logs in once and saves the session, and a teardown project; both run
  once and are not measured;
- its own `tests/fixtures.ts` with a page object, wrapped in `withPerfFixtures()`;
- `pw-perf.config.ts` with an origin label for the API, an extra exclude and the sensitivity
  preset; the `test.step` blocks are measured by default;
- only tests tagged `@perf` are measured (the `test:perf` script runs `playwright test --grep @perf`).

The tests run against the demo app of this repository, which Playwright starts on ports 3000 and 3001
in every pass. The demo reports of the repository (`scripts/build-demo-report.mjs`) come from this
project.

```sh
# in the repository root, once: build the package
pnpm install && pnpm build

cd examples/with-setup
npm install
npx playwright install chromium

PW_PERF_MODE=thresholds npm run test:perf   # writes pw-perf-thresholds.json and pw-perf-thresholds.steps.json
PW_PERF_MODE=test npm run test:perf
```

Endpoint keys of the API origin carry it after the method (for example `GET api/api/prices`); keys of the
page origin have no label. The `test.step` in the page object of `tests/fixtures.ts` gives the step
key `open shop`.
