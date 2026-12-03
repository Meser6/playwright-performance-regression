// docs/upgrading.md for thresholds of 1.x (13-REQ-31): the section the THRESHOLDS_METHOD_OUTDATED
// hint and the wizard link to, in the order of the specification; the removed and internal options
// in docs/upgrading.md and docs/configuration.md (13-REQ-32).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { INTERNAL_OPTIONS } from '../../src/core/config/generated/defaults.ts';
import { REMOVED_OPTIONS_20 } from '../../src/core/config/validate.ts';
import { upgradingUrl } from '../../src/core/types/index.ts';

const root = join(import.meta.dirname, '../..');
const read = (file: string): string => readFileSync(join(root, file), 'utf8');

test('13-AC-16 docs/upgrading.md has the 1.x section with its points in order; troubleshooting has the code', () => {
  const text = read('docs/upgrading.md');
  const start = text.indexOf('### From 1.x to 2.0\n');
  const end = text.indexOf('\n### ', start + 1);
  expect(start).toBeGreaterThan(-1);
  const section = text.slice(start, end);
  const headings = [...section.matchAll(/^#### (.+)$/gmu)].map((m) => m[1]);
  expect(headings).toEqual([
    'What changed',
    'What to do',
    'Until you derive the thresholds again',
    'The team updates together',
    'Locked and hand-written entries',
    'Removed options (2.0)',
    'Reports',
  ]);
  expect(section).toContain('SCHEMA_VERSION_TOO_NEW');
  expect(section).toContain('Migration from 1.x');
  expect(upgradingUrl('2.0.0', 'from-1x-to-20')).toBe(
    'https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/upgrading.md#from-1x-to-20',
  );
  expect(read('test/golden/console/legacy-1x.w120.txt')).toContain(
    'blob/v2.0.0/docs/upgrading.md#from-1x-to-20',
  );
  expect(read('docs/troubleshooting.md')).toMatch(/^### THRESHOLDS_METHOD_OUTDATED$/mu);
});

test('13-AC-17 internal options only in #internals, removed options only in upgrading.md', () => {
  const config = read('docs/configuration.md');
  const start = config.indexOf('\n## Internals\n');
  expect(start).toBeGreaterThan(-1);
  const [publicPart, internals] = [config.slice(0, start), config.slice(start)];
  const internalPaths = Object.keys(INTERNAL_OPTIONS);
  expect(internalPaths.length).toBeGreaterThan(20);
  for (const path of internalPaths) {
    expect(publicPart, path).not.toContain(`\`${path}\``);
    expect(internals, path).toContain(`\`${path}\``);
  }
  // The values of the three presets (10-REQ-23).
  expect(internals).toMatch(/\| `thresholds\.method\.z` +\| `3\.5` +\| `4` +\| `5` +\|/u);
  expect(internals).toContain('`strict` / `normal` / `loose`: `1.25` / `1.5` / `2`');
  const upgrading = read('docs/upgrading.md');
  const table = upgrading.slice(upgrading.indexOf('#### Removed options (2.0)'));
  for (const path of REMOVED_OPTIONS_20.keys()) {
    expect(config, path).not.toMatch(new RegExp(`\`${path.replaceAll('.', '\\.')}[\`.]`, 'u'));
    expect(table, path).toContain(`\`${path}\``);
  }
  // The links of the hints lead to existing headings.
  expect(upgrading).toMatch(/^#### Removed options \(2\.0\)$/mu);
  expect(config).toMatch(/^## Internals$/mu);
});
