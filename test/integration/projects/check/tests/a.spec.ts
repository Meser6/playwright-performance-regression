import { expect, test } from './fixtures.ts';

for (const n of [1, 2, 3, 4]) {
  test('a test ' + String(n), async ({ page }) => {
    await page.goto('/page');
    await page.evaluate(() =>
      fetch('/api/items/' + String(Math.random() > 2 ? 0 : 7)).then((r) => r.text()),
    );
    // CHECK_FAIL_FIRST=1: the first test of each file fails (04-AC-34); with several workers any
    // two files may take the two slots of the check.
    expect(process.env.CHECK_FAIL_FIRST === '1' && n === 1).toBe(false);
  });
}
