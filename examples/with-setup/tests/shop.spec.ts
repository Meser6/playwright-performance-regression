import { expect, test } from './fixtures.ts';

test('the shop loads', { tag: '@perf' }, async ({ shop }) => {
  await shop.open();
  await expect(shop.page.locator('#status')).toHaveText('ready');
});

test('prices come from the API', { tag: '@perf' }, async ({ shop, apiUrl }) => {
  await shop.open();
  expect(await shop.prices(apiUrl)).toEqual({ path: '/api/prices' });
});

test('the product list pages', { tag: '@perf' }, async ({ shop }) => {
  await shop.page.goto('/page');
  // Four pages of the list: GET /api/products is called 6 times per pass with the shop tests.
  for (let n = 0; n < 4; n += 1) {
    await shop.page.evaluate(() => fetch('/api/products').then((r) => r.json()));
  }
});

test('prices refresh', { tag: '@perf' }, async ({ shop, apiUrl }) => {
  await shop.page.goto('/page');
  // GET api/api/prices 6 times per pass with the test above: the first call is a cold sample.
  for (let n = 0; n < 5; n += 1) {
    expect(await shop.prices(apiUrl)).toEqual({ path: '/api/prices' });
  }
});

test('the cart loads', { tag: '@perf' }, async ({ shop }) => {
  await shop.page.goto('/page');
  await shop.page.evaluate(() =>
    Promise.all(['/api/cart', '/api/cart/items'].map((u) => fetch(u).then((r) => r.json()))),
  );
});

test('profile page (not measured: not tagged)', async ({ shop }) => {
  await shop.page.goto('/page');
  await shop.page.evaluate(() => fetch('/api/profile').then((r) => r.json()));
});
