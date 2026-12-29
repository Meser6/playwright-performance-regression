// The measure-only mode in the help and the documentation (20-REQ-15, 20-REQ-17).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { helpText } from '../../src/cli/help.ts';
import { noArgumentsIssue } from '../../src/cli/parse.ts';

const ROOT = join(import.meta.dirname, '../..');
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

describe('20-AC-12 the help names the measure-only run', () => {
  test('20-AC-12 measure is the first mode of the help and in the hint', () => {
    const modes = [...helpText().matchAll(/^ {2}PW_PERF_MODE=(\w+) npm run e2e/gmu)].map(
      (m) => m[1],
    );
    expect(modes).toEqual(['measure', 'test', 'thresholds', 'check']);
    expect(helpText()).toContain('Measure-only run: a report of the times, no thresholds');
    expect(helpText()).toContain('measure, test, thresholds or check; perf mode is off');
    expect(noArgumentsIssue(['x']).hint).toContain('(measure, test, thresholds or check)');
  });
});

describe('20-AC-13 the documentation of the measure-only run', () => {
  test('20-AC-13 the quick start begins with measure; check stays below the block', () => {
    const start = read('README.md').split('\n## Quick start\n')[1]?.split('\n## ')[0] ?? '';
    const block = /```sh\n([\s\S]*?)```/u.exec(start)?.[1] ?? '';
    const modes = [...block.matchAll(/PW_PERF_MODE=(\w+)/gu)].map((m) => m[1]);
    expect(modes).toEqual(['measure', 'thresholds', 'test']);
    expect(start).toContain('(docs/cli.md#measure-only)');
    expect(start).toContain('(docs/cli.md#dry-run-check)');
  });

  test('20-AC-13 docs/cli.md has the section; the mode is never called a measurement run', () => {
    expect(read('docs/cli.md')).toContain('\n## Measure only\n');
    expect(read('docs/ci.md')).toContain('(cli.md#measure-only)');
    const files = ['README.md', ...readdirSync(join(ROOT, 'docs')).map((f) => `docs/${f}`)];
    for (const file of files.filter((f) => f.endsWith('.md'))) {
      for (const line of read(file).split('\n')) {
        if (!line.includes('PW_PERF_MODE=measure')) continue;
        expect(line, file).not.toMatch(/measurement run/iu);
      }
    }
  });
});
