// README of 2.0.0 (13-REQ-14, D-70): the order of the sections, a short Install with the details in
// docs/cli.md, no conditions of the 1.x method, and the screenshot of the demo script (13-AC-23).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { README_IMAGE } from '../../scripts/build-demo-report.mjs';

const ROOT = join(import.meta.dirname, '../..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');

/** The text of a `## ` section without its heading. */
function section(title: string): string {
  const start = README.indexOf(`\n## ${title}\n`);
  expect(start, title).toBeGreaterThan(-1);
  const body = README.slice(start + title.length + 5);
  const next = body.indexOf('\n## ');
  return next === -1 ? body : body.slice(0, next);
}

/** GitHub slugs of the headings of a Markdown file. */
function anchors(file: string): string[] {
  return [...readFileSync(join(ROOT, file), 'utf8').matchAll(/^#{1,6} (.+)$/gmu)].map((m) =>
    (m[1] ?? '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, '')
      .replace(/ /gu, '-'),
  );
}

describe('13-AC-23 README of 2.0.0', () => {
  test('13-AC-23 the sections How it works, Quick start, Install and Features in this order', () => {
    const at = (text: string) => {
      const index = README.indexOf(text);
      expect(index, text).toBeGreaterThan(-1);
      return index;
    };
    const order = [
      at('> **Upgrading from 1.x?**'),
      at(`](${README_IMAGE})`),
      at('\n## How it works\n'),
      at('\n## Quick start\n'),
      at('](docs/performance-testing-101.md): what “usually”'),
      at('\n## Install\n'),
      at('\n## Features\n'),
      at('\n## When to use it\n'),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(section('Quick start')).toContain('(docs/performance-testing-101.md)');
    expect(section('How it works').match(/^\d\. /gmu)).toHaveLength(4);
  });

  test('13-AC-23 the upgrading note links the 1.x to 2.0 section', () => {
    const note = README.slice(README.indexOf('> **Upgrading from 1.x?**')).split('\n\n')[0] ?? '';
    expect(note).toContain('(docs/upgrading.md#from-1x-to-20)');
    expect(anchors('docs/upgrading.md')).toContain('from-1x-to-20');
  });

  test('13-AC-23 Install has at most 4 lines of text and links the guided and manual setup', () => {
    const install = section('Install');
    const text = install
      .replace(/```[\s\S]*?```/gu, '')
      .split('\n')
      .filter((line) => line.trim() !== '');
    expect(text.length).toBeLessThanOrEqual(4);
    expect(install).toContain('npm init playwright-performance-regression');
    expect(install).toContain('(docs/cli.md#guided-setup)');
    expect(install).toContain('(docs/cli.md#manual-setup)');
    expect(anchors('docs/cli.md')).toEqual(
      expect.arrayContaining(['guided-setup', 'manual-setup']),
    );
  });

  test('13-AC-23 no conditions of the 1.x method: 5 passes, margin, p95 as a rule', () => {
    // Since D-75 the README says that browser tests are measured on 1 worker (13-REQ-38).
    expect(README).not.toMatch(/\b5 passes\b/iu);
    expect(README).not.toMatch(/\bmargins?\b/iu);
    for (const line of README.split('\n').filter((l) => l.includes('p95'))) {
      expect(line, line).toMatch(/report/u);
      expect(line, line).not.toMatch(/\b(fail|fails|rule|rules|block)\b/u);
    }
  });

  test('13-AC-23 the screenshot docs/img/report.png exists and comes from the demo script', () => {
    expect(README_IMAGE).toBe('docs/img/report.png');
    expect(existsSync(join(ROOT, README_IMAGE))).toBe(true);
    expect(readFileSync(join(ROOT, 'scripts/build-demo-report.mjs'), 'utf8')).toContain(
      "join(dir, 'report.png')",
    );
  });
});
