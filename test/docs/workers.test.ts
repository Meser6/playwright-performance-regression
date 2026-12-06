// The documentation of the workers set by the package (13-REQ-38, D-75): one sentence in the
// README, the CI page and the 101 page, run.apiOnly in the reference, the symptom and the code
// sections in troubleshooting, and CI recipes without --workers.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = join(import.meta.dirname, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const flat = (text: string): string => text.replace(/\s+/gu, ' ');

const SENTENCE =
  'Perf runs use 1 worker for browser tests and up to the CPU core count for API-only tests (run.apiOnly); measurement runs use the number of the thresholds run.';

/** Fenced code blocks of a Markdown text. */
function codeBlocks(text: string): string[] {
  return [...text.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gmu)].map((m) => m[1] ?? '');
}

describe('13-AC-24 documentation of the workers', () => {
  test('13-AC-24 the sentence is in the README, docs/ci.md and docs/performance-testing-101.md', () => {
    for (const path of ['README.md', 'docs/ci.md', 'docs/performance-testing-101.md']) {
      expect(flat(read(path)), path).toContain(SENTENCE);
    }
  });

  test('13-AC-24 run.apiOnly is in the Advanced reference of docs/configuration.md', () => {
    const doc = read('docs/configuration.md');
    const reference = doc.slice(doc.indexOf('\n## Advanced reference\n'));
    expect(reference).toContain('### `run.apiOnly`');
    const section = reference.split('### `run.apiOnly`')[1]?.split('\n### ')[0] ?? '';
    expect(section).toContain('derive thresholds again');
    expect(section).toContain('apiOnly: true');
  });

  test('13-AC-24 troubleshooting has the symptom and the sections of the three codes', () => {
    const doc = read('docs/troubleshooting.md');
    expect(doc).toContain('### The perf run takes much longer than a normal test run\n');
    expect(doc).toContain('(#the-perf-run-takes-much-longer-than-a-normal-test-run)');
    for (const code of ['RUN_WORKERS_FLAG', 'RUN_BROWSER_TESTS_PARALLEL', 'RUN_NO_BROWSER_TESTS']) {
      expect(doc).toContain(`\n### ${code}\n`);
    }
    const flag = doc.split('\n### RUN_WORKERS_FLAG\n')[1]?.split('\n### ')[0] ?? '';
    expect(flag.trimStart()).toMatch(
      /^\*\*Error — the run did not start \(Playwright exit code 1\)\.\*\*/u,
    );
  });

  test('13-AC-24 the CI recipes do not pass --workers or -j', () => {
    const recipes = [
      ...codeBlocks(read('docs/ci.md')),
      ...['examples/ci', 'examples/ci/sharded'].flatMap((dir) =>
        readdirSync(join(root, dir), { withFileTypes: true })
          .filter((e) => e.isFile())
          .map((e) => read(join(dir, e.name))),
      ),
    ];
    expect(recipes.length).toBeGreaterThan(8);
    for (const recipe of recipes) {
      expect(recipe).not.toMatch(/--workers\b|(?:^|\s)-j\s?[0-9]/mu);
    }
  });
});
