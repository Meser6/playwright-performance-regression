// Three tests that depend on the setup project; SKIP_E2E=1 skips them in code (test.skip()).
import { call, test } from './fixtures.ts';

for (const id of [1, 2, 3]) {
  test(`item ${id}`, async ({ page }) => {
    test.skip(process.env.SKIP_E2E === '1', 'skipped in code');
    await page.goto('/page');
    await call(page, `/api/items/${id}`);
  });
}
