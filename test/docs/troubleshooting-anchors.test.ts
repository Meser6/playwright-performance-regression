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

/** The symptoms in their order, with their anchors and the codes they link (13-REQ-37). */
const SYMPTOMS: readonly { anchor: string; codes: readonly string[] }[] = [
  {
    anchor: 'the-run-is-red-exit-code-2',
    codes: ['THRESHOLDS_KEYS_ON_DEFAULTS', 'THRESHOLDS_MUTE_EXPIRED'],
  },
  {
    anchor: 'the-run-ended-with-an-error-exit-code-3',
    codes: [
      'TESTS_FAILED_TOO_MANY',
      'RUN_INCOMPLETE',
      'EVAL_CONFIRMATION_INCOMPLETE',
      'CONFIG_UNKNOWN_OPTION',
      'SCHEMA_VERSION_TOO_NEW',
      'TESTS_NOT_RUN',
    ],
  },
  {
    anchor: 'confirmation-could-not-finish-exit-code-3',
    codes: [
      'EVAL_CONFIRMATION_INCOMPLETE',
      'TESTS_FAILED_IN_CONFIRMATION',
      'RUN_PASS_FAILED',
      'RUN_PASS_INTERRUPTED',
      'RUN_PASS_SPAWN_FAILED',
    ],
  },
  { anchor: 'a-slowdown-was-not-confirmed', codes: ['EVAL_NOT_CONFIRMED'] },
  { anchor: 'everything-got-slower', codes: ['EVAL_ENVIRONMENT_SLOW', 'EVAL_WORKERS_DIFFER'] },
  { anchor: 'an-endpoint-detects-only-big-slowdowns', codes: ['THRESHOLDS_LOW_SENSITIVITY'] },
  { anchor: 'the-run-takes-3-passes', codes: ['EVAL_CONFIRMATION_OFF'] },
  { anchor: 'tests-fail-only-in-a-confirmation-pass', codes: ['TESTS_FAILED_IN_CONFIRMATION'] },
  {
    anchor: 'a-warning-about-thresholds-from-1x-after-upgrading',
    codes: ['THRESHOLDS_METHOD_OUTDATED', 'SCHEMA_VERSION_TOO_NEW'],
  },
  {
    anchor: 'all-endpoints-are-new-after-a-url-change',
    codes: ['THRESHOLDS_KEYS_ON_DEFAULTS', 'THRESHOLDS_UNSEEN_ENTRIES'],
  },
  {
    anchor: 'nothing-was-measured',
    codes: ['EVAL_NO_SAMPLES', 'RUN_PROJECT_NO_REQUESTS', 'RUN_REPORTER_FLAG'],
  },
  {
    anchor: 'nothing-was-measured-because-a-setup-test-failed-exit-code-3',
    codes: [
      'TESTS_NOT_RUN',
      'RUN_PASS_NOT_MEASURED',
      'THRESHOLDS_SOURCE_INCOMPLETE',
      'TESTS_FAILED',
    ],
  },
  { anchor: 'the-job-summary-or-summarymd-is-missing', codes: ['REPORT_SUMMARY_WRITE_FAILED'] },
  {
    anchor: 'the-perf-run-takes-much-longer-than-a-normal-test-run',
    codes: ['RUN_WORKERS_FLAG', 'RUN_NO_BROWSER_TESTS', 'RUN_BROWSER_TESTS_PARALLEL'],
  },
  {
    anchor: 'a-step-failed-but-its-endpoints-did-not-get-slower',
    codes: ['EVAL_STEP_OUTSIDE_REQUESTS', 'THRESHOLDS_MULTIMODAL'],
  },
  {
    anchor: 'a-mocked-or-never-ending-endpoint-is-measured',
    codes: ['COLLECTOR_RESPONSES_MOCKED', 'COLLECTOR_LONG_POLLING', 'COLLECTOR_REQUESTS_PENDING'],
  },
  {
    anchor: 'new-steps-show-up-in-every-run',
    codes: ['STEPS_HIGH_CARDINALITY', 'THRESHOLDS_KEYS_ON_DEFAULTS', 'THRESHOLDS_UNSEEN_ENTRIES'],
  },
];

