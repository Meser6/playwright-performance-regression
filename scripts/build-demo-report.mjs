#!/usr/bin/env node
// @ts-check
// Builds the demo pages for GitHub Pages (13-REQ-17, 13-REQ-29): a copy of examples/with-setup
// runs with the built package in the environment mode (PW_PERF_MODE=… playwright test, D-35)
// against the demo server of this repository (test/demo-server), started by the example's own
// webServer in every pass: first `thresholds` (5 passes), then two `test` runs evaluated with those
// thresholds:
// - slow-endpoint.html: one endpoint 300 ms slower in every pass (S-02), a slowdown confirmed in
//   3 of 3 passes, and another endpoint ×3 slower in the main pass only (the server reads
//   PW_PERF_PASS), a slowdown not confirmed (probably chance);
// - fast-failure.html: one endpoint answers 401 in a few ms and the shop page stops loading the
//   cart, so the nonSuccess rule fails and the cart shows a workload shift (D-55).
// The first call of one endpoint is slower in every pass (a cold start, measure.coldSamples).
// Both runs end with exitCode 2 in outcome.json. index.html links the two reports.
// The server settings of a run go to the server in the variable DEMO_CONTROL. Only data of this
// repository goes into the reports: the server listens on the example's default ports (3000 and
// 3001), and the temporary project directory in the run report is replaced by
// examples/with-setup before the HTML is rendered again with renderHtmlReport.
//
// --docs also runs the fast-failure case with checks.nonSuccess.enabled: false and writes the
// material of the documentation: the golden console cases test/golden/console/slow-endpoint.json
// and fast-failure*.json (then run `GOLDEN_UPDATE=1 pnpm vitest run test/unit/console`) and the
// screenshots in docs/img/: report.png of README (13-REQ-14 item 2), decision-trail-*.png of
// docs/performance-testing-101.md (13-REQ-36 item 10) and fast-failure-*.png of
// docs/thresholds.md#fast-failures-and-workload-changes (13-REQ-28).
//
// --images only takes the screenshots again, from the stored golden console cases: after a change of
// the report layout, without new runs, so the numbers stay those of the document.
//
// Usage: node scripts/build-demo-report.mjs --out <dir> [--passes <n>] [--docs]
//        node scripts/build-demo-report.mjs --images
// Needs `pnpm build`, the Chromium of the installed Playwright and free ports 3000 and 3001.
import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseRunReport } from '../src/core/schema/index.ts';
import { renderHtmlReport } from '../src/html/index.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Endpoints of the example with their median delay in ms. */
const DELAYS = {
  'GET /api/products': 120,
  'GET /api/cart': 80,
  'GET /api/cart/items': 90,
  'GET /api/prices': 60,
};
/** The slowed-down endpoint of the second run and the added delay (S-02). */
export const SLOW_ENDPOINT = 'GET /api/products';
const SLOWDOWN_MS = 300;
/** Slower ×3 in the main pass only: the not-confirmed row of slow-endpoint.html (13-REQ-29). */
export const CHANCE_ENDPOINT = 'GET /api/cart';
const CHANCE_FACTOR = 3;
/** Fast-failure run (13-REQ-29): the endpoint answers 401 after a few ms... */
export const FAILING_ENDPOINT = 'GET /api/products';
const FAILING_STATUS = 401;
const FAILING_MS = 8;
/** ...and the shop page stops loading the cart (a workload shift of GET /api/cart). */
const SKIPPED_CALL = '/api/cart';
/** Every run: the first call of this endpoint is slower (a cold start, 13-REQ-28 item 5). */
const COLD = { 'GET /api/prices': 400 };
/** Its key in the report: the API origin has the label "api" in the example's config. */
const COLD_KEY = 'GET api/api/prices';
/** The pages of the demo (13-REQ-29). */
export const DEMO_PAGES = ['index.html', 'slow-endpoint.html', 'fast-failure.html'];
/** The example's playwright.config.ts: BASE_URL default and the webServer ports. */
const BASE_URL = 'http://127.0.0.1:3000';
const API_URL = 'http://localhost:3001';

/**
 * @param {string} name
 * @param {string[]} args
 * @returns {string | undefined}
 */
function option(name, args) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string[]} names
 */
