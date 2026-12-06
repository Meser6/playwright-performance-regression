// Two tests without dependencies.
import { call, test } from './fixtures.ts';

for (const id of [1, 2]) {
  test(`cart ${id}`, async ({ page }) => {
    await page.goto('/page');
    await call(page, '/api/cart');
  });
}
