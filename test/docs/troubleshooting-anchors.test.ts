// The sections of docs/troubleshooting.md are the targets of the "Docs:" links (13-REQ-33): every
// code of the catalog has exactly one "### CODE" heading, its anchor is the one of docsUrl, and
// every code written in src/ and create/ is in the catalog.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { ISSUE_CATALOG, docsUrl } from '../../src/core/describe/index.ts';

const ROOT = join(import.meta.dirname, '../..');
const DOC = readFileSync(join(ROOT, 'docs/troubleshooting.md'), 'utf8');

/** The anchor GitHub gives to a heading. */
function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\-_ ]/gu, '')
    .replaceAll(' ', '-');
}

/** Anchors of the "### CODE" headings, in document order. */
function anchors(doc: string): string[] {
  return [...doc.matchAll(/^### ([A-Z][A-Z0-9_]+)\s*$/gmu)].map((m) => slug(m[1] ?? ''));
}

/** Codes of the catalog without exactly one section. */
function missingSections(doc: string): string[] {
  const found = anchors(doc);
  return [...ISSUE_CATALOG.keys()].filter((code) => {
    const anchor = docsUrl(code, '2.0.0')?.split('#')[1];
    return found.filter((a) => a === anchor).length !== 1;
  });
}

/** Values of `code:` in issues and of the code unions, e.g. `code: 'RUN_INCOMPLETE'`. */
function unknownCodes(source: string): string[] {
  return [...source.matchAll(/\bcode: ['"`]([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)['"`]/gu)]
    .map((m) => m[1] ?? '')
    .filter((code) => !code.startsWith('HINT_') && !ISSUE_CATALOG.has(code));
}

function sources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.(?:ts|mjs|js)$/u.test(e.name))
    .map((e) => join(e.parentPath, e.name))
    .filter((file) => !/node_modules|[/\\]dist[/\\]/u.test(file));
}

describe('13-AC-18 anchors of the codes', () => {
  test('13-AC-18 every code of the catalog has exactly one section with the anchor of its link', () => {
    expect(missingSections(DOC)).toEqual([]);
    const without = DOC.replace('### EVAL_NOT_CONFIRMED\n', '');
    expect(missingSections(without)).toEqual(['EVAL_NOT_CONFIRMED']);
  });

  test('13-AC-18 every code written in src/ and create/ is in the catalog', () => {
    const files = [...sources(join(ROOT, 'src')), ...sources(join(ROOT, 'create'))];
    expect(files.length).toBeGreaterThan(100);
    const unknown = files.flatMap((file) => unknownCodes(readFileSync(file, 'utf8')));
    expect(unknown).toEqual([]);
    expect(unknownCodes("add({ code: 'RUN_BRAND_NEW', message })")).toEqual(['RUN_BRAND_NEW']);
  });

  test('13-AC-18 the Docs links of the golden console file lead to existing sections', () => {
    const golden = readFileSync(join(ROOT, 'test/golden/console/failed-run.w120.txt'), 'utf8');
    const links = [...golden.matchAll(/Docs: \S+\/docs\/troubleshooting\.md#(\S+)$/gmu)];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(anchors(DOC)).toContain(link[1]);
  });
});