const withoutVariables = (env, names) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !names.includes(name)));

/** @param {string} text */
const escapeHtml = (text) =>
  text.replace(
    /[&<>"]/gu,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  );

/**
 * The landing page of the demo: one link and one sentence per report (13-REQ-29).
 * @param {string} version
 */
export function demoIndex(version) {
  const item = (
    /** @type {string} */ href,
    /** @type {string} */ title,
    /** @type {string} */ text,
  ) => `<li><a href="${href}">${escapeHtml(title)}</a><p>${escapeHtml(text)}</p></li>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>playwright-performance-regression demo</title>
<style>
:root { color-scheme: light dark; --fg: #1f2328; --bg: #ffffff; --muted: #59636e; --link: #0969da; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --bg: #0d1117; --muted: #9198a1; --link: #4493f8; } }
body { margin: 0 auto; max-width: 42rem; padding: 2rem 1rem; font: 16px/1.5 system-ui, sans-serif; color: var(--fg); background: var(--bg); }
a { color: var(--link); font-weight: 600; }
p { margin: 0.25rem 0 0; color: var(--muted); }
ul { padding: 0; list-style: none; }
li { margin: 1.5rem 0; }
</style>
</head>
<body>
<h1>playwright-performance-regression demo</h1>
<p>HTML reports of <code>examples/with-setup</code> measured against the demo server of the repository, version ${escapeHtml(version)}.</p>
<ul>
${item('slow-endpoint.html', 'Slow endpoint', 'One endpoint got 300 ms slower than in the thresholds run: the slowdown is confirmed in 3 of 3 passes and fails the run. Another endpoint was slower only in the main pass: not confirmed (probably chance), see how it was decided in its details.')}
${item('fast-failure.html', 'Fast failure', 'One endpoint answers 401 in a few milliseconds instead of 200 in 120 ms: it looks faster, its time is not checked, and the share of failing responses fails the run.')}
</ul>
<p><a href="https://github.com/Meser6/playwright-performance-regression">Source and documentation</a></p>
</body>
</html>
`;
}

/**
 * Builds the demo pages into `out` and returns the exitCode of the runs (outcome.json). With
 * `docs`, also writes the golden console cases and screenshots of the fast-failure section.
 * @param {{ out: string, passes?: number, docs?: boolean, log?: (line: string) => void }} options
 */
export async function buildDemoReport({ out, passes = 5, docs = false, log = () => {} }) {
  if (!existsSync(join(root, 'dist/reporter.js'))) {
    throw new Error('The demo report uses the built package: run "pnpm build" first.');
  }
  // The example's webServer reuses a server that already answers: it must be the demo server.
  for (const url of [`${BASE_URL}/page`, `${API_URL}/page`]) {
    const answered = await fetch(url).then(
      () => true,
      () => false,
    );
    if (answered) throw new Error(`${url} already answers: stop that server first.`);
  }
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'pw-perf-demo-')));
  try {
    // examples/with-setup with test/ two levels up, where its webServer command finds the server.
    const project = join(scratch, 'examples/with-setup');
    cpSync(join(root, 'examples/with-setup'), project, {
      recursive: true,
      filter: (path) => !/[\\/](node_modules|reports|test-results|\.auth)$/u.test(path),
    });
    const type = process.platform === 'win32' ? 'junction' : 'dir';
    symlinkSync(join(root, 'test'), join(scratch, 'test'), type);
    mkdirSync(join(project, 'node_modules/@playwright'), { recursive: true });
    symlinkSync(
      join(root, 'node_modules/@playwright/test'),
      join(project, 'node_modules/@playwright/test'),
      type,
    );
    symlinkSync(root, join(project, 'node_modules/playwright-performance-regression'), type);

    /** The server settings of the next run (DEMO_CONTROL, see test/demo-server/server.ts). */
    let control = '';
    /** @param {unknown} body */
    const setControl = (body) => {
      control = JSON.stringify(body);
    };
    const playwright = join(root, 'node_modules/@playwright/test/cli.js');
    const outcomeFile = join(project, 'reports/pw-perf/outcome.json');
    /**
     * `PW_PERF_MODE=<mode> playwright test --grep @perf`; status is the exitCode of outcome.json.
     * @param {'test' | 'thresholds'} mode
     * @param {string} name
     * @returns {Promise<{ status: number | null, output: string }>}
     */
    const run = (mode, name = mode) =>
      new Promise((done, fail) => {
        const child = spawn(process.execPath, [playwright, 'test', '--grep', '@perf'], {
          cwd: project,
          env: {
            // The example's defaults: its webServer starts the demo server in every pass.
            ...withoutVariables(process.env, ['BASE_URL', 'API_URL', 'PW_PERF_PASS']),
            CI: '',
            DEMO_CONTROL: control,
            PW_PERF_MODE: mode,
            // Only a thresholds run has a number of passes since 2.0 (D-61).
            ...(mode === 'thresholds' ? { PW_PERF_PASSES: String(passes) } : {}),
          },
        });
        let output = '';
        child.stdout.on('data', (chunk) => (output += String(chunk)));
        child.stderr.on('data', (chunk) => (output += String(chunk)));
        child.on('error', fail);
        child.on('close', () => {
          const status = existsSync(outcomeFile)
            ? JSON.parse(readFileSync(outcomeFile, 'utf8')).exitCode
            : null;
          log(`${name}: exitCode ${status}`);
          done({ status, output });
        });
      });

    const reportFile = join(project, 'reports/pw-perf/report.json');
    /** The run report with the project directory of the repository instead of the temporary one. */
    const runReport = () => {
      const report = JSON.parse(readFileSync(reportFile, 'utf8'));
      report.configDir = 'examples/with-setup';
      const parsed = parseRunReport(JSON.stringify(report), reportFile);
      if (!parsed.ok) {
        throw new Error(`The run report is invalid: ${JSON.stringify(parsed.issues)}`);
      }
      return parsed.value;
    };
    mkdirSync(out, { recursive: true });
    /**
     * @param {string} name
     * @param {import('../src/core/types/index.ts').RunReport} report
     */
    const writePage = (name, report) => {
      const file = join(out, name);
      writeFileSync(file, renderHtmlReport(report));
      const page = readFileSync(file, 'utf8');
      if (page.includes(scratch) || page.includes(tmpdir())) {
        throw new Error(`${file} contains a path of the temporary project`);
      }
      return file;
    };

    setControl({ delays: DELAYS, noise: { seed: 1, sigma: 0.15 }, cold: COLD });
    const thresholds = await run('thresholds');
    if (thresholds.status !== 0) {
      throw new Error(`The thresholds run failed:\n${thresholds.output}`);
    }

    const slow = { ...DELAYS, [SLOW_ENDPOINT]: DELAYS[SLOW_ENDPOINT] + SLOWDOWN_MS };
    setControl({
      delays: slow,
      noise: { seed: 11, sigma: 0.15 },
      cold: COLD,
      mainPass: { [CHANCE_ENDPOINT]: CHANCE_FACTOR },
    });
    const test = await run('test', 'slow-endpoint');
    const slowReport = runReport();
    /** @param {string} key */
    const medianStatus = (key) =>
      slowReport.endpoints[key]?.evaluation.checks.find((c) => c.rule === 'median')?.confirmation
        .status;
    if (
      test.status !== 2 ||
      medianStatus(SLOW_ENDPOINT) !== 'confirmed' ||
      medianStatus(CHANCE_ENDPOINT) !== 'not-confirmed'
    ) {
      throw new Error(
        `The test run should fail on ${SLOW_ENDPOINT} (median confirmed, exitCode 2) with ${CHANCE_ENDPOINT} not confirmed; got ${test.status}, ${medianStatus(SLOW_ENDPOINT)}, ${medianStatus(CHANCE_ENDPOINT)}:\n${test.output}`,
      );
    }
    const slowPage = writePage('slow-endpoint.html', slowReport);

    const failing = {
      delays: { ...DELAYS, [FAILING_ENDPOINT]: FAILING_MS },
      noise: { seed: 3, sigma: 0.15 },
      statuses: { [FAILING_ENDPOINT]: FAILING_STATUS },
      appSkip: [SKIPPED_CALL],
      cold: COLD,
    };
    setControl(failing);
    const fast = await run('test', 'fast-failure');
    const fastReport = runReport();
    const failingKey = fastReport.endpoints[FAILING_ENDPOINT];
    const nonSuccess = failingKey?.evaluation.checks.find((c) => c.rule === 'nonSuccess');
    // nonSuccess judges the main pass only, with at least 5 responses (09-REQ-54, 13-REQ-28).
    const mainPassResponses = nonSuccess !== undefined && 'n' in nonSuccess ? nonSuccess.n : 0;
    if (fast.status !== 2 || nonSuccess?.passed !== false || mainPassResponses < 5) {
      throw new Error(
        `The fast-failure run should fail on ${FAILING_ENDPOINT} by the nonSuccess rule (exitCode 2) with at least 5 responses in the main pass (got ${mainPassResponses}):\n${fast.output}`,
      );
    }
    const fastPage = writePage('fast-failure.html', fastReport);
    writeFileSync(join(out, 'index.html'), demoIndex(fastReport.tool.version));

    /** @type {number | null} */
    let ruleOff = null;
    if (docs) {
      /**
       * @param {string} name
       * @param {import('../src/core/types/index.ts').RunReport} report
       * @param {string} [what]
       */
      const golden = (name, report, what = 'the fast-failure demo run (13-REQ-28') =>
        writeFileSync(
          join(root, 'test/golden/console', `${name}.json`),
          `${JSON.stringify({ name: `${name}: ${what}, generated by scripts/build-demo-report.mjs --docs)`, input: report }, null, 2)}\n`,
        );
      golden('slow-endpoint', slowReport, 'the slow-endpoint demo run (13-REQ-29');
      golden('fast-failure', fastReport);
      // The same case without the nonSuccess rule: the gate of 1.0.x.
      const configFile = join(project, 'pw-perf.config.ts');
      writeFileSync(
        configFile,
        readFileSync(configFile, 'utf8').replace(
          "  thresholds: { preset: 'normal' },",
          "  thresholds: { preset: 'normal' },\n  checks: { nonSuccess: { enabled: false } },",
        ),
      );
      setControl(failing);
      const off = await run('test', 'fast-failure, nonSuccess off');
      ruleOff = off.status;
      if (off.status !== 0) {
        throw new Error(`The run without the nonSuccess rule should pass:\n${off.output}`);
      }
      const offReport = runReport();
      golden('fast-failure-rule-off', offReport);
      const offPage = writePage('fast-failure-rule-off.html', offReport);
      await screenshots({ slowPage, fastPage, offPage, dir: join(root, 'docs/img') });
      rmSync(offPage);
    }
    return {
      thresholds: thresholds.status,
      test: test.status,
      fastFailure: fast.status,
      ruleOff,
      output: test.output,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** README screenshot of the report: the verdict card and "What got slower" (13-REQ-14 item 2). */
export const README_IMAGE = 'docs/img/report.png';
/** Decision trails of slow-endpoint.html on docs/performance-testing-101.md (13-REQ-36 item 10). */
export const TRAIL_IMAGES = {
  [SLOW_ENDPOINT]: 'docs/img/decision-trail-confirmed.png',
  [CHANCE_ENDPOINT]: 'docs/img/decision-trail-not-confirmed.png',
};

/**
 * Screenshots of the report in README.md (13-REQ-14), docs/performance-testing-101.md
 * (13-REQ-36) and docs/thresholds.md (13-REQ-28); light theme, window 1280 px wide.
 * @param {{ slowPage: string, fastPage: string, offPage: string, dir: string }} options
 */
async function screenshots({ slowPage, fastPage, offPage, dir }) {
  const { chromium } = await import('@playwright/test');
  mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: 'light',
      // No fading in of the key dialog in the screenshots.
      reducedMotion: 'reduce',
    });
    /** @param {string} file @param {string} hash */
    const open = async (file, hash) => {
      await page.goto(`${pathToFileURL(file).href}${hash}`);
      await page.waitForLoadState('load');
    };
    /** @param {string} key */
    const keyHash = (key) => `#key=api:${encodeURIComponent(key)}`;
    /** One part of "Measurements" of the open key dialog by its heading. @param {string} title */
    const part = async (title) => {
      const details = page.locator('#key-dialog details.more');
      if ((await details.getAttribute('open')) === null) await details.locator('summary').click();
      return details.locator('.ds').filter({ has: page.locator('h3', { hasText: title }) });
    };
    /**
     * The page from the top of one element to the bottom of another, with a margin.
     * @param {import('@playwright/test').Locator} from
     * @param {import('@playwright/test').Locator} to
     * @param {string} path
     * @param {boolean} [fullPage] the page is not scrolled: coordinates of the whole page
     * @param {number} [margin] around the parts, except below (always 16 px)
     */
    const between = async (from, to, path, fullPage = false, margin = 16) => {
      const top = await from.boundingBox();
      const bottom = await to.boundingBox();
      if (top === null || bottom === null)
        throw new Error(`${path}: the report part is not visible`);
      const x = Math.max(0, Math.min(top.x, bottom.x) - margin);
      const y = Math.max(0, top.y - margin);
      const right = Math.max(top.x + top.width, bottom.x + bottom.width) + margin;
      await page.screenshot({
        path,
        fullPage,
        clip: { x, y, width: right - x, height: bottom.y + bottom.height + 16 - y },
      });
    };

    await open(slowPage, '');
    await between(
      page.locator('section.hero'),
      page.locator('section[aria-labelledby="slow-h"]'),
      join(dir, 'report.png'),
      true,
    );
    for (const [key, image] of Object.entries(TRAIL_IMAGES)) {
      await open(slowPage, keyHash(key));
      const dialog = page.locator('#key-dialog');
      await dialog.locator('.ds').first().waitFor();
      await between(
        dialog,
        dialog
          .locator('.ds')
          .filter({ has: page.locator('h3', { hasText: 'How this was decided' }) }),
        join(dir, image.slice('docs/img/'.length)),
        false,
        0,
      );
    }

    await open(offPage, '#tab=endpoints');
    await page
      .locator('table.keys > tbody')
      .filter({ has: page.locator('.fk', { hasText: FAILING_ENDPOINT }) })
      .locator('tr')
      .first()
      .screenshot({ path: join(dir, 'fast-failure-rule-off.png') });
    await open(fastPage, keyHash(FAILING_ENDPOINT));
    await (await part('Checks')).screenshot({ path: join(dir, 'fast-failure-checks.png') });
    await (
      await part('Unsuccessful responses')
    ).screenshot({
      path: join(dir, 'fast-failure-unsuccessful.png'),
    });
    await open(fastPage, keyHash('GET /api/cart'));
    await (
      await part('Compared with the thresholds run')
    ).screenshot({
      path: join(dir, 'fast-failure-workload.png'),
    });
    await open(fastPage, keyHash(COLD_KEY));
    await (await part('Cold vs warm')).screenshot({ path: join(dir, 'fast-failure-cold.png') });
  } finally {
    await browser.close();
  }
}

