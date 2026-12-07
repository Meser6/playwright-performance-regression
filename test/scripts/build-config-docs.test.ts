import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  anchor,
  explainedIn,
  firstSentence,
  generate,
  listOptions,
  markdown,
  sanitize,
} from '../../scripts/build-config-docs.mjs';
import { DEFAULT_CONFIG } from '../../src/core/config/index.ts';

const root = join(import.meta.dirname, '../..');
const docsFile = join(root, 'docs/configuration.md');
const schema = JSON.parse(readFileSync(join(root, 'schemas/config.schema.json'), 'utf8')) as Record<
  string,
  unknown
>;

/** Option paths of the leaves of a config object (empty objects such as keys.origins count). */
function leafPaths(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [prefix];
  const entries = Object.entries(value);
  if (entries.length === 0) return [prefix];
  return entries.flatMap(([name, child]) =>
    leafPaths(child, prefix === '' ? name : `${prefix}.${name}`),
  );
}

describe('build-config-docs', () => {
  test('13-AC-04 docs/configuration.md matches the generator output', async () => {
    expect(readFileSync(docsFile, 'utf8')).toBe(await generate());
    expect(
      execFileSync(process.execPath, [join(root, 'scripts/build-config-docs.mjs'), '--check'], {
        encoding: 'utf8',
      }),
    ).toContain('up to date');
  });

  test('every option of the schema and of DEFAULT_CONFIG has a heading', () => {
    const text = readFileSync(docsFile, 'utf8');
    const headings = new Set(
      [...text.matchAll(/^#{2,3} `([^`]+)`$/gmu)].map((match) => match[1] as string),
    );
    const schemaPaths = listOptions(schema).map((option) => option.path);
    for (const path of [...schemaPaths, ...leafPaths(DEFAULT_CONFIG)]) {
      // thresholds.method.* are the rows of one table in the appendix "Internals" (13-REQ-32).
      if (path.startsWith('thresholds.method.')) expect(text, path).toContain(`| \`${path}\` `);
      else expect(headings, path).toContain(path);
    }
    // Links in the list of options go to distinct headings.
    expect(new Set(schemaPaths.map(anchor)).size).toBe(schemaPaths.length);
  });

  test('13-AC-20 Basics, Advanced reference and Internals; Basics lists the 11 options of the table', () => {
    const text = readFileSync(docsFile, 'utf8');
    const at = (heading: string): number => text.search(new RegExp(`^${heading}$`, 'mu'));
    const [basics, reference, internals] = [
      at('## Basics'),
      at('## Advanced reference'),
      at('## Internals'),
    ];
    expect(basics).toBeGreaterThan(-1);
    expect(reference).toBeGreaterThan(basics);
    expect(internals).toBeGreaterThan(reference);

    // The table of 13-REQ-35: groups in order, options in the order of the generator.
    const table: [string, string, string[]][] = [
      [
        'measure',
        'What to measure',
        ['run.grep', 'measure.api', 'measure.steps', 'measure.exclude'],
      ],
      ['names', 'Environments and endpoint names', ['run.env', 'keys.origins', 'keys.operations']],
      [
        'sensitivity',
        'Sensitivity and confirmation',
        ['thresholds.preset', 'run.confirm', 'run.passes.thresholds'],
      ],
      ['ci', 'CI', ['report.jobSummary']],
    ];
    const basicsPart = text.slice(basics, reference);
    const groups = basicsPart.split(/^### /mu).slice(1);
    expect(groups.map((g) => g.slice(0, g.indexOf('\n')))).toEqual(table.map(([, title]) => title));
    groups.forEach((group, i) => {
      const paths = [...group.matchAll(/^\*\*`([^`]+)`\*\*/gmu)].map((m) => m[1]);
      expect(paths).toEqual(table[i]?.[2]);
    });
    expect(basicsPart).toContain('PW_PERF_JOB_SUMMARY=0');
    expect(basicsPart).toContain('(ci.md#markdown-summary)');

    // In the schema exactly these options have "x-basics", in their group, and none is internal.
    const options = listOptions(schema);
    const marked = options
      .filter((o) => o.node['x-basics'] !== undefined)
      .map((o) => [o.path, o.node['x-basics'], o.internal]);
    expect(marked.sort()).toEqual(
      table.flatMap(([group, , paths]) => paths.map((path) => [path, group, false])).sort(),
    );

    // Advanced reference: a heading for every public option and for no other option.
    const referencePart = text.slice(reference, internals);
    const headings = [...referencePart.matchAll(/^### (.+)$/gmu)].map((m) => m[1] as string);
    const publicPaths = options.filter((o) => !o.internal).map((o) => o.path);
    expect(headings).toEqual([...publicPaths.map((p) => `\`${p}\``), 'URL patterns', 'Operations']);
    for (const option of options.filter((o) => o.internal)) {
      expect(referencePart, option.path).not.toContain(`### \`${option.path}\``);
    }

    // Every "Reference" link of Basics leads to a heading of this file.
    const anchors = new Set(
      [...text.matchAll(/^#{1,6} (.+)$/gmu)].map((m) =>
        (m[1] as string)
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s_-]/gu, '')
          .replace(/\s/gu, '-'),
      ),
    );
    const links = [...basicsPart.matchAll(/\[Reference\]\(#([^)]+)\)/gu)].map((m) => m[1]);
    // 11 options and the sentence about run.apiOnly under "What to measure" (13-REQ-45).
    expect(links).toHaveLength(12);
    expect(links.filter((l) => l === 'runapionly')).toHaveLength(1);
    for (const link of links) expect(anchors, link).toContain(link);
  });

  test('13-REQ-32 13-REQ-35 the intro and every internal option link to the 101 page', () => {
    const text = readFileSync(docsFile, 'utf8');
    const intro = text.slice(0, text.indexOf('## Where the config lives'));
    expect(intro).toContain('[Performance testing 101 for QA](performance-testing-101.md)');
    const internals = text.slice(text.indexOf('\n## Internals\n'));
    const leaves = listOptions(schema).filter(
      (o) => o.internal && o.leaf && !o.path.startsWith('thresholds.method.'),
    );
    expect(leaves.length).toBeGreaterThan(10);
    for (const o of leaves) {
      const at = internals.indexOf(`### \`${o.path}\`\n`);
      const section = internals.slice(at, internals.indexOf('\n### ', at + 1));
      expect(section, o.path).toMatch(
        /- Explained in: \[[^\]]+\]\(performance-testing-101\.md#[a-z0-9-]+\)/u,
      );
    }
    for (const row of internals.split('\n').filter((l) => l.startsWith('| `thresholds.method.'))) {
      expect(row).toContain('](performance-testing-101.md#');
    }
    expect(explainedIn('thresholds.method.z')).toBe(
      '[Smallest detectable slowdown](performance-testing-101.md#smallest-detectable-slowdown)',
    );
    expect(() => explainedIn('brand.new')).toThrow(/brand\.new/u);
  });

  test('firstSentence stops at the first period that ends a sentence', () => {
    expect(firstSentence("Only tests, e.g. '@perf'. Applied to all.")).toBe(
      "Only tests, e.g. '@perf'.",
    );
    expect(firstSentence('Origin, e.g. {"https://api.example.com": "api"}. More.')).toBe(
      'Origin, e.g. {"https://api.example.com": "api"}.',
    );
    expect(firstSentence('One sentence only')).toBe('One sentence only');
  });

  test('the docs contain no specification references or placeholders', () => {
    const text = readFileSync(docsFile, 'utf8');
    expect(text).not.toMatch(/\b\d{2}-(?:REQ|AC|D)-\d+|\b(?:D|ADR|NF|P|V)-\d{2,4}\b/u);
    expect(text).not.toMatch(/<pkg>|<PKG>/iu);
  });

  test('sanitize removes references and replaces the package placeholders', () => {
    expect(sanitize('What the collector measures (05).')).toBe('What the collector measures.');
    expect(sanitize('Environment label (D-18). Overridden by <PKG>_ENV / --env.')).toBe(
      'Environment label. Overridden by PW_PERF_ENV / --env.',
    );
    expect(sanitize('Projects (D-04, D-13, D-22; behaviour: 04-REQ-18). Auto.')).toBe(
      'Projects. Auto.',
    );
    expect(sanitize('Headroom (10, chapter 5).')).toBe('Headroom.');
    expect(sanitize('Limit (00, 4.5).')).toBe('Limit.');
    expect(sanitize('Upper clamp (self-consistency may exceed it, 10-REQ-05).')).toBe(
      'Upper clamp (self-consistency may exceed it).',
    );
    expect(sanitize('Error rate (lower Wilson bound compared, ADR-0010).')).toBe(
      'Error rate (lower Wilson bound compared).',
    );
    expect(sanitize('Ends with exit code 3 (exit code 3, 09).')).toBe(
      'Ends with exit code 3 (exit code 3).',
    );
    expect(sanitize("A '<pkg>.config.json' file.")).toBe("A 'pw-perf.config.json' file.");
    // Text in parentheses without references stays as it is.
    expect(sanitize("Kept (e.g. 'junit', 'allure-playwright').")).toBe(
      "Kept (e.g. 'junit', 'allure-playwright').",
    );
  });

  test('sanitize fails when a reference is left', () => {
    expect(() => sanitize('See 09-REQ-07 for details.')).toThrow(/specification reference/u);
    expect(() => sanitize('Decided in D-12 and kept.')).toThrow(/D-12/u);
    expect(() => sanitize('Described in chapter 4.')).toThrow(/chapter 4/u);
  });

  test('markdown keeps placeholders and wildcards as written', () => {
    expect(markdown('files are <prefix>.<kind>[.<env>].json.')).toBe(
      'files are `<prefix>.<kind>[.<env>].json`.',
    );
    expect(markdown('headroom (checks.*.margin.smallSample*) when')).toBe(
      'headroom (`checks.*.margin.smallSample*`) when',
    );
  });
});
