// The documentation of the non-blocking migration from 1.x (13-REQ-41, D-78): until the thresholds
// are derived again, a slowdown against the approximate usual time is for information only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const root = join(import.meta.dirname, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

/** The text of a section up to the next heading of the same or a higher level. */
function section(text: string, heading: string): string {
  const level = /^#+/u.exec(heading)?.[0].length ?? 3;
  const start = text.indexOf(`\n${heading}\n`);
  if (start === -1) return '';
  const rest = text.slice(start + heading.length + 2);
  const next = rest.search(new RegExp(`^#{1,${String(level)}} `, 'mu'));
  return next === -1 ? rest : rest.slice(0, next);
}

/** A sentence that says a slowdown against the approximate usual time fails the run. */
const FAILS = /approximate usual time[^.]*\b(?:fails|will fail) the run/iu;

test('13-AC-27 upgrading, troubleshooting, README and the 101 page say "information only"', () => {
  const upgrading = section(read('docs/upgrading.md'), '### From 1.x to 2.0');
  expect(upgrading).toContain('information only');
  expect(upgrading).not.toMatch(FAILS);
  const troubleshooting = read('docs/troubleshooting.md');
  const code = section(troubleshooting, '### THRESHOLDS_METHOD_OUTDATED');
  expect(code).toContain('information only');
  expect(code).toContain('Until you derive the thresholds again, slowdowns are only reported');
  expect(code).toContain('PW_PERF_PRUNE=1');
  expect(code).not.toMatch(FAILS);
  const readme = read('README.md');
  const note = readme.slice(readme.indexOf('> **Upgrading from 1.x?**')).split('\n\n')[0] ?? '';
  expect(note.replace(/\n> /gu, ' ')).toContain('information only');
  expect(read('docs/performance-testing-101.md')).toMatch(/^### Approximate usual time$/mu);
});
