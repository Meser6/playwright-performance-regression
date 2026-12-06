// The documentation of steps with several time modes (13-REQ-39, D-76): the section of
// docs/steps.md with a fixed limit, the symptom and the code sections in troubleshooting, and the
// sentence in the known limits of the 101 page.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = join(import.meta.dirname, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

/** The text of a `##`/`###` section up to the next heading of the same or a higher level. */
function section(text: string, heading: string): string {
  const level = heading.indexOf(' ');
  const start = text.indexOf(`\n${heading}\n`);
  if (start === -1) return '';
  const rest = text.slice(start + heading.length + 2);
  const next = rest.search(new RegExp(`^#{1,${String(level)}} `, 'mu'));
  return next === -1 ? rest : rest.slice(0, next);
}

/** Fenced code blocks of a Markdown text. */
function codeBlocks(text: string): string[] {
  return [...text.matchAll(/^ *```[^\n]*\n([\s\S]*?)^ *```/gmu)].map((m) => m[1] ?? '');
}

describe('13-AC-25 documentation of steps with more than one usual time', () => {
  const steps = read('docs/steps.md');
  const part = section(steps, '## Steps with more than one usual time');

  test('13-AC-25 docs/steps.md has the section and a fixed limit with maxMedian and locked, no baseline', () => {
    expect(part).not.toBe('');
    const entries = codeBlocks(part).filter((b) => b.includes('"maxMedian"'));
    expect(entries).toHaveLength(1);
    const entry = entries[0] ?? '';
    expect(entry).toContain('"locked": true');
    expect(entry).not.toContain('"baseline"');
    expect(JSON.parse(entry)).toBeTypeOf('object');
    expect(codeBlocks(part).some((b) => b.includes("measure: { steps: { exclude: ['"))).toBe(true);
    // Words of the method stay out of the text (09-REQ-56).
    expect(part).not.toMatch(/\b(?:baseline|spread|factor)\b/iu);
    for (const code of ['THRESHOLDS_MULTIMODAL', 'EVAL_STEP_OUTSIDE_REQUESTS']) {
      expect(part).toContain(`troubleshooting.md#${code.toLowerCase()}`);
    }
  });

  test('13-AC-25 docs/troubleshooting.md has the symptom and both code sections with "Symptom:"', () => {
    const doc = read('docs/troubleshooting.md');
    expect(doc).toContain('\n### A step failed but its endpoints did not get slower\n');
    for (const code of ['EVAL_STEP_OUTSIDE_REQUESTS', 'THRESHOLDS_MULTIMODAL']) {
      const body = section(doc, `### ${code}`);
      expect(body, code).toContain('**Warning — requires action.**');
      expect(body, code).toContain(
        'Symptom: [A step failed but its endpoints did not get slower](#a-step-failed-but-its-endpoints-did-not-get-slower).',
      );
      expect(body, code).toContain('steps.md#steps-with-more-than-one-usual-time');
    }
  });

  test('13-AC-25 the known limits of the 101 page link the section', () => {
    const limits = section(read('docs/performance-testing-101.md'), '## Known limits');
    expect(limits).toContain('(steps.md#steps-with-more-than-one-usual-time)');
  });
});
