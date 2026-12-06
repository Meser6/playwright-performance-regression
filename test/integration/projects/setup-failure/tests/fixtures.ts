import { test as base, type Page } from '@playwright/test';
import { withPerfFixtures } from '../../../../../dist/fixture.js';

export const test = withPerfFixtures(base);

/** fetch() in the page. */
export async function call(page: Page, url: string): Promise<void> {
  await page.evaluate((u) => fetch(u).then((r) => r.text()), url);
}
