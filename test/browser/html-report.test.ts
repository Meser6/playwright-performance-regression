// The HTML report in real Chromium (11, chapter 15): network, JavaScript off, XSS, tabs, the key dialog,
// deep links, sorting and filters, download, print, dark theme, 360 px and accessibility
// (axe-core). The page is served from a routed origin, so every request it makes is seen. No
// timing assertions here: the time limits are checked in test/perf/html.test.ts (12-D-05).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium, expect as pw } from '@playwright/test';
import type { Browser, BrowserContextOptions, Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { RunReport } from '../../src/core/types/index.ts';
import { slowerRows } from '../../src/core/describe/index.ts';
import { renderHtmlReport, toHtmlReportData } from '../../src/html/index.ts';
import { defaultOrder } from '../../src/html/render.ts';
import {
  consoleCase,
  fullRun,
  largeReport,
  longNamesRun,
  markupCase,
  referenceReport,
  stepsRun,
} from '../unit/html/fixtures.ts';

const URL = 'http://report.test/report.html';
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const TABS = ['overview', 'endpoints', 'tests', 'warnings', 'run'];

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

interface Opened {
  page: Page;
  requests: string[];
  console: string[];
  dialogs: string[];
}

async function open(
  report: RunReport,
  options: BrowserContextOptions = {},
  hash = '',
  html = renderHtmlReport(report),
): Promise<Opened> {
  const context = await browser.newContext({ acceptDownloads: true, ...options });
  const requests: string[] = [];
  await context.route('**/*', async (route) => {
    requests.push(route.request().url());
    if (route.request().url() === URL) {
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    } else {
      await route.abort();
    }
  });
  const p = await context.newPage();
  const consoleMessages: string[] = [];
  const dialogs: string[] = [];
  p.on('console', (m) => consoleMessages.push(`${m.type()}: ${m.text()}`));
  p.on('pageerror', (e) => consoleMessages.push(`pageerror: ${e.message}`));
  p.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  await p.goto(URL + hash);
  return { page: p, requests, console: consoleMessages, dialogs };
}

/** Keys of the visible rows of a key table, in their order. */
async function rowKeys(page: Page, kind: 'api'): Promise<string[]> {
  return page
    .locator(`#table-${kind} > tbody`)
    .evaluateAll((bodies) =>
      bodies
        .filter((b) => !b.hasAttribute('hidden'))
        .map((b) => b.querySelector('.fk')?.textContent ?? ''),
    );
}

async function openAllDetails(page: Page): Promise<void> {
  await page.evaluate(
    'for (const d of document.querySelectorAll("details")) d.setAttribute("open", "")',
  );
}

async function axe(page: Page): Promise<string[]> {
  await page.evaluate(AXE);
  return (await page.evaluate(
    `axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })
      .then((r) => r.violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')))`,
  )) as string[];
}

const dialog = (page: Page) => page.locator('#key-dialog');
const title = (page: Page) => page.locator('#dlg-title');

describe('HTML report in Chromium', { timeout: 120_000 }, () => {
  test('11-AC-01 the page makes no request besides the file itself', async () => {
    const { page, requests, console } = await open(markupCase());
    await page.getByRole('button', { name: /Download JSON/u }).click();
    await page.getByRole('tab', { name: /Endpoints/u }).click();
    await page.getByRole('button', { name: 'Median' }).first().click();
    await page.locator('#table-api a[href^="#key-"]').first().click();
    await page.waitForTimeout(200);
    expect(requests).toEqual([URL]);
    expect(console).toEqual([]);
    await page.context().close();
  });

  test('11-AC-06 11-AC-31 markup in keys, titles and the address is text: no script, no CSP violation', async () => {
    const report = referenceReport(10);
    const evil = '<img src=x onerror=alert(1)>';
    const breakdown = report.testBreakdown;
    if (breakdown === null) throw new Error('fixture');
    const [key, agg] = Object.entries(report.endpoints)[0] as [
      string,
      RunReport['endpoints'][string],
    ];
    report.endpoints = Object.fromEntries(
      Object.entries(report.endpoints).filter(([k]) => k !== key),
    );
    report.endpoints[`GET /api/${evil}`] = agg;
    const t = breakdown.tests[0] as (typeof breakdown.tests)[number];
    t.title = '</script><script>alert(1)</script>';
    t.topKeys[0] = { ...(t.topKeys[0] as (typeof t.topKeys)[number]), key: `GET /api/${evil}` };
    const w = breakdown.waterfalls[0] as (typeof breakdown.waterfalls)[number];
    w.test.title = evil;
    w.requests[0] = { ...(w.requests[0] as (typeof w.requests)[number]), key: `GET /api/${evil}` };
    for (const r of [markupCase(), report]) {
      for (const hash of ['', '#key=api:%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E', '#tab=tests']) {
        const { page, console, dialogs } = await open(r, {}, hash);
        await openAllDetails(page);
        for (const tab of TABS) {
          const link = page.locator(`[data-tab="${tab}"]`);
          if ((await link.count()) > 0) await link.click();
        }
        await pw(page.locator('main img')).toHaveCount(0);
        await pw(page.locator('script')).toHaveCount(2);
        await page.waitForTimeout(100);
        expect(dialogs).toEqual([]);
        expect(console.filter((m) => /Content Security Policy|pageerror/u.test(m))).toEqual([]);
        await page.context().close();
      }
    }
    const markup = await open(markupCase(), {}, '#tab=endpoints');
    await pw(
      markup.page.locator('#table-api a', { hasText: 'GET /api/<img src=x onerror=alert(1)>' }),
    ).toHaveCount(1);
    await markup.page.getByRole('tab', { name: /Run & config/u }).click();
    await pw(markup.page.getByText('javascript:alert(1)')).toBeVisible();
    await pw(markup.page.locator('a[href^="javascript"]')).toHaveCount(0);
    await markup.page.context().close();

    const https = fullRun();
    https.ci = {
      provider: 'github',
      commit: 'abc',
      branch: 'main',
      buildUrl: 'https://ci.example/1',
    };
    const opened = await open(https, {}, '#tab=run');
    const link = opened.page.getByRole('link', { name: 'https://ci.example/1' });
    await pw(link).toHaveAttribute('href', 'https://ci.example/1');
    await pw(link).toHaveAttribute('rel', 'noopener noreferrer');
    await opened.page.context().close();
  });

  test('11-AC-07 11-AC-15 without JavaScript: all panels in order, anchors, details with histograms, no JS-only controls', async () => {
    const report = fullRun();
    const { page } = await open(report, { javaScriptEnabled: false });
    await pw(page.getByRole('heading', { name: 'FAILED' })).toBeVisible();
    for (const tab of TABS) {
      await pw(page.locator(`#tab-${tab}`)).toBeVisible();
      await pw(page.locator(`.tabs a[href="#tab-${tab}"]`)).toBeVisible();
    }
    await pw(page.locator('.vmeta')).toContainText(
      'Tests: passed (3 test runs) · Performance: failed',
    );
    const data = toHtmlReportData(report);
    expect(await rowKeys(page, 'api')).toEqual(
      defaultOrder(
        data.endpoints,
        slowerRows(report).map((r) => r.key),
      ),
    );
    await pw(page.locator('#table-api details[id]')).toHaveCount(
      Object.keys(report.endpoints).length,
    );
    const timed = page.locator('#table-api > tbody').nth(1);
    await timed.locator('summary').first().click();
    await timed.locator('details.more > summary').click();
    await pw(timed.getByRole('table', { name: 'Checks' })).toBeVisible();
    await pw(timed.locator('svg.hist')).toBeVisible();
    await pw(page.locator('#table-tests')).toBeVisible();
    await pw(page.locator('svg.wf')).toBeVisible();
    for (const selector of [
      '.toolbar',
      '#download',
      '[data-copy]',
      '#key-dialog',
      '[data-kinds]',
    ]) {
      await pw(page.locator(selector).first()).toBeHidden();
    }
    await page.context().close();
  });

  test('11-AC-14 tabs: one panel; arrows, Home and End; #tab= links; counts; no Custom tab', async () => {
    const { page } = await open(fullRun());
    const visible = async () =>
      page
        .locator('[data-panel]')
        .evaluateAll((ps) =>
          ps.filter((p) => !p.hasAttribute('hidden')).map((p) => p.getAttribute('data-panel')),
        );
    expect(await visible()).toEqual(['overview']);
    await pw(page.getByRole('tablist')).toBeVisible();
    await pw(page.getByRole('tab', { name: 'Endpoints 2' })).toBeVisible();
    await pw(page.getByRole('tab', { name: 'Warnings 0' })).toBeVisible();
    await page.getByRole('tab', { name: 'Overview' }).focus();
    await page.keyboard.press('ArrowRight');
    expect(await visible()).toEqual(['endpoints']);
    await pw(page.getByRole('tab', { name: /Endpoints/u })).toBeFocused();
    expect(page.url()).toBe(`${URL}#tab=endpoints`);
    await page.keyboard.press('End');
    expect(await visible()).toEqual(['run']);
    await page.keyboard.press('Home');
    expect(await visible()).toEqual(['overview']);
    await page.keyboard.press('ArrowLeft');
    expect(await visible()).toEqual(['run']);
    await pw(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'false');
    await page.context().close();

    const tests = await open(fullRun(), {}, '#tab=tests');
    await pw(tests.page.locator('#tab-tests')).toBeVisible();
    await pw(tests.page.locator('#tab-overview')).toBeHidden();
    await tests.page.context().close();

    const plain = await open(fullRun());
    await pw(plain.page.locator('[data-tab="custom"]')).toHaveCount(0);
    await pw(plain.page.locator('[data-tab="api-requests"]')).toHaveCount(0);
    await plain.page.context().close();
  });

  test('11-AC-16 dialog: open from table, ranking, What got slower and Tests; focus, #key= link, Esc, deep links', async () => {
    const report = fullRun();
    const { page } = await open(report);
    // From "What got slower" in Overview; the tab under the dialog does not change.
    const fromList = page.locator('section[aria-labelledby="slow-h"] a[href^="#key-"]').first();
    await fromList.click();
    await pw(dialog(page)).toBeVisible();
    expect(await dialog(page).evaluate((d) => d.matches(':modal'))).toBe(true);
    await pw(title(page)).toBeFocused();
    await pw(title(page)).toHaveText('POST /api/orders');
    await pw(page.locator('#dlg-pos')).toHaveText('Endpoint 1 of 2');
    await pw(page.locator('#tab-overview')).toBeVisible();
    // The page under the dialog does not scroll; Tab stays in the dialog.
    await pw(page.locator('html')).toHaveClass(/modal-open/u);
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      // The browser keeps the focus in the modal dialog (or in its own UI, then on <body>).
      expect(
        await page.evaluate(
          'document.activeElement === document.body || document.activeElement.closest("#key-dialog") !== null',
        ),
      ).toBe(true);
    }
    expect(page.url()).toBe(`${URL}#key=api:${encodeURIComponent('POST /api/orders')}`);
    // "Measurements" stay collapsed in the dialog (11-AC-51).
    await pw(dialog(page).getByRole('table', { name: 'Checks' })).toBeHidden();
    await dialog(page).locator('details.more > summary').click();
    await pw(dialog(page).getByRole('table', { name: 'Checks' })).toBeVisible();
    await page.keyboard.press('Escape');
    await pw(dialog(page)).toBeHidden();
    await pw(fromList).toBeFocused();
    // The block went back to its row.
    await pw(page.locator('#table-api details .kd')).toHaveCount(2);
    // From a ranking, the table and the Tests tab.
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.locator('#tab-overview details.more > summary').click();
    await page.locator('ol[data-rank="called"] a').first().click();
    await pw(title(page)).toHaveText('GET /api/tickets/:id');
    // A click on the backdrop closes the dialog too.
    await page.mouse.click(5, 5);
    await pw(dialog(page)).toBeHidden();
    await pw(page).toHaveURL(`${URL}#tab=overview`);
    await pw(page.locator('#tab-overview')).toBeVisible();
    await page.getByRole('tab', { name: /Endpoints/u }).click();
    await page.locator('#table-api a[href^="#key-"]').first().click();
    await pw(title(page)).toHaveText('POST /api/orders');
    await pw(page.locator('#table-api > tbody').first().locator('tr').first()).toHaveClass(
      /\bsel\b/u,
    );
    await page.getByRole('button', { name: 'Next key' }).click();
    await pw(title(page)).toHaveText('GET /api/tickets/:id');
    // The last row: Next key is disabled.
    await pw(page.getByRole('button', { name: 'Next key' })).toBeDisabled();
    await page.getByRole('button', { name: 'Close' }).click();
    await pw(page.locator('#table-api details .kd')).toHaveCount(2);
    // A click on a row (not on the link) opens it as well.
    await page.locator('#table-api > tbody').nth(1).locator('td').nth(3).click();
    await pw(title(page)).toHaveText('GET /api/tickets/:id');
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: /Tests/u }).click();
    await page.locator('#table-tests a[href^="#key-"]').first().click();
    await pw(dialog(page)).toBeVisible();
    await pw(page.locator('#tab-tests')).toBeVisible();
    await page.keyboard.press('Escape');

    // Size: 960 px wide and centred at 1280 px, the whole screen at 360 px.
    for (const [width, expected] of [
      [1280, 960],
      [360, 360],
    ] as const) {
      const sized = await open(fullRun(), { viewport: { width, height: 800 } }, '#key-api-1');
      const box = await dialog(sized.page).boundingBox();
      expect(Math.round(box?.width ?? 0)).toBe(expected);
      expect(Math.round(box?.x ?? -1)).toBe((width - expected) / 2);
      await sized.page.context().close();
    }
    await page.context().close();

    // Next key walks only over the visible rows of a filtered table.
    const big = await open(largeReport(30, 10), {}, '#tab=endpoints');
    const tools = big.page.locator('[data-for="table-api"]');
    await tools.getByRole('button', { name: 'Passed' }).click();
    const passing = await rowKeys(big.page, 'api');
    await big.page.locator('#table-api > tbody:visible a[href^="#key-"]').first().click();
    await big.page.getByRole('button', { name: 'Next key' }).click();
    await pw(title(big.page)).toHaveText(passing[1] ?? '');
    await big.page.context().close();

    // Deep links when the page opens.
    const known = await open(fullRun(), {}, '#key=api:GET%20%2Fapi%2Ftickets%2F%3Aid');
    await pw(title(known.page)).toHaveText('GET /api/tickets/:id');
    await known.page.context().close();
    // Links of the removed custom kind open the overview (D-32).
    const removed = await open(fullRun(), {}, '#key=custom:checkout%3Aload-cart');
    await pw(removed.page.locator('#tab-overview')).toBeVisible();
    await removed.page.context().close();
    const unknown = await open(fullRun(), {}, '#key=api:GET%20%2Fnope');
    await pw(unknown.page.locator('#tab-overview')).toBeVisible();
    await pw(unknown.page.getByRole('status').first()).toHaveText('Key not found in this report');
    await pw(dialog(unknown.page)).toBeHidden();
    // Without the script the same anchor scrolls to the details block of the row (browsers that
    // do not expand it on fragment navigation leave it for the user to expand).
    const plain = await open(fullRun(), { javaScriptEnabled: false }, '#key-api-1');
    await pw(plain.page.locator('#key-api-1')).toBeInViewport();
    await plain.page.context().close();
    // A deep link opens the dialog over the tab of the key's kind.
    const step = await open(stepsRun(), {}, '#key=step:login%20%E2%80%BA%20submit');
    await pw(step.page.locator('#tab-steps')).toBeVisible();
    await pw(dialog(step.page)).toBeVisible();
    await step.page.context().close();
    await unknown.page.context().close();
    const anchor = await open(fullRun(), {}, '#key-api-1');
    await pw(title(anchor.page)).toHaveText('POST /api/orders');
    await anchor.page.context().close();
  });

  test('11-AC-32 Steps tab: Defined at, count, ranking switch, deep link and markup in a title', async () => {
    const {
      page,
      dialogs,
      console: messages,
    } = await open(stepsRun(), {}, '#key=step:login%20%E2%80%BA%20submit');
    await pw(dialog(page)).toBeVisible();
    await pw(title(page)).toHaveText('login \u203a submit');
    await pw(dialog(page)).toContainText('pages/login.page.ts:12');
    await page.keyboard.press('Escape');
    await pw(page.locator('#tab-steps-link')).toContainText('Steps 2');
    await page.locator('#tab-steps-link').click();
    await pw(page.locator('#table-step > thead')).toContainText('Defined at');
    await pw(page.locator('#table-step')).toContainText('pages/login.page.ts:30');
    await pw(page.locator('#table-step')).toContainText('<img src=x onerror=alert(1)>');
    expect(dialogs).toEqual([]);
    expect(messages.filter((m) => /pageerror/u.test(m))).toEqual([]);
    await page.locator('#tab-overview-link').click();
    await pw(page.locator('[data-kinds] [data-k="step"]')).toHaveCount(1);
    const plain = await open(fullRun());
    await pw(plain.page.locator('#tab-steps-link')).toHaveCount(0);
    await pw(plain.page.locator('[data-kinds]')).toHaveCount(0);
  });

  test('11-AC-17 filters: result chips are or-ed, groups and text and-ed; counter; reset; ranking kinds', async () => {
    const report = largeReport(160, 10);
    const { page } = await open(report, {}, '#tab=endpoints');
    const tools = page.locator('[data-for="table-api"]');
    const count = tools.getByRole('status');
    const data = toHtmlReportData(report);
    const groupOf = (key: string): number => {
      const ev = data.endpoints[key]?.evaluation;
      if (ev?.result === 'fail') return ev.checks.some((c) => c.blocking) ? 0 : 1;
      return ev?.result === 'pass' ? 3 : 4;
    };
    const keys = Object.keys(data.endpoints);
    await pw(count).toHaveText(`showing ${keys.length} of ${keys.length}`);
    await tools.getByRole('button', { name: 'Fails the run' }).click();
    await tools.getByRole('button', { name: 'Passed' }).click();
    const either = keys.filter((k) => [0, 3].includes(groupOf(k)));
    expect((await rowKeys(page, 'api')).sort()).toEqual(either.sort());
    await pw(count).toHaveText(`showing ${either.length} of ${keys.length}`);
    await tools.getByRole('button', { name: 'default' }).click();
    const defaults = either.filter(
      (k) => data.endpoints[k]?.evaluation.thresholdSource === 'default',
    );
    expect((await rowKeys(page, 'api')).sort()).toEqual(defaults.sort());
    await tools.getByRole('searchbox').fill('RESOURCE-001');
    const text = defaults.filter((k) => k.toLowerCase().includes('resource-001'));
    expect((await rowKeys(page, 'api')).sort()).toEqual(text.sort());
    await pw(count).toHaveText(`showing ${text.length} of ${keys.length}`);
    await tools.locator('.toolbar').getByRole('button', { name: 'Reset' }).click();
    await pw(count).toHaveText(`showing ${keys.length} of ${keys.length}`);
    // "All N in the Endpoints table" sets the three chips of slower keys (11-AC-48).
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByRole('link', { name: / in the Endpoints table →/u }).click();
    for (const name of ['Fails the run', 'Slower, does not fail', 'Not confirmed']) {
      await pw(tools.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    }
    const slower = keys.filter((k) => groupOf(k) <= 1);
    expect(slower.length).toBeGreaterThan(0);
    expect((await rowKeys(page, 'api')).sort()).toEqual(slower.sort());
    await page.context().close();
  });

  test('11-AC-17 Not confirmed shows the keys with an information row; muted keys from the verdict card', async () => {
    const report = consoleCase('failed-run');
    const { page } = await open(report);
    const unconfirmed = await page
      .locator('section[aria-labelledby="slow-h"] tr.unconfirmed .kl')
      .allTextContents();
    expect(unconfirmed).toHaveLength(2);
    await page.getByRole('tab', { name: /Endpoints/u }).click();
    const tools = page.locator('[data-for="table-api"]');
    await tools.getByRole('button', { name: 'Not confirmed' }).click();
    expect(await rowKeys(page, 'api')).toEqual(unconfirmed.map((t) => t.trim()));
    await page.context().close();
  });

  test('11-REQ-29 a code of "Information" opens its entry in the Warnings tab', async () => {
    const { page } = await open(consoleCase('failed-run'));
    await page.getByRole('link', { name: 'EVAL_NOT_CONFIRMED' }).click();
    await pw(page.locator('#tab-warnings')).toBeVisible();
    const entry = page.locator('#tab-warnings li', { hasText: 'EVAL_NOT_CONFIRMED' });
    await pw(entry).toBeVisible();
    await pw(entry).toBeFocused();
    await page.context().close();
  });

  test('11-REQ-12 11-AC-23 sorting key and Tests tables by a header, reversed by a second click', async () => {
    const report = largeReport(20, 10);
    const { page } = await open(report, {}, '#tab=endpoints');
    const header = page.locator('#table-api th[data-sort="median"]');
    const p95 = page.locator('#table-api th[data-sort="percentile"]');
    const value = (key: string) => report.endpoints[key]?.stats?.percentiles['p95'] ?? -1;
    await p95.getByRole('button').click();
    await pw(p95).toHaveAttribute('aria-sort', 'descending');
    let keys = await rowKeys(page, 'api');
    expect(keys.filter((k) => value(k) >= 0).map(value)).toEqual(
      keys
        .filter((k) => value(k) >= 0)
        .map(value)
        .sort((a, b) => b - a),
    );
    await p95.getByRole('button').click();
    await pw(p95).toHaveAttribute('aria-sort', 'ascending');
    await header.getByRole('button').click();
    await pw(p95).not.toHaveAttribute('aria-sort', /.*/u);
    const medians = (
      await page.locator('#table-api > tbody > tr:first-child > td:nth-child(4)').allTextContents()
    ).map(Number);
    expect(medians).toEqual([...medians].sort((a, b) => b - a));
    const keyHeader = page.locator('#table-api th[data-sort="key"]');
    await keyHeader.getByRole('button').click();
    keys = await rowKeys(page, 'api');
    expect(keys).toEqual([...keys].sort());
    await page.context().close();

    const reference = referenceReport(10);
    const tests = await open(reference, {}, '#tab=tests');
    const total = tests.page.locator('#table-tests th[data-sort="total"]');
    const titles = () =>
      tests.page
        .locator('#table-tests tbody tr')
        .evaluateAll((rows) => rows.map((r) => Number(r.getAttribute('data-i'))));
    const order = (reference.testBreakdown?.tests ?? []).map((_, i) => i);
    expect(await titles()).toEqual(order);
    await total.getByRole('button').click();
    await pw(total).toHaveAttribute('aria-sort', 'descending');
    expect(await titles()).toEqual(order);
    await total.getByRole('button').click();
    expect(await titles()).toEqual([...order].reverse());
    await tests.page.locator('#table-tests th[data-sort="avg"] button').click();
    await pw(tests.page.locator('#table-tests th[data-sort="avg"]')).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    await tests.page.context().close();
  });

  test('11-REQ-07 Download JSON saves the embedded data as report-data.json', async () => {
    const report = fullRun();
    const { page } = await open(report);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download JSON (aggregates, without raw samples)' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('report-data.json');
    const path = await download.path();
    const saved = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    expect(saved).toEqual(JSON.parse(JSON.stringify(toHtmlReportData(report))));
    expect(readFileSync(path, 'utf8')).not.toContain('"durations"');
    await page.context().close();
  });

  test('11-REQ-38 Copy link writes the address, or shows it in a read-only field when the clipboard fails', async () => {
    const { page } = await open(fullRun(), {}, '#key=api:POST%20%2Fapi%2Forders');
    await page.evaluate(
      'Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("blocked")) } })',
    );
    await page.getByRole('button', { name: 'Copy link' }).click();
    const field = page.getByRole('textbox', { name: 'Link to this key' });
    await pw(field).toBeVisible();
    await pw(field).toHaveValue(`${URL}#key=api:POST%20%2Fapi%2Forders`);
    await page.context().close();
  });

  test('11-AC-27 print: panels visible, controls and dialog hidden, details of violations open, light theme', async () => {
    const { page } = await open(fullRun(), { colorScheme: 'dark' });
    await page.emulateMedia({ media: 'print' });
    for (const tab of TABS) await pw(page.locator(`#tab-${tab}`)).toBeVisible();
    for (const selector of ['.tabs', '.toolbar', '#download', '#key-dialog']) {
      await pw(page.locator(selector).first()).toBeHidden();
    }
    await pw(page.locator('ol[data-rank="slowest"]')).toBeVisible();
    const violation = page.locator('#table-api > tbody[data-g="0"]').first();
    await pw(violation.getByRole('table', { name: 'Checks' })).toBeVisible();
    const passing = page.locator('#table-api > tbody[data-g="3"]').first();
    await pw(passing.getByRole('table', { name: 'Checks' })).toBeHidden();
    await pw(page.locator('svg.wf')).toBeVisible();
    const background = await page.evaluate(
      'getComputedStyle(document.documentElement).backgroundColor',
    );
    expect(background).toBe('rgb(255, 255, 255)');
    await page.context().close();
  });

  test('11-REQ-53 waterfall labels: monospace, left of the separator', async () => {
    const { page } = await open(fullRun());
    await page.evaluate(`location.hash = '#tab=tests'`);
    const labels = page.locator('svg.wf use');
    expect(await labels.count()).toBeGreaterThan(0);
    // The labels are <use> copies of <text> in <defs>: page styles reach them only through
    // inheritance from <use> and selectors without an ancestor outside the copy.
    const boxes = (await page.evaluate(`[...document.querySelectorAll('svg.wf use')].map((u) => {
      const box = u.getBBox();
      return { right: box.x + box.width, height: box.height, font: getComputedStyle(u).fontFamily };
    })`)) as { right: number; height: number; font: string }[];
    for (const b of boxes) {
      expect(b.font).toMatch(/mono/iu);
      expect(b.height).toBeLessThan(15);
      expect(b.right).toBeLessThanOrEqual(340);
    }
    await page.context().close();
  });

  test('15-REQ-15 the Source column is a table cell, its text centred like the other cells', async () => {
    const { page } = await open(fullRun());
    await page.evaluate(`location.hash = '#tab=endpoints'`);
    const cells =
      (await page.evaluate(`[...document.querySelectorAll('#table-api > tbody > tr:first-child')].map((tr) => {
      const cell = tr.querySelector('th + td');
      const range = document.createRange();
      range.selectNodeContents(cell);
      const chip = range.getBoundingClientRect();
      const key = tr.querySelector('th').getBoundingClientRect();
      return {
        display: getComputedStyle(cell).display,
        offset: Math.abs(chip.top + chip.height / 2 - (key.top + key.height / 2)),
      };
    })`)) as { display: string; offset: number }[];
    expect(cells.length).toBeGreaterThan(0);
    for (const c of cells) {
      expect(c.display).toBe('table-cell');
      expect(c.offset).toBeLessThan(3);
    }
    await page.context().close();
  });

  test('11-REQ-15 dark theme follows prefers-color-scheme', async () => {
    const { page } = await open(fullRun(), { colorScheme: 'dark' });
    const background = await page.evaluate(
      'getComputedStyle(document.documentElement).backgroundColor',
    );
    expect(background).toBe('rgb(11, 13, 18)');
    await page.context().close();
  });

  test('11-AC-27 at 360 px no tab and no open dialog makes the page scroll sideways', async () => {
    const report = referenceReport(10);
    const { page } = await open(report, { viewport: { width: 360, height: 800 } });
    for (const tab of TABS) {
      await page.evaluate(`location.hash = '#tab=${tab}'`);
      await pw(page.locator(`#tab-${tab}`)).toBeVisible();
      expect(await page.evaluate('document.documentElement.scrollWidth'), tab).toBeLessThanOrEqual(
        360,
      );
    }
    await page.evaluate(`location.hash = '#key-api-1'`);
    await pw(dialog(page)).toBeVisible();
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(360);
    // Tables and the waterfall scroll inside their containers.
    await page.keyboard.press('Escape');
    // The dialog's close event (it puts back #tab=…) arrives as a separate task; a hash change
    // made before it would be routed to the restored tab, so wait for it first.
    await page.waitForFunction(`!location.hash.startsWith('#key-')`);
    await page.evaluate(`location.hash = '#tab=tests'`);
    await pw(page.locator('#tab-tests')).toBeVisible();
    const waterfall = page.locator('.wfs').first();
    await pw(waterfall).toBeVisible();
    const scroll = await waterfall.evaluate((s) => [s.scrollWidth, s.clientWidth]);
    expect(scroll[0]).toBeGreaterThan(scroll[1] ?? 0);
    await page.context().close();
  });

  test('11-AC-08 11-AC-26 axe-core: no WCAG A or AA violations in every tab and the open dialog, both themes, 360 and 1280 px', async () => {
    const failures: string[] = [];
    for (const colorScheme of ['light', 'dark'] as const) {
      for (const width of [360, 1280]) {
        for (const report of [consoleCase('failed-run'), consoleCase('legacy-1x'), markupCase()]) {
          const { page } = await open(report, { colorScheme, viewport: { width, height: 900 } });
          for (const tab of TABS) {
            if ((await page.locator(`[data-tab="${tab}"]`).count()) === 0) continue;
            await page.evaluate(`location.hash = '#tab=${tab}'`);
            await pw(page.locator(`#tab-${tab}`)).toBeVisible();
            await openAllDetails(page);
            for (const v of await axe(page)) failures.push(`${colorScheme} ${width} ${tab}: ${v}`);
          }
          await page.evaluate(`location.hash = '#key-api-1'`);
          await pw(dialog(page)).toBeVisible();
          // Colours are checked after the short opening animation.
          await page.evaluate(
            'Promise.all(document.getElementById("key-dialog").getAnimations().map((a) => a.finished))',
          );
          for (const v of await axe(page)) failures.push(`${colorScheme} ${width} dialog: ${v}`);
          await page.context().close();
        }
      }
    }
    expect(failures).toEqual([]);
  });

  // The time limits of 11-AC-05 and 11-AC-30 are checked in the isolated performance suite
  // (test/perf/html.test.ts, 12-PERF-03, 12-D-05).
  test('11-AC-05 the reference report loads; tabs, dialog and filters work on 500 rows', async () => {
    const { page } = await open(referenceReport(), {}, '#tab=endpoints');
    expect(await page.locator('#table-api > tbody').count()).toBe(500);
    await page.locator('#table-api th[data-sort="median"] button').click();
    expect((await rowKeys(page, 'api')).length).toBe(500);
    await page.locator('[data-for="table-api"]').getByRole('searchbox').fill('resource-00');
    expect((await rowKeys(page, 'api')).length).toBe(100);
    await page.locator('#table-api > tbody:visible a[href^="#key-"]').first().click();
    await pw(dialog(page)).toBeVisible();
    await page.context().close();
  });

  test('11-AC-34 sticky tabs after scrolling 2000 px; one ranking kind at a time', async () => {
    const { page } = await open(referenceReport(10), { viewport: { width: 1280, height: 700 } });
    await page.getByRole('tab', { name: /Endpoints/u }).click();
    await page.evaluate('window.scrollTo(0, 2000)');
    const box = await page.locator('nav.tabs').boundingBox();
    expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
    expect(box?.y ?? 99).toBeLessThan(2);
    await page.context().close();

    const steps = await open(stepsRun());
    await steps.page.locator('#tab-overview details.more > summary').click();
    const kinds = steps.page.getByRole('group', { name: 'Key kind in the rankings' });
    await pw(kinds.getByRole('button', { name: 'Endpoints' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await kinds.getByRole('button', { name: 'Steps' }).click();
    await pw(kinds.getByRole('button', { name: 'Steps' })).toHaveAttribute('aria-pressed', 'true');
    await pw(kinds.getByRole('button', { name: 'Endpoints' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    const shown = await steps.page
      .locator('ol[data-rank="called"] > li:visible')
      .evaluateAll((items) => items.map((i) => i.getAttribute('data-k')));
    expect(shown.length).toBeGreaterThan(0);
    expect(new Set(shown)).toEqual(new Set(['step']));
    await steps.page.context().close();
  });

  test('11-AC-38 tabs: 44 px targets, accent underline and background on the selected tab, scrolled into view', async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      for (const width of [1280, 360]) {
        const at = `${colorScheme} ${String(width)}`;
        const { page } = await open(stepsRun(), { colorScheme, viewport: { width, height: 800 } });
        interface Tab {
          selected: boolean;
          height: number;
          inBar: boolean;
          line: number;
          lineColor: string;
          color: string;
          background: string;
        }
        const looks = async () =>
          (await page.evaluate(`(() => {
            const rgb = (hex) => {
              const h = hex.trim().replace('#', '');
              const n = (i) => parseInt(h.slice(i, i + 2), 16);
              return 'rgb(' + n(0) + ', ' + n(2) + ', ' + n(4) + ')';
            };
            const root = getComputedStyle(document.documentElement);
            const bar = document.querySelector('[data-tabs]').getBoundingClientRect();
            return {
              accent: rgb(root.getPropertyValue('--accent')),
              soft: rgb(root.getPropertyValue('--accent-soft')),
              tabs: [...document.querySelectorAll('a[data-tab]')].map((a) => {
                const s = getComputedStyle(a);
                const r = a.getBoundingClientRect();
                return {
                  selected: a.getAttribute('aria-selected') === 'true',
                  height: r.height,
                  inBar: r.left >= bar.left - 0.5 && r.right <= bar.right + 0.5,
                  line: parseFloat(s.borderBottomWidth),
                  lineColor: s.borderBottomColor,
                  color: s.color,
                  background: s.backgroundColor,
                };
              }),
            };
          })()`)) as { accent: string; soft: string; tabs: Tab[] };
        const check = async () => {
          const { accent, soft, tabs } = await looks();
          expect(
            tabs.filter((t) => t.selected),
            at,
          ).toHaveLength(1);
          for (const t of tabs) {
            expect(t.height, at).toBeGreaterThanOrEqual(44);
            if (t.selected) {
              expect(t.line, at).toBeGreaterThanOrEqual(3);
              expect(t.lineColor, at).toBe(accent);
              expect(t.color, at).toBe(accent);
              expect(t.background, at).toBe(soft);
              expect(t.inBar, at).toBe(true);
            } else {
              expect(t.lineColor, at).toBe('rgba(0, 0, 0, 0)');
              expect(t.background, at).toBe('rgba(0, 0, 0, 0)');
            }
          }
        };
        await check();
        await page.getByRole('tab', { name: 'Overview' }).focus();
        await page.keyboard.press('End');
        await pw(page.getByRole('tab', { name: /Run/u })).toBeFocused();
        await page.mouse.move(0, 0);
        await check();
        await page.context().close();
      }
    }
  });

  test('11-AC-36 a filter without results shows "No keys match the filters" with Reset', async () => {
    const { page } = await open(fullRun(), {}, '#tab=endpoints');
    const card = page.locator('[data-for="table-api"]');
    await card.getByRole('searchbox').fill('no such key');
    await pw(card.getByText('No keys match the filters')).toBeVisible();
    await card.locator('[data-none]').getByRole('button', { name: 'Reset' }).click();
    await pw(card.getByText('No keys match the filters')).toBeHidden();
    await pw(card.getByRole('status')).toHaveText('showing 2 of 2');
    await page.context().close();
  });

  test('11-AC-37 names over 200 characters stay inside their table cell, card and dialog', async () => {
    const report = longNamesRun();
    const keys = [...Object.keys(report.endpoints), ...Object.keys(report.steps ?? {})];
    expect(Math.min(...keys.map((k) => k.length))).toBeGreaterThan(200);
    for (const width of [1280, 360]) {
      const { page } = await open(report, { viewport: { width, height: 900 } });
      for (const kind of ['api', 'step']) {
        await page.evaluate(`location.hash = '#tab=${kind === 'api' ? 'endpoints' : 'steps'}'`);
        // Key cell content inside the cell; the cell ends where the Result cell starts.
        const rows = await page
          .locator(`#table-${kind} > tbody > tr:first-child`)
          .evaluateAll((trs) =>
            trs.map((tr) => {
              const cell = tr.querySelector('th.k');
              const box = (e: typeof cell) => {
                const r = e?.getBoundingClientRect();
                return { left: r?.left ?? NaN, right: r?.right ?? NaN };
              };
              return {
                c: box(cell),
                k: box(cell?.querySelector('.kl') ?? null),
                n: box(cell?.nextElementSibling ?? null),
              };
            }),
          );
        expect(rows, `${kind} ${String(width)}`).toHaveLength(2);
        for (const { c, k, n } of rows) {
          expect(k.left, `${kind} ${String(width)}`).toBeGreaterThanOrEqual(c.left);
          expect(k.right, `${kind} ${String(width)}`).toBeLessThanOrEqual(c.right + 0.5);
          expect(c.right, `${kind} ${String(width)}`).toBeLessThanOrEqual(n.left + 0.5);
        }
      }
      // "What got slower" and the rankings: the key never leaves its card; a shortened one carries
      // the full key in title.
      await page.evaluate(`location.hash = '#tab=overview'`);
      await openAllDetails(page);
      const cards = await page.locator('#tab-overview .card .key').evaluateAll((els) =>
        els
          .filter((e) => e.getClientRects().length > 0)
          .map((e) => ({
            title: e.getAttribute('title') ?? e.closest('.kl')?.textContent?.trim() ?? '',
            right: e.getBoundingClientRect().right,
            cardRight: e.closest('.card')?.getBoundingClientRect().right ?? NaN,
          })),
      );
      expect(cards.length, String(width)).toBeGreaterThanOrEqual(6);
      for (const card of cards) {
        expect(card.right, String(width)).toBeLessThanOrEqual(card.cardRight + 0.5);
        expect(keys, String(width)).toContain(card.title);
      }
      // Key view: the full key wraps inside the dialog.
      for (const hash of ['#key-api-1', '#key-api-2', '#key-step-1', '#key-step-2']) {
        // A fresh load per key: no race with the close handler of the previous dialog.
        await page.goto('about:blank');
        await page.goto(URL + hash);
        await pw(dialog(page), `${hash} ${String(width)}`).toBeVisible();
        const fit = await dialog(page).evaluate((d) => {
          const key = d.querySelector('#dlg-title');
          return {
            text: key?.textContent,
            wide: d.scrollWidth - d.clientWidth,
            // The visible key is the moved details header; the title only names the dialog.
            right: d.querySelector('.dh .fk')?.getBoundingClientRect().right ?? NaN,
            dialogRight: d.getBoundingClientRect().right,
          };
        });
        expect(keys, hash).toContain(fit.text);
        expect(fit.wide, hash).toBeLessThanOrEqual(0);
        expect(fit.right, hash).toBeLessThanOrEqual(fit.dialogRight);
      }
      await page.context().close();
    }
  });

  test('11-AC-50 colours: red only for what fails the run, orange for what needs action, nothing in a passed run', async () => {
    /** Elements with a status colour, as "token: path", in every tab with all details open. */
    const coloured = async (page: Page): Promise<string[]> =>
      (await page.evaluate(`(() => {
        const root = getComputedStyle(document.documentElement);
        const rgb = (hex) => {
          const n = (i) => parseInt(hex.trim().slice(i, i + 2), 16);
          return 'rgb(' + n(1) + ', ' + n(3) + ', ' + n(5) + ')';
        };
        const tokens = {};
        for (const t of ['bad', 'warn', 'ok'])
          for (const s of ['', '-mark', '-soft']) tokens[rgb(root.getPropertyValue('--' + t + s))] = t;
        const found = [];
        for (const e of document.querySelectorAll('body *')) {
          if (e.closest('.sprite, script, defs') || e.getClientRects().length === 0) continue;
          const s = getComputedStyle(e);
          const svg = e.closest('svg') !== null;
          const borders = ['Top', 'Right', 'Bottom', 'Left'].flatMap((b) =>
            parseFloat(s['border' + b + 'Width']) > 0 ? [s['border' + b + 'Color']] : []);
          const colours = [s.color, s.backgroundColor, ...borders, ...(svg ? [s.fill, s.stroke] : [])];
          const shadow = /rgb\\([^)]*\\)/.exec(s.boxShadow);
          if (shadow) colours.push(shadow[0]);
          const token = colours.map((c) => tokens[c]).find(Boolean);
          if (!token) continue;
          const allowed = {
            ok: '.hero .status > .i',
            warn: '.hero .act, .envb, .hero .status > .i, .wl .i, tr.violation, tr.muted, .rt .st, .trail .i, .wf .ww, .s-warn, .ck .i',
            bad: '.hero.failed, tr.blocking, .n.bad, .wf .we, .s-bad',
          }[token];
          // The details of a key: only of one that fails the run.
          const details = e.closest('.kd');
          const blocking = token === 'bad' && details !== null &&
            e.closest('tbody')?.dataset.g === '0' && e.closest('.res .i, .trail .i') !== null;
          const own = token === 'warn' && details !== null && e.closest('.res .i') !== null;
          if (e.closest(allowed) === null && !blocking && !own) {
            found.push(token + ': ' + e.tagName + '.' + (e.getAttribute('class') ?? '') + ' in ' + (e.parentElement?.getAttribute('class') ?? ''));
          }
          if (token !== 'ok') (window.__used ??= new Set()).add(token);
        }
        return found;
      })()`)) as string[];
    for (const colorScheme of ['light', 'dark'] as const) {
      for (const name of ['passed', 'failed-run', 'full-run'] as const) {
        const report = name === 'full-run' ? fullRun() : consoleCase(name);
        const { page } = await open(report, { colorScheme });
        for (const tab of TABS) {
          await page.evaluate(`location.hash = '#tab=${tab}'`);
          await pw(page.locator(`#tab-${tab}`)).toBeVisible();
          await openAllDetails(page);
          // The details rows are hidden with the script; show them for the check.
          await page.evaluate(`document.documentElement.classList.remove('js')`);
          expect(await coloured(page), `${colorScheme} ${name} ${tab}`).toEqual([]);
          await page.evaluate(`document.documentElement.classList.add('js')`);
        }
        const used = await page.evaluate('[...(window.__used ?? [])].sort()');
        expect(used, `${colorScheme} ${name}`).toEqual(name === 'passed' ? [] : ['bad', 'warn']);
        await page.context().close();
      }
    }
  });

  test('20-AC-07 a measure-only page: rankings open, slowest first, sorting works, no status colour in both themes', async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      const { page } = await open(consoleCase('measure'), { colorScheme });
      await pw(page.locator('#rank-slowest')).toBeVisible();
      await pw(page.locator('.hero .status')).toContainText('MEASURED');
      const colours = await page.evaluate(`(() => {
        const root = getComputedStyle(document.documentElement);
        const status = new Set();
        const probe = document.createElement('i');
        document.body.append(probe);
        for (const t of ['bad', 'warn', 'ok']) {
          for (const s of ['', '-mark']) {
            probe.style.color = root.getPropertyValue('--' + t + s);
            status.add(getComputedStyle(probe).color);
          }
        }
        probe.remove();
        return [...document.querySelectorAll('.hero, .hero *, #tab-overview *, #table-api *')]
          .filter((e) => status.has(getComputedStyle(e).color))
          .map((e) => e.tagName + '.' + (e.getAttribute('class') ?? ''));
      })()`);
      expect(colours, colorScheme).toEqual([]);
      await page.evaluate("location.hash = '#tab=endpoints'");
      const medians = async (): Promise<number[]> =>
        (
          await page
            .locator('#table-api > tbody > tr:first-child > td:nth-child(3)')
            .allTextContents()
        )
          .map(Number)
          .filter((n) => !Number.isNaN(n));
      const first = await medians();
      expect(first).toHaveLength(11);
      expect(first).toEqual([...first].sort((a, b) => b - a));
      const header = page.locator('#table-api th[data-sort="median"]');
      await header.getByRole('button').click();
      await header.getByRole('button').click();
      await pw(header).toHaveAttribute('aria-sort', 'ascending');
      const again = await medians();
      expect(again).toEqual([...again].sort((a, b) => a - b));
      await page.locator('#table-api').getByRole('link').first().click();
      await pw(dialog(page)).toBeVisible();
      await pw(dialog(page).locator('.stats').first()).toBeVisible();
      expect(await axe(page)).toEqual([]);
      await page.context().close();
    }
  });

  test('11-AC-58 the rows of What got slower, information rows too, stay table rows', async () => {
    const { page } = await open(consoleCase('legacy-1x'), {
      viewport: { width: 1280, height: 900 },
    });
    const rows =
      (await page.evaluate(`[...document.querySelectorAll('section[aria-labelledby="slow-h"] table.rt tbody tr')].map((tr) => {
      const head = tr.closest('table').querySelectorAll('thead th')[1].getBoundingClientRect();
      const key = tr.querySelector('th.wk').getBoundingClientRect();
      return { cls: tr.className, display: getComputedStyle(tr).display, left: Math.abs(key.left - head.left), width: key.width - head.width };
    })`)) as { cls: string; display: string; left: number; width: number }[];
    expect(rows.map((r) => r.cls)).toContain('info');
    for (const r of rows) {
      expect(r.display, r.cls).toBe('table-row');
      expect(r.left, r.cls).toBeLessThan(1);
      expect(Math.abs(r.width), r.cls).toBeLessThan(1);
    }
    await page.context().close();
  });

  test('11-AC-55 the environment card: --warn-mark edge under a --ok-mark verdict in both themes; its link opens Run & config', async () => {
    const report = consoleCase('environment-slow');
    for (const colorScheme of ['light', 'dark'] as const) {
      const { page, console: messages } = await open(report, { colorScheme });
      const colours = (await page.evaluate(`(() => {
        const root = getComputedStyle(document.documentElement);
        const rgb = (name) => {
          const hex = root.getPropertyValue(name).trim();
          const n = (i) => parseInt(hex.slice(i, i + 2), 16);
          return 'rgb(' + n(1) + ', ' + n(3) + ', ' + n(5) + ')';
        };
        const card = document.querySelector('aside.envb');
        return {
          ok: rgb('--ok-mark'),
          warn: rgb('--warn-mark'),
          verdict: getComputedStyle(document.querySelector('.hero .status > .i')).color,
          edge: getComputedStyle(card).borderLeftColor,
          icon: getComputedStyle(card.querySelector('.i')).color,
          next: card.nextElementSibling.className,
        };
      })()`)) as Record<string, string>;
      expect(colours.verdict, colorScheme).toBe(colours.ok);
      expect(colours.edge, colorScheme).toBe(colours.warn);
      expect(colours.icon, colorScheme).toBe(colours.warn);
      expect(colours.next).toBe('tabs');
      await pw(page.getByRole('note', { name: /Everything is slower/u })).toBeVisible();
      await page.getByRole('link', { name: 'Environment in Run & config →' }).click();
      await pw(page.locator('#tab-run')).toBeVisible();
      await pw(page.locator('#environment-h')).toBeInViewport();
      expect(page.url()).toContain('#tab=run');
      expect(messages).toEqual([]);
      await page.context().close();
    }
  });
});
