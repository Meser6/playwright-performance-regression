// Two tests (and one for the confirmation tests); `--grep cart` selects one of them.
import { expect, test } from 'playwright-performance-regression/test';

test('cart', async ({ page }) => {
  await page.goto('/page');
  const status = await page.evaluate(() => fetch('/api/cart').then((r) => r.status));
  expect(status).toBe(200);
});

test('items', async ({ page }) => {
  await page.goto('/page');
  await page.evaluate(() => fetch('/api/items/1').then((r) => r.status));
});

// Confirmation passes (04-REQ-76): a page the demo server answers after 80 ms; only with
// SLOW_PAGE set, so the other runs of this project skip it.
test('slow page', async ({ page }) => {
  test.skip(process.env.SLOW_PAGE === undefined, 'only for the confirmation tests');
  await page.goto('/api/delay?ms=80');
  // A failing endpoint fails the run through the errors rule (09-REQ-72), only with FAILING_STATUS.
  if (process.env.FAILING_STATUS !== undefined) {
    await page.evaluate(() => fetch('/api/status?code=500').then((r) => r.status));
  }
});