/** The screenshots of docs/img/ from the stored golden console cases of the same runs. */
async function imagesFromGoldens() {
  const scratch = mkdtempSync(join(tmpdir(), 'pw-perf-images-'));
  try {
    /** @param {string} name */
    const page = (name) => {
      const golden = join(root, 'test/golden/console', `${name}.json`);
      const parsed = parseRunReport(
        JSON.stringify(JSON.parse(readFileSync(golden, 'utf8')).input),
        golden,
      );
      if (!parsed.ok) throw new Error(`${golden} is invalid: ${JSON.stringify(parsed.issues)}`);
      const file = join(scratch, `${name}.html`);
      writeFileSync(file, renderHtmlReport(parsed.value));
      return file;
    };
    await screenshots({
      slowPage: page('slow-endpoint'),
      fastPage: page('fast-failure'),
      offPage: page('fast-failure-rule-off'),
      dir: join(root, 'docs/img'),
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--images')) {
    await imagesFromGoldens();
    console.log('Screenshots written to docs/img.');
    process.exit(0);
  }
  const out = option('--out', args);
  if (out === undefined) {
    console.error('Usage: node scripts/build-demo-report.mjs --out <dir> [--passes <n>] [--docs]');
    process.exit(2);
  }
  const passes = Number(option('--passes', args) ?? 5);
  try {
    const docs = args.includes('--docs');
    await buildDemoReport({ out: resolve(out), passes, docs, log: (line) => console.log(line) });
    console.log(`Demo pages written to ${resolve(out)}: ${DEMO_PAGES.join(', ')}.`);
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
