// docs/performance-testing-101.md (13-REQ-36): the sections in their order with their anchors, one
// glossary heading per term of GLOSSARY_TERMS (the targets of the links of the console, the HTML
// report and summary.md, 09-REQ-65), and examples taken from the golden files.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { GLOSSARY_TERMS, glossaryUrl } from '../../src/core/describe/index.ts';

const ROOT = join(import.meta.dirname, '../..');
const PAGE = readFileSync(join(ROOT, 'docs/performance-testing-101.md'), 'utf8');

/** The sections of the page in their order (13-REQ-36 items 1–13). */
const SECTIONS = [
  'what-this-package-checks',
  'the-usual-time-of-an-endpoint',
  'why-a-slowdown-must-repeat-in-3-passes',
  'why-a-run-can-pass-with-a-suspicious-endpoint',
  'why-some-endpoints-detect-only-big-slowdowns',
  'when-everything-got-slower',
  'what-an-endpoint-key-is',
  'why-thresholds-come-from-ci-not-your-laptop',
  'why-every-pass-repeats-your-whole-test-script',
  'how-to-read-the-result',
  'what-to-do-when-the-run-fails',
  'known-limits',
  'glossary',
];

/** The anchor GitHub gives to a heading. */
function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/gu, '-');
}

const withoutCode = (doc: string): string => doc.replace(/^```[\s\S]*?^```/gmu, '');

function headings(doc: string, level: 2 | 3): string[] {
  const re = new RegExp(`^${'#'.repeat(level)} (.+)$`, 'gmu');
  return [...withoutCode(doc).matchAll(re)].map((m) => slug(m[1] ?? ''));
}

/** Terms of the glossary without exactly one `###` heading under `## Glossary`. */
function missingTerms(doc: string, terms: Readonly<Record<string, string>>): string[] {
  const glossary = doc.slice(doc.indexOf('\n## Glossary\n'));
  const found = headings(glossary, 3);
  return Object.entries(terms)
    .filter(([, anchor]) => found.filter((a) => a === anchor).length !== 1)
    .map(([term]) => term);
}

/** Lines of the first code block of a section. */
function codeBlock(doc: string, section: string, lang: string): string[] {
  const start = doc.indexOf(`\n## ${section}\n`);
  const from = doc.indexOf(`\`\`\`${lang}\n`, start) + lang.length + 4;
  return doc.slice(from, doc.indexOf('\n```', from)).split('\n');
}

describe('13-AC-21 the page Performance testing 101 for QA', () => {
  test('13-AC-21 the sections 1–13 in their order with their anchors', () => {
    expect(PAGE.startsWith('# Performance testing 101 for QA\n')).toBe(true);
    expect(headings(PAGE, 2)).toEqual(SECTIONS);
  });

  test('13-AC-21 every term of GLOSSARY_TERMS has exactly one heading in the glossary', () => {
    expect(Object.keys(GLOSSARY_TERMS)).toHaveLength(21);
    expect(missingTerms(PAGE, GLOSSARY_TERMS)).toEqual([]);
    // Removing a heading or adding a term without one fails.
    expect(missingTerms(PAGE.replace('### Decision trail\n', ''), GLOSSARY_TERMS)).toEqual([
      'decisionTrail',
    ]);
    expect(missingTerms(PAGE, { ...GLOSSARY_TERMS, newTerm: 'new-term' })).toEqual(['newTerm']);
    // No glossary heading without a term.
    const glossary = PAGE.slice(PAGE.indexOf('\n## Glossary\n'));
    expect(headings(glossary, 3).sort()).toEqual(Object.values(GLOSSARY_TERMS).sort());
  });

  test('13-AC-21 the glossary links of the golden console and summary.md lead to #glossary', () => {
    const url = glossaryUrl(null, '2.0.0') ?? '';
    expect(url.endsWith('/docs/performance-testing-101.md#glossary')).toBe(true);
    const console = readFileSync(join(ROOT, 'test/golden/console/failed-run.w120.txt'), 'utf8');
    expect(console).toContain(`\nGlossary: ${url}\n`);
    const summary = readFileSync(join(ROOT, 'test/golden/summary/failed-run.md'), 'utf8');
    expect(summary).toContain(`](${url})</sub>`);
    expect(headings(PAGE, 2)).toContain('glossary');
  });

  test('13-AC-21 the table of section 2 has the values of the golden set 08-AC-29', () => {
    const golden = JSON.parse(
      readFileSync(join(ROOT, 'test/golden/stats/baseline.json'), 'utf8'),
    ) as {
      baselines: Record<
        string,
        {
          passMedians: number[];
          center: number;
          usualRangePct: number;
          minDetectableChange: number;
        }
      >;
    };
    const section = PAGE.slice(
      PAGE.indexOf('## The usual time of an endpoint'),
      PAGE.indexOf('## Why a slowdown must repeat'),
    );
    for (const key of ['GET /api/orders/:id', 'GET /api/reports/:id']) {
      const b = golden.baselines[key];
      if (b === undefined) throw new Error(key);
      const row = section.split('\n').find((l) => l.startsWith(`| \`${key}\``)) ?? '';
      expect(row, key).toContain(`${b.passMedians.join(', ')} ms`);
      expect(row, key).toContain(
        `usually ${String(b.center)} ms, ±${String(b.usualRangePct)} %, detects a slowdown of ×${b.minDetectableChange.toFixed(2).replace(/0$/u, '')} or more`,
      );
    }
  });

  test('13-AC-21 the console example is taken from the golden console file', () => {
    const console = readFileSync(join(ROOT, 'test/golden/console/failed-run.w120.txt'), 'utf8');
    const lines = codeBlock(PAGE, 'How to read the result', 'text');
    expect(lines.length).toBeGreaterThan(10);
    for (const line of lines) expect(console.split('\n'), line).toContain(line);
  });
});
