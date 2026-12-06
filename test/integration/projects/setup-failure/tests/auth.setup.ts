// The setup test: fails with SETUP_FAIL=1, so Playwright does not run the e2e tests.
import { test } from './fixtures.ts';

test('login', () => {
  if (process.env.SETUP_FAIL === '1') throw new Error('login failed');
});