/** Text between a "## heading" and the next "## " heading. */
function chapter(doc: string, heading: string): string {
  const start = doc.indexOf(`\n## ${heading}\n`);
  if (start < 0) return '';
  const end = doc.indexOf('\n## ', start + 1);
  return doc.slice(start, end < 0 ? undefined : end);
}

/** "### " sections of a text: slug of the heading → body. */
function sections(text: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const part of text.split(/^### /mu).slice(1)) {
    const [heading = '', ...body] = part.split('\n');
    result.set(slug(heading), body.join('\n').trimStart());
  }
  return result;
}

describe('13-AC-22 symptoms before the codes', () => {
  test('13-AC-22 the page has Symptoms before Codes and the 17 symptoms in their order', () => {
    const symptoms = DOC.indexOf('\n## Symptoms\n');
    expect(symptoms).toBeGreaterThan(0);
    expect(DOC.indexOf('\n## Codes\n')).toBeGreaterThan(symptoms);
    expect([...sections(chapter(DOC, 'Symptoms')).keys()]).toEqual(SYMPTOMS.map((s) => s.anchor));
    // Codes stay under "## Codes", in alphabetical order.
    const codes = [...chapter(DOC, 'Codes').matchAll(/^### ([A-Z][A-Z0-9_]+)\s*$/gmu)].map(
      (m) => m[1] ?? '',
    );
    expect(codes).toHaveLength(anchors(DOC).length);
    expect(codes).toEqual([...codes].sort());
  });

  test('13-AC-22 every symptom has its four parts and links the sections of its codes', () => {
    const found = sections(chapter(DOC, 'Symptoms'));
    for (const { anchor, codes } of SYMPTOMS) {
      const body = found.get(anchor) ?? '';
      for (const part of ['What you see', 'Why it happens', 'What to check', 'Codes']) {
        expect(body, `${anchor}: ${part}`).toContain(`**${part}`);
      }
      const linked = [...body.matchAll(/\]\(#([a-z0-9_]+)\)/gu)].map((m) => m[1]);
      for (const code of codes) {
        expect(linked, `${anchor} → ${code}`).toContain(code.toLowerCase());
        expect(anchors(DOC), code).toContain(code.toLowerCase());
      }
    }
  });

  test('13-AC-22 the symptoms of unconfirmed and environment slowdowns point to the decision trail', () => {
    const found = sections(chapter(DOC, 'Symptoms'));
    for (const anchor of ['a-slowdown-was-not-confirmed', 'everything-got-slower']) {
      expect(found.get(anchor), anchor).toContain('How this was decided');
      expect(found.get(anchor), anchor).toContain('performance-testing-101.md#decision-trail');
    }
  });

  test('13-AC-22 the code sections of a symptom link back to it', () => {
    const codes = sections(chapter(DOC, 'Codes'));
    for (const { anchor, codes: listed } of SYMPTOMS) {
      for (const code of listed) {
        const symptom = /^Symptom: .*$/mu.exec(codes.get(code.toLowerCase()) ?? '')?.[0] ?? '';
        expect(symptom, `${code} → ${anchor}`).toContain(`(#${anchor})`);
      }
    }
    // Two kinds from D-81 (13-REQ-43): an error, or a warning when the run fails anyway.
    expect(codes.get('eval_confirmation_incomplete')).toMatch(
      /^\*\*Error — the result is not trustworthy \(exit code 3\) when nothing else fails the run\. Warning —/u,
    );
    expect(codes.get('report_summary_write_failed')).toMatch(
      /^\*\*Warning — requires action\.\*\*/u,
    );
  });
});
